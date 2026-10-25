-- RF8, RF12b · Connections between users: invitation links, accepting,
-- rejecting and cancelling them, breaking a connection by unlinking, purging
-- or deleting a user, what each side is told, and that nobody links a person
-- of theirs to an account by writing it themselves.
--
-- Run with `supabase test db`, which needs the local stack up.

begin;

-- See rls_accounts.test.sql: this is what lets it run against the hosted project.
set local role postgres;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;

select plan(43);

select table_privs_are(
    'public', 'connection_invites', 'authenticated', array['SELECT'],
    'a signed-in user only reads invitations: the functions write them'
);

select table_privs_are(
    'public', 'notifications', 'authenticated', array['SELECT', 'INSERT', 'UPDATE'],
    'and uploads notifications only to tombstone them'
);

select table_privs_are(
    'public', 'connection_invites', 'anon', array[]::text[],
    'the anon key gets nothing on invitations'
);

select table_privs_are(
    'public', 'notifications', 'anon', array[]::text[],
    'nor on notifications'
);

select ok(
    not has_function_privilege('anon', 'public.create_invite(jsonb)', 'execute')
    and not has_function_privilege('anon', 'public.preview_invite(text)', 'execute')
    and not has_function_privilege('anon', 'public.accept_invite(text, jsonb)', 'execute'),
    'the anon key cannot invite, look an invitation up or accept one'
);

select ok(
    not has_function_privilege('authenticated', 'public.break_connection(uuid, uuid)', 'execute')
    and not has_function_privilege('authenticated', 'public.notify(uuid, text, uuid)', 'execute'),
    'nor can a signed-in user break someone else''s connection or notify them directly'
);

-- Three users whose row ids differ from their auth ids, as decision 18 makes them.
insert into auth.users (id, email)
values
    ('11111111-1111-1111-1111-111111111111', 'ana@correo.com'),
    ('22222222-2222-2222-2222-222222222222', 'beto@correo.com'),
    ('33333333-3333-3333-3333-333333333333', 'carla@correo.com');

insert into public.users (id, uid, name, base_currency, timezone, created_at, updated_at)
values
    ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111',
     'Ana', 'CLP', 'America/Santiago', now(), now()),
    ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '22222222-2222-2222-2222-222222222222',
     'Beto', 'CLP', 'America/Santiago', now(), now()),
    ('cccccccc-cccc-cccc-cccc-cccccccccccc', '33333333-3333-3333-3333-333333333333',
     'Carla', 'CLP', 'America/Santiago', now(), now());

-- Beto's own person, and Carla's.
insert into public.contacts (id, user_id, name, status, debt_permission, created_at, updated_at)
values
    ('b9000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'Anita', 'NONE', 'NONE', now(), now());

-- Ana, signed in.
set local role authenticated;
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

select lives_ok(
    $$
        insert into public.contacts (id, user_id, linked_user_id, name, status, debt_permission,
                                     created_at, updated_at)
        values
            ('a9000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
             'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Beto', 'ACCEPTED', 'NONE', now(), now()),
            ('a9000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
             null, 'Carla', 'NONE', 'NONE', now(), now()),
            ('a9000000-0000-0000-0000-000000000003', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
             null, 'Dani', 'NONE', 'NONE', now(), now())
    $$,
    'a signed-in user adds people saying they are linked to an account'
);

select is(
    (select row(linked_user_id, status)::text from public.contacts
     where id = 'a9000000-0000-0000-0000-000000000001'),
    row(null::uuid, 'NONE')::text,
    'but a person starts linked to nobody: the server says who they are (decision 111)'
);

update public.contacts
set linked_user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', status = 'ACCEPTED',
    updated_at = now() + interval '1 second'
where id = 'a9000000-0000-0000-0000-000000000001';

select is(
    (select row(linked_user_id, status)::text from public.contacts
     where id = 'a9000000-0000-0000-0000-000000000001'),
    row(null::uuid, 'NONE')::text,
    'and editing the person does not link them either'
);

select is(
    public.push_changes(jsonb_build_object('rows', jsonb_build_object('contacts', jsonb_build_array(
        jsonb_build_object(
            'id', 'a9000000-0000-0000-0000-000000000003',
            'user_id', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
            'linked_user_id', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
            'name', 'Daniela', 'status', 'ACCEPTED', 'debt_permission', 'NONE',
            'created_at', now(), 'updated_at', now() + interval '2 seconds'
        )
    )))) -> 'stale',
    '[]'::jsonb,
    'an upload of a person that says it is linked goes through'
);

select is(
    (select row(name, linked_user_id, status)::text from public.contacts
     where id = 'a9000000-0000-0000-0000-000000000003'),
    row('Daniela', null::uuid, 'NONE')::text,
    'with its name, but still linked to nobody'
);

select is(
    length(set_config('test.beto', public.create_invite(jsonb_build_object(
        'id', 'a9000000-0000-0000-0000-000000000001',
        'user_id', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'name', 'Beto', 'status', 'NONE', 'debt_permission', 'MANUAL_REVIEW',
        'created_at', now(), 'updated_at', now() + interval '3 seconds'
    )), true)),
    64,
    'inviting a person returns the token of a new link'
);

select is(
    (select row(status, debt_permission)::text from public.contacts
     where id = 'a9000000-0000-0000-0000-000000000001'),
    row('PENDING', 'MANUAL_REVIEW')::text,
    'the person waits for an answer, with what the user lets them do written as sent'
);

select is(
    (select count(*) from public.connection_invites
     where token_hash = sha256(convert_to(current_setting('test.beto'), 'UTF8'))),
    1::bigint,
    'the inviter sees their invitation, which keeps only the hash of the token'
);

select throws_ok(
    $$
        select public.create_invite(jsonb_build_object(
            'id', 'b9000000-0000-0000-0000-000000000001',
            'user_id', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
            'name', 'Robada', 'status', 'NONE', 'debt_permission', 'NONE',
            'created_at', now(), 'updated_at', now()
        ))
    $$,
    '42501',
    'contact_unavailable',
    'nobody invites on behalf of a person of another circle'
);

select is(
    public.preview_invite(current_setting('test.beto')),
    '{"status": "OWN"}'::jsonb,
    'an invitation of one''s own cannot be answered'
);

-- Beto, signed in.
set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

select is(
    public.preview_invite(current_setting('test.beto')),
    '{"status": "PENDING", "name": "Ana"}'::jsonb,
    'whoever opens the link sees who invites them, and nothing else'
);

select is(
    public.preview_invite('not-a-token'),
    '{"status": "INVALID"}'::jsonb,
    'a made-up token says nothing'
);

select is(
    (select count(*) from public.connection_invites),
    0::bigint,
    'nor can they read the invitation itself'
);

select lives_ok(
    format(
        $$ select public.accept_invite(%L, jsonb_build_object(
            'id', 'b9000000-0000-0000-0000-000000000002',
            'user_id', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
            'name', 'Ana', 'status', 'NONE', 'debt_permission', 'AUTOMATIC',
            'created_at', now(), 'updated_at', now()
        )) $$,
        current_setting('test.beto')
    ),
    'accepting creates the person on their side, with what they let the inviter do'
);

select is(
    (select row(linked_user_id, status, debt_permission)::text from public.contacts
     where id = 'b9000000-0000-0000-0000-000000000002'),
    row('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid, 'ACCEPTED', 'AUTOMATIC')::text,
    'linked to the inviter''s account'
);

select is(
    (select count(*) from public.contacts where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
    0::bigint,
    'and a connection does not open the other circle to them'
);

select is(
    public.preview_invite(current_setting('test.beto')),
    '{"status": "ANSWERED"}'::jsonb,
    'a link works once'
);

select throws_ok(
    format(
        $$ select public.accept_invite(%L, jsonb_build_object(
            'id', 'b9000000-0000-0000-0000-000000000001',
            'user_id', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
            'name', 'Anita', 'status', 'NONE', 'debt_permission', 'NONE',
            'created_at', now(), 'updated_at', now()
        )) $$,
        current_setting('test.beto')
    ),
    '23514',
    'invite_answered',
    'and accepting it again is refused'
);

-- Ana again.
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

select is(
    (select row(linked_user_id, status)::text from public.contacts
     where id = 'a9000000-0000-0000-0000-000000000001'),
    row('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'::uuid, 'ACCEPTED')::text,
    'the inviter''s person is linked to the account that accepted'
);

select is(
    (select row(kind, contact_id, name)::text from public.notifications),
    row('CONNECTION_ACCEPTED', 'a9000000-0000-0000-0000-000000000001'::uuid, 'Beto')::text,
    'and the inviter is told, by what they call that person'
);

update public.notifications set deleted_at = now(), updated_at = now();

select is(
    (select count(*) from public.notifications where deleted_at is not null),
    1::bigint,
    'a notification is tombstoned once read'
);

update public.contacts set status = 'NONE', updated_at = now() + interval '4 seconds'
where id = 'a9000000-0000-0000-0000-000000000001';

select is(
    (select status from public.contacts where id = 'a9000000-0000-0000-0000-000000000001'),
    'ACCEPTED',
    'a stale upload does not undo the connection'
);

-- Carla gets invited and says no.
select set_config('test.carla', public.create_invite(jsonb_build_object(
    'id', 'a9000000-0000-0000-0000-000000000002',
    'user_id', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    'name', 'Carla', 'status', 'NONE', 'debt_permission', 'NONE',
    'created_at', now(), 'updated_at', now()
)), true);

set local request.jwt.claims = '{"sub": "33333333-3333-3333-3333-333333333333", "role": "authenticated"}';

select lives_ok(
    format($$ select public.reject_invite(%L) $$, current_setting('test.carla')),
    'whoever is invited can reject it'
);

select is(
    (select count(*) from public.notifications),
    0::bigint,
    'and is not told anything about the inviter''s side'
);

set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

select is(
    (select row(linked_user_id, status)::text from public.contacts
     where id = 'a9000000-0000-0000-0000-000000000002'),
    row(null::uuid, 'REJECTED')::text,
    'the inviter''s person is left rejected, linked to nobody'
);

select is(
    (select kind from public.notifications where deleted_at is null),
    'CONNECTION_REJECTED',
    'and the inviter is told'
);

-- Ana invites Dani and changes her mind.
select set_config('test.dani', public.create_invite(jsonb_build_object(
    'id', 'a9000000-0000-0000-0000-000000000003',
    'user_id', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    'name', 'Daniela', 'status', 'NONE', 'debt_permission', 'NONE',
    'created_at', now(), 'updated_at', now() + interval '2 seconds'
)), true);
select public.cancel_invite('a9000000-0000-0000-0000-000000000003');

select is(
    (select status from public.contacts where id = 'a9000000-0000-0000-0000-000000000003'),
    'NONE',
    'cancelling an invitation leaves the person without an account behind'
);

set local request.jwt.claims = '{"sub": "33333333-3333-3333-3333-333333333333", "role": "authenticated"}';

select is(
    public.preview_invite(current_setting('test.dani')),
    '{"status": "ANSWERED"}'::jsonb,
    'and its link stops working'
);

-- Beto unlinks Ana.
set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

select throws_ok(
    $$ select public.unlink_contact('a9000000-0000-0000-0000-000000000001') $$,
    '42501',
    'contact_unavailable',
    'nobody unlinks a person of another circle'
);

select public.unlink_contact('b9000000-0000-0000-0000-000000000002');

select is(
    (select row(linked_user_id, status)::text from public.contacts
     where id = 'b9000000-0000-0000-0000-000000000002'),
    row(null::uuid, 'NONE')::text,
    'unlinking leaves the person without the account'
);

set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

select is(
    (select row(c.linked_user_id, c.status, n.kind)::text
     from public.contacts c
     join public.notifications n on n.contact_id = c.id and n.deleted_at is null
     where c.id = 'a9000000-0000-0000-0000-000000000001'),
    row(null::uuid, 'NONE', 'CONNECTION_BROKEN')::text,
    'and on the other side too, who is told'
);

-- They connect again, Beto with the person he already had, and Ana purges hers.
update public.notifications set deleted_at = now(), updated_at = now();
select set_config('test.again', public.create_invite(jsonb_build_object(
    'id', 'a9000000-0000-0000-0000-000000000001',
    'user_id', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    'name', 'Beto', 'status', 'NONE', 'debt_permission', 'AUTOMATIC',
    'created_at', now(), 'updated_at', now() + interval '5 seconds'
)), true);

set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

select lives_ok(
    format(
        $$ select public.accept_invite(%L, jsonb_build_object(
            'id', 'b9000000-0000-0000-0000-000000000001',
            'user_id', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
            'name', 'Anita', 'status', 'NONE', 'debt_permission', 'MANUAL_REVIEW',
            'created_at', now(), 'updated_at', now()
        )) $$,
        current_setting('test.again')
    ),
    'an invitation can be accepted with a person already in the circle'
);

set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';
delete from public.contacts where id = 'a9000000-0000-0000-0000-000000000001';

set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

select is(
    (select row(c.linked_user_id, c.status, n.kind, n.name)::text
     from public.contacts c
     join public.notifications n on n.contact_id = c.id
     where c.id = 'b9000000-0000-0000-0000-000000000001'),
    row(null::uuid, 'NONE', 'CONNECTION_BROKEN', 'Anita')::text,
    'purging a linked person breaks the connection, and the other side is told (RF8)'
);

-- Carla and Beto connect, and Carla deletes her whole account.
set local request.jwt.claims = '{"sub": "33333333-3333-3333-3333-333333333333", "role": "authenticated"}';
select set_config('test.carlabeto', public.create_invite(jsonb_build_object(
    'id', 'c9000000-0000-0000-0000-000000000001',
    'user_id', 'cccccccc-cccc-cccc-cccc-cccccccccccc',
    'name', 'Beto', 'status', 'NONE', 'debt_permission', 'NONE',
    'created_at', now(), 'updated_at', now()
)), true);

set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';
select public.accept_invite(current_setting('test.carlabeto'), jsonb_build_object(
    'id', 'b9000000-0000-0000-0000-000000000003',
    'user_id', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    'name', 'Carla', 'status', 'NONE', 'debt_permission', 'NONE',
    'created_at', now(), 'updated_at', now()
));

select is(
    public.preview_invite(current_setting('test.carlabeto')),
    '{"status": "ANSWERED"}'::jsonb,
    'once connected, the same link is answered'
);

set local role postgres;
delete from public.users where id = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

select is(
    (select row(c.linked_user_id, c.status, n.kind)::text
     from public.contacts c
     join public.notifications n on n.contact_id = c.id
     where c.id = 'b9000000-0000-0000-0000-000000000003'),
    row(null::uuid, 'NONE', 'CONNECTION_BROKEN')::text,
    'deleting a whole user breaks their connections first, and the other side is told'
);

-- A link that expired.
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';
set local role authenticated;
select set_config('test.late', public.create_invite(jsonb_build_object(
    'id', 'a9000000-0000-0000-0000-000000000003',
    'user_id', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    'name', 'Daniela', 'status', 'NONE', 'debt_permission', 'NONE',
    'created_at', now(), 'updated_at', now() + interval '2 seconds'
)), true);

set local role postgres;
update public.connection_invites set expires_at = now() - interval '1 minute'
where status = 'PENDING';

set local role authenticated;
set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

select is(
    public.preview_invite(current_setting('test.late')),
    '{"status": "EXPIRED"}'::jsonb,
    'a link expires after its seven days'
);

select throws_ok(
    format($$ select public.reject_invite(%L) $$, current_setting('test.late')),
    '23514',
    'invite_expired',
    'and then cannot be answered'
);

select * from finish();

rollback;
