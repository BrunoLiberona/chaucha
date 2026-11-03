-- RF9, RF12b · The day each debt arose, stored (decision 141). It was derived
-- from the transaction an adjudicated debt was born from, which the other
-- side of a shared debt cannot read: its mirror fell on the day the debt was
-- registered instead. Now it is a column, one more of the creator's terms,
-- which the mirror copies and follows like the rest.

alter table public.debts add column date date;

-- The checks deferred to commit run at each statement here, so the column
-- can be made required once filled: the rows already satisfy them.
set constraints all immediate;

-- Every debt so far: the day of its transaction for an adjudicated one, and
-- the day it was registered for any other, where its owner lives. A mirror
-- then takes its creator's.
update public.debts d
set date = coalesce(
    (select (t.timestamp at time zone u.timezone)::date
     from public.transaction_items i
     join public.transactions t on t.id = i.transaction_id
     where i.id = d.origin_id),
    (d.created_at at time zone u.timezone)::date
)
from public.users u
where u.id = d.user_id;

update public.debts m
set date = c.date
from public.debts c
where m.shared_id = c.id and m.user_id <> c.user_id;

alter table public.debts alter column date set not null;

-- A device still running the previous version uploads debts without the
-- field, which `push_changes` reads as null and the column does not take:
-- the debt keeps the date it had, or a new one gets it as above. As in 0024,
-- the stored row is looked up by id, since the upsert's insert runs first.
-- Named to run before `debts_check_shared`, which compares the terms.
create function public.fill_debt_date()
    returns trigger
    language plpgsql
    set search_path = ''
as $$
begin
    if new.date is not null then
        return new;
    end if;

    select d.date into new.date from public.debts d where d.id = new.id;
    if new.date is null then
        select (t.timestamp at time zone u.timezone)::date into new.date
        from public.transaction_items i
        join public.transactions t on t.id = i.transaction_id
        join public.users u on u.id = t.user_id
        where i.id = new.origin_id;
    end if;
    if new.date is null then
        select (coalesce(new.created_at, clock_timestamp()) at time zone u.timezone)::date
        into new.date
        from public.users u
        where u.id = new.user_id;
    end if;
    return new;
end;
$$;

create trigger debts_check_date
    before insert or update on public.debts
    for each row execute function public.fill_debt_date();

-- As in 0020_shared_debts.sql, with the date among the creator's terms.
create or replace function public.guard_shared_debt()
    returns trigger
    language plpgsql
    set search_path = ''
as $$
begin
    if current_user <> 'authenticated' then
        return new;
    end if;

    -- An upload is an upsert: the insert's row is what the update gets, so
    -- a row that already exists is left to the update below.
    if tg_op = 'INSERT' then
        if exists (select 1 from public.debts d where d.id = new.id) then
            return new;
        end if;
        new.shared_id := null;
        new.created_by_user_id := new.user_id;
        new.approval_status := 'AUTO';
        new.terms_at := null;
        new.decision_at := null;
        return new;
    end if;

    new.shared_id := old.shared_id;
    new.created_by_user_id := old.created_by_user_id;
    if old.shared_id is null then
        return new;
    end if;

    if old.user_id = old.created_by_user_id then
        new.approval_status := old.approval_status;
        new.decision_at := old.decision_at;
        new.terms_at := case
            when (new.name, new.amount, new.currency, new.date, new.due_date, new.direction,
                  new.deleted_at, new.status = 'CANCELLED')
                 is distinct from
                 (old.name, old.amount, old.currency, old.date, old.due_date, old.direction,
                  old.deleted_at, old.status = 'CANCELLED')
                then new.updated_at
            else old.terms_at
        end;
    else
        new.name := old.name;
        new.amount := old.amount;
        new.currency := old.currency;
        new.date := old.date;
        new.due_date := old.due_date;
        new.direction := old.direction;
        new.deleted_at := old.deleted_at;
        new.terms_at := old.terms_at;
        new.origin_id := old.origin_id;
        new.status := case when old.status = 'CANCELLED' then 'CANCELLED' else 'OPEN' end;
        if new.approval_status is distinct from old.approval_status
           and (new.decision_at is null
                or new.decision_at <= coalesce(old.terms_at, '-infinity'::timestamptz)) then
            new.approval_status := old.approval_status;
            new.decision_at := old.decision_at;
        end if;
    end if;
    return new;
end;
$$;

-- As in 0022_shared_series.sql, and the mirror is born on its creator's date.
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
        currency, amount, exchange_rate, status, approval_status, date, due_date,
        created_at, updated_at, terms_at
    )
    values (
        gen_random_uuid(), theirs.user_id, debt.user_id, theirs.id, debt.id,
        case when debt.direction = 'PAYABLE' then 'RECEIVABLE' else 'PAYABLE' end,
        wildcard, debt.name, debt.currency, debt.amount, rate,
        case when debt.status = 'CANCELLED' then 'CANCELLED' else 'OPEN' end,
        approval, debt.date, debt.due_date, debt.created_at, clock_timestamp(), debt.updated_at
    );

    -- The answer is stamped, so the creator's devices take it from the cloud.
    update public.debts d
    set shared_id = debt.id, approval_status = approval, terms_at = debt.updated_at,
        decision_at = clock_timestamp()
    where d.id = debt.id;
    return true;
end;
$$;

-- As in 0020_shared_debts.sql, and a new date reaches the mirror.
create or replace function public.share_debt_changes()
    returns trigger
    language plpgsql
    security definer
    set search_path = ''
as $$
declare
    mirror     public.debts;
    permission text;
    their_base text;
    repend     boolean;
begin
    if pg_trigger_depth() > 1 then
        return null;
    end if;

    -- The other side answered.
    if new.user_id <> new.created_by_user_id then
        if tg_op = 'UPDATE'
           and (new.approval_status, new.decision_at)
               is distinct from (old.approval_status, old.decision_at) then
            update public.debts d
            set approval_status = new.approval_status, decision_at = new.decision_at
            where d.id = new.shared_id;
            if new.approval_status = 'REJECTED' then
                perform public.notify_debt(new.created_by_user_id, 'DEBT_REJECTED', new.shared_id);
            end if;
        end if;
        return null;
    end if;

    -- A new debt of the creator's.
    if new.shared_id is null then
        if tg_op = 'INSERT' and new.deleted_at is null and new.status <> 'CANCELLED' then
            perform public.mirror_debt(new.id);
        end if;
        return null;
    end if;

    -- The creator changed the terms.
    if tg_op <> 'UPDATE' or new.terms_at is not distinct from old.terms_at then
        return null;
    end if;

    select d.* into mirror from public.debts d
    where d.shared_id = new.id and d.user_id <> new.user_id;
    if mirror.id is null then
        return null;
    end if;
    select c.debt_permission into permission from public.contacts c where c.id = mirror.contact_id;
    select u.base_currency into their_base from public.users u where u.id = mirror.user_id;

    repend := new.deleted_at is null and (
        (permission = 'MANUAL_REVIEW'
         and (new.amount > old.amount or new.direction <> old.direction))
        or (new.currency <> old.currency and new.currency <> their_base)
    );

    update public.debts d
    set name = new.name,
        amount = new.amount,
        currency = new.currency,
        exchange_rate = case when new.currency = their_base then 1 else d.exchange_rate end,
        date = new.date,
        due_date = new.due_date,
        direction = case when new.direction = 'PAYABLE' then 'RECEIVABLE' else 'PAYABLE' end,
        deleted_at = new.deleted_at,
        status = case when new.status = 'CANCELLED' then 'CANCELLED' else 'OPEN' end,
        terms_at = new.terms_at,
        approval_status = case when repend then 'PENDING' else d.approval_status end,
        decision_at = case when repend then new.terms_at else d.decision_at end
    where d.id = mirror.id;

    if repend then
        update public.debts d
        set approval_status = 'PENDING', decision_at = new.terms_at
        where d.id = new.id;
    end if;

    if new.deleted_at is not null and old.deleted_at is null then
        perform public.notify_debt(mirror.user_id, 'DEBT_DELETED', mirror.id);
    end if;
    return null;
end;
$$;
