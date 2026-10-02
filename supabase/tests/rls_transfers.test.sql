-- RF5 · Row level security on `public.transfers`, and the rules that keep a
-- transfer whole: created with one leg on each of its accounts, both of the
-- same user, and surviving the purge of either account.
--
-- The checks are deferred to commit, and this file rolls back, so they are
-- made immediate: each statement is then checked as it ends. Writing a
-- transfer with its legs therefore takes a single statement here.
--
-- Run with `supabase test db`, which needs the local stack up.

begin;

-- See rls_accounts.test.sql: this is what lets it run against the hosted project.
set local role postgres;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;

select plan(18);

select table_privs_are(
    'public', 'transfers', 'authenticated',
    array['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
    'a signed-in user gets exactly the privileges the policies filter on transfers'
);

select table_privs_are(
    'public', 'transfers', 'anon',
    array[]::text[],
    'the anon key gets no privileges on transfers'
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

-- Two accounts and the Traspaso wildcard each, created as superuser before
-- anyone signs in.
insert into public.accounts (id, user_id, name, institution, type, currency, initial_balance,
                             created_at, updated_at)
values
    ('a3000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Cuenta RUT', 'BancoEstado', 'SIGHT', 'CLP', 0, now(), now()),
    ('a3000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Ahorro', 'BancoEstado', 'SAVINGS', 'CLP', 0, now(), now()),
    ('b3000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'Cuenta de Beto', 'Santander', 'CHECKING', 'CLP', 0, now(), now()),
    ('b3000000-0000-0000-0000-000000000002', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'Ahorro de Beto', 'Santander', 'SAVINGS', 'CLP', 0, now(), now());

insert into public.transaction_types (id, user_id, name, icon, color, kind, is_system,
                                      created_at, updated_at)
values
    ('a0000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Traspaso', '🔁', '#64748b', 'TRANSFER', true, now(), now()),
    ('b0000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'Traspaso', '🔁', '#64748b', 'TRANSFER', true, now(), now());

-- Beto's transfer, with its legs and their items.
insert into public.transfers (id, user_id, from_account_id, to_account_id, "timestamp",
                              created_at, updated_at)
values ('b6000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        'b3000000-0000-0000-0000-000000000001', 'b3000000-0000-0000-0000-000000000002',
        now(), now(), now());

insert into public.transactions (id, user_id, account_id, name, "timestamp", transfer_id,
                                 created_at, updated_at)
values
    ('b4000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'b3000000-0000-0000-0000-000000000001', 'Ahorro', now(),
     'b6000000-0000-0000-0000-000000000001', now(), now()),
    ('b4000000-0000-0000-0000-000000000002', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'b3000000-0000-0000-0000-000000000002', 'Ahorro', now(),
     'b6000000-0000-0000-0000-000000000001', now(), now());

insert into public.transaction_items (id, user_id, transaction_id, type_id, name, currency,
                                      quantity, amount, exchange_rate, created_at, updated_at)
values
    ('b5000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'b4000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001',
     'Ahorro', 'CLP', 1, -50000, 1, now(), now()),
    ('b5000000-0000-0000-0000-000000000002', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'b4000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000001',
     'Ahorro', 'CLP', 1, 50000, 1, now(), now());

-- Beto's transfer is checked now, as superuser: under Ana's session RLS would
-- hide its legs from the check.
set constraints all immediate;

-- Ana, signed in, with every check made per statement.
set local role authenticated;
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';
set constraints all immediate;

select lives_ok(
    $$
        with transfer as (
            insert into public.transfers (id, user_id, from_account_id, to_account_id,
                                          "timestamp", created_at, updated_at)
            values ('a6000000-0000-0000-0000-000000000001',
                    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                    'a3000000-0000-0000-0000-000000000001',
                    'a3000000-0000-0000-0000-000000000002', now(), now(), now())
            returning id
        ), legs as (
            insert into public.transactions (id, user_id, account_id, name, "timestamp",
                                             transfer_id, created_at, updated_at)
            select leg.id, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', leg.account_id, 'Al ahorro',
                   now(), transfer.id, now(), now()
            from transfer, (values
                ('a4000000-0000-0000-0000-000000000001'::uuid,
                 'a3000000-0000-0000-0000-000000000001'::uuid, -100000),
                ('a4000000-0000-0000-0000-000000000002'::uuid,
                 'a3000000-0000-0000-0000-000000000002'::uuid, 100000)
            ) as leg (id, account_id, amount)
            returning id, account_id
        )
        insert into public.transaction_items (id, user_id, transaction_id, type_id, name,
                                              currency, quantity, amount, exchange_rate,
                                              created_at, updated_at)
        select gen_random_uuid(), 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', legs.id,
               'a0000000-0000-0000-0000-000000000001', 'Al ahorro', 'CLP', 1,
               case when legs.account_id = 'a3000000-0000-0000-0000-000000000001'
                    then -100000 else 100000 end,
               1, now(), now()
        from legs
    $$,
    'a signed-in user can register a transfer between their accounts, with its two legs'
);

select throws_ok(
    $$
        with transfer as (
            insert into public.transfers (id, user_id, from_account_id, to_account_id,
                                          "timestamp", created_at, updated_at)
            values ('a6000000-0000-0000-0000-000000000002',
                    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                    'a3000000-0000-0000-0000-000000000001',
                    'a3000000-0000-0000-0000-000000000002', now(), now(), now())
            returning id
        ), leg as (
            insert into public.transactions (id, user_id, account_id, name, "timestamp",
                                             transfer_id, created_at, updated_at)
            select 'a4000000-0000-0000-0000-000000000003', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                   'a3000000-0000-0000-0000-000000000001', 'Coja', now(), id, now(), now()
            from transfer
            returning id
        )
        insert into public.transaction_items (id, user_id, transaction_id, type_id, name,
                                              currency, quantity, amount, exchange_rate,
                                              created_at, updated_at)
        select gen_random_uuid(), 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', id,
               'a0000000-0000-0000-0000-000000000001', 'Coja', 'CLP', 1, -1000, 1, now(), now()
        from leg
    $$,
    '23514',
    null,
    'a transfer with a single leg is refused (decision 3)'
);

select throws_ok(
    $$
        with transfer as (
            insert into public.transfers (id, user_id, from_account_id, to_account_id,
                                          "timestamp", created_at, updated_at)
            values ('a6000000-0000-0000-0000-000000000003',
                    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                    'a3000000-0000-0000-0000-000000000001',
                    'a3000000-0000-0000-0000-000000000002', now(), now(), now())
            returning id
        ), legs as (
            insert into public.transactions (id, user_id, account_id, name, "timestamp",
                                             transfer_id, created_at, updated_at)
            select leg.id, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                   'a3000000-0000-0000-0000-000000000001', 'Torcida', now(), transfer.id,
                   now(), now()
            from transfer, (values
                ('a4000000-0000-0000-0000-000000000004'::uuid, -1000),
                ('a4000000-0000-0000-0000-000000000005'::uuid, 1000)
            ) as leg (id, amount)
            returning id
        )
        insert into public.transaction_items (id, user_id, transaction_id, type_id, name,
                                              currency, quantity, amount, exchange_rate,
                                              created_at, updated_at)
        select gen_random_uuid(), 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', id,
               'a0000000-0000-0000-0000-000000000001', 'Torcida', 'CLP', 1, 1000, 1, now(), now()
        from legs
    $$,
    '23514',
    null,
    'a transfer whose legs are not one on each of its accounts is refused'
);

select throws_ok(
    $$
        insert into public.transfers (id, user_id, from_account_id, to_account_id, "timestamp",
                                      created_at, updated_at)
        values ('a6000000-0000-0000-0000-000000000004', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'a3000000-0000-0000-0000-000000000001', 'a3000000-0000-0000-0000-000000000001',
                now(), now(), now())
    $$,
    '23514',
    null,
    'a transfer from an account to itself is refused'
);

select throws_ok(
    $$
        insert into public.transfers (id, user_id, from_account_id, to_account_id, "timestamp",
                                      created_at, updated_at)
        values ('a6000000-0000-0000-0000-000000000005', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
                'b3000000-0000-0000-0000-000000000001', 'b3000000-0000-0000-0000-000000000002',
                now(), now(), now())
    $$,
    '42501',
    null,
    'nobody can insert a transfer under another user'
);

-- Foreign key checks bypass RLS: these are the doors a plain key leaves open.
select throws_ok(
    $$
        insert into public.transfers (id, user_id, from_account_id, to_account_id, "timestamp",
                                      created_at, updated_at)
        values ('a6000000-0000-0000-0000-000000000006', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'a3000000-0000-0000-0000-000000000001', 'b3000000-0000-0000-0000-000000000001',
                now(), now(), now())
    $$,
    '23503',
    null,
    'a transfer cannot reach an account of another user'
);

select throws_ok(
    $$
        update public.transactions set transfer_id = 'b6000000-0000-0000-0000-000000000001'
        where id = 'a4000000-0000-0000-0000-000000000001'
    $$,
    '23503',
    null,
    'nor can a transaction become a leg of a transfer of another user'
);

select is(
    (select count(*) from public.transfers),
    1::bigint,
    'a user sees only their own transfers'
);

-- A transfer and its legs may also come in separate statements, as long as it
-- is whole by commit.
set constraints all deferred;

insert into public.transfers (id, user_id, from_account_id, to_account_id, "timestamp",
                              created_at, updated_at)
values ('a6000000-0000-0000-0000-000000000007', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'a3000000-0000-0000-0000-000000000002', 'a3000000-0000-0000-0000-000000000001',
        now(), now(), now());

insert into public.transactions (id, user_id, account_id, name, "timestamp", transfer_id,
                                 created_at, updated_at)
values
    ('a4000000-0000-0000-0000-000000000006', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'a3000000-0000-0000-0000-000000000002', 'De vuelta', now(),
     'a6000000-0000-0000-0000-000000000007', now(), now()),
    ('a4000000-0000-0000-0000-000000000007', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'a3000000-0000-0000-0000-000000000001', 'De vuelta', now(),
     'a6000000-0000-0000-0000-000000000007', now(), now());

insert into public.transaction_items (id, user_id, transaction_id, type_id, name, currency,
                                      quantity, amount, exchange_rate, created_at, updated_at)
values
    ('a5000000-0000-0000-0000-000000000006', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'a4000000-0000-0000-0000-000000000006', 'a0000000-0000-0000-0000-000000000001',
     'De vuelta', 'CLP', 1, -20000, 1, now(), now()),
    ('a5000000-0000-0000-0000-000000000007', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'a4000000-0000-0000-0000-000000000007', 'a0000000-0000-0000-0000-000000000001',
     'De vuelta', 'CLP', 1, 20000, 1, now(), now());

select lives_ok(
    'set constraints all immediate',
    'a transfer and its legs written in separate statements are whole by commit'
);

-- Deleting is a tombstone on the transfer and both legs.
select lives_ok(
    $$
        with transfer as (
            update public.transfers set deleted_at = now()
            where id = 'a6000000-0000-0000-0000-000000000007'
            returning id
        )
        update public.transactions set deleted_at = now()
        where transfer_id in (select id from transfer)
    $$,
    'a transfer can be deleted with both legs'
);

-- Beto, signed in.
set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

with changed as (
    update public.transfers set to_account_id = null
    where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    returning 1
)
select is(count(*), 0::bigint, 'another user cannot edit transfers that are not theirs')
from changed;

with removed as (
    delete from public.transfers where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    returning 1
)
select is(count(*), 0::bigint, 'nor remove them') from removed;

-- Ana again: purging an account keeps the transfer and both of its legs.
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

delete from public.accounts where id = 'a3000000-0000-0000-0000-000000000002';

select results_eq(
    $$
        select from_account_id, to_account_id, deleted_at from public.transfers
        where id = 'a6000000-0000-0000-0000-000000000001'
    $$,
    $$ values ('a3000000-0000-0000-0000-000000000001'::uuid, null::uuid, null::timestamptz) $$,
    'purging an account leaves only its side of the transfer without it'
);

select results_eq(
    $$
        select account_id, deleted_at from public.transactions
        where transfer_id = 'a6000000-0000-0000-0000-000000000001'
        order by id
    $$,
    $$
        values ('a3000000-0000-0000-0000-000000000001'::uuid, null::timestamptz),
               (null::uuid, null::timestamptz)
    $$,
    'and both legs survive, the purged one without account'
);

-- Removing a transfer for good, as clearing tombstones will, takes its legs.
delete from public.transfers where id = 'a6000000-0000-0000-0000-000000000001';

select is(
    (select count(*) from public.transactions
     where id in ('a4000000-0000-0000-0000-000000000001',
                  'a4000000-0000-0000-0000-000000000002')),
    0::bigint,
    'removing a transfer removes its legs'
);

select is(
    (select count(*) from public.transaction_items
     where transaction_id in ('a4000000-0000-0000-0000-000000000001',
                              'a4000000-0000-0000-0000-000000000002')),
    0::bigint,
    'and their items'
);

select * from finish();

rollback;
