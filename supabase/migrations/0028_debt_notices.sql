-- RF9, RF12b · What the other side of a shared debt does reaches the user as
-- a notice (decision 145): a debt that arrived accepted by itself, the answer
-- to one the user created, a change to its terms or its cancellation, and a
-- payment that settled it. What waits for the user, a debt to answer or a
-- payment to record, is still counted from the rows and not told apart
-- (decision 113); a payment the user chose not to record stops waiting.

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications
    add constraint notifications_kind_check check (kind in (
        'CONNECTION_ACCEPTED', 'CONNECTION_REJECTED', 'CONNECTION_BROKEN',
        'DEBT_REJECTED', 'DEBT_DELETED',
        'DEBT_RECEIVED', 'DEBT_ACCEPTED', 'DEBT_CHANGED', 'DEBT_CANCELLED', 'DEBT_SETTLED'
    ));

-- The user set the notice aside without recording it in an account: the
-- user's own column, like the transaction that records it, which
-- `guard_payment_notice` leaves alone.
alter table public.debt_payment_notices
    add column dismissed_at timestamptz;

-- As in 0021_payment_notices.sql, and a notice set aside stays so: a device
-- still running the previous version uploads it without the field, which
-- `push_changes` reads as null, and nothing in the App takes it back.
create or replace function public.guard_payment_notice()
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
    new.dismissed_at := coalesce(new.dismissed_at, old.dismissed_at);
    return new;
end;
$$;

-- As in 0027_debt_dates.sql, and a mirror that arrives accepted by itself is
-- told to the other side, which would not see it otherwise until it looked.
-- One that waits for their answer is counted, not told.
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
    mirror_id  uuid;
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
    )
    returning id into mirror_id;

    -- The answer is stamped, so the creator's devices take it from the cloud.
    update public.debts d
    set shared_id = debt.id, approval_status = approval, terms_at = debt.updated_at,
        decision_at = clock_timestamp()
    where d.id = debt.id;

    if approval = 'ACCEPTED' and debt.status <> 'CANCELLED' then
        perform public.notify_debt(theirs.user_id, 'DEBT_RECEIVED', mirror_id);
    end if;
    return true;
end;
$$;

-- As in 0027_debt_dates.sql, and every step of the other side is told: an
-- acceptance as well as a rejection, and a change of the terms the other side
-- had already accepted, or its cancellation. A change that asks them again
-- leaves the debt waiting for their answer, which is counted, not told.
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
            elsif new.approval_status = 'ACCEPTED' and old.approval_status <> 'ACCEPTED' then
                perform public.notify_debt(new.created_by_user_id, 'DEBT_ACCEPTED', new.shared_id);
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
    elsif new.deleted_at is null and mirror.approval_status in ('ACCEPTED', 'AUTO') then
        if new.status = 'CANCELLED' and old.status <> 'CANCELLED' then
            perform public.notify_debt(mirror.user_id, 'DEBT_CANCELLED', mirror.id);
        elsif not repend
              and (new.amount, new.currency, new.direction, new.due_date)
                  is distinct from (old.amount, old.currency, old.direction, old.due_date) then
            perform public.notify_debt(mirror.user_id, 'DEBT_CHANGED', mirror.id);
        end if;
    end if;
    return null;
end;
$$;

-- As in 0021_payment_notices.sql, and a payment that settles the other
-- side's row is told to that side, besides waiting to be recorded.
create or replace function public.sync_payment_notice(tx uuid, debt uuid)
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

        if theirs.status <> 'PAID'
           and (select d.status from public.debts d where d.id = theirs.id) = 'PAID' then
            perform public.notify_debt(theirs.user_id, 'DEBT_SETTLED', theirs.id);
        end if;
    else
        update public.debt_payment_notices n
        set deleted_at = clock_timestamp()
        where n.user_id = theirs.user_id and n.source_id = tx and n.deleted_at is null;
    end if;
end;
$$;
