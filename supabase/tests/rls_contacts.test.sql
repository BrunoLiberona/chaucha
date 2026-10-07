-- RF8 · Row level security on `public.contacts` and `public.recurring_splits`,
-- and the rules that keep a split meaningful: one per person and recurrence,
-- both of the same user, a percentage up to 100, and gone with its person or
-- its recurrence.
--
-- Run with `supabase test db`, which needs the local stack up.

begin;

-- See rls_accounts.test.sql: this is what lets it run against the hosted project.
set local role postgres;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;

select plan(20);

select table_privs_are(
    'public', 'contacts', 'authenticated',
    array['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
    'a signed-in user gets exactly the privileges the policies filter on people'
);

select table_privs_are(
    'public', 'recurring_splits', 'authenticated',
    array['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
    'and on splits'
);

select table_privs_are(
    'public', 'contacts', 'anon',
    array[]::text[],
    'the anon key gets no privileges on people'
);

select table_privs_are(
    'public', 'recurring_splits', 'anon',
    array[]::text[],
    'nor on splits'
);

-- Two users whose row ids differ from their auth ids, as decision 18 makes them.
insert into auth.users (id, email)
values
    ('11111111-1111-1111-1111-111111111111', 'ana@correo.com'),
    ('22222222-2222-2222-2222-222222222222', 'beto@correo.com');

insert into public.users (id, uid, name, base_currency, timezone, created_at, updated_at)
values
    ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111',
     'Ana', 'CLP', 'America/Santiago', now(), now()),
    ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '22222222-2222-2222-2222-222222222222',
     'Beto', 'CLP', 'America/Santiago', now(), now());

-- Each one's account, category, recurrence and a person, created as
-- superuser before anyone signs in.
insert into public.accounts (id, user_id, name, institution, type, currency, initial_balance,
                             created_at, updated_at)
values
    ('a3000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Cuenta RUT', 'BancoEstado', 'SIGHT', 'CLP', 0, now(), now()),
    ('b3000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'Cuenta de Beto', 'Santander', 'CHECKING', 'CLP', 0, now(), now());

insert into public.transaction_types (id, user_id, name, icon, color, kind, is_system,
                                      created_at, updated_at)
values
    ('a0000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Salud', '💊', '#64748b', 'EXPENSE', false, now(), now()),
    ('b0000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'Salud', '💊', '#64748b', 'EXPENSE', false, now(), now());

insert into public.recurring_transactions (id, user_id, account_id, type_id, name, currency,
                                           amount, recurrence, start_date, status,
                                           created_at, updated_at)
values
    ('a7000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'a3000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001',
     'Isapre', 'CLP', 80000, 'MONTHLY', '2026-10-28', 'ACTIVE', now(), now()),
    ('b7000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'b3000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001',
     'Isapre', 'CLP', 90000, 'MONTHLY', '2026-10-28', 'ACTIVE', now(), now());

insert into public.contacts (id, user_id, name, status, debt_permission, created_at, updated_at)
values ('b9000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        'Carla', 'NONE', 'NONE', now(), now());

-- Ana, signed in.
set local role authenticated;
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

select lives_ok(
    $$
        insert into public.contacts (id, user_id, name, status, debt_permission,
                                     created_at, updated_at)
        values
            ('a9000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
             'Daniela', 'NONE', 'NONE', now(), now()),
            ('a9000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
             'Esteban', 'NONE', 'NONE', now(), now())
    $$,
    'a signed-in user can add people to their circle with just a name'
);

select is(
    (select count(*) from public.contacts),
    2::bigint,
    'and sees only their own circle'
);

select throws_ok(
    $$
        insert into public.contacts (id, user_id, name, status, debt_permission,
                                     created_at, updated_at)
        values ('b9000000-0000-0000-0000-000000000002', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
                'Intrusa', 'NONE', 'NONE', now(), now())
    $$,
    '42501',
    null,
    'nobody can add a person to the circle of another user'
);

select throws_ok(
    $$
        insert into public.contacts (id, user_id, name, status, debt_permission,
                                     created_at, updated_at)
        values ('a9000000-0000-0000-0000-000000000003', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                '   ', 'NONE', 'NONE', now(), now())
    $$,
    '23514',
    null,
    'a person has a name'
);

select throws_ok(
    $$
        insert into public.contacts (id, user_id, name, status, debt_permission,
                                     created_at, updated_at)
        values ('a9000000-0000-0000-0000-000000000004', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'Fede', 'NONE', 'SOMETIMES', now(), now())
    $$,
    '23514',
    null,
    'the debt permission has three states and no other (RF8)'
);

select lives_ok(
    $$
        insert into public.recurring_splits (id, user_id, recurring_transaction_id, contact_id,
                                             mode, value, created_at, updated_at)
        values
            ('a1000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
             'a7000000-0000-0000-0000-000000000001', 'a9000000-0000-0000-0000-000000000001',
             'PERCENT', 50, now(), now()),
            ('a1000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
             'a7000000-0000-0000-0000-000000000001', 'a9000000-0000-0000-0000-000000000002',
             'FIXED', 10000, now(), now())
    $$,
    'a recurrence can be shared with people of the circle, by percentage or fixed amount'
);

select throws_ok(
    $$
        update public.recurring_splits set value = 120
        where id = 'a1000000-0000-0000-0000-000000000001'
    $$,
    '23514',
    null,
    'a percentage goes up to 100'
);

select throws_ok(
    $$
        insert into public.recurring_splits (id, user_id, recurring_transaction_id, contact_id,
                                             mode, value, created_at, updated_at)
        values ('a1000000-0000-0000-0000-000000000003', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'a7000000-0000-0000-0000-000000000001', 'a9000000-0000-0000-0000-000000000001',
                'FIXED', 1000, now(), now())
    $$,
    '23505',
    null,
    'a person has a single part of a recurrence'
);

-- Foreign key checks bypass RLS: these are the doors a plain key leaves open.
select throws_ok(
    $$
        insert into public.recurring_splits (id, user_id, recurring_transaction_id, contact_id,
                                             mode, value, created_at, updated_at)
        values ('a1000000-0000-0000-0000-000000000004', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'a7000000-0000-0000-0000-000000000001', 'b9000000-0000-0000-0000-000000000001',
                'PERCENT', 10, now(), now())
    $$,
    '23503',
    null,
    'a recurrence cannot be shared with a person of another user''s circle'
);

select throws_ok(
    $$
        insert into public.recurring_splits (id, user_id, recurring_transaction_id, contact_id,
                                             mode, value, created_at, updated_at)
        values ('a1000000-0000-0000-0000-000000000005', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'b7000000-0000-0000-0000-000000000001', 'a9000000-0000-0000-0000-000000000001',
                'PERCENT', 10, now(), now())
    $$,
    '23503',
    null,
    'nor can a split hang from a recurrence of another user'
);

select is(
    (select count(*) from public.recurring_splits),
    2::bigint,
    'a user sees only their own splits'
);

-- Beto, signed in.
set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

with changed as (
    update public.contacts set name = 'Otro nombre'
    where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    returning 1
)
select is(count(*), 0::bigint, 'another user cannot rename people of a circle not theirs')
from changed;

with removed as (
    delete from public.contacts where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    returning 1
)
select is(count(*), 0::bigint, 'nor purge them') from removed;

with changed as (
    update public.recurring_splits set value = 1
    where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    returning 1
)
select is(count(*), 0::bigint, 'nor change their splits') from changed;

-- Ana again: purging a person takes their splits with them (decision 46).
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

delete from public.contacts where id = 'a9000000-0000-0000-0000-000000000001';

select is(
    (select count(*) from public.recurring_splits
     where contact_id = 'a9000000-0000-0000-0000-000000000001'),
    0::bigint,
    'purging a person takes their splits with them'
);

-- Removing a recurrence for good takes the rest of its splits.
delete from public.recurring_transactions where id = 'a7000000-0000-0000-0000-000000000001';

select is(
    (select count(*) from public.recurring_splits),
    0::bigint,
    'removing a recurrence for good takes its splits with it'
);

select * from finish();

rollback;
