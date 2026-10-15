-- RF12 · Uploading the local replica: a change marker stamped by the server,
-- and one function that writes a batch of changes as a single transaction.

-- `updated_at` is stamped by the client and orders conflicts (decision 17), so
-- it cannot tell a device what is new since its last pull: an edit made
-- offline three days ago arrives with a three-day-old `updated_at`, and a pull
-- asking for "newer than my last pull" would never see it. `synced_at` is when
-- the row last reached the server, stamped here whatever the client sends, and
-- is what the pull walks (decision 58).
create function public.stamp_synced_at()
    returns trigger
    language plpgsql
    set search_path = ''
as $$
begin
    new.synced_at := clock_timestamp();
    return new;
end;
$$;

do $$
declare
    tbl text;
begin
    foreach tbl in array array[
        'users', 'accounts', 'transaction_types', 'budget_rules', 'budgets', 'contacts',
        'recurring_transactions', 'recurring_splits', 'saving_schedules',
        'scheduled_occurrences', 'transfers', 'transactions', 'transaction_items', 'debts'
    ] loop
        execute format(
            'alter table public.%I add column synced_at timestamptz not null default clock_timestamp()',
            tbl
        );
        execute format(
            'create trigger %I before insert or update on public.%I '
            'for each row execute function public.stamp_synced_at()',
            tbl || '_stamp_synced_at', tbl
        );
    end loop;
end;
$$;

-- The pull asks for one user's rows past a marker. Budgets and users carry no
-- `user_id`: their RLS already narrows them to the caller.
create index users_synced_at_idx on public.users (synced_at);
create index accounts_user_id_synced_at_idx on public.accounts (user_id, synced_at);
create index transaction_types_user_id_synced_at_idx
    on public.transaction_types (user_id, synced_at);
create index budget_rules_synced_at_idx on public.budget_rules (synced_at);
create index budgets_synced_at_idx on public.budgets (synced_at);
create index contacts_user_id_synced_at_idx on public.contacts (user_id, synced_at);
create index recurring_transactions_user_id_synced_at_idx
    on public.recurring_transactions (user_id, synced_at);
create index recurring_splits_user_id_synced_at_idx
    on public.recurring_splits (user_id, synced_at);
create index saving_schedules_user_id_synced_at_idx
    on public.saving_schedules (user_id, synced_at);
create index scheduled_occurrences_user_id_synced_at_idx
    on public.scheduled_occurrences (user_id, synced_at);
create index transfers_user_id_synced_at_idx on public.transfers (user_id, synced_at);
create index transactions_user_id_synced_at_idx on public.transactions (user_id, synced_at);
create index transaction_items_user_id_synced_at_idx
    on public.transaction_items (user_id, synced_at);
create index debts_user_id_synced_at_idx on public.debts (user_id, synced_at);

-- The columns the client writes on a table: all but the generated ones, which
-- the database derives, and `synced_at`, which only the server stamps.
create function public.sync_columns(tbl text)
    returns text[]
    language sql
    stable
    set search_path = ''
as $$
    select array_agg(a.attname::text order by a.attnum)
    from pg_catalog.pg_attribute a
    where a.attrelid = ('public.' || quote_ident(tbl))::regclass
      and a.attnum > 0
      and not a.attisdropped
      and a.attgenerated = ''
      and a.attname <> 'synced_at'
$$;

-- Writes one row sent by the client. The last write wins by the client's
-- `updated_at` (decision 17): an update older than the stored row, or as old,
-- is dropped, which also makes sending the same change twice harmless.
-- `force` skips that comparison, for the rows of a unit already decided as a
-- whole. True when the row was written.
create function public.sync_upsert(tbl text, rec jsonb, force boolean default false)
    returns boolean
    language plpgsql
    set search_path = ''
as $$
declare
    cols    text[] := public.sync_columns(tbl);
    applied boolean;
begin
    execute format(
        'insert into public.%1$I as target (%2$s) '
        'select %2$s from jsonb_populate_record(null::public.%1$I, $1) '
        'on conflict (id) do update set (%2$s) = row(%3$s) %4$s '
        'returning true',
        tbl,
        (select string_agg(quote_ident(c), ', ') from unnest(cols) c),
        (select string_agg('excluded.' || quote_ident(c), ', ') from unnest(cols) c),
        case when force then '' else 'where target.updated_at < excluded.updated_at' end
    ) using rec into applied;
    return coalesce(applied, false);
end;
$$;

-- Writes a transaction with its whole breakdown, as already decided. Items the
-- server has and the unit does not are another version's: they get a
-- tombstone, so the breakdown is exactly the winning one (MODEL.md §
-- Sincronización, exception 1).
create function public.sync_apply_transaction(unit jsonb, stamp timestamptz)
    returns void
    language plpgsql
    set search_path = ''
as $$
declare
    item jsonb;
begin
    perform public.sync_upsert('transactions', unit -> 'transaction', true);
    for item in select * from jsonb_array_elements(unit -> 'items') loop
        perform public.sync_upsert('transaction_items', item, true);
    end loop;

    update public.transaction_items i
    set deleted_at = stamp, updated_at = stamp
    where i.transaction_id = (unit -> 'transaction' ->> 'id')::uuid
      and i.deleted_at is null
      and i.id not in (
          select (value ->> 'id')::uuid from jsonb_array_elements(unit -> 'items')
      );
end;
$$;

-- Uploads a batch of changes in a single transaction, which is what lets the
-- checks deferred to commit see a transaction with its items, or a transfer
-- with its legs, whole (decision 59). Runs as the caller, so every row still
-- goes through RLS.
--
-- `changes` carries:
--
-- - `rows`: plain rows by table, each decided on its own by `updated_at`.
-- - `transactions`: `{transaction, items}` units, and `transfers`:
--   `{transfer, legs: [{transaction, items}]}` units. A unit wins or loses
--   whole, by the newest `updated_at` among its rows on each side (decision
--   60), so a breakdown never mixes two versions, and editing a single item
--   still counts as a newer version of its transaction.
-- - `deletes`: `{table, id}` of rows removed for good, which only purging does.
--
-- Tables go in the order their keys need, since only some are checked at
-- commit; the client orders rows referring to their own table. Deletes go
-- last, once the purge's reassignments were written.
--
-- Returns `{now, stale}`: the server's time, and the keys (`table:id`, or
-- `transaction:id` and `transfer:id` for units) of what lost against a newer
-- version. Those were not written, and are no error.
create function public.push_changes(changes jsonb)
    returns jsonb
    language plpgsql
    set search_path = ''
as $$
declare
    tbl          text;
    rec          jsonb;
    unit         jsonb;
    leg          jsonb;
    target       uuid;
    incoming     timestamptz;
    stored       timestamptz;
    stale        text[] := '{}';
    purged       record;
    wildcard     uuid;
begin
    -- Plain rows, those before the transactions first.
    foreach tbl in array array[
        'users', 'accounts', 'transaction_types', 'budget_rules', 'budgets', 'contacts',
        'recurring_transactions', 'recurring_splits', 'saving_schedules',
        'scheduled_occurrences'
    ] loop
        for rec in select * from jsonb_array_elements(coalesce(changes -> 'rows' -> tbl, '[]'))
        loop
            -- Two devices materializing the same calendar date clash on the
            -- slot's unique key; the first to arrive stays (decision 9).
            if tbl = 'scheduled_occurrences' and exists (
                select 1 from public.scheduled_occurrences o
                where o.id <> (rec ->> 'id')::uuid
                  and o.scheduled_date = (rec ->> 'scheduled_date')::date
                  and (o.recurring_transaction_id = (rec ->> 'recurring_transaction_id')::uuid
                       or o.saving_schedule_id = (rec ->> 'saving_schedule_id')::uuid)
            ) then
                stale := stale || (tbl || ':' || (rec ->> 'id'));
                continue;
            end if;

            if not public.sync_upsert(tbl, rec) then
                stale := stale || (tbl || ':' || (rec ->> 'id'));
            end if;
        end loop;
    end loop;

    -- Transfers, with their legs and the legs' items as one unit.
    for unit in select * from jsonb_array_elements(coalesce(changes -> 'transfers', '[]')) loop
        target := (unit -> 'transfer' ->> 'id')::uuid;

        select max(value::timestamptz) into incoming
        from (
            select unit -> 'transfer' ->> 'updated_at' as value
            union all
            select l -> 'transaction' ->> 'updated_at'
            from jsonb_array_elements(unit -> 'legs') l
            union all
            select i ->> 'updated_at'
            from jsonb_array_elements(unit -> 'legs') l, jsonb_array_elements(l -> 'items') i
        ) stamps;

        select max(value) into stored
        from (
            select f.updated_at as value from public.transfers f where f.id = target
            union all
            select t.updated_at from public.transactions t where t.transfer_id = target
            union all
            select i.updated_at
            from public.transactions t
            join public.transaction_items i on i.transaction_id = t.id
            where t.transfer_id = target
        ) stamps;

        if stored is not null and incoming <= stored then
            stale := stale || ('transfer:' || target);
            continue;
        end if;

        perform public.sync_upsert('transfers', unit -> 'transfer', true);
        for leg in select * from jsonb_array_elements(unit -> 'legs') loop
            perform public.sync_apply_transaction(leg, incoming);
        end loop;
    end loop;

    -- Transactions with their items as one unit.
    for unit in select * from jsonb_array_elements(coalesce(changes -> 'transactions', '[]'))
    loop
        target := (unit -> 'transaction' ->> 'id')::uuid;

        select max(value::timestamptz) into incoming
        from (
            select unit -> 'transaction' ->> 'updated_at' as value
            union all
            select i ->> 'updated_at' from jsonb_array_elements(unit -> 'items') i
        ) stamps;

        select max(value) into stored
        from (
            select t.updated_at as value from public.transactions t where t.id = target
            union all
            select i.updated_at from public.transaction_items i where i.transaction_id = target
        ) stamps;

        if stored is not null and incoming <= stored then
            stale := stale || ('transaction:' || target);
            continue;
        end if;

        perform public.sync_apply_transaction(unit, incoming);
    end loop;

    -- Debts last among the rows: they may come from an item just written.
    for rec in select * from jsonb_array_elements(coalesce(changes -> 'rows' -> 'debts', '[]')) loop
        if not public.sync_upsert('debts', rec) then
            stale := stale || ('debts:' || (rec ->> 'id'));
        end if;
    end loop;

    -- Purges. A type's references go to the wildcard of its kind first, also
    -- those another device wrote and this one never saw (decision 13).
    for rec in select * from jsonb_array_elements(coalesce(changes -> 'deletes', '[]')) loop
        tbl := rec ->> 'table';
        target := (rec ->> 'id')::uuid;

        if tbl not in (
            'accounts', 'transaction_types', 'budget_rules', 'budgets', 'contacts',
            'recurring_splits'
        ) then
            raise exception 'rows of % are not removed for good', tbl
                using errcode = 'check_violation';
        end if;

        if tbl = 'transaction_types' then
            select t.user_id, t.kind into purged
            from public.transaction_types t
            where t.id = target;

            if found then
                select t.id into wildcard
                from public.transaction_types t
                where t.user_id = purged.user_id and t.kind = purged.kind and t.is_system;

                update public.transaction_types
                set parent_id = null, updated_at = clock_timestamp()
                where parent_id = target;
                update public.transaction_items
                set type_id = wildcard, updated_at = clock_timestamp()
                where type_id = target;
                update public.recurring_transactions
                set type_id = wildcard, updated_at = clock_timestamp()
                where type_id = target;
                update public.debts
                set type_id = wildcard, updated_at = clock_timestamp()
                where type_id = target;
            end if;
        end if;

        execute format('delete from public.%I where id = $1', tbl) using target;
    end loop;

    return jsonb_build_object('now', clock_timestamp(), 'stale', to_jsonb(stale));
end;
$$;

-- Only signed-in users push, and only through this entry point would anything
-- new be possible: the helpers do nothing a signed-in user could not already
-- do on the tables themselves, which their RLS still filters.
revoke all on function public.sync_columns(text) from public, anon;
revoke all on function public.sync_upsert(text, jsonb, boolean) from public, anon;
revoke all on function public.sync_apply_transaction(jsonb, timestamptz) from public, anon;
revoke all on function public.push_changes(jsonb) from public, anon;
grant execute on function public.sync_columns(text) to authenticated;
grant execute on function public.sync_upsert(text, jsonb, boolean) to authenticated;
grant execute on function public.sync_apply_transaction(jsonb, timestamptz) to authenticated;
grant execute on function public.push_changes(jsonb) to authenticated;
