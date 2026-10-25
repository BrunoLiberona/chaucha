-- RF9 · Row level security on `public.debts`, and the rules that keep a debt
-- meaningful: of the same user as its person, category, item and payments,
-- its paid amount derived from what pays it, and a person with open debts
-- kept from being purged.
--
-- Run with `supabase test db`, which needs the local stack up.

begin;

-- See rls_accounts.test.sql: this is what lets it run against the hosted project.
set local role postgres;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;

select plan(29);

select table_privs_are(
    'public', 'debts', 'authenticated',
    array['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
    'a signed-in user gets exactly the privileges the policies filter on debts'
);

select table_privs_are(
    'public', 'debts', 'anon',
    array[]::text[],
    'the anon key gets no privileges on debts'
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

-- Each one's account, category, a person of their circle and a purchase,
-- created as superuser before anyone signs in.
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
    ('a0000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Otros', '🧾', '#64748b', 'EXPENSE', true, now(), now()),
    ('b0000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'Salud', '💊', '#64748b', 'EXPENSE', false, now(), now());

insert into public.contacts (id, user_id, name, status, debt_permission, created_at, updated_at)
values
    ('a9000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Carla', 'NONE', 'NONE', now(), now()),
    ('a9000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Daniela', 'NONE', 'NONE', now(), now()),
    ('b9000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'Esteban', 'NONE', 'NONE', now(), now());

insert into public.transactions (id, user_id, account_id, name, timestamp, created_at, updated_at)
values
    ('a5000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'a3000000-0000-0000-0000-000000000001', 'Farmacia', now(), now(), now()),
    ('b5000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'b3000000-0000-0000-0000-000000000001', 'Farmacia', now(), now(), now());

insert into public.transaction_items (id, user_id, transaction_id, type_id, name, currency,
                                      quantity, amount, exchange_rate, position,
                                      created_at, updated_at)
values
    ('a6000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'a5000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001',
     'Farmacia', 'CLP', 1, -30000, 1, 0, now(), now()),
    ('b6000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'b5000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001',
     'Farmacia', 'CLP', 1, -30000, 1, 0, now(), now());

insert into public.debts (id, user_id, created_by_user_id, contact_id, direction, type_id, name,
                          currency, amount, exchange_rate, status, approval_status,
                          created_at, updated_at)
values ('b8000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'b9000000-0000-0000-0000-000000000001',
        'PAYABLE', 'b0000000-0000-0000-0000-000000000001', 'De Beto', 'CLP', 1000, 1, 'OPEN',
        'AUTO', now(), now());

-- Ana, signed in.
set local role authenticated;
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

select lives_ok(
    $$
        insert into public.debts (id, user_id, created_by_user_id, contact_id, direction,
                                  type_id, name, currency, amount, exchange_rate, status,
                                  approval_status, due_date, origin_id, created_at, updated_at)
        values
            ('a8000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
             'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a9000000-0000-0000-0000-000000000001',
             'PAYABLE', 'a0000000-0000-0000-0000-000000000001', 'Dentista', 'CLP', 20000, 1,
             'OPEN', 'AUTO', '2026-10-20', null, now(), now()),
            ('a8000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
             'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a9000000-0000-0000-0000-000000000002',
             'RECEIVABLE', 'a0000000-0000-0000-0000-000000000001', 'Farmacia', 'CLP', 15000, 1,
             'OPEN', 'AUTO', null, 'a6000000-0000-0000-0000-000000000001', now(), now())
    $$,
    'a signed-in user can register debts, and adjudicate one from an item of theirs'
);

select is(
    (select count(*) from public.debts),
    2::bigint,
    'and sees only their own debts'
);

select throws_ok(
    $$
        insert into public.debts (id, user_id, created_by_user_id, contact_id, direction,
                                  type_id, name, currency, amount, exchange_rate, status,
                                  approval_status, created_at, updated_at)
        values ('b8000000-0000-0000-0000-000000000002', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
                'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'b9000000-0000-0000-0000-000000000001',
                'PAYABLE', 'b0000000-0000-0000-0000-000000000001', 'Intrusa', 'CLP', 1, 1,
                'OPEN', 'AUTO', now(), now())
    $$,
    '42501',
    null,
    'nobody can register a debt for another user'
);

select lives_ok(
    $$
        insert into public.debts (id, user_id, created_by_user_id, contact_id, direction,
                                  type_id, name, currency, amount, exchange_rate, status,
                                  approval_status, created_at, updated_at)
        values ('a8000000-0000-0000-0000-000000000003', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'a9000000-0000-0000-0000-000000000001',
                'PAYABLE', 'a0000000-0000-0000-0000-000000000001', 'Ajena', 'CLP', 1, 1,
                'OPEN', 'AUTO', now(), now())
    $$,
    'a debt that says someone else created it is still registered'
);

select is(
    (select created_by_user_id from public.debts where id = 'a8000000-0000-0000-0000-000000000003'),
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid,
    'but as its owner''s: only the server writes the mirror of a shared debt (decision 114)'
);

select throws_ok(
    $$
        insert into public.debts (id, user_id, created_by_user_id, contact_id, direction,
                                  type_id, name, currency, amount, exchange_rate, status,
                                  approval_status, created_at, updated_at)
        values ('a8000000-0000-0000-0000-000000000004', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a9000000-0000-0000-0000-000000000001',
                'PAYABLE', 'a0000000-0000-0000-0000-000000000001', 'Cero', 'CLP', 0, 1,
                'OPEN', 'AUTO', now(), now())
    $$,
    '23514',
    null,
    'a debt is for more than zero'
);

select throws_ok(
    $$
        insert into public.debts (id, user_id, created_by_user_id, contact_id, direction,
                                  type_id, name, currency, amount, exchange_rate, status,
                                  approval_status, created_at, updated_at)
        values ('a8000000-0000-0000-0000-000000000005', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a9000000-0000-0000-0000-000000000001',
                'SIDEWAYS', 'a0000000-0000-0000-0000-000000000001', 'Rara', 'CLP', 1, 1,
                'OPEN', 'AUTO', now(), now())
    $$,
    '23514',
    null,
    'and is owed either to the user or by the user'
);

-- Foreign key checks bypass RLS: these are the doors a plain key leaves open.
select throws_ok(
    $$
        insert into public.debts (id, user_id, created_by_user_id, contact_id, direction,
                                  type_id, name, currency, amount, exchange_rate, status,
                                  approval_status, created_at, updated_at)
        values ('a8000000-0000-0000-0000-000000000006', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'b9000000-0000-0000-0000-000000000001',
                'PAYABLE', 'a0000000-0000-0000-0000-000000000001', 'Ajena', 'CLP', 1, 1,
                'OPEN', 'AUTO', now(), now())
    $$,
    '23503',
    null,
    'a debt cannot be with a person of another user''s circle'
);

set constraints all immediate;

select throws_ok(
    $$
        insert into public.debts (id, user_id, created_by_user_id, contact_id, direction,
                                  type_id, name, currency, amount, exchange_rate, status,
                                  approval_status, created_at, updated_at)
        values ('a8000000-0000-0000-0000-000000000007', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a9000000-0000-0000-0000-000000000001',
                'PAYABLE', 'b0000000-0000-0000-0000-000000000001', 'Ajena', 'CLP', 1, 1,
                'OPEN', 'AUTO', now(), now())
    $$,
    '23503',
    null,
    'nor in a category of another user'
);

select throws_ok(
    $$
        insert into public.debts (id, user_id, created_by_user_id, contact_id, direction,
                                  type_id, name, currency, amount, exchange_rate, status,
                                  approval_status, origin_id, created_at, updated_at)
        values ('a8000000-0000-0000-0000-000000000008', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a9000000-0000-0000-0000-000000000001',
                'RECEIVABLE', 'a0000000-0000-0000-0000-000000000001', 'Ajena', 'CLP', 1, 1,
                'OPEN', 'AUTO', 'b6000000-0000-0000-0000-000000000001', now(), now())
    $$,
    '23503',
    null,
    'nor adjudicated from an item of another user'
);

select throws_ok(
    $$
        insert into public.transactions (id, user_id, account_id, name, timestamp, paid_debt_id,
                                         created_at, updated_at)
        values ('a5000000-0000-0000-0000-000000000009', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'a3000000-0000-0000-0000-000000000001', 'Pago ajeno', now(),
                'b8000000-0000-0000-0000-000000000001', now(), now())
    $$,
    '23503',
    null,
    'nor can a transaction pay a debt of another user'
);

-- Constraints are immediate from here on, so each payment goes in as one
-- statement with its item, as RF12 will write it in one transaction.
create function pg_temp.pay(payment uuid, debt uuid, amount numeric, currency text)
    returns void
    language sql
as $$
    with paid as (
        insert into public.transactions (id, user_id, account_id, name, timestamp, paid_debt_id,
                                         created_at, updated_at)
        values (payment, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'a3000000-0000-0000-0000-000000000001', 'Pago', now(), debt, now(), now())
        returning id
    )
    insert into public.transaction_items (id, user_id, transaction_id, type_id, name, currency,
                                          quantity, amount, exchange_rate, position,
                                          created_at, updated_at)
    select gen_random_uuid(), 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', id,
           'a0000000-0000-0000-0000-000000000001', 'Pago', currency, 1, amount,
           case when currency = 'CLP' then 1 else 950 end, 0, now(), now()
    from paid;
$$;

-- A payment of 5.000 out of the account.
select pg_temp.pay('a5000000-0000-0000-0000-000000000002',
                   'a8000000-0000-0000-0000-000000000001', -5000, 'CLP');

select results_eq(
    $$
        select paid_amount, paid_base_amount, status from public.debts
        where id = 'a8000000-0000-0000-0000-000000000001'
    $$,
    $$ values (5000::numeric, 5000::numeric, 'PARTIALLY_PAID'::text) $$,
    'what was paid of a debt is derived from what pays it'
);

update public.debts set paid_amount = 999 where id = 'a8000000-0000-0000-0000-000000000001';

select is(
    (select paid_amount from public.debts where id = 'a8000000-0000-0000-0000-000000000001'),
    5000::numeric,
    'and never taken from what the client sends (decision 17)'
);

-- A second payment, made on another device, covers the rest.
select pg_temp.pay('a5000000-0000-0000-0000-000000000003',
                   'a8000000-0000-0000-0000-000000000001', -15000, 'CLP');

select results_eq(
    $$
        select paid_amount, status from public.debts
        where id = 'a8000000-0000-0000-0000-000000000001'
    $$,
    $$ values (20000::numeric, 'PAID'::text) $$,
    'two payments add up, and the debt is paid once they cover it'
);

update public.transactions set deleted_at = now()
where id = 'a5000000-0000-0000-0000-000000000003';

select results_eq(
    $$
        select paid_amount, status from public.debts
        where id = 'a8000000-0000-0000-0000-000000000001'
    $$,
    $$ values (5000::numeric, 'PARTIALLY_PAID'::text) $$,
    'a deleted payment stops counting'
);

-- Collecting what is owed to the user: money coming in.
select pg_temp.pay('a5000000-0000-0000-0000-000000000004',
                   'a8000000-0000-0000-0000-000000000002', 15000, 'CLP');

select is(
    (select status from public.debts where id = 'a8000000-0000-0000-0000-000000000002'),
    'PAID',
    'a debt owed to the user is collected with money coming in'
);

select throws_ok(
    $$
        select pg_temp.pay('a5000000-0000-0000-0000-000000000005',
                           'a8000000-0000-0000-0000-000000000001', -5, 'USD')
    $$,
    '23514',
    null,
    'a debt is paid in its own currency until RF11'
);

update public.debts set status = 'CANCELLED' where id = 'a8000000-0000-0000-0000-000000000001';
update public.transactions set deleted_at = null
where id = 'a5000000-0000-0000-0000-000000000003';

select is(
    (select status from public.debts where id = 'a8000000-0000-0000-0000-000000000001'),
    'CANCELLED',
    'a cancelled debt stays cancelled whatever is paid'
);

-- Beto, signed in.
set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

select is(
    (select count(*) from public.debts),
    1::bigint,
    'another user sees only their own debts'
);

with changed as (
    update public.debts set amount = 1
    where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    returning 1
)
select is(count(*), 0::bigint, 'and cannot edit debts not theirs') from changed;

with removed as (
    delete from public.debts where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    returning 1
)
select is(count(*), 0::bigint, 'nor remove them') from removed;

-- Ana again: purging people (MODEL.md § Contact).
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

insert into public.debts (id, user_id, created_by_user_id, contact_id, direction, type_id, name,
                          currency, amount, exchange_rate, status, approval_status,
                          created_at, updated_at)
values ('a8000000-0000-0000-0000-000000000009', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a9000000-0000-0000-0000-000000000002',
        'PAYABLE', 'a0000000-0000-0000-0000-000000000001', 'Abierta', 'CLP', 1000, 1, 'OPEN',
        'AUTO', now(), now());

select throws_ok(
    $$ delete from public.contacts where id = 'a9000000-0000-0000-0000-000000000002' $$,
    '23001',
    null,
    'a person with an open debt cannot be purged'
);

update public.debts set deleted_at = now() where id = 'a8000000-0000-0000-0000-000000000009';
delete from public.contacts where id = 'a9000000-0000-0000-0000-000000000002';

select results_eq(
    $$
        select id::text, contact_id from public.debts
        where id in ('a8000000-0000-0000-0000-000000000002', 'a8000000-0000-0000-0000-000000000009')
        order by id
    $$,
    $$
        values ('a8000000-0000-0000-0000-000000000002', null::uuid),
               ('a8000000-0000-0000-0000-000000000009', null::uuid)
    $$,
    'purging a person leaves their settled debts without them'
);

-- Purging a category reassigns its debts first (decision 13).
select throws_ok(
    $$ delete from public.transaction_types where id = 'a0000000-0000-0000-0000-000000000001' $$,
    '23503',
    null,
    'a category is not purged without reassigning its debts first'
);

select lives_ok(
    $$
        update public.transaction_items set type_id = 'a0000000-0000-0000-0000-000000000002'
        where type_id = 'a0000000-0000-0000-0000-000000000001';
        update public.debts set type_id = 'a0000000-0000-0000-0000-000000000002'
        where type_id = 'a0000000-0000-0000-0000-000000000001';
        delete from public.transaction_types where id = 'a0000000-0000-0000-0000-000000000001';
    $$,
    'and is once they go to the wildcard'
);

-- Removing a debt for good leaves its payments as manual ones.
delete from public.debts where id = 'a8000000-0000-0000-0000-000000000001';

select is(
    (select count(*) from public.transactions
     where id = 'a5000000-0000-0000-0000-000000000002' and paid_debt_id is null),
    1::bigint,
    'removing a debt for good keeps its payments, as manual ones'
);

-- Deleting a user takes everything along, open debts and their people included.
-- Deferred again, as in production: the cascade reaches the categories before
-- the items that use them.
set local role postgres;
set constraints all deferred;
delete from public.users where id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

select is(
    (select count(*) from public.debts where user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
    0::bigint,
    'deleting a user takes their open debts and their people along'
);

select * from finish();

rollback;
