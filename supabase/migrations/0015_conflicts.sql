-- RF12 · The exceptions to the last write: an occurrence is paid by what paid
-- it, what arrives late follows the purges done meanwhile, and a clock far
-- ahead of the server's cannot win.

-- An occurrence is PAID while something live paid it: a transaction for a
-- recurrence, a transfer for a saving (MODEL.md § Sincronización, exception
-- 3). Comparing statuses would let a newer SKIPPED leave a payment without
-- its occurrence; deriving it from the payment cannot. Without a payer, a
-- PAID one is pending again, or goes with its parent if that was deleted
-- (decision 42). A saving's occurrence takes the amount that arrived.
--
-- `updated_at` does not move: every device derives the same status from the
-- same payments, and moving it would let the server's time beat an edit of
-- the date or the amount made just before on another device.
create function public.sync_derive_occurrence(occurrence_id uuid)
    returns void
    language plpgsql
    set search_path = ''
as $$
declare
    occurrence  public.scheduled_occurrences;
    arrived     numeric;
    rate        numeric;
    paid        boolean;
    fixed       numeric;
    parent_gone boolean;
begin
    select * into occurrence
    from public.scheduled_occurrences o
    where o.id = occurrence_id;
    if not found or occurrence.deleted_at is not null then
        return;
    end if;

    -- What pays it, if anything.
    if occurrence.recurring_transaction_id is not null then
        paid := exists (
            select 1 from public.transactions t
            where t.scheduled_occurrence_id = occurrence_id and t.deleted_at is null
        );
    else
        select i.amount, i.exchange_rate into arrived, rate
        from public.transfers f
        join public.transactions t on t.transfer_id = f.id and t.deleted_at is null
        join public.transaction_items i on i.transaction_id = t.id and i.deleted_at is null
        where f.scheduled_occurrence_id = occurrence_id
          and f.deleted_at is null
          and i.amount > 0
        order by f.created_at, f.id
        limit 1;
        paid := found;
    end if;

    -- Paid: a saving's occurrence also says what arrived.
    if paid then
        if occurrence.status <> 'PAID'
           or (arrived is not null
               and (occurrence.amount, occurrence.exchange_rate)
                   is distinct from (arrived, rate)) then
            update public.scheduled_occurrences o
            set status = 'PAID',
                amount = coalesce(arrived, o.amount),
                exchange_rate = coalesce(rate, o.exchange_rate)
            where o.id = occurrence_id;
        end if;
        return;
    end if;

    if occurrence.status <> 'PAID' then
        return;
    end if;

    -- Paid by nothing: pending again, unless its parent is gone.
    if occurrence.recurring_transaction_id is not null then
        select r.deleted_at is not null into parent_gone
        from public.recurring_transactions r
        where r.id = occurrence.recurring_transaction_id;
    else
        select s.deleted_at is not null, s.amount into parent_gone, fixed
        from public.saving_schedules s
        where s.id = occurrence.saving_schedule_id;
    end if;

    if coalesce(parent_gone, true) then
        update public.scheduled_occurrences
        set deleted_at = clock_timestamp()
        where id = occurrence_id;
    elsif occurrence.saving_schedule_id is not null and not occurrence.edited then
        -- Back to the saving's fixed amount, or to being computed from the month.
        update public.scheduled_occurrences
        set status = 'PENDING', amount = coalesce(fixed, 0)
        where id = occurrence_id;
    else
        update public.scheduled_occurrences
        set status = 'PENDING'
        where id = occurrence_id;
    end if;
end;
$$;

-- Checked at commit, so a payment and its occurrence written in the same
-- batch are seen together, in any order.
create function public.derive_paid_occurrence()
    returns trigger
    language plpgsql
    set search_path = ''
as $$
begin
    if tg_table_name = 'scheduled_occurrences' then
        perform public.sync_derive_occurrence(new.id);
        return null;
    end if;

    if tg_op = 'UPDATE' and old.scheduled_occurrence_id is distinct from new.scheduled_occurrence_id
    then
        perform public.sync_derive_occurrence(old.scheduled_occurrence_id);
    end if;
    if new.scheduled_occurrence_id is not null then
        perform public.sync_derive_occurrence(new.scheduled_occurrence_id);
    end if;
    return null;
end;
$$;

create constraint trigger scheduled_occurrences_derive_paid
    after insert or update of status, amount, deleted_at on public.scheduled_occurrences
    deferrable initially deferred
    for each row execute function public.derive_paid_occurrence();

create constraint trigger transactions_derive_paid
    after insert or update of scheduled_occurrence_id, deleted_at on public.transactions
    deferrable initially deferred
    for each row execute function public.derive_paid_occurrence();

create constraint trigger transfers_derive_paid
    after insert or update of scheduled_occurrence_id, deleted_at on public.transfers
    deferrable initially deferred
    for each row execute function public.derive_paid_occurrence();

-- A saving's payment is its legs' items: a leg or an item written after the
-- transfer still changes what arrived.
create function public.derive_paid_occurrence_of_leg()
    returns trigger
    language plpgsql
    set search_path = ''
as $$
declare
    occurrence_id uuid;
begin
    select f.scheduled_occurrence_id into occurrence_id
    from public.transactions t
    join public.transfers f on f.id = t.transfer_id
    where t.id = new.transaction_id;
    if occurrence_id is not null then
        perform public.sync_derive_occurrence(occurrence_id);
    end if;
    return null;
end;
$$;

create constraint trigger transaction_items_derive_paid
    after insert or update of amount, exchange_rate, deleted_at on public.transaction_items
    deferrable initially deferred
    for each row execute function public.derive_paid_occurrence_of_leg();

-- Whether a row was purged, by the record `0014_purges.sql` keeps. RLS on
-- `purges` narrows it to the caller's.
create function public.sync_is_purged(tbl text, id text)
    returns boolean
    language sql
    stable
    set search_path = ''
as $$
    select sync_is_purged.id is not null and exists (
        select 1 from public.purges p
        where p.table_name = sync_is_purged.tbl and p.row_id = sync_is_purged.id::uuid
    )
$$;

-- A row as it has to be written given the purges done since its device wrote
-- it, or null when it must not be written at all (MODEL.md § Purgados y
-- dispositivos desconectados): a purged row does not come back, a budget of a
-- purged type or a split of a purged person means nothing, references to a
-- purged type go to the wildcard it was replaced by (decision 13), and those
-- to a purged account or person are left without it (decisions 23 and 47).
-- `updated_at` stays the client's: it is the same edit, following the purge.
create function public.sync_follow_purges(tbl text, rec jsonb)
    returns jsonb
    language plpgsql
    stable
    set search_path = ''
as $$
declare
    col      text;
    wildcard uuid;
begin
    -- The row itself, or what it only means something with.
    if public.sync_is_purged(tbl, rec ->> 'id')
       or (tbl in ('budgets', 'budget_rules')
           and public.sync_is_purged('transaction_types', rec ->> 'type_id'))
       or (tbl = 'recurring_splits' and public.sync_is_purged('contacts', rec ->> 'contact_id'))
    then
        return null;
    end if;

    -- Accounts: left without, and what repeats on one is paused.
    foreach col in array case tbl
        when 'accounts' then array['payment_account_id']
        when 'transactions' then array['account_id']
        when 'transfers' then array['from_account_id', 'to_account_id']
        when 'recurring_transactions' then array['account_id']
        when 'saving_schedules' then array['account_id', 'source_account_id']
        else array[]::text[]
    end loop
        if public.sync_is_purged('accounts', rec ->> col) then
            rec := jsonb_set(rec, array[col], 'null'::jsonb);
            if tbl in ('recurring_transactions', 'saving_schedules') then
                rec := jsonb_set(rec, '{status}', '"PAUSED"'::jsonb);
            end if;
        end if;
    end loop;

    -- Types: to the wildcard of their kind, and subcategories to the root.
    if tbl in ('transaction_items', 'recurring_transactions', 'debts') then
        select p.replacement_id into wildcard
        from public.purges p
        where p.table_name = 'transaction_types' and p.row_id = (rec ->> 'type_id')::uuid;
        if wildcard is not null then
            rec := jsonb_set(rec, '{type_id}', to_jsonb(wildcard));
        end if;
    end if;
    if tbl = 'transaction_types' and public.sync_is_purged('transaction_types', rec ->> 'parent_id')
    then
        rec := jsonb_set(rec, '{parent_id}', 'null'::jsonb);
    end if;

    -- People: a debt left without one asks for another before it is paid.
    if tbl = 'debts' and public.sync_is_purged('contacts', rec ->> 'contact_id') then
        rec := jsonb_set(rec, '{contact_id}', 'null'::jsonb);
    end if;

    return rec;
end;
$$;

-- As in 0013_sync.sql, now following the purges.
create or replace function public.sync_apply_transaction(unit jsonb, stamp timestamptz)
    returns void
    language plpgsql
    set search_path = ''
as $$
declare
    item jsonb;
begin
    perform public.sync_upsert(
        'transactions', public.sync_follow_purges('transactions', unit -> 'transaction'), true
    );
    for item in select * from jsonb_array_elements(unit -> 'items') loop
        perform public.sync_upsert(
            'transaction_items', public.sync_follow_purges('transaction_items', item), true
        );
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

-- As in 0013_sync.sql, with two more answers besides `stale`, which no longer
-- counts a version as new as the stored one: that is the same version sent
-- twice, as when signing up uploads the user row directly and then from the
-- outbox. It is still not written, but nothing was lost (decision 72).
--
-- - `ahead`: what came stamped more than 5 minutes past the server's time. A
--   clock that far ahead would win every conflict for as long as it stays
--   ahead (MODEL.md § Sincronización); it is not written, and the client
--   stamps it again with its estimated offset.
-- - `purged`: rows not written because a purge done meanwhile leaves them
--   meaning nothing, or because they are the purged row itself. Rows that
--   only point at something purged are written following the purge.
create or replace function public.push_changes(changes jsonb)
    returns jsonb
    language plpgsql
    set search_path = ''
as $$
declare
    tbl      text;
    rec      jsonb;
    unit     jsonb;
    leg      jsonb;
    target   uuid;
    incoming timestamptz;
    stored   timestamptz;
    stale    text[] := '{}';
    ahead    text[] := '{}';
    gone     text[] := '{}';
    purged   record;
    wildcard uuid;
    latest   timestamptz := clock_timestamp() + interval '5 minutes';
begin
    -- Plain rows, those before the transactions first; debts last among the
    -- rows, since they may come from an item just written.
    foreach tbl in array array[
        'users', 'accounts', 'transaction_types', 'budget_rules', 'budgets', 'contacts',
        'recurring_transactions', 'recurring_splits', 'saving_schedules',
        'scheduled_occurrences', 'transfers', 'transactions', 'debts'
    ] loop
        -- Transfers and transactions are units, handled in between.
        if tbl = 'transfers' then
            for unit in select * from jsonb_array_elements(coalesce(changes -> 'transfers', '[]'))
            loop
                target := (unit -> 'transfer' ->> 'id')::uuid;

                select max(value::timestamptz) into incoming
                from (
                    select unit -> 'transfer' ->> 'updated_at' as value
                    union all
                    select l -> 'transaction' ->> 'updated_at'
                    from jsonb_array_elements(unit -> 'legs') l
                    union all
                    select i ->> 'updated_at'
                    from jsonb_array_elements(unit -> 'legs') l,
                         jsonb_array_elements(l -> 'items') i
                ) stamps;

                if incoming > latest then
                    ahead := ahead || ('transfer:' || target);
                    continue;
                end if;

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
                    if incoming < stored then
                        stale := stale || ('transfer:' || target);
                    end if;
                    continue;
                end if;

                perform public.sync_upsert(
                    'transfers', public.sync_follow_purges('transfers', unit -> 'transfer'), true
                );
                for leg in select * from jsonb_array_elements(unit -> 'legs') loop
                    perform public.sync_apply_transaction(leg, incoming);
                end loop;
            end loop;
            continue;
        end if;

        if tbl = 'transactions' then
            for unit in
                select * from jsonb_array_elements(coalesce(changes -> 'transactions', '[]'))
            loop
                target := (unit -> 'transaction' ->> 'id')::uuid;

                select max(value::timestamptz) into incoming
                from (
                    select unit -> 'transaction' ->> 'updated_at' as value
                    union all
                    select i ->> 'updated_at' from jsonb_array_elements(unit -> 'items') i
                ) stamps;

                if incoming > latest then
                    ahead := ahead || ('transaction:' || target);
                    continue;
                end if;

                select max(value) into stored
                from (
                    select t.updated_at as value from public.transactions t where t.id = target
                    union all
                    select i.updated_at from public.transaction_items i
                    where i.transaction_id = target
                ) stamps;

                if stored is not null and incoming <= stored then
                    if incoming < stored then
                        stale := stale || ('transaction:' || target);
                    end if;
                    continue;
                end if;

                perform public.sync_apply_transaction(unit, incoming);
            end loop;
            continue;
        end if;

        for rec in select * from jsonb_array_elements(coalesce(changes -> 'rows' -> tbl, '[]'))
        loop
            if (rec ->> 'updated_at')::timestamptz > latest then
                ahead := ahead || (tbl || ':' || (rec ->> 'id'));
                continue;
            end if;

            -- What a purge done meanwhile leaves of it.
            if public.sync_follow_purges(tbl, rec) is null then
                gone := gone || (tbl || ':' || (rec ->> 'id'));
                continue;
            end if;
            rec := public.sync_follow_purges(tbl, rec);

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
                execute format('select updated_at from public.%I where id = $1', tbl)
                    into stored using (rec ->> 'id')::uuid;
                if stored is distinct from (rec ->> 'updated_at')::timestamptz then
                    stale := stale || (tbl || ':' || (rec ->> 'id'));
                end if;
            end if;
        end loop;
    end loop;

    -- Purges. A type's references go to the wildcard of its kind first, also
    -- those another device wrote and this one never saw (decision 13). An
    -- account's or a person's are left without it here too, rather than by
    -- the foreign key's own SET NULL: that would keep `updated_at`, and a
    -- device holding the same version, pulled with the account still on it,
    -- would never take the change.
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

        if tbl = 'accounts' then
            update public.transactions
            set account_id = null, updated_at = clock_timestamp()
            where account_id = target;
            update public.transfers
            set from_account_id = null, updated_at = clock_timestamp()
            where from_account_id = target;
            update public.transfers
            set to_account_id = null, updated_at = clock_timestamp()
            where to_account_id = target;
            update public.recurring_transactions
            set account_id = null, updated_at = clock_timestamp()
            where account_id = target;
            update public.saving_schedules
            set account_id = null, updated_at = clock_timestamp()
            where account_id = target;
            update public.saving_schedules
            set source_account_id = null, updated_at = clock_timestamp()
            where source_account_id = target;
            update public.accounts
            set payment_account_id = null, updated_at = clock_timestamp()
            where payment_account_id = target;
        elsif tbl = 'contacts' then
            update public.debts
            set contact_id = null, updated_at = clock_timestamp()
            where contact_id = target;
        end if;

        execute format('delete from public.%I where id = $1', tbl) using target;
    end loop;

    return jsonb_build_object(
        'now', clock_timestamp(),
        'stale', to_jsonb(stale),
        'ahead', to_jsonb(ahead),
        'purged', to_jsonb(gone)
    );
end;
$$;

revoke all on function public.sync_derive_occurrence(uuid) from public, anon;
revoke all on function public.derive_paid_occurrence() from public, anon;
revoke all on function public.derive_paid_occurrence_of_leg() from public, anon;
revoke all on function public.sync_is_purged(text, text) from public, anon;
revoke all on function public.sync_follow_purges(text, jsonb) from public, anon;
grant execute on function public.sync_derive_occurrence(uuid) to authenticated;
grant execute on function public.sync_is_purged(text, text) to authenticated;
grant execute on function public.sync_follow_purges(text, jsonb) to authenticated;
