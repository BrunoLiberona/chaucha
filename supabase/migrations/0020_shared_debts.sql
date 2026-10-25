-- RF9, RF12b · Debts shared between connected users: a mirror row on the
-- other side (decision 5), terms only the creator writes, an answer only the
-- other side gives, and what each side keeps to itself (decision 114).

-- When the creator last changed the terms, and when the other side answered.
-- Within one user's devices a row still follows `updated_at`; these order the
-- two groups the other user owns, which the server writes onto a row without
-- moving its `updated_at` (decision 114).
alter table public.debts
    add column terms_at    timestamptz,
    add column decision_at timestamptz;

-- A row can now belong to one user and have been created by another: the
-- mirror of a debt that user shares.
alter table public.debts drop constraint debts_created_by_owner;
alter table public.debts
    add constraint debts_created_by_owner
        check (created_by_user_id = user_id or shared_id is not null);

-- Finding the mirror of a debt, at most one per side.
create unique index debts_user_id_shared_id_key on public.debts (user_id, shared_id);
create index debts_shared_id_idx on public.debts (shared_id);

-- What a signed-in user may write of a debt (decision 114). Sharing is the
-- server's: a new row is the user's own and shared with nobody, and who
-- created a row and what it mirrors never change by an upload. On a shared
-- debt, the creator's row takes its answer from the other side, and moving
-- its terms stamps them; a mirror keeps the creator's terms, and takes an
-- answer only if it was given after the terms it answers. Runs before the
-- trigger that derives what was paid, so a mirror's status is derived again
-- unless the creator cancelled it.
create function public.guard_shared_debt()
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
            when (new.name, new.amount, new.currency, new.due_date, new.direction,
                  new.deleted_at, new.status = 'CANCELLED')
                 is distinct from
                 (old.name, old.amount, old.currency, old.due_date, old.direction,
                  old.deleted_at, old.status = 'CANCELLED')
                then new.updated_at
            else old.terms_at
        end;
    else
        new.name := old.name;
        new.amount := old.amount;
        new.currency := old.currency;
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

create trigger debts_check_shared
    before insert or update on public.debts
    for each row execute function public.guard_shared_debt();

-- Notices about a debt name it, kept for when it is gone.
alter table public.notifications
    add column debt_id uuid,
    add column subject text;

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications
    add constraint notifications_kind_check check (kind in (
        'CONNECTION_ACCEPTED', 'CONNECTION_REJECTED', 'CONNECTION_BROKEN',
        'DEBT_REJECTED', 'DEBT_DELETED'
    ));

alter table public.notifications
    add constraint notifications_debt_fkey
        foreign key (debt_id, user_id)
        references public.debts (id, user_id)
        on delete set null (debt_id);

create index notifications_debt_id_idx on public.notifications (debt_id);

-- Tells a user something about a debt of theirs with one of their people.
create function public.notify_debt(recipient uuid, kind text, debt uuid)
    returns void
    language plpgsql
    security definer
    set search_path = ''
as $$
begin
    insert into public.notifications (user_id, kind, contact_id, name, debt_id, subject)
    select recipient, notify_debt.kind, c.id, c.name, d.id, d.name
    from public.debts d
    join public.contacts c on c.id = d.contact_id
    where d.id = debt and d.user_id = recipient;
end;
$$;

revoke all on function public.notify_debt(uuid, text, uuid) from public, anon, authenticated;

-- Shares a debt of its creator with the account behind its person, writing
-- its mirror on the other side (decision 115). Only over an accepted
-- connection, and only if the other side lets that person adjudicate debts
-- (RF8): automatically, the mirror counts right away; with manual review, it
-- waits for an answer. It arrives in the other side's wildcard expense
-- category, which they change, and with the creator's rate when both have the
-- same base currency; otherwise it waits for the other side's rate whatever
-- the permission. False when nothing was shared.
create function public.mirror_debt(debt_id uuid)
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

revoke all on function public.mirror_debt(uuid) from public, anon, authenticated;

-- Carries a change of a shared debt to the other side (decision 116): the
-- creator's terms to the mirror, and the mirror's answer to the creator's
-- row, neither moving the other row's `updated_at`. A new debt with a linked
-- person is shared right away; one that already existed is shared on
-- request, with `share_debt`. With manual review, raising what the other
-- side owes, turning the debt around or moving it to a currency they have no
-- rate for asks them again (RF8). Deleting it removes it for both, and
-- rejecting it is told to the creator.
--
-- The rows this writes fire it again, which it ignores.
create function public.share_debt_changes()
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

revoke all on function public.share_debt_changes() from public, anon, authenticated;

create trigger debts_share_changes
    after insert or update on public.debts
    for each row execute function public.share_debt_changes();

-- Shares a debt that already existed when its person was linked (decision
-- 117): only an open one of the caller's own, and only if the other side
-- lets that person adjudicate debts.
create function public.share_debt(debt_id uuid)
    returns void
    language plpgsql
    security definer
    set search_path = ''
as $$
declare
    me   uuid := public.current_user_id();
    debt public.debts;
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
end;
$$;

revoke all on function public.share_debt(uuid) from public, anon;
grant execute on function public.share_debt(uuid) to authenticated;

-- As in 0019_connections.sql, and the debts between the two stop being shared
-- (RF9): each side keeps its own row as a debt of its own, which its owner
-- edits whole. A creator's row still waiting for an answer has nobody left to
-- give it, and counts as if never asked.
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

    update public.contacts c
    set linked_user_id = null, status = 'NONE'
    where (c.user_id = sender and c.linked_user_id = recipient)
       or (c.user_id = recipient and c.linked_user_id = sender);

    if told is not null then
        perform public.notify(recipient, 'CONNECTION_BROKEN', told);
    end if;
end;
$$;
