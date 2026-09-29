-- RF3 · Row level security on `public.transaction_types` and its budgets.
--
-- Types compare `user_id` with `current_user_id()` (decision 20), and budgets
-- have no `user_id` at all: they are reached through their type. That second
-- indirection is the one that could leak, so it is tested through the same
-- doors a client uses.
--
-- Run with `supabase test db`, which needs the local stack up.

begin;

-- See rls_accounts.test.sql: this is what lets it run against the hosted project.
set local role postgres;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;

select plan(23);

select table_privs_are(
    'public', 'transaction_types', 'authenticated',
    array['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
    'a signed-in user gets exactly the privileges the policies filter on types'
);

select table_privs_are(
    'public', 'budget_rules', 'authenticated',
    array['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
    'and on constant budgets'
);

select table_privs_are(
    'public', 'budgets', 'authenticated',
    array['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
    'and on month budgets'
);

select table_privs_are(
    'public', 'transaction_types', 'anon',
    array[]::text[],
    'the anon key gets no privileges on types'
);

select table_privs_are(
    'public', 'budgets', 'anon',
    array[]::text[],
    'nor on budgets'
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

-- Beto's type and its budgets, created as superuser before anyone signs in.
insert into public.transaction_types (id, user_id, name, icon, color, kind, created_at, updated_at)
values ('b0000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        'Comida de Beto', '🍽️', '#f97316', 'EXPENSE', now(), now());

insert into public.budget_rules (id, type_id, valid_from, amount, created_at, updated_at)
values ('b1000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001',
        '2026-01', 300000, now(), now());

insert into public.budgets (id, type_id, year, month, amount, created_at, updated_at)
values ('b2000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001',
        2026, 9, 250000, now(), now());

-- Ana, signed in.
set local role authenticated;
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

select lives_ok(
    $$
        insert into public.transaction_types (id, user_id, name, icon, color, kind, is_system,
                                              created_at, updated_at)
        values ('a0000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'Otros', '📦', '#64748b', 'EXPENSE', true, now(), now()),
               ('a0000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'Comida', '🍽️', '#f97316', 'EXPENSE', false, now(), now())
    $$,
    'a signed-in user can insert types of their own, a wildcard among them'
);

select lives_ok(
    $$
        insert into public.transaction_types (id, user_id, parent_id, name, icon, color, kind,
                                              created_at, updated_at)
        values ('a0000000-0000-0000-0000-000000000003', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'a0000000-0000-0000-0000-000000000002', 'Delivery', '🛵', '#f97316',
                'EXPENSE', now(), now())
    $$,
    'and a child under one of them'
);

select lives_ok(
    $$
        insert into public.budget_rules (id, type_id, valid_from, amount, created_at, updated_at)
        values ('a1000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000003',
                '2026-08', 100000, now(), now())
    $$,
    'and a budget on their own type'
);

select throws_ok(
    $$
        insert into public.transaction_types (id, user_id, name, icon, color, kind,
                                              created_at, updated_at)
        values ('a0000000-0000-0000-0000-000000000009', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
                'Plantado', '📦', '#64748b', 'EXPENSE', now(), now())
    $$,
    '42501',
    null,
    'nobody can insert a type under another user'
);

-- Foreign key checks bypass RLS: these are the doors a plain key leaves open.
select throws_ok(
    $$
        insert into public.transaction_types (id, user_id, parent_id, name, icon, color, kind,
                                              created_at, updated_at)
        values ('a0000000-0000-0000-0000-000000000004', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'b0000000-0000-0000-0000-000000000001', 'Colgada', '📦', '#64748b',
                'EXPENSE', now(), now())
    $$,
    '23503',
    null,
    'a type cannot hang from a type of another user'
);

select throws_ok(
    $$
        insert into public.budgets (id, type_id, year, month, amount, created_at, updated_at)
        values ('a2000000-0000-0000-0000-000000000009', 'b0000000-0000-0000-0000-000000000001',
                2026, 10, 1, now(), now())
    $$,
    '42501',
    null,
    'nobody can put a budget on another user''s type'
);

select throws_ok(
    $$
        insert into public.transaction_types (id, user_id, name, icon, color, kind, is_system,
                                              created_at, updated_at)
        values ('a0000000-0000-0000-0000-000000000005', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'Otros bis', '📦', '#64748b', 'EXPENSE', true, now(), now())
    $$,
    '23505',
    null,
    'a user has a single wildcard per kind'
);

select throws_ok(
    $$
        update public.transaction_types set deleted_at = now()
        where id = 'a0000000-0000-0000-0000-000000000001'
    $$,
    '23514',
    null,
    'a wildcard cannot be deleted'
);

select is(
    (select count(*) from public.transaction_types),
    3::bigint,
    'a user sees only their own types'
);

select is(
    (select count(*) from public.budget_rules) + (select count(*) from public.budgets),
    1::bigint,
    'and only the budgets of their own types'
);

-- Beto, signed in.
set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

with changed as (
    update public.budget_rules set amount = 0
    where type_id = 'a0000000-0000-0000-0000-000000000003'
    returning 1
)
select is(count(*), 0::bigint, 'another user cannot edit budgets that are not theirs')
from changed;

select throws_ok(
    $$
        update public.budget_rules set type_id = 'a0000000-0000-0000-0000-000000000003'
        where id = 'b1000000-0000-0000-0000-000000000001'
    $$,
    '42501',
    null,
    'nor move a budget of their own onto a type that is not theirs'
);

with removed as (
    delete from public.transaction_types where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    returning 1
)
select is(count(*), 0::bigint, 'another user cannot purge types that are not theirs')
from removed;

-- Ana again: purging the parent, as the client does once it is deleted.
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

delete from public.transaction_types where id = 'a0000000-0000-0000-0000-000000000002';

select is(
    (select parent_id from public.transaction_types
     where id = 'a0000000-0000-0000-0000-000000000003'),
    null,
    'purging a parent promotes its child to a root'
);

select is(
    (select count(*) from public.budget_rules
     where type_id = 'a0000000-0000-0000-0000-000000000003'),
    1::bigint,
    'and the child keeps its budget'
);

delete from public.transaction_types where id = 'a0000000-0000-0000-0000-000000000003';

select is(
    (select count(*) from public.budget_rules),
    0::bigint,
    'purging a type takes its budgets with it'
);

-- Nobody signed in.
set local role anon;
set local request.jwt.claims = '';

select throws_ok(
    'select count(*) from public.budgets',
    '42501',
    null,
    'the anon key on its own cannot even query budgets'
);

set local role postgres;

select is(
    (select amount from public.budget_rules where id = 'b1000000-0000-0000-0000-000000000001'),
    300000::numeric,
    'and Beto''s budget was never actually touched'
);

select * from finish();

rollback;
