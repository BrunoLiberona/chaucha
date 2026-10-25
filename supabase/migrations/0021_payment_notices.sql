-- RF9, RF12b · Payments of a shared debt: a payment one side registers
-- reaches the other as a notice that counts in what was paid on both sides,
-- which that side may record in an account of theirs without counting it
-- twice (decision 118).

create table public.debt_payment_notices (
    id             uuid primary key default gen_random_uuid(),
    -- Who is told, and their own row of the shared debt.
    user_id        uuid not null references public.users (id) on delete cascade,
    debt_id        uuid not null,
    -- The other side's payment, an id only: nothing else of theirs is read.
    source_id      uuid not null,
    -- What it paid, in the debt's currency, and when.
    amount         numeric not null check (amount > 0),
    paid_at        timestamptz not null,
    -- The transaction of the user's own that records it in an account, which
    -- never counts by itself.
    transaction_id uuid,
    created_at     timestamptz not null default clock_timestamp(),
    updated_at     timestamptz not null default clock_timestamp(),
    -- The other side deleted the payment.
    deleted_at     timestamptz,
    synced_at      timestamptz not null default clock_timestamp(),

    constraint debt_payment_notices_source_key unique (user_id, source_id),

    constraint debt_payment_notices_debt_fkey
        foreign key (debt_id, user_id)
        references public.debts (id, user_id)
        on delete cascade,

    constraint debt_payment_notices_transaction_fkey
        foreign key (transaction_id, user_id)
        references public.transactions (id, user_id)
        on delete set null (transaction_id)
        deferrable initially deferred
);

create index debt_payment_notices_debt_id_idx on public.debt_payment_notices (debt_id);
create index debt_payment_notices_transaction_id_idx
    on public.debt_payment_notices (transaction_id);
create index debt_payment_notices_user_id_synced_at_idx
    on public.debt_payment_notices (user_id, synced_at);

create trigger debt_payment_notices_stamp_synced_at
    before insert or update on public.debt_payment_notices
    for each row execute function public.stamp_synced_at();

-- A notice is the server's but for the transaction that records it, which
-- is the user's (decision 118). An upload is an upsert, so a notice that
-- exists is left to the update; one that does not was never the server's.
create function public.guard_payment_notice()
    returns trigger
    language plpgsql
    set search_path = ''
as $$
begin
    if current_user <> 'authenticated' then
        return new;
    end if;

    if tg_op = 'INSERT' then
        if exists (select 1 from public.debt_payment_notices n where n.id = new.id) then
            return new;
        end if;
        raise exception 'payment notices are written by the server'
            using errcode = 'insufficient_privilege';
    end if;

    new.debt_id := old.debt_id;
    new.source_id := old.source_id;
    new.amount := old.amount;
    new.paid_at := old.paid_at;
    new.deleted_at := old.deleted_at;
    new.created_at := old.created_at;
    return new;
end;
$$;

create trigger debt_payment_notices_guard
    before insert or update on public.debt_payment_notices
    for each row execute function public.guard_payment_notice();

alter table public.debt_payment_notices enable row level security;

create policy debt_payment_notices_select_own on public.debt_payment_notices
    for select using (user_id = (select public.current_user_id()));

create policy debt_payment_notices_insert_own on public.debt_payment_notices
    for insert with check (user_id = (select public.current_user_id()));

create policy debt_payment_notices_update_own on public.debt_payment_notices
    for update using (user_id = (select public.current_user_id()))
    with check (user_id = (select public.current_user_id()));

revoke all on table public.debt_payment_notices from anon, authenticated;
grant select, insert, update on table public.debt_payment_notices to authenticated;

-- What was paid of a debt: as in 0010_debts.sql, the live transactions that
-- pay it, now without those that record a notice, plus the live notices of
-- what the other side paid (decision 118). A payment counts once on each
-- side, whoever registered it.
create or replace function public.derive_debt_paid()
    returns trigger
    language plpgsql
    set search_path = ''
as $$
declare
    paid numeric;
begin
    select coalesce(sum(i.amount), 0) * (case when new.direction = 'PAYABLE' then -1 else 1 end)
    into paid
    from public.transactions t
    join public.transaction_items i on i.transaction_id = t.id
    where t.paid_debt_id = new.id
      and t.deleted_at is null
      and i.deleted_at is null
      and not exists (
          select 1 from public.debt_payment_notices n where n.transaction_id = t.id
      );

    paid := paid + coalesce((
        select sum(n.amount)
        from public.debt_payment_notices n
        where n.debt_id = new.id and n.deleted_at is null
    ), 0);

    new.paid_amount := paid;
    if new.status <> 'CANCELLED' then
        new.status := case
            when paid >= new.amount then 'PAID'
            when paid > 0 then 'PARTIALLY_PAID'
            else 'OPEN'
        end;
    end if;
    return new;
end;
$$;

-- Writes on the other side of a shared debt the notice of one payment of
-- it, as the payment stands: what it paid and when, or a tombstone once it
-- no longer pays the debt. A transaction recording a notice is no payment of
-- its own, and is not told back.
create function public.sync_payment_notice(tx uuid, debt uuid)
    returns void
    language plpgsql
    security definer
    set search_path = ''
as $$
declare
    mine   public.debts;
    theirs public.debts;
    paid   numeric;
    stamp  timestamptz;
begin
    select * into mine from public.debts d where d.id = debt;
    if mine.id is null or mine.shared_id is null
       or exists (select 1 from public.debt_payment_notices n where n.transaction_id = tx) then
        return;
    end if;

    select * into theirs from public.debts d
    where d.shared_id = mine.shared_id and d.user_id <> mine.user_id;
    if theirs.id is null then
        return;
    end if;

    select coalesce(sum(i.amount), 0) * (case when mine.direction = 'PAYABLE' then -1 else 1 end),
           max(t.timestamp)
    into paid, stamp
    from public.transactions t
    join public.transaction_items i on i.transaction_id = t.id
    where t.id = tx and t.paid_debt_id = debt and t.deleted_at is null and i.deleted_at is null;

    if paid > 0 then
        insert into public.debt_payment_notices (user_id, debt_id, source_id, amount, paid_at)
        values (theirs.user_id, theirs.id, tx, paid, stamp)
        on conflict (user_id, source_id) do update
        set debt_id = excluded.debt_id, amount = excluded.amount, paid_at = excluded.paid_at,
            deleted_at = null;
    else
        update public.debt_payment_notices n
        set deleted_at = clock_timestamp()
        where n.user_id = theirs.user_id and n.source_id = tx and n.deleted_at is null;
    end if;
end;
$$;

revoke all on function public.sync_payment_notice(uuid, uuid) from public, anon, authenticated;

-- A payment, or an item of one, changed: its notice on the other side follows.
-- Checked at commit, when a transaction and its items were written together,
-- and with the notice it records, if any.
create function public.share_payment()
    returns trigger
    language plpgsql
    security definer
    set search_path = ''
as $$
declare
    tx    uuid;
    debts uuid[];
begin
    if tg_table_name = 'transactions' then
        tx := coalesce(new.id, old.id);
        debts := array[
            case when tg_op <> 'INSERT' then old.paid_debt_id end,
            case when tg_op <> 'DELETE' then new.paid_debt_id end
        ];
    else
        tx := coalesce(new.transaction_id, old.transaction_id);
        select array_agg(t.paid_debt_id) into debts from public.transactions t where t.id = tx;
    end if;

    for i in 1 .. coalesce(array_length(debts, 1), 0) loop
        if debts[i] is not null then
            perform public.sync_payment_notice(tx, debts[i]);
        end if;
    end loop;
    return null;
end;
$$;

revoke all on function public.share_payment() from public, anon, authenticated;

create constraint trigger transactions_share_payment
    after insert or update or delete on public.transactions
    deferrable initially deferred
    for each row execute function public.share_payment();

create constraint trigger transaction_items_share_payment
    after insert or update or delete on public.transaction_items
    deferrable initially deferred
    for each row execute function public.share_payment();

-- A notice that changed changes what was paid of its debt.
create function public.refresh_paid_by_notice()
    returns trigger
    language plpgsql
    security definer
    set search_path = ''
as $$
begin
    update public.debts d set paid_amount = d.paid_amount
    where d.id in (new.debt_id, old.debt_id);
    return null;
end;
$$;

revoke all on function public.refresh_paid_by_notice() from public, anon, authenticated;

create trigger debt_payment_notices_refresh_paid
    after insert or update on public.debt_payment_notices
    for each row execute function public.refresh_paid_by_notice();

-- As in 0020_shared_debts.sql, and a debt shared on request brings along
-- the payments it already had, as notices on the other side.
create or replace function public.share_debt(debt_id uuid)
    returns void
    language plpgsql
    security definer
    set search_path = ''
as $$
declare
    me   uuid := public.current_user_id();
    debt public.debts;
    tx   uuid;
begin
    select * into debt from public.debts d
    where d.id = share_debt.debt_id and d.user_id = me;

    if debt.id is null or debt.created_by_user_id <> me or debt.shared_id is not null
       or debt.deleted_at is not null or debt.status not in ('OPEN', 'PARTIALLY_PAID') then
        raise exception 'debt_unavailable' using errcode = 'check_violation';
    end if;
    if not public.mirror_debt(debt.id) then
        raise exception 'debt_not_shared' using errcode = 'check_violation';
    end if;

    for tx in
        select t.id from public.transactions t
        where t.paid_debt_id = debt.id and t.deleted_at is null
    loop
        perform public.sync_payment_notice(tx, debt.id);
    end loop;
end;
$$;

-- The tables `push_changes` writes plain rows of, as in 0019_connections.sql,
-- with the notices after the debts they belong to.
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
        'transactions', 'debts', 'notifications', 'debt_payment_notices'
    ]
$$;
