-- RF2 · The statements of credit cards, the transactions moved to one by
-- hand, and the transfers that pay them.

create table public.credit_statements (
    id          uuid primary key,
    user_id     uuid not null references public.users (id) on delete cascade,
    account_id  uuid not null,
    -- Both days included. The card's closing day only proposes them.
    start_date  date not null,
    end_date    date not null,
    -- Null while the card has no payment day.
    due_date    date,
    -- The user moved its dates by hand, so the card's days no longer do.
    edited      boolean not null,
    created_at  timestamptz not null,
    updated_at  timestamptz not null,
    deleted_at  timestamptz,

    -- Target of the transactions' and transfers' composite keys.
    unique (id, user_id),

    constraint credit_statements_period check (start_date <= end_date),
    constraint credit_statements_due_after_end check (due_date >= end_date),

    -- Composite so that the card is of the same user: a foreign key check
    -- bypasses RLS. A statement without its card means nothing, so purging
    -- the card takes its statements (MODEL.md § Borrado lógico y purgado).
    constraint credit_statements_account_fkey
        foreign key (account_id, user_id)
        references public.accounts (id, user_id)
        on delete cascade
);

-- Finding a card's statements, and the cascade when it is purged.
create index credit_statements_account_id_idx on public.credit_statements (account_id);

-- The pull, as for every synced table (0013_sync.sql).
alter table public.credit_statements
    add column synced_at timestamptz not null default clock_timestamp();
create trigger credit_statements_stamp_synced_at
    before insert or update on public.credit_statements
    for each row execute function public.stamp_synced_at();
create index credit_statements_user_id_synced_at_idx
    on public.credit_statements (user_id, synced_at);

-- Only a credit card has statements (decision 22). An account the caller
-- cannot see is left to RLS and the foreign key.
create function public.check_statement_card()
    returns trigger
    language plpgsql
    set search_path = ''
as $$
begin
    if exists (
        select 1 from public.accounts a
        where a.id = new.account_id and a.type <> 'CREDIT_CARD'
    ) then
        raise exception 'only a credit card has statements'
            using errcode = 'check_violation';
    end if;
    return new;
end;
$$;

create trigger credit_statements_card
    before insert or update of account_id on public.credit_statements
    for each row execute function public.check_statement_card();

-- A transaction moved to a statement by hand points at it, of the same user;
-- purging the card leaves it without. Checked at commit, so the statement
-- and what points at it go up together in any order.
alter table public.transactions
    add constraint transactions_statement_fkey
        foreign key (statement_id, user_id)
        references public.credit_statements (id, user_id)
        on delete set null (statement_id)
        deferrable initially deferred;

create index transactions_statement_id_idx on public.transactions (statement_id);

-- The transfer that pays a statement, likewise.
alter table public.transfers
    add column statement_id uuid,
    add constraint transfers_statement_fkey
        foreign key (statement_id, user_id)
        references public.credit_statements (id, user_id)
        on delete set null (statement_id)
        deferrable initially deferred;

create index transfers_statement_id_idx on public.transfers (statement_id);

-- The statement is one of the transaction's own card, or of the card a
-- transfer pays into. Checked at commit, like the keys.
create function public.check_statement_account()
    returns trigger
    language plpgsql
    set search_path = ''
as $$
declare
    card uuid;
begin
    if new.statement_id is null then
        return null;
    end if;

    -- Each table names its card on a column of its own.
    if tg_table_name = 'transfers' then
        card := new.to_account_id;
    else
        card := new.account_id;
    end if;

    if not exists (
        select 1 from public.credit_statements s
        where s.id = new.statement_id and s.account_id = card
    ) then
        raise exception 'the statement is of another card'
            using errcode = 'check_violation';
    end if;
    return null;
end;
$$;

create constraint trigger transactions_statement_account
    after insert or update of statement_id, account_id on public.transactions
    deferrable initially deferred
    for each row execute function public.check_statement_account();

create constraint trigger transfers_statement_account
    after insert or update of statement_id, to_account_id on public.transfers
    deferrable initially deferred
    for each row execute function public.check_statement_account();

alter table public.credit_statements enable row level security;

create policy credit_statements_select_own on public.credit_statements
    for select using (user_id = (select public.current_user_id()));

create policy credit_statements_insert_own on public.credit_statements
    for insert with check (user_id = (select public.current_user_id()));

create policy credit_statements_update_own on public.credit_statements
    for update using (user_id = (select public.current_user_id()))
    with check (user_id = (select public.current_user_id()));

-- Only purging the card removes a statement for good.
create policy credit_statements_delete_own on public.credit_statements
    for delete using (user_id = (select public.current_user_id()));

-- Table privileges declared here rather than inherited (decision 19).
revoke all on table public.credit_statements from anon, authenticated;
grant select, insert, update, delete on table public.credit_statements to authenticated;

-- As in 0015_conflicts.sql, with the statements of a purged card.
create or replace function public.sync_follow_purges(tbl text, rec jsonb)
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
       or (tbl = 'credit_statements' and public.sync_is_purged('accounts', rec ->> 'account_id'))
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
            -- The card's statements went with it (RF2).
            if (tbl = 'transactions' and col = 'account_id')
               or (tbl = 'transfers' and col = 'to_account_id') then
                rec := jsonb_set(rec, '{statement_id}', 'null'::jsonb);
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

-- As in 0015_conflicts.sql, with the statements among the plain rows, after
-- their cards, and purging a card leaving its transactions and the transfers
-- to it without statement too, rather than by the foreign key's SET NULL,
-- which would keep `updated_at` (see the purge of an account there).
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
        'users', 'accounts', 'credit_statements', 'transaction_types', 'budget_rules',
        'budgets', 'contacts', 'recurring_transactions', 'recurring_splits',
        'saving_schedules', 'scheduled_occurrences', 'transfers', 'transactions', 'debts'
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
            'accounts', 'credit_statements', 'transaction_types', 'budget_rules', 'budgets',
            'contacts', 'recurring_splits'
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
            set account_id = null, statement_id = null, updated_at = clock_timestamp()
            where account_id = target;
            update public.transfers
            set from_account_id = null, updated_at = clock_timestamp()
            where from_account_id = target;
            update public.transfers
            set to_account_id = null, statement_id = null, updated_at = clock_timestamp()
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
