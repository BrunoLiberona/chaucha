-- RF7, RF9, RF12b · What a connected user will owe of a recurrence or a
-- purchase in installments another one splits with them, month by month,
-- before each occurrence is paid (decision 119). The other side gets the
-- series and their part of each occurrence as rows of their own, which weigh
-- on their budget until the debt of each occurrence arrives.

-- A recurrence or a purchase in installments split with the user. Its name,
-- currency and existence are the creator's; the category it counts in, the
-- rate and the answer are the user's.
create table public.shared_series (
    id                uuid primary key default gen_random_uuid(),
    user_id           uuid not null references public.users (id) on delete cascade,
    -- The user's person for the creator.
    contact_id        uuid,
    -- The creator's recurrence or purchase, an id only.
    source_id         uuid not null,
    name              text not null,
    currency          text not null check (length(currency) = 3),
    type_id           uuid not null,
    exchange_rate     numeric not null default 1 check (exchange_rate > 0),
    approval_status   text not null check (approval_status in ('PENDING', 'ACCEPTED', 'REJECTED')),
    decision_at       timestamptz,
    -- The user said a recurrence of their own that looks like it is not it.
    overlap_dismissed boolean not null default false,
    created_at        timestamptz not null default clock_timestamp(),
    updated_at        timestamptz not null default clock_timestamp(),
    deleted_at        timestamptz,
    synced_at         timestamptz not null default clock_timestamp(),

    unique (id, user_id),
    constraint shared_series_source_key unique (user_id, source_id),

    constraint shared_series_contact_fkey
        foreign key (contact_id, user_id)
        references public.contacts (id, user_id)
        on delete set null (contact_id),

    -- Purging the category moves the series to the wildcard first (below).
    constraint shared_series_type_fkey
        foreign key (type_id, user_id)
        references public.transaction_types (id, user_id)
        deferrable initially deferred
);

create index shared_series_type_id_idx on public.shared_series (type_id);
create index shared_series_source_id_idx on public.shared_series (source_id);
create index shared_series_contact_id_idx on public.shared_series (contact_id);
create index shared_series_user_id_synced_at_idx on public.shared_series (user_id, synced_at);

-- The user's part of one occurrence of a shared series, as the creator's
-- occurrence stands: its due date, the part, and whether it was paid, which
-- is when the debt arrives instead, or skipped.
create table public.shared_occurrences (
    id         uuid primary key default gen_random_uuid(),
    user_id    uuid not null references public.users (id) on delete cascade,
    series_id  uuid not null,
    -- The creator's occurrence, an id only.
    source_id  uuid not null,
    date       date not null,
    amount     numeric not null check (amount >= 0),
    status     text not null check (status in ('PENDING', 'PAID', 'SKIPPED')),
    created_at timestamptz not null default clock_timestamp(),
    updated_at timestamptz not null default clock_timestamp(),
    deleted_at timestamptz,
    synced_at  timestamptz not null default clock_timestamp(),

    constraint shared_occurrences_source_key unique (user_id, source_id),

    constraint shared_occurrences_series_fkey
        foreign key (series_id, user_id)
        references public.shared_series (id, user_id)
        on delete cascade
);

create index shared_occurrences_series_id_idx on public.shared_occurrences (series_id);
create index shared_occurrences_user_id_synced_at_idx
    on public.shared_occurrences (user_id, synced_at);

create trigger shared_series_stamp_synced_at
    before insert or update on public.shared_series
    for each row execute function public.stamp_synced_at();

create trigger shared_occurrences_stamp_synced_at
    before insert or update on public.shared_occurrences
    for each row execute function public.stamp_synced_at();

-- A series is the server's but for what the user decides of it: the
-- category, the rate, the answer and the overlap set aside. An upload is an
-- upsert, so one that exists is left to the update; one that does not was
-- never the server's.
create function public.guard_shared_series()
    returns trigger
    language plpgsql
    set search_path = ''
as $$
begin
    if current_user <> 'authenticated' then
        return new;
    end if;

    if tg_op = 'INSERT' then
        if exists (select 1 from public.shared_series s where s.id = new.id) then
            return new;
        end if;
        raise exception 'shared series are written by the server'
            using errcode = 'insufficient_privilege';
    end if;

    new.contact_id := old.contact_id;
    new.source_id := old.source_id;
    new.name := old.name;
    new.currency := old.currency;
    new.deleted_at := old.deleted_at;
    new.created_at := old.created_at;
    return new;
end;
$$;

create trigger shared_series_guard
    before insert or update on public.shared_series
    for each row execute function public.guard_shared_series();

alter table public.shared_series enable row level security;
alter table public.shared_occurrences enable row level security;

create policy shared_series_select_own on public.shared_series
    for select using (user_id = (select public.current_user_id()));

create policy shared_series_insert_own on public.shared_series
    for insert with check (user_id = (select public.current_user_id()));

create policy shared_series_update_own on public.shared_series
    for update using (user_id = (select public.current_user_id()))
    with check (user_id = (select public.current_user_id()));

create policy shared_occurrences_select_own on public.shared_occurrences
    for select using (user_id = (select public.current_user_id()));

revoke all on table public.shared_series from anon, authenticated;
grant select, insert, update on table public.shared_series to authenticated;

-- Only read: nothing of an occurrence is the user's.
revoke all on table public.shared_occurrences from anon, authenticated;
grant select on table public.shared_occurrences to authenticated;

-- Writes, for every connected user a recurrence or purchase is split with,
-- the series and their part of each of its occurrences (decision 119): only
-- over an accepted connection whose other side lets that person adjudicate
-- debts, and waiting for their answer under manual review. A part is that of
-- RF7, with the splits that ask for more than the occurrence scaled down
-- (decision 49). A series nobody shares any longer, or that was deleted, is
-- tombstoned with its occurrences.
create function public.sync_shared_series(source uuid)
    returns void
    language plpgsql
    security definer
    set search_path = ''
as $$
declare
    parent     record;
    recipient  record;
    series     uuid;
    wildcard   uuid;
begin
    select r.id, r.user_id, r.name, r.currency, r.deleted_at into parent
    from public.recurring_transactions r where r.id = source
    union all
    select p.id, p.user_id, p.name, p.currency, p.deleted_at
    from public.installment_purchases p where p.id = source;

    -- Who it is still shared with.
    for recipient in
        select theirs.user_id, theirs.id as contact_id, theirs.debt_permission,
               mine.id as my_contact_id
        from public.recurring_splits s
        join public.contacts mine on mine.id = s.contact_id and mine.status = 'ACCEPTED'
        join public.contacts theirs
            on theirs.user_id = mine.linked_user_id and theirs.linked_user_id = mine.user_id
           and theirs.status = 'ACCEPTED' and theirs.debt_permission <> 'NONE'
        where parent.id is not null and parent.deleted_at is null and s.deleted_at is null
          and (s.recurring_transaction_id = source or s.installment_purchase_id = source)
    loop
        select t.id into wildcard
        from public.transaction_types t
        where t.user_id = recipient.user_id and t.kind = 'EXPENSE' and t.is_system;
        continue when wildcard is null;

        insert into public.shared_series (user_id, contact_id, source_id, name, currency, type_id,
                                          approval_status, decision_at)
        values (recipient.user_id, recipient.contact_id, source, parent.name, parent.currency,
                wildcard,
                case when recipient.debt_permission = 'AUTOMATIC' then 'ACCEPTED' else 'PENDING' end,
                clock_timestamp())
        on conflict (user_id, source_id) do update
        set contact_id = excluded.contact_id, name = excluded.name, currency = excluded.currency,
            deleted_at = null
        returning id into series;

        -- Their part of each occurrence, as it stands.
        insert into public.shared_occurrences (user_id, series_id, source_id, date, amount, status,
                                               deleted_at)
        select recipient.user_id, series, o.id, o.date,
               coalesce(case when part.total > o.amount then part.asked * o.amount / part.total
                             else part.asked end, 0),
               o.status,
               o.deleted_at
        from public.scheduled_occurrences o
        cross join lateral (
            select
                sum(case when s.mode = 'FIXED' then s.value else o.amount * s.value / 100 end)
                    filter (where s.contact_id = recipient.my_contact_id) as asked,
                sum(case when s.mode = 'FIXED' then s.value else o.amount * s.value / 100 end)
                    as total
            from public.recurring_splits s
            where s.deleted_at is null
              and (s.recurring_transaction_id = source or s.installment_purchase_id = source)
        ) part
        where o.recurring_transaction_id = source or o.installment_purchase_id = source
        on conflict (user_id, source_id) do update
        set series_id = excluded.series_id, date = excluded.date, amount = excluded.amount,
            status = excluded.status, deleted_at = excluded.deleted_at;
    end loop;

    -- Who it is no longer shared with.
    update public.shared_occurrences o
    set deleted_at = clock_timestamp()
    from public.shared_series s
    where o.series_id = s.id and s.source_id = source and o.deleted_at is null
      and (s.deleted_at is not null or not public.series_still_shared(s.id));
    update public.shared_series s
    set deleted_at = clock_timestamp()
    where s.source_id = source and s.deleted_at is null and not public.series_still_shared(s.id);
end;
$$;

-- Whether a series is still shared with its user: its parent is alive and
-- split with their person over an accepted connection they let adjudicate.
create function public.series_still_shared(series uuid)
    returns boolean
    language sql
    stable
    security definer
    set search_path = ''
as $$
    select exists (
        select 1
        from public.shared_series ss
        join public.contacts theirs
            on theirs.id = ss.contact_id and theirs.status = 'ACCEPTED'
           and theirs.debt_permission <> 'NONE'
        join public.contacts mine
            on mine.user_id = theirs.linked_user_id and mine.linked_user_id = theirs.user_id
           and mine.status = 'ACCEPTED'
        join public.recurring_splits s on s.contact_id = mine.id and s.deleted_at is null
            and (s.recurring_transaction_id = ss.source_id or s.installment_purchase_id = ss.source_id)
        left join public.recurring_transactions r on r.id = ss.source_id
        left join public.installment_purchases p on p.id = ss.source_id
        where ss.id = series and coalesce(r.deleted_at, p.deleted_at) is null
          and (r.id is not null or p.id is not null)
    )
$$;

revoke all on function public.sync_shared_series(uuid) from public, anon, authenticated;
revoke all on function public.series_still_shared(uuid) from public, anon, authenticated;

-- A recurrence, a purchase, a split or an occurrence changed: the series it
-- belongs to follows. Checked at commit, when a recurrence and its splits and
-- occurrences were written together.
create function public.share_series_changes()
    returns trigger
    language plpgsql
    security definer
    set search_path = ''
as $$
declare
    row_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
    row_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
    source  uuid;
begin
    foreach source in array array[
        (row_new ->> 'recurring_transaction_id')::uuid,
        (row_new ->> 'installment_purchase_id')::uuid,
        (row_old ->> 'recurring_transaction_id')::uuid,
        (row_old ->> 'installment_purchase_id')::uuid,
        case when tg_table_name in ('recurring_transactions', 'installment_purchases')
            then coalesce((row_new ->> 'id')::uuid, (row_old ->> 'id')::uuid) end
    ] loop
        if source is not null then
            perform public.sync_shared_series(source);
        end if;
    end loop;
    return null;
end;
$$;

revoke all on function public.share_series_changes() from public, anon, authenticated;

create constraint trigger recurring_transactions_share_series
    after insert or update or delete on public.recurring_transactions
    deferrable initially deferred
    for each row execute function public.share_series_changes();

create constraint trigger installment_purchases_share_series
    after insert or update or delete on public.installment_purchases
    deferrable initially deferred
    for each row execute function public.share_series_changes();

create constraint trigger recurring_splits_share_series
    after insert or update or delete on public.recurring_splits
    deferrable initially deferred
    for each row execute function public.share_series_changes();

create constraint trigger scheduled_occurrences_share_series
    after insert or update or delete on public.scheduled_occurrences
    deferrable initially deferred
    for each row execute function public.share_series_changes();

-- Purging a category moves the series in it to the wildcard of its kind,
-- as everything else in it (decision 13).
create function public.retype_shared_series()
    returns trigger
    language plpgsql
    security definer
    set search_path = ''
as $$
begin
    update public.shared_series s
    set type_id = (
        select t.id from public.transaction_types t
        where t.user_id = old.user_id and t.kind = old.kind and t.is_system
    ), updated_at = clock_timestamp()
    where s.type_id = old.id and old.kind = 'EXPENSE' and not old.is_system;
    return old;
end;
$$;

revoke all on function public.retype_shared_series() from public, anon, authenticated;

create trigger transaction_types_retype_shared_series
    before delete on public.transaction_types
    for each row execute function public.retype_shared_series();

-- As in 0019_connections.sql, and once connected, what each side already
-- split with the other is projected to them.
create or replace function public.accept_invite(token text, contact jsonb)
    returns void
    language plpgsql
    security definer
    set search_path = ''
as $$
declare
    invite public.connection_invites := public.answerable_invite(token);
    person public.contacts := public.connection_contact(contact);
    source uuid;
begin
    if exists (
        select 1 from public.contacts c
        where c.user_id = invite.user_id and c.linked_user_id = person.user_id
    ) then
        raise exception 'invite_connected' using errcode = 'check_violation';
    end if;

    update public.contacts
    set linked_user_id = invite.user_id, status = 'ACCEPTED'
    where id = person.id;
    update public.contacts
    set linked_user_id = person.user_id, status = 'ACCEPTED'
    where id = invite.contact_id;

    update public.connection_invites
    set status = 'ACCEPTED', answered_by = person.user_id
    where id = invite.id;

    perform public.notify(invite.user_id, 'CONNECTION_ACCEPTED', invite.contact_id);

    for source in
        select distinct coalesce(s.recurring_transaction_id, s.installment_purchase_id)
        from public.recurring_splits s
        where s.contact_id in (person.id, invite.contact_id) and s.deleted_at is null
    loop
        perform public.sync_shared_series(source);
    end loop;
end;
$$;

-- As in 0020_shared_debts.sql, and the series between the two stop being
-- shared too.
create or replace function public.break_connection(sender uuid, recipient uuid)
    returns void
    language plpgsql
    security definer
    set search_path = ''
as $$
declare
    told uuid;
begin
    select c.id into told
    from public.contacts c
    where c.user_id = recipient and c.linked_user_id = sender;

    update public.debts d
    set shared_id = null,
        created_by_user_id = d.user_id,
        approval_status = case
            when d.user_id = d.created_by_user_id and d.approval_status = 'PENDING' then 'AUTO'
            else d.approval_status
        end,
        decision_at = clock_timestamp()
    where d.shared_id is not null
      and d.user_id in (sender, recipient)
      and exists (
          select 1 from public.debts other
          where other.user_id in (sender, recipient)
            and other.user_id <> d.user_id
            and (other.shared_id = d.id or d.shared_id = other.id
                 or (other.shared_id = d.shared_id and other.id <> d.id))
      );

    update public.shared_occurrences o
    set deleted_at = clock_timestamp()
    from public.shared_series s
    join public.contacts c on c.id = s.contact_id
    where o.series_id = s.id and o.deleted_at is null
      and ((c.user_id = sender and c.linked_user_id = recipient)
           or (c.user_id = recipient and c.linked_user_id = sender));
    update public.shared_series s
    set deleted_at = clock_timestamp()
    from public.contacts c
    where c.id = s.contact_id and s.deleted_at is null
      and ((c.user_id = sender and c.linked_user_id = recipient)
           or (c.user_id = recipient and c.linked_user_id = sender));

    update public.contacts c
    set linked_user_id = null, status = 'NONE'
    where (c.user_id = sender and c.linked_user_id = recipient)
       or (c.user_id = recipient and c.linked_user_id = sender);

    if told is not null then
        perform public.notify(recipient, 'CONNECTION_BROKEN', told);
    end if;
end;
$$;

-- As in 0020_shared_debts.sql, and the debt of an occurrence of a series the
-- other side accepted arrives accepted, in the category they chose for it,
-- as long as it does not ask for more than what was projected (decision 119).
create or replace function public.mirror_debt(debt_id uuid)
    returns boolean
    language plpgsql
    security definer
    set search_path = ''
as $$
declare
    debt       public.debts;
    theirs     public.contacts;
    wildcard   uuid;
    mine_base  text;
    their_base text;
    rate       numeric;
    approval   text;
    series     uuid;
    series_type uuid;
    accepted   boolean;
    series_rate numeric;
    projected  numeric;
begin
    select * into debt from public.debts d where d.id = mirror_debt.debt_id;
    if debt.id is null or debt.shared_id is not null or debt.contact_id is null then
        return false;
    end if;

    select c.* into theirs
    from public.contacts mine
    join public.contacts c on c.user_id = mine.linked_user_id and c.linked_user_id = mine.user_id
    where mine.id = debt.contact_id and mine.status = 'ACCEPTED' and c.status = 'ACCEPTED';
    if theirs.id is null or theirs.debt_permission = 'NONE' then
        return false;
    end if;

    select t.id into wildcard
    from public.transaction_types t
    where t.user_id = theirs.user_id and t.kind = 'EXPENSE' and t.is_system;
    select u.base_currency into mine_base from public.users u where u.id = debt.user_id;
    select u.base_currency into their_base from public.users u where u.id = theirs.user_id;
    if wildcard is null then
        return false;
    end if;

    rate := case
        when debt.currency = their_base then 1
        when mine_base = their_base then debt.exchange_rate
        else 1
    end;
    approval := case
        when theirs.debt_permission = 'AUTOMATIC'
             and (debt.currency = their_base or mine_base = their_base) then 'ACCEPTED'
        else 'PENDING'
    end;

    -- Born from paying an occurrence of a series shared with them.
    select ss.id, ss.type_id, ss.approval_status = 'ACCEPTED', ss.exchange_rate, so.amount
    into series, series_type, accepted, series_rate, projected
    from public.transaction_items i
    join public.transactions t on t.id = i.transaction_id
    join public.scheduled_occurrences o on o.id = t.scheduled_occurrence_id
    join public.shared_series ss
        on ss.user_id = theirs.user_id
       and ss.source_id = coalesce(o.recurring_transaction_id, o.installment_purchase_id)
       and ss.deleted_at is null
    join public.shared_occurrences so on so.series_id = ss.id and so.source_id = o.id
    where i.id = debt.origin_id;
    if series is not null then
        wildcard := series_type;
        if accepted and debt.amount <= projected + 0.000001 then
            approval := 'ACCEPTED';
            rate := case when debt.currency = their_base then 1 else series_rate end;
        end if;
    end if;

    insert into public.debts (
        id, user_id, created_by_user_id, contact_id, shared_id, direction, type_id, name,
        currency, amount, exchange_rate, status, approval_status, due_date,
        created_at, updated_at, terms_at
    )
    values (
        gen_random_uuid(), theirs.user_id, debt.user_id, theirs.id, debt.id,
        case when debt.direction = 'PAYABLE' then 'RECEIVABLE' else 'PAYABLE' end,
        wildcard, debt.name, debt.currency, debt.amount, rate,
        case when debt.status = 'CANCELLED' then 'CANCELLED' else 'OPEN' end,
        approval, debt.due_date, debt.created_at, clock_timestamp(), debt.updated_at
    );

    -- The answer is stamped, so the creator's devices take it from the cloud.
    update public.debts d
    set shared_id = debt.id, approval_status = approval, terms_at = debt.updated_at,
        decision_at = clock_timestamp()
    where d.id = debt.id;
    return true;
end;
$$;

-- The tables `push_changes` writes plain rows of, as in 0021, with the
-- series a device answers.
create or replace function public.sync_row_tables()
    returns text[]
    language sql
    immutable
    set search_path = ''
as $$
    select array[
        'users', 'accounts', 'credit_statements', 'transaction_types', 'budget_rules',
        'budgets', 'contacts', 'recurring_transactions', 'installment_purchases',
        'recurring_splits', 'saving_schedules', 'scheduled_occurrences', 'transfers',
        'transactions', 'debts', 'notifications', 'debt_payment_notices', 'shared_series'
    ]
$$;
