-- RF2 · Weekly set-asides for a card (decision 126). A card names the debit
-- account where the user sets aside what it spends, and a transfer into it
-- may say which card it sets money aside for and the days it covers. The
-- weeks and their figures are derived, never stored.

-- The account a card sets money aside in. Composite, like the paying
-- account, so it can only be one of the same user. Deferred, so a card and
-- the account it names may go up in one batch in any order: the paying
-- account is ordered by the client, and a second key of a table onto itself
-- would need the same. Whether it is a debit account in the card's currency
-- is checked by the client, as for the paying account: it cuts across rows.
alter table public.accounts
    add column set_aside_account_id uuid,
    add constraint accounts_not_set_aside_in_itself check (set_aside_account_id <> id),
    add constraint accounts_set_aside_only_on_cards check (
        type = 'CREDIT_CARD' or set_aside_account_id is null
    ),
    add constraint accounts_set_aside_account_fkey
        foreign key (set_aside_account_id, user_id)
        references public.accounts (id, user_id)
        on delete set null (set_aside_account_id)
        deferrable initially deferred;

-- Purging looks up the cards that set money aside in the account removed.
create index accounts_set_aside_account_id_idx on public.accounts (set_aside_account_id);

-- The card a transfer sets money aside for, and the days of its spending it
-- covers, both included. A card goes with its days; purging the card leaves
-- the three null, which `push_changes` does before the key would.
alter table public.transfers
    add column set_aside_card_id uuid,
    add column set_aside_from date,
    add column set_aside_to date,
    add constraint transfers_set_aside_days check (
        set_aside_card_id is null
        or (set_aside_from is not null and set_aside_to is not null
            and set_aside_from <= set_aside_to)
    ),
    add constraint transfers_set_aside_card_fkey
        foreign key (set_aside_card_id, user_id)
        references public.accounts (id, user_id)
        on delete set null (set_aside_card_id);

-- Finding a card's set-asides, to let go of them when it is purged.
create index transfers_set_aside_card_id_idx on public.transfers (set_aside_card_id);

-- As in 0019_connections.sql, with the set-aside account of a card and the
-- card of a set-aside left without a purged account.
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
        when 'accounts' then array['payment_account_id', 'set_aside_account_id']
        when 'transactions' then array['account_id']
        when 'transfers' then array['from_account_id', 'to_account_id', 'set_aside_card_id']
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
            -- A set-aside for a purged card is a plain transfer (decision 126).
            if tbl = 'transfers' and col = 'set_aside_card_id' then
                rec := jsonb_set(rec, '{set_aside_from}', 'null'::jsonb);
                rec := jsonb_set(rec, '{set_aside_to}', 'null'::jsonb);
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

    -- People: a debt left without one asks for another before it is paid,
    -- and a notice keeps the name it was written with.
    if tbl in ('debts', 'notifications')
       and public.sync_is_purged('contacts', rec ->> 'contact_id') then
        rec := jsonb_set(rec, '{contact_id}', 'null'::jsonb);
    end if;

    return rec;
end;
$$;

-- As in 0019_connections.sql, with the cards setting money aside in a purged
-- account, and the set-asides for a purged card, left without it.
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
    -- Plain rows, in the order of their keys, with the units in between.
    foreach tbl in array public.sync_row_tables() loop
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
            update public.accounts
            set set_aside_account_id = null, updated_at = clock_timestamp()
            where set_aside_account_id = target;
            update public.transfers
            set set_aside_card_id = null, set_aside_from = null, set_aside_to = null,
                updated_at = clock_timestamp()
            where set_aside_card_id = target;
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
