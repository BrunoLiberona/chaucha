-- RF12b · What a connected user can do to another through what they share
-- (decision 169). Two gaps, both only for a modified client:
--
-- - A series was looked up by the id of its source alone. Whoever it was
--   shared with knows that id, and a purchase of their own under it mixed its
--   splits and occurrences with the creator's: everything is now read by
--   source and owner.
-- - Manual review was asked once. An accepted series could be raised at will,
--   its debts could come in another currency, and an accepted debt could move
--   to one worth more: each of those now asks again.
--
-- And an invitation answered by two accounts at once is only taken by one.

-- The part of each occurrence of a recurrence or purchase of `owner` that
-- falls on one of their people, with the splits that ask for more than the
-- occurrence scaled down (decision 49).
create function public.shared_parts(source uuid, owner uuid, person uuid)
    returns table (occurrence uuid, date date, amount numeric, status text, deleted_at timestamptz)
    language sql
    stable
    set search_path = ''
as $$
    select o.id, o.date,
           coalesce(case when part.total > o.amount then part.asked * o.amount / part.total
                         else part.asked end, 0),
           o.status, o.deleted_at
    from public.scheduled_occurrences o
    cross join lateral (
        select
            sum(case when s.mode = 'FIXED' then s.value else o.amount * s.value / 100 end)
                filter (where s.contact_id = person) as asked,
            sum(case when s.mode = 'FIXED' then s.value else o.amount * s.value / 100 end)
                as total
        from public.recurring_splits s
        where s.deleted_at is null and s.user_id = owner
          and (s.recurring_transaction_id = source or s.installment_purchase_id = source)
    ) part
    where o.user_id = owner
      and (o.recurring_transaction_id = source or o.installment_purchase_id = source)
$$;

revoke all on function public.shared_parts(uuid, uuid, uuid) from public, anon, authenticated;

-- As in 0022_shared_series.sql, for a source of `owner`'s. Under manual
-- review, an accepted series that raises a part, adds one above all it had or
-- changes its currency waits for an answer again. A part no longer pending
-- keeps at most what was projected, which is what its debt is measured by.
create function public.sync_shared_series(source uuid, owner uuid)
    returns void
    language plpgsql
    security definer
    set search_path = ''
as $$
declare
    parent    record;
    recipient record;
    prior     public.shared_series;
    fresh     boolean;
    asks      boolean;
    series    uuid;
    wildcard  uuid;
begin
    select r.id, r.name, r.currency, r.deleted_at into parent
    from public.recurring_transactions r where r.id = source and r.user_id = owner
    union all
    select p.id, p.name, p.currency, p.deleted_at
    from public.installment_purchases p where p.id = source and p.user_id = owner;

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
          and s.user_id = owner
          and (s.recurring_transaction_id = source or s.installment_purchase_id = source)
    loop
        select t.id into wildcard
        from public.transaction_types t
        where t.user_id = recipient.user_id and t.kind = 'EXPENSE' and t.is_system;
        continue when wildcard is null;

        -- One another person shares with them under the same id stays theirs;
        -- one that came from another person before is answered from scratch.
        select * into prior
        from public.shared_series s
        where s.user_id = recipient.user_id and s.source_id = source;
        fresh := prior.id is null or prior.contact_id is distinct from recipient.contact_id;
        continue when prior.id is not null and fresh
            and prior.deleted_at is null and prior.contact_id is not null;

        asks := not fresh and prior.approval_status = 'ACCEPTED'
            and recipient.debt_permission = 'MANUAL_REVIEW'
            and (prior.currency <> parent.currency or exists (
                select 1
                from public.shared_parts(source, owner, recipient.my_contact_id) part
                left join public.shared_occurrences o
                    on o.user_id = recipient.user_id and o.source_id = part.occurrence
                where part.deleted_at is null
                  and (o.id is null or part.status = 'PENDING')
                  and part.amount > 0.000001 + coalesce(o.amount, (
                      select max(other.amount) from public.shared_occurrences other
                      where other.series_id = prior.id
                  ), 0)
            ));

        -- Asking again is stamped right after the answer it undoes, on the
        -- clock that answer was given by.
        insert into public.shared_series as stored (
            user_id, contact_id, source_id, name, currency, type_id, approval_status, decision_at
        )
        values (recipient.user_id, recipient.contact_id, source, parent.name, parent.currency,
                wildcard,
                case when recipient.debt_permission = 'AUTOMATIC' then 'ACCEPTED' else 'PENDING' end,
                case when recipient.debt_permission = 'AUTOMATIC' then clock_timestamp() end)
        on conflict (user_id, source_id) do update
        set contact_id = excluded.contact_id, name = excluded.name, currency = excluded.currency,
            deleted_at = null,
            type_id = case when fresh then excluded.type_id else stored.type_id end,
            approval_status = case
                when fresh then excluded.approval_status
                when asks then 'PENDING'
                else stored.approval_status
            end,
            decision_at = case
                when fresh or asks
                    then coalesce(stored.decision_at + interval '1 millisecond', clock_timestamp())
                else stored.decision_at
            end
        returning id into series;

        -- Their part of each occurrence, as it stands.
        insert into public.shared_occurrences as stored (
            user_id, series_id, source_id, date, amount, status, deleted_at
        )
        select recipient.user_id, series, part.occurrence, part.date, part.amount, part.status,
               part.deleted_at
        from public.shared_parts(source, owner, recipient.my_contact_id) part
        on conflict (user_id, source_id) do update
        set series_id = excluded.series_id, date = excluded.date,
            amount = case
                when excluded.status = 'PENDING' and excluded.deleted_at is null
                    then excluded.amount
                else least(stored.amount, excluded.amount)
            end,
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

revoke all on function public.sync_shared_series(uuid, uuid) from public, anon, authenticated;

-- As in 0022_shared_series.sql, with the parent the creator's own.
create or replace function public.series_still_shared(series uuid)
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
        left join public.recurring_transactions r
            on r.id = s.recurring_transaction_id and r.user_id = mine.user_id
        left join public.installment_purchases p
            on p.id = s.installment_purchase_id and p.user_id = mine.user_id
        where ss.id = series and coalesce(r.deleted_at, p.deleted_at) is null
          and (r.id is not null or p.id is not null)
    )
$$;

-- As in 0022_shared_series.sql, for the source of whoever wrote the row.
create or replace function public.share_series_changes()
    returns trigger
    language plpgsql
    security definer
    set search_path = ''
as $$
declare
    row_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
    row_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
    owner   uuid := coalesce((row_new ->> 'user_id')::uuid, (row_old ->> 'user_id')::uuid);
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
            perform public.sync_shared_series(source, owner);
        end if;
    end loop;
    return null;
end;
$$;

-- As in 0022_shared_series.sql, and an answer given before the series asked
-- again does not answer what it asks now: a device with an older edit still
-- to upload would accept the raise without its user seeing it.
create or replace function public.guard_shared_series()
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
    if new.approval_status is distinct from old.approval_status
       and new.decision_at <= old.decision_at then
        new.approval_status := old.approval_status;
        new.exchange_rate := old.exchange_rate;
        new.decision_at := old.decision_at;
    end if;
    return new;
end;
$$;

-- As in 0028_debt_notices.sql, and the debt of an accepted series arrives
-- accepted only as what was accepted: owed by them, in its currency, and with
-- all the debts of the occurrence within what was projected.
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
    occurrence uuid;
    asked      numeric;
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
    select ss.id, ss.type_id,
           ss.approval_status = 'ACCEPTED' and ss.currency = debt.currency
               and debt.direction = 'RECEIVABLE',
           ss.exchange_rate, so.amount, o.id
    into series, series_type, accepted, series_rate, projected, occurrence
    from public.transaction_items i
    join public.transactions t on t.id = i.transaction_id
    join public.scheduled_occurrences o on o.id = t.scheduled_occurrence_id
    join public.shared_series ss
        on ss.user_id = theirs.user_id
       and ss.source_id = coalesce(o.recurring_transaction_id, o.installment_purchase_id)
       and ss.contact_id = theirs.id
       and ss.deleted_at is null
    join public.shared_occurrences so
        on so.series_id = ss.id and so.source_id = o.id and so.deleted_at is null
    where i.id = debt.origin_id;
    if series is not null then
        wildcard := series_type;

        -- What the same occurrence already asked them for counts too.
        select coalesce(sum(d.amount), 0) into asked
        from public.debts d
        join public.transaction_items i on i.id = d.origin_id
        join public.transactions t on t.id = i.transaction_id
        where t.scheduled_occurrence_id = occurrence and d.contact_id = debt.contact_id
          and d.id <> debt.id and d.deleted_at is null;
        if accepted and asked + debt.amount <= projected + 0.000001 then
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

-- As in 0028_debt_notices.sql, and under manual review any change of currency
-- asks again: the same amount may be worth far more.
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
         and (new.amount > old.amount or new.direction <> old.direction
              or new.currency <> old.currency))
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

-- As in 0019_connections.sql, but the invitation is locked before looking at
-- how it stands: of two accounts answering at once, the second finds it
-- answered.
create or replace function public.answerable_invite(token text)
    returns public.connection_invites
    language plpgsql
    security definer
    set search_path = ''
as $$
declare
    status text;
    invite public.connection_invites;
begin
    select * into invite
    from public.connection_invites i
    where i.token_hash = sha256(convert_to(token, 'UTF8'))
    for update;

    status := public.preview_invite(token) ->> 'status';
    if status <> 'PENDING' then
        raise exception 'invite_%', lower(status) using errcode = 'check_violation';
    end if;
    return invite;
end;
$$;

-- As in 0022_shared_series.sql, naming whose each source is.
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
    owner  uuid;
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

    for source, owner in
        select distinct coalesce(s.recurring_transaction_id, s.installment_purchase_id), s.user_id
        from public.recurring_splits s
        where s.contact_id in (person.id, invite.contact_id) and s.deleted_at is null
    loop
        perform public.sync_shared_series(source, owner);
    end loop;
end;
$$;

drop function public.sync_shared_series(uuid);
