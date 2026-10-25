-- RF8, RF12b · Connections between users of the App: a one-time invitation
-- link, accepting or rejecting it, breaking the connection, and what each side
-- is told about it.
--
-- No table becomes readable across users (decision 110). What one side learns
-- of the other goes through the functions below, which run as their owner and
-- check every id they are handed against the caller.

-- Who a person of the circle is linked to, and how that stands, is the
-- server's to say: a client writing another user's id into its own person
-- would be connected to them without asking. A signed-in user's writes keep
-- what is stored, or nothing on a new person; the functions below run as
-- their owner and are not held back (decision 111).
create function public.guard_contact_link()
    returns trigger
    language plpgsql
    set search_path = ''
as $$
begin
    if current_user <> 'authenticated' then
        return new;
    end if;

    if tg_op = 'INSERT' then
        new.linked_user_id := null;
        new.status := 'NONE';
    else
        new.linked_user_id := old.linked_user_id;
        new.status := old.status;
    end if;
    return new;
end;
$$;

create trigger contacts_guard_link
    before insert or update on public.contacts
    for each row execute function public.guard_contact_link();

-- An invitation to connect, sent by sharing a link (decision 110). Only the
-- hash of its token is kept: whoever reads this table cannot answer one.
create table public.connection_invites (
    id          uuid primary key default gen_random_uuid(),
    -- Who invites, and the person of their circle the link is for.
    user_id     uuid not null references public.users (id) on delete cascade,
    contact_id  uuid not null,
    token_hash  bytea not null unique,
    status      text not null default 'PENDING'
        check (status in ('PENDING', 'ACCEPTED', 'REJECTED', 'REVOKED')),
    expires_at  timestamptz not null,
    -- Who accepted or rejected it.
    answered_by uuid references public.users (id) on delete set null,
    created_at  timestamptz not null default clock_timestamp(),

    -- Purging the person takes their invitations along.
    constraint connection_invites_contact_fkey
        foreign key (contact_id, user_id)
        references public.contacts (id, user_id)
        on delete cascade
);

create index connection_invites_contact_id_idx on public.connection_invites (contact_id);

alter table public.connection_invites enable row level security;

-- The inviter sees their own; nobody writes them but the functions below.
create policy connection_invites_select_own on public.connection_invites
    for select using (user_id = (select public.current_user_id()));

revoke all on table public.connection_invites from anon, authenticated;
grant select on table public.connection_invites to authenticated;

-- What happened on the other side of a connection, for the user to be told
-- without Realtime (decision 113): the server writes it, the pull brings it,
-- and "Entendido" tombstones it on every device. `name` is what the user calls
-- the other person, kept for when that person is purged.
create table public.notifications (
    id         uuid primary key default gen_random_uuid(),
    user_id    uuid not null references public.users (id) on delete cascade,
    kind       text not null
        check (kind in ('CONNECTION_ACCEPTED', 'CONNECTION_REJECTED', 'CONNECTION_BROKEN')),
    contact_id uuid,
    name       text not null,
    created_at timestamptz not null default clock_timestamp(),
    updated_at timestamptz not null default clock_timestamp(),
    deleted_at timestamptz,
    synced_at  timestamptz not null default clock_timestamp(),

    constraint notifications_contact_fkey
        foreign key (contact_id, user_id)
        references public.contacts (id, user_id)
        on delete set null (contact_id)
);

create index notifications_contact_id_idx on public.notifications (contact_id);
create index notifications_user_id_synced_at_idx on public.notifications (user_id, synced_at);

create trigger notifications_stamp_synced_at
    before insert or update on public.notifications
    for each row execute function public.stamp_synced_at();

alter table public.notifications enable row level security;

create policy notifications_select_own on public.notifications
    for select using (user_id = (select public.current_user_id()));

-- A device uploads a notification only to tombstone it, but the upload is an
-- upsert, which Postgres checks as an insert too.
create policy notifications_insert_own on public.notifications
    for insert with check (user_id = (select public.current_user_id()));

create policy notifications_update_own on public.notifications
    for update using (user_id = (select public.current_user_id()))
    with check (user_id = (select public.current_user_id()));

revoke all on table public.notifications from anon, authenticated;
grant select, insert, update on table public.notifications to authenticated;

-- Tells a user something about one of their people, by what they call them.
create function public.notify(recipient uuid, kind text, contact uuid)
    returns void
    language plpgsql
    security definer
    set search_path = ''
as $$
begin
    insert into public.notifications (user_id, kind, contact_id, name)
    select recipient, notify.kind, c.id, c.name
    from public.contacts c
    where c.id = contact and c.user_id = recipient;
end;
$$;

revoke all on function public.notify(uuid, text, uuid) from public, anon, authenticated;

-- The caller's own person, written as the client sent it and by its rules
-- (decision 17), before the server links it: an invitation or an answer to
-- one is made right after creating the person or setting what it may do, and
-- the outbox may not have taken that up yet. What the client says about the
-- link is dropped, as the guard above drops it from any upload. Fails unless
-- the person is the caller's, alive and linked to nobody.
create function public.connection_contact(rec jsonb)
    returns public.contacts
    language plpgsql
    security definer
    set search_path = ''
as $$
declare
    me     uuid := public.current_user_id();
    target uuid := (rec ->> 'id')::uuid;
    stored public.contacts;
begin
    if me is null or (rec ->> 'user_id')::uuid is distinct from me
       or exists (select 1 from public.contacts c where c.id = target and c.user_id <> me)
       or public.sync_is_purged('contacts', rec ->> 'id') then
        raise exception 'contact_unavailable' using errcode = 'insufficient_privilege';
    end if;

    select * into stored from public.contacts c where c.id = target;
    rec := rec || jsonb_build_object(
        'linked_user_id', stored.linked_user_id,
        'status', coalesce(stored.status, 'NONE')
    );
    perform public.sync_upsert('contacts', rec);

    select * into stored from public.contacts c where c.id = target;
    if stored.deleted_at is not null or stored.linked_user_id is not null then
        raise exception 'contact_unavailable' using errcode = 'check_violation';
    end if;
    return stored;
end;
$$;

revoke all on function public.connection_contact(jsonb) from public, anon, authenticated;

-- A new invitation link for one of the caller's people, valid for 7 days.
-- Returns its token, which only the caller ever sees; an earlier link for the
-- same person stops working, and the person is left waiting for an answer.
create function public.create_invite(contact jsonb)
    returns text
    language plpgsql
    security definer
    set search_path = ''
as $$
declare
    person public.contacts := public.connection_contact(contact);
    token  text := replace(gen_random_uuid()::text, '-', '')
                   || replace(gen_random_uuid()::text, '-', '');
begin
    update public.connection_invites
    set status = 'REVOKED'
    where contact_id = person.id and status = 'PENDING';

    insert into public.connection_invites (user_id, contact_id, token_hash, expires_at)
    values (person.user_id, person.id, sha256(convert_to(token, 'UTF8')),
            clock_timestamp() + interval '7 days');

    update public.contacts set status = 'PENDING' where id = person.id;
    return token;
end;
$$;

-- The invitation behind a token, and how it stands for the caller. Says only
-- the name of whoever invites, and only while the caller can still answer.
create function public.preview_invite(token text)
    returns jsonb
    language plpgsql
    stable
    security definer
    set search_path = ''
as $$
declare
    me     uuid := public.current_user_id();
    invite record;
    status text;
begin
    if me is null then
        raise exception 'not signed in' using errcode = 'insufficient_privilege';
    end if;

    select i.*, u.name as inviter_name into invite
    from public.connection_invites i
    join public.users u on u.id = i.user_id
    where i.token_hash = sha256(convert_to(token, 'UTF8'));

    status := case
        when invite.id is null then 'INVALID'
        when invite.user_id = me then 'OWN'
        when invite.status <> 'PENDING' then 'ANSWERED'
        when invite.expires_at < clock_timestamp() then 'EXPIRED'
        when exists (
            select 1 from public.contacts c
            where c.user_id = me and c.linked_user_id = invite.user_id
        ) then 'CONNECTED'
        else 'PENDING'
    end;

    return jsonb_build_object('status', status) || case
        when status = 'PENDING' then jsonb_build_object('name', invite.inviter_name)
        else '{}'::jsonb
    end;
end;
$$;

-- The pending invitation behind a token the caller may answer, failing with
-- why not otherwise.
create function public.answerable_invite(token text)
    returns public.connection_invites
    language plpgsql
    security definer
    set search_path = ''
as $$
declare
    status text := public.preview_invite(token) ->> 'status';
    invite public.connection_invites;
begin
    if status <> 'PENDING' then
        raise exception 'invite_%', lower(status) using errcode = 'check_violation';
    end if;

    select * into invite
    from public.connection_invites i
    where i.token_hash = sha256(convert_to(token, 'UTF8'))
    for update;
    return invite;
end;
$$;

revoke all on function public.answerable_invite(text) from public, anon, authenticated;

-- Accepts an invitation, linking it to the caller's own person, new or
-- existing, as the client sent it with what the inviter may do to the caller
-- (decision 110). Both people end up linked to each other's account, and the
-- inviter is told.
create function public.accept_invite(token text, contact jsonb)
    returns void
    language plpgsql
    security definer
    set search_path = ''
as $$
declare
    invite public.connection_invites := public.answerable_invite(token);
    person public.contacts := public.connection_contact(contact);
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
end;
$$;

-- Rejects an invitation. The inviter is told, and their person stays as
-- rejected until they invite again or give up.
create function public.reject_invite(token text)
    returns void
    language plpgsql
    security definer
    set search_path = ''
as $$
declare
    invite public.connection_invites := public.answerable_invite(token);
begin
    update public.connection_invites
    set status = 'REJECTED', answered_by = public.current_user_id()
    where id = invite.id;

    update public.contacts set status = 'REJECTED' where id = invite.contact_id;
    perform public.notify(invite.user_id, 'CONNECTION_REJECTED', invite.contact_id);
end;
$$;

-- Gives up on inviting one of the caller's people: the pending link stops
-- working, and the person is back to having no account behind.
create function public.cancel_invite(contact_id uuid)
    returns void
    language plpgsql
    security definer
    set search_path = ''
as $$
declare
    me uuid := public.current_user_id();
begin
    if not exists (
        select 1 from public.contacts c
        where c.id = cancel_invite.contact_id and c.user_id = me and c.linked_user_id is null
    ) then
        raise exception 'contact_unavailable' using errcode = 'insufficient_privilege';
    end if;

    update public.connection_invites i
    set status = 'REVOKED'
    where i.contact_id = cancel_invite.contact_id and i.status = 'PENDING';
    update public.contacts c set status = 'NONE' where c.id = cancel_invite.contact_id;
end;
$$;

-- Leaves two users unconnected: whichever of their people still point at the
-- other account point at nothing, and `recipient` is told. Called when one
-- side unlinks or purges their person, which also covers deleting a whole
-- user, whose people go with it.
create function public.break_connection(sender uuid, recipient uuid)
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

    update public.contacts c
    set linked_user_id = null, status = 'NONE'
    where (c.user_id = sender and c.linked_user_id = recipient)
       or (c.user_id = recipient and c.linked_user_id = sender);

    if told is not null then
        perform public.notify(recipient, 'CONNECTION_BROKEN', told);
    end if;
end;
$$;

revoke all on function public.break_connection(uuid, uuid) from public, anon, authenticated;

-- Unlinks one of the caller's people from the account behind them, without
-- purging anyone (RF8).
create function public.unlink_contact(contact_id uuid)
    returns void
    language plpgsql
    security definer
    set search_path = ''
as $$
declare
    me    uuid := public.current_user_id();
    other uuid;
begin
    select c.linked_user_id into other
    from public.contacts c
    where c.id = unlink_contact.contact_id and c.user_id = me;

    if other is null then
        raise exception 'contact_unavailable' using errcode = 'insufficient_privilege';
    end if;
    perform public.break_connection(me, other);
end;
$$;

-- Purging a linked person breaks the connection, and the other side is told
-- (RF8).
create function public.break_connection_on_purge()
    returns trigger
    language plpgsql
    security definer
    set search_path = ''
as $$
begin
    if old.linked_user_id is not null then
        perform public.break_connection(old.user_id, old.linked_user_id);
    end if;
    return old;
end;
$$;

revoke all on function public.break_connection_on_purge() from public, anon, authenticated;

create trigger contacts_break_connection
    after delete on public.contacts
    for each row execute function public.break_connection_on_purge();

-- Deleting a whole user breaks their connections before anything cascades:
-- the other side's people would otherwise be left pointing at nobody by the
-- foreign key alone, still accepted and with nobody told.
create function public.break_connections_of_user()
    returns trigger
    language plpgsql
    security definer
    set search_path = ''
as $$
declare
    other uuid;
begin
    for other in
        select c.linked_user_id from public.contacts c
        where c.user_id = old.id and c.linked_user_id is not null
    loop
        perform public.break_connection(old.id, other);
    end loop;
    return old;
end;
$$;

revoke all on function public.break_connections_of_user() from public, anon, authenticated;

create trigger users_break_connections
    before delete on public.users
    for each row execute function public.break_connections_of_user();

revoke all on function public.create_invite(jsonb) from public, anon;
revoke all on function public.preview_invite(text) from public, anon;
revoke all on function public.accept_invite(text, jsonb) from public, anon;
revoke all on function public.reject_invite(text) from public, anon;
revoke all on function public.cancel_invite(uuid) from public, anon;
revoke all on function public.unlink_contact(uuid) from public, anon;
grant execute on function public.create_invite(jsonb) to authenticated;
grant execute on function public.preview_invite(text) to authenticated;
grant execute on function public.accept_invite(text, jsonb) to authenticated;
grant execute on function public.reject_invite(text) to authenticated;
grant execute on function public.cancel_invite(uuid) to authenticated;
grant execute on function public.unlink_contact(uuid) to authenticated;

-- The tables `push_changes` writes plain rows of, in the order their keys need:
-- those before the transactions first, the transfers and transactions as
-- units in between, and debts after them, since they may come from an item
-- just written. A list of its own, so a migration adding a table replaces
-- this instead of the whole upload.
create function public.sync_row_tables()
    returns text[]
    language sql
    immutable
    set search_path = ''
as $$
    select array[
        'users', 'accounts', 'credit_statements', 'transaction_types', 'budget_rules',
        'budgets', 'contacts', 'recurring_transactions', 'installment_purchases',
        'recurring_splits', 'saving_schedules', 'scheduled_occurrences', 'transfers',
        'transactions', 'debts', 'notifications'
    ]
$$;

revoke all on function public.sync_row_tables() from public, anon;
grant execute on function public.sync_row_tables() to authenticated;

-- As in 0018_installment_purchases.sql, with a notice about a purged person
-- left without them.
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

    -- People: a debt left without one asks for another before it is paid,
    -- and a notice keeps the name it was written with.
    if tbl in ('debts', 'notifications')
       and public.sync_is_purged('contacts', rec ->> 'contact_id') then
        rec := jsonb_set(rec, '{contact_id}', 'null'::jsonb);
    end if;

    return rec;
end;
$$;

-- As in 0018_installment_purchases.sql, with the tables read from
-- `sync_row_tables`, which now include the notifications.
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
