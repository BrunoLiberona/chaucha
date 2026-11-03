-- RF9, RF12b · Debts shared between connected users: the mirror written on
-- the other side, terms only the creator changes, the answer only the other
-- side gives, manual review asking again when the debt grows, deleting for
-- both, sharing a debt that already existed, and each side keeping its own
-- row once the connection breaks.
--
-- Run with `supabase test db`, which needs the local stack up.

begin;

-- See rls_accounts.test.sql: this is what lets it run against the hosted project.
set local role postgres;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;

select plan(32);

select ok(
    has_function_privilege('authenticated', 'public.share_debt(uuid)', 'execute')
    and not has_function_privilege('anon', 'public.share_debt(uuid)', 'execute')
    and not has_function_privilege('authenticated', 'public.mirror_debt(uuid)', 'execute'),
    'a signed-in user can ask to share a debt, but not write a mirror directly'
);

insert into auth.users (id, email)
values
    ('11111111-1111-1111-1111-111111111111', 'ana@correo.com'),
    ('22222222-2222-2222-2222-222222222222', 'beto@correo.com'),
    ('33333333-3333-3333-3333-333333333333', 'carla@correo.com'),
    ('44444444-4444-4444-4444-444444444444', 'elena@correo.com');

-- Elena keeps her books in dollars.
insert into public.users (id, uid, name, base_currency, timezone, created_at, updated_at)
values
    ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111',
     'Ana', 'CLP', 'America/Santiago', now(), now()),
    ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '22222222-2222-2222-2222-222222222222',
     'Beto', 'CLP', 'America/Santiago', now(), now()),
    ('cccccccc-cccc-cccc-cccc-cccccccccccc', '33333333-3333-3333-3333-333333333333',
     'Carla', 'CLP', 'America/Santiago', now(), now()),
    ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', '44444444-4444-4444-4444-444444444444',
     'Elena', 'USD', 'America/New_York', now(), now());

insert into public.transaction_types (id, user_id, name, icon, color, kind, is_system,
                                      created_at, updated_at)
values
    ('a0000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Salud', '💊', '#64748b', 'EXPENSE', false, now(), now()),
    ('a0000000-0000-0000-0000-000000000099', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Otros', '📦', '#64748b', 'EXPENSE', true, now(), now()),
    ('b0000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'Música', '🎵', '#64748b', 'EXPENSE', false, now(), now()),
    ('b0000000-0000-0000-0000-000000000099', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'Otros', '📦', '#64748b', 'EXPENSE', true, now(), now()),
    ('c0000000-0000-0000-0000-000000000099', 'cccccccc-cccc-cccc-cccc-cccccccccccc',
     'Otros', '📦', '#64748b', 'EXPENSE', true, now(), now()),
    ('e0000000-0000-0000-0000-000000000099', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',
     'Otros', '📦', '#64748b', 'EXPENSE', true, now(), now());

-- Ana is connected with Beto, who reviews what she adjudicates him, with
-- Carla, who takes nothing from her, and with Elena, who takes it all. Fede
-- is just a name in Ana's circle.
insert into public.contacts (id, user_id, linked_user_id, name, status, debt_permission,
                             created_at, updated_at)
values
    ('a9000000-0000-0000-0000-00000000000b', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Beto', 'ACCEPTED', 'AUTOMATIC', now(), now()),
    ('a9000000-0000-0000-0000-00000000000c', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'cccccccc-cccc-cccc-cccc-cccccccccccc', 'Carla', 'ACCEPTED', 'AUTOMATIC', now(), now()),
    ('a9000000-0000-0000-0000-00000000000e', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', 'Elena', 'ACCEPTED', 'AUTOMATIC', now(), now()),
    ('a9000000-0000-0000-0000-00000000000f', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     null, 'Fede', 'NONE', 'NONE', now(), now()),
    ('b9000000-0000-0000-0000-00000000000a', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Anita', 'ACCEPTED', 'MANUAL_REVIEW', now(), now()),
    ('c9000000-0000-0000-0000-00000000000a', 'cccccccc-cccc-cccc-cccc-cccccccccccc',
     'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Ana', 'ACCEPTED', 'NONE', now(), now()),
    ('e9000000-0000-0000-0000-00000000000a', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',
     'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Ana', 'ACCEPTED', 'AUTOMATIC', now(), now());

-- A debt of Ana's from before Fede had an account, owed to her.
insert into public.debts (id, user_id, created_by_user_id, contact_id, direction, type_id, name,
                          currency, amount, exchange_rate, status, approval_status,
                          created_at, updated_at)
values ('d0000000-0000-0000-0000-00000000000f', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a9000000-0000-0000-0000-00000000000f',
        'RECEIVABLE', 'a0000000-0000-0000-0000-000000000001', 'Asado', 'CLP', 12000, 1,
        'OPEN', 'AUTO', now(), now());

-- Ana, signed in.
set local role authenticated;
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

select lives_ok(
    $$
        insert into public.debts (id, user_id, created_by_user_id, contact_id, shared_id,
                                  direction, type_id, name, currency, amount, exchange_rate,
                                  status, approval_status, due_date, created_at, updated_at)
        values ('d0000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a9000000-0000-0000-0000-00000000000b',
                'd0000000-0000-0000-0000-0000000000ff', 'RECEIVABLE',
                'a0000000-0000-0000-0000-000000000001', 'Farmacia', 'CLP', 30000, 1,
                'OPEN', 'ACCEPTED', '2026-11-05', now(), now())
    $$,
    'a debt with a linked person is registered as any other'
);

select is(
    (select row(shared_id, approval_status)::text from public.debts
     where id = 'd0000000-0000-0000-0000-000000000001'),
    row('d0000000-0000-0000-0000-000000000001'::uuid, 'PENDING')::text,
    'and is shared, waiting for the other side, whatever the upload said of either'
);

select is(
    (select count(*) from public.debts where user_id <> 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
    0::bigint,
    'the creator does not see the mirror'
);

-- Beto.
set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

select is(
    (select row(created_by_user_id, contact_id, direction, type_id, name, amount, due_date,
                approval_status)::text
     from public.debts where shared_id = 'd0000000-0000-0000-0000-000000000001'),
    row('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid,
        'b9000000-0000-0000-0000-00000000000a'::uuid, 'PAYABLE',
        'b0000000-0000-0000-0000-000000000099'::uuid, 'Farmacia', 30000::numeric,
        '2026-11-05'::date, 'PENDING')::text,
    'the other side gets it the other way around, with their person, in their wildcard'
);

select is(
    (select count(*) from public.debts where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
    0::bigint,
    'and does not see the creator''s row'
);

update public.debts
set amount = 1, name = 'Nada', type_id = 'b0000000-0000-0000-0000-000000000001',
    deleted_at = now(), updated_at = now() + interval '1 second'
where shared_id = 'd0000000-0000-0000-0000-000000000001';

select is(
    (select row(amount, name, deleted_at, type_id)::text from public.debts
     where shared_id = 'd0000000-0000-0000-0000-000000000001'),
    row(30000::numeric, 'Farmacia', null::timestamptz,
        'b0000000-0000-0000-0000-000000000001'::uuid)::text,
    'the other side moves it to a category of theirs, but neither edits nor deletes it (RF9)'
);

-- Accepting it goes up as any edit, through the upload.
select is(
    public.push_changes(jsonb_build_object('rows', jsonb_build_object('debts', jsonb_build_array(
        (select to_jsonb(d) - 'base_amount' - 'paid_base_amount' - 'synced_at'
             || jsonb_build_object('approval_status', 'ACCEPTED',
                                   'decision_at', now() + interval '2 seconds',
                                   'updated_at', now() + interval '2 seconds')
         from public.debts d where d.shared_id = 'd0000000-0000-0000-0000-000000000001')
    )))) -> 'stale',
    '[]'::jsonb,
    'the other side uploads its answer'
);

select is(
    (select approval_status from public.debts
     where shared_id = 'd0000000-0000-0000-0000-000000000001'),
    'ACCEPTED',
    'and accepts it'
);

-- Ana sees the answer, and raises the amount.
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

select is(
    (select approval_status from public.debts where id = 'd0000000-0000-0000-0000-000000000001'),
    'ACCEPTED',
    'the creator sees the answer'
);

update public.debts
set approval_status = 'AUTO', updated_at = now() + interval '3 seconds'
where id = 'd0000000-0000-0000-0000-000000000001';

select is(
    (select approval_status from public.debts where id = 'd0000000-0000-0000-0000-000000000001'),
    'ACCEPTED',
    'but cannot give it herself'
);

update public.debts set amount = 40000, updated_at = now() + interval '4 seconds'
where id = 'd0000000-0000-0000-0000-000000000001';

select is(
    (select row(approval_status, terms_at)::text from public.debts
     where id = 'd0000000-0000-0000-0000-000000000001'),
    row('PENDING', now() + interval '4 seconds')::text,
    'raising it under manual review asks again, and stamps the terms (RF8)'
);

set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

select is(
    (select row(amount, approval_status)::text from public.debts
     where shared_id = 'd0000000-0000-0000-0000-000000000001'),
    row(40000::numeric, 'PENDING')::text,
    'the other side sees the new amount, waiting for an answer again'
);

-- An acceptance given offline before the raise, uploaded after it.
update public.debts
set approval_status = 'ACCEPTED', decision_at = now() + interval '3 seconds',
    updated_at = now() + interval '5 seconds'
where shared_id = 'd0000000-0000-0000-0000-000000000001';

select is(
    (select approval_status from public.debts
     where shared_id = 'd0000000-0000-0000-0000-000000000001'),
    'PENDING',
    'an answer given before the terms changed does not accept the new ones'
);

update public.debts
set approval_status = 'ACCEPTED', decision_at = now() + interval '6 seconds',
    updated_at = now() + interval '6 seconds'
where shared_id = 'd0000000-0000-0000-0000-000000000001';

set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

update public.debts
set amount = 35000, name = 'Farmacia y más', updated_at = now() + interval '7 seconds'
where id = 'd0000000-0000-0000-0000-000000000001';

set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

select is(
    (select row(amount, name, approval_status)::text from public.debts
     where shared_id = 'd0000000-0000-0000-0000-000000000001'),
    row(35000::numeric, 'Farmacia y más', 'ACCEPTED')::text,
    'lowering it or renaming it applies directly, without asking again'
);

select is(
    (select updated_at from public.debts where shared_id = 'd0000000-0000-0000-0000-000000000001'),
    now() + interval '6 seconds',
    'and does not move the other side''s own stamp, so their own edits still win'
);

update public.debts
set approval_status = 'REJECTED', decision_at = now() + interval '8 seconds',
    updated_at = now() + interval '8 seconds'
where shared_id = 'd0000000-0000-0000-0000-000000000001';

set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

select is(
    (select row(d.approval_status, n.kind, n.name, n.subject)::text
     from public.debts d
     join public.notifications n on n.debt_id = d.id and n.kind = 'DEBT_REJECTED'
     where d.id = 'd0000000-0000-0000-0000-000000000001'),
    row('REJECTED', 'DEBT_REJECTED', 'Beto', 'Farmacia y más')::text,
    'rejecting it reaches the creator, who is told'
);

update public.debts set deleted_at = now(), updated_at = now() + interval '9 seconds'
where id = 'd0000000-0000-0000-0000-000000000001';

set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

select is(
    (select row(d.deleted_at is not null, n.kind, n.name)::text
     from public.debts d
     join public.notifications n on n.debt_id = d.id and n.kind = 'DEBT_DELETED'
     where d.shared_id = 'd0000000-0000-0000-0000-000000000001'),
    row(true, 'DEBT_DELETED', 'Anita')::text,
    'deleting it removes it for both, and the other side is told (RF9)'
);

-- Beto lets Ana's debts count without review from now on.
update public.contacts set debt_permission = 'AUTOMATIC', updated_at = now() + interval '1 second'
where id = 'b9000000-0000-0000-0000-00000000000a';

set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

insert into public.debts (id, user_id, created_by_user_id, contact_id, direction, type_id, name,
                          currency, amount, exchange_rate, status, approval_status,
                          created_at, updated_at)
values
    ('d0000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a9000000-0000-0000-0000-00000000000b',
     'PAYABLE', 'a0000000-0000-0000-0000-000000000001', 'Préstamo', 'CLP', 50000, 1,
     'OPEN', 'AUTO', now(), now()),
    ('d0000000-0000-0000-0000-000000000003', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a9000000-0000-0000-0000-00000000000c',
     'RECEIVABLE', 'a0000000-0000-0000-0000-000000000001', 'Cine', 'CLP', 8000, 1,
     'OPEN', 'AUTO', now(), now()),
    ('d0000000-0000-0000-0000-000000000004', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a9000000-0000-0000-0000-00000000000e',
     'RECEIVABLE', 'a0000000-0000-0000-0000-000000000001', 'Hotel', 'CLP', 90000, 1,
     'OPEN', 'AUTO', now(), now());

select is(
    (select approval_status from public.debts where id = 'd0000000-0000-0000-0000-000000000002'),
    'ACCEPTED',
    'with the automatic permission, a shared debt counts right away'
);

select is(
    (select shared_id from public.debts where id = 'd0000000-0000-0000-0000-000000000003'),
    null::uuid,
    'a person who takes nothing from the creator gets no mirror'
);

select is(
    (select approval_status from public.debts where id = 'd0000000-0000-0000-0000-000000000004'),
    'PENDING',
    'one in another base currency waits for the other side''s rate, whatever the permission'
);

set local request.jwt.claims = '{"sub": "44444444-4444-4444-4444-444444444444", "role": "authenticated"}';

select is(
    (select row(currency, exchange_rate, approval_status)::text from public.debts
     where shared_id = 'd0000000-0000-0000-0000-000000000004'),
    row('CLP', 1::numeric, 'PENDING')::text,
    'and arrives in its own currency, for the other side to set the rate'
);

select lives_ok(
    $$
        update public.debts
        set exchange_rate = 0.0011, approval_status = 'ACCEPTED',
            decision_at = now() + interval '1 second', updated_at = now() + interval '1 second'
        where shared_id = 'd0000000-0000-0000-0000-000000000004'
    $$,
    'the other side accepts it with their rate'
);

select is(
    (select row(exchange_rate, base_amount, approval_status)::text from public.debts
     where shared_id = 'd0000000-0000-0000-0000-000000000004'),
    row(0.0011::numeric, 99.0000::numeric, 'ACCEPTED')::text,
    'which converts it to their base currency'
);

-- Fede gets an account and connects with Ana, who shares the debt they had.
set local role postgres;
insert into auth.users (id, email)
values ('55555555-5555-5555-5555-555555555555', 'fede@correo.com');
insert into public.users (id, uid, name, base_currency, timezone, created_at, updated_at)
values ('ffffffff-ffff-ffff-ffff-ffffffffffff', '55555555-5555-5555-5555-555555555555',
        'Fede', 'CLP', 'America/Santiago', now(), now());
insert into public.transaction_types (id, user_id, name, icon, color, kind, is_system,
                                      created_at, updated_at)
values ('f0000000-0000-0000-0000-000000000099', 'ffffffff-ffff-ffff-ffff-ffffffffffff',
        'Otros', '📦', '#64748b', 'EXPENSE', true, now(), now());
insert into public.contacts (id, user_id, linked_user_id, name, status, debt_permission,
                             created_at, updated_at)
values ('f9000000-0000-0000-0000-00000000000a', 'ffffffff-ffff-ffff-ffff-ffffffffffff',
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Ana', 'ACCEPTED', 'AUTOMATIC', now(), now());
update public.contacts
set linked_user_id = 'ffffffff-ffff-ffff-ffff-ffffffffffff', status = 'ACCEPTED'
where id = 'a9000000-0000-0000-0000-00000000000f';

set local role authenticated;
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

select is(
    (select shared_id from public.debts where id = 'd0000000-0000-0000-0000-00000000000f'),
    null::uuid,
    'a debt from before the connection is not shared by itself (decision 117)'
);

select lives_ok(
    $$ select public.share_debt('d0000000-0000-0000-0000-00000000000f') $$,
    'but its creator can share it'
);

select throws_ok(
    $$ select public.share_debt('d0000000-0000-0000-0000-00000000000f') $$,
    '23514',
    'debt_unavailable',
    'only once'
);

select throws_ok(
    $$ select public.share_debt('d0000000-0000-0000-0000-000000000003') $$,
    '23514',
    'debt_not_shared',
    'nor with someone who takes nothing from the creator'
);

-- Beto unlinks Ana: each keeps their own row of the loan.
set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';
select public.unlink_contact('b9000000-0000-0000-0000-00000000000a');

select is(
    (select row(created_by_user_id, shared_id)::text from public.debts
     where name = 'Préstamo'),
    row('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'::uuid, null::uuid)::text,
    'once the connection breaks, the other side''s row is a debt of their own'
);

update public.debts set amount = 45000, updated_at = now() + interval '20 seconds'
where name = 'Préstamo';

select is(
    (select amount from public.debts where name = 'Préstamo'),
    45000::numeric,
    'which they edit whole (RF9)'
);

set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

select is(
    (select row(shared_id, amount)::text from public.debts
     where id = 'd0000000-0000-0000-0000-000000000002'),
    row(null::uuid, 50000::numeric)::text,
    'and the creator''s stops being shared, untouched by the other side'
);

-- Ana deletes her whole account: Elena keeps her hotel.
set local role postgres;
delete from public.users where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

select is(
    (select row(user_id, created_by_user_id, shared_id)::text from public.debts
     where name = 'Hotel' and user_id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'),
    row('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'::uuid,
        'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'::uuid, null::uuid)::text,
    'deleting the creator''s account leaves the other side with a debt of their own'
);

select * from finish();

rollback;
