-- RF13 · Purchases in installments, each cuota an occurrence billed in a
-- statement of its card, with the splits of each cuota, and how each card
-- frees the credit they hold.

-- How a card frees what its purchases in installments hold (decision 100):
-- bit by bit as each cuota is billed, all at the end, or never holding more
-- than what was billed. Only a card has it.
alter table public.accounts
    add column installment_release text
        check (installment_release in ('GRADUAL', 'AT_END', 'NONE'));

-- Every card frees bit by bit until told otherwise, as the user's banks do.
update public.accounts set installment_release = 'GRADUAL' where type = 'CREDIT_CARD';

alter table public.accounts
    add constraint accounts_installment_release_card check (
        (type = 'CREDIT_CARD') = (installment_release is not null)
    );

-- A device still running the previous version uploads accounts without the
-- field, which `push_changes` reads as null: a card keeps what it had, or
-- frees bit by bit, and anything else has none. As in 0017, the stored row is
-- looked up by id, since the upsert's insert runs first.
create function public.keep_installment_release()
    returns trigger
    language plpgsql
    set search_path = ''
as $$
begin
    if new.type <> 'CREDIT_CARD' then
        new.installment_release := null;
    elsif new.installment_release is null then
        select a.installment_release into new.installment_release
        from public.accounts a
        where a.id = new.id;
        new.installment_release := coalesce(new.installment_release, 'GRADUAL');
    end if;
    return new;
end;
$$;

create trigger accounts_keep_installment_release
    before insert or update on public.accounts
    for each row execute function public.keep_installment_release();

create table public.installment_purchases (
    id                 uuid primary key,
    user_id            uuid not null references public.users (id) on delete cascade,
    account_id         uuid not null,
    type_id            uuid not null,
    name               text not null check (length(btrim(name)) > 0),
    currency           text not null check (length(currency) = 3),
    -- What it takes from the card's credit, without interest.
    amount             numeric not null check (amount > 0),
    installments       integer not null check (installments between 1 and 99),
    -- The first cuotas, billed before it was registered (decision 102).
    prior_installments integer not null,
    -- The month the statement of the first cuota closes in (decision 98).
    first_month        text not null check (first_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
    purchase_date      date not null,
    -- Null while unknown, or when the cuotas differ (decision 99).
    cuota_amount       numeric check (cuota_amount > 0),
    created_at         timestamptz not null,
    updated_at         timestamptz not null,
    deleted_at         timestamptz,

    -- Target of the occurrences' and splits' composite keys.
    unique (id, user_id),

    constraint installment_purchases_prior check (
        prior_installments >= 0 and prior_installments < installments
    ),

    -- Composite so that the card and the type are of the same user: a
    -- foreign key check bypasses RLS. Without its card a purchase bills
    -- nowhere, so purging the card takes it (decision 106); a purged type
    -- hands it to the wildcard first, in `push_changes`.
    constraint installment_purchases_account_fkey
        foreign key (account_id, user_id)
        references public.accounts (id, user_id)
        on delete cascade,
    constraint installment_purchases_type_fkey
        foreign key (type_id, user_id)
        references public.transaction_types (id, user_id)
);

-- Finding a card's purchases, and the cascade when it is purged; a type's,
-- when it is purged or nested.
create index installment_purchases_account_id_idx on public.installment_purchases (account_id);
create index installment_purchases_type_id_idx on public.installment_purchases (type_id);

-- The pull, as for every synced table (0013_sync.sql).
alter table public.installment_purchases
    add column synced_at timestamptz not null default clock_timestamp();
create trigger installment_purchases_stamp_synced_at
    before insert or update on public.installment_purchases
    for each row execute function public.stamp_synced_at();
create index installment_purchases_user_id_synced_at_idx
    on public.installment_purchases (user_id, synced_at);

-- Only a credit card bills cuotas. Being an expense, and on a card in the
-- base currency with a closing day, cross more rows and are checked by the
-- client; an account the caller cannot see is left to RLS and the key.
create function public.check_installment_card()
    returns trigger
    language plpgsql
    set search_path = ''
as $$
begin
    if exists (
        select 1 from public.accounts a
        where a.id = new.account_id and a.type <> 'CREDIT_CARD'
    ) then
        raise exception 'only a credit card bills purchases in installments'
            using errcode = 'check_violation';
    end if;
    return new;
end;
$$;

create trigger installment_purchases_card
    before insert or update of account_id on public.installment_purchases
    for each row execute function public.check_installment_card();

-- A cuota is an occurrence of its purchase: exactly one parent among the
-- three, one per month of the purchase (decision 97), gone with it when it is
-- removed for good.
alter table public.scheduled_occurrences
    add column installment_purchase_id uuid,
    drop constraint scheduled_occurrences_one_parent,
    add constraint scheduled_occurrences_one_parent check (
        num_nonnulls(recurring_transaction_id, saving_schedule_id, installment_purchase_id) = 1
    ),
    add constraint scheduled_occurrences_installment_slot_key
        unique (installment_purchase_id, scheduled_date),
    add constraint scheduled_occurrences_installment_fkey
        foreign key (installment_purchase_id, user_id)
        references public.installment_purchases (id, user_id)
        on delete cascade;

create index scheduled_occurrences_installment_purchase_id_idx
    on public.scheduled_occurrences (installment_purchase_id);

-- A split is of a recurrence or of a purchase, exactly one (decision 101),
-- once per person, and goes with its parent.
alter table public.recurring_splits
    alter column recurring_transaction_id drop not null,
    add column installment_purchase_id uuid,
    add constraint recurring_splits_one_parent check (
        num_nonnulls(recurring_transaction_id, installment_purchase_id) = 1
    ),
    add constraint recurring_splits_installment_person_key
        unique (installment_purchase_id, contact_id),
    add constraint recurring_splits_installment_fkey
        foreign key (installment_purchase_id, user_id)
        references public.installment_purchases (id, user_id)
        on delete cascade;

create index recurring_splits_installment_purchase_id_idx
    on public.recurring_splits (installment_purchase_id);

alter table public.installment_purchases enable row level security;

create policy installment_purchases_select_own on public.installment_purchases
    for select using (user_id = (select public.current_user_id()));

create policy installment_purchases_insert_own on public.installment_purchases
    for insert with check (user_id = (select public.current_user_id()));

create policy installment_purchases_update_own on public.installment_purchases
    for update using (user_id = (select public.current_user_id()))
    with check (user_id = (select public.current_user_id()));

-- Only purging its card removes a purchase for good.
create policy installment_purchases_delete_own on public.installment_purchases
    for delete using (user_id = (select public.current_user_id()));

-- Table privileges declared here rather than inherited (decision 19).
revoke all on table public.installment_purchases from anon, authenticated;
grant select, insert, update, delete on table public.installment_purchases to authenticated;

-- As in 0012_currencies.sql, with the purchases in installments on a card,
-- whose amounts are in its currency.
create or replace function public.check_account_currency()
    returns trigger
    language plpgsql
    set search_path = ''
as $$
begin
    if new.currency is not distinct from old.currency then
        return new;
    end if;

    if exists (
        select 1 from public.transactions t
        where t.account_id = old.id and t.deleted_at is null
    ) or exists (
        select 1 from public.recurring_transactions r
        where r.account_id = old.id and r.deleted_at is null
    ) or exists (
        select 1 from public.saving_schedules s
        where s.account_id = old.id and s.deleted_at is null
    ) or exists (
        select 1 from public.installment_purchases p
        where p.account_id = old.id and p.deleted_at is null
    ) then
        raise exception 'account % already has amounts in %', old.id, old.currency
            using errcode = 'check_violation';
    end if;

    return new;
end;
$$;

-- As in 0015_conflicts.sql, with the cuotas of a purchase in installments,
-- paid by the transaction that confirmed them, like a recurrence's.
create or replace function public.sync_derive_occurrence(occurrence_id uuid)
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

    -- What pays it, if anything: a transaction, unless it is a saving's.
    if occurrence.saving_schedule_id is null then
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
    elsif occurrence.installment_purchase_id is not null then
        select p.deleted_at is not null into parent_gone
        from public.installment_purchases p
        where p.id = occurrence.installment_purchase_id;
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

-- As in 0016_credit_statements.sql, with the purchases of a purged card gone,
-- their cuotas and splits with them, and a purged type's purchases at the
-- wildcard of its kind.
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
       or (tbl = 'installment_purchases'
           and public.sync_is_purged('accounts', rec ->> 'account_id'))
       -- A cuota or a split of a purchase its card took along (decision 106).
       -- The purchase goes up before them, so missing it can only mean that.
       or (tbl in ('scheduled_occurrences', 'recurring_splits')
           and rec ->> 'installment_purchase_id' is not null
           and not exists (
               select 1 from public.installment_purchases p
               where p.id = (rec ->> 'installment_purchase_id')::uuid
           ))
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
    if tbl in ('transaction_items', 'recurring_transactions', 'installment_purchases', 'debts')
    then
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

-- As in 0016_credit_statements.sql, with the purchases among the plain rows,
-- before their cuotas and splits; a cuota's slot unique per purchase; a
-- purged type's purchases at the wildcard; and the purchases and cuotas a
-- purged card takes along among what a device removes for good.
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
        'budgets', 'contacts', 'recurring_transactions', 'installment_purchases',
        'recurring_splits', 'saving_schedules', 'scheduled_occurrences', 'transfers',
        'transactions', 'debts'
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
                       or o.saving_schedule_id = (rec ->> 'saving_schedule_id')::uuid
                       or o.installment_purchase_id
                          = (rec ->> 'installment_purchase_id')::uuid)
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
            'contacts', 'recurring_splits', 'installment_purchases', 'scheduled_occurrences'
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
                update public.installment_purchases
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
