-- RF4 · Row level security on `public.transactions` and their items, and the
-- rules that keep a transaction a unit: at least one live item, one currency,
-- one origin at most. RF11 · A transaction in another currency than its
-- account's says what reached the account, and an account's currency is fixed
-- once something is recorded in it.
--
-- The breakdown checks are deferred to commit, and this file rolls back, so
-- they are made immediate: each statement is then checked as it ends. Writing
-- a transaction with its items therefore takes a single statement here.
--
-- Run with `supabase test db`, which needs the local stack up.

begin;

-- See rls_accounts.test.sql: this is what lets it run against the hosted project.
set local role postgres;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;

select plan(38);

select table_privs_are(
    'public', 'transactions', 'authenticated',
    array['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
    'a signed-in user gets exactly the privileges the policies filter on transactions'
);

select table_privs_are(
    'public', 'transaction_items', 'authenticated',
    array['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
    'and on their items'
);

select table_privs_are(
    'public', 'transactions', 'anon',
    array[]::text[],
    'the anon key gets no privileges on transactions'
);

select table_privs_are(
    'public', 'transaction_items', 'anon',
    array[]::text[],
    'nor on items'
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

-- Each one's account and types, created as superuser before anyone signs in.
insert into public.accounts (id, user_id, name, institution, type, currency, initial_balance,
                             created_at, updated_at)
values
    ('a3000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Cuenta RUT', 'BancoEstado', 'SIGHT', 'CLP', 0, now(), now()),
    ('a3000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Dólares', 'BancoEstado', 'SIGHT', 'USD', 0, now(), now()),
    ('a3000000-0000-0000-0000-000000000003', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Sin uso', 'BancoEstado', 'SIGHT', 'CLP', 0, now(), now()),
    ('b3000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'Cuenta de Beto', 'Santander', 'CHECKING', 'CLP', 0, now(), now());

insert into public.transaction_types (id, user_id, name, icon, color, kind, is_system,
                                      created_at, updated_at)
values
    ('a0000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Otros', '📦', '#64748b', 'EXPENSE', true, now(), now()),
    ('a0000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Comida', '🍽️', '#f97316', 'EXPENSE', false, now(), now()),
    ('b0000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'Comida de Beto', '🍽️', '#f97316', 'EXPENSE', false, now(), now());

-- Beto's transaction and its item.
with t as (
    insert into public.transactions (id, user_id, account_id, name, "timestamp",
                                     created_at, updated_at)
    values ('b4000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
            'b3000000-0000-0000-0000-000000000001', 'Pizza', now(), now(), now())
    returning id
)
insert into public.transaction_items (id, user_id, transaction_id, type_id, name, currency,
                                      quantity, amount, exchange_rate, created_at, updated_at)
select 'b5000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', id,
       'b0000000-0000-0000-0000-000000000001', 'Pizza', 'CLP', 1, -12000, 1, now(), now()
from t;

-- Ana, signed in, with every check made per statement.
set local role authenticated;
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';
set constraints all immediate;

select lives_ok(
    $$
        with t as (
            insert into public.transactions (id, user_id, account_id, name, "timestamp",
                                             created_at, updated_at)
            values ('a4000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                    'a3000000-0000-0000-0000-000000000001', 'Almuerzo', now(), now(), now())
            returning id
        )
        insert into public.transaction_items (id, user_id, transaction_id, type_id, name,
                                              currency, quantity, amount, exchange_rate,
                                              created_at, updated_at)
        select 'a5000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', id,
               'a0000000-0000-0000-0000-000000000002', 'Almuerzo', 'CLP', 1, -8500, 1,
               now(), now()
        from t
    $$,
    'a signed-in user can register a transaction of their own with its item'
);

select throws_ok(
    $$
        insert into public.transactions (id, user_id, account_id, name, "timestamp",
                                         created_at, updated_at)
        values ('a4000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'a3000000-0000-0000-0000-000000000001', 'Vacía', now(), now(), now())
    $$,
    '23514',
    null,
    'a transaction without items is refused (decision 2)'
);

select throws_ok(
    $$
        with t as (
            insert into public.transactions (id, user_id, account_id, name, "timestamp",
                                             created_at, updated_at)
            values ('a4000000-0000-0000-0000-000000000003', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                    'a3000000-0000-0000-0000-000000000001', 'Mezcla', now(), now(), now())
            returning id
        )
        insert into public.transaction_items (id, user_id, transaction_id, type_id, name,
                                              currency, quantity, amount, exchange_rate,
                                              created_at, updated_at)
        select v.id::uuid, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', t.id,
               'a0000000-0000-0000-0000-000000000002', 'Mezcla', v.currency, 1, -10, v.rate,
               now(), now()
        from t, (values ('a5000000-0000-0000-0000-000000000031', 'CLP', 1),
                        ('a5000000-0000-0000-0000-000000000032', 'USD', 950)) as v (id, currency, rate)
    $$,
    '23514',
    null,
    'as is one whose items mix currencies'
);

select throws_ok(
    $$
        update public.transaction_items set position = -1
        where id = 'a5000000-0000-0000-0000-000000000001'
    $$,
    '23514',
    null,
    'an item has no place before the first one (decision 33)'
);

select throws_ok(
    $$
        update public.transactions
        set paid_debt_id = gen_random_uuid(), transfer_id = gen_random_uuid()
        where id = 'a4000000-0000-0000-0000-000000000001'
    $$,
    '23514',
    null,
    'a transaction has at most one origin'
);

select throws_ok(
    $$
        update public.transaction_items set deleted_at = now()
        where id = 'a5000000-0000-0000-0000-000000000001'
    $$,
    '23514',
    null,
    'a live transaction cannot lose its last item'
);

select throws_ok(
    $$
        insert into public.transaction_items (id, user_id, transaction_id, type_id, name,
                                              currency, quantity, amount, exchange_rate,
                                              base_amount, created_at, updated_at)
        values ('a5000000-0000-0000-0000-000000000009', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'a4000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002',
                'Inflado', 'CLP', 1, -1, 1, -1000000, now(), now())
    $$,
    '428C9',
    null,
    'the base amount cannot be written, only derived'
);

-- RF11: a purchase in another currency than its account's (decision 55).
select lives_ok(
    $$
        with t as (
            insert into public.transactions (id, user_id, account_id, account_rate, name,
                                             "timestamp", created_at, updated_at)
            values ('a4000000-0000-0000-0000-000000000011', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                    'a3000000-0000-0000-0000-000000000001', 950, 'Libro', now(), now(), now())
            returning id
        )
        insert into public.transaction_items (id, user_id, transaction_id, type_id, name,
                                              currency, quantity, amount, exchange_rate,
                                              created_at, updated_at)
        select 'a5000000-0000-0000-0000-000000000011', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', id,
               'a0000000-0000-0000-0000-000000000002', 'Libro', 'USD', 1, -20, 950, now(), now()
        from t
    $$,
    'a purchase in dollars on a peso account is registered with what reached the account'
);

select lives_ok(
    $$
        with t as (
            insert into public.transactions (id, user_id, account_id, account_rate, name,
                                             "timestamp", created_at, updated_at)
            values ('a4000000-0000-0000-0000-000000000012', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                    'a3000000-0000-0000-0000-000000000002', 1.08, 'Hotel', now(), now(), now())
            returning id
        )
        insert into public.transaction_items (id, user_id, transaction_id, type_id, name,
                                              currency, quantity, amount, exchange_rate,
                                              created_at, updated_at)
        select 'a5000000-0000-0000-0000-000000000012', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', id,
               'a0000000-0000-0000-0000-000000000002', 'Hotel', 'EUR', 1, -10, 1020, now(), now()
        from t
    $$,
    'and one in euros on a dollar account keeps its rate to the base currency apart'
);

select throws_ok(
    $$
        with t as (
            insert into public.transactions (id, user_id, account_id, name, "timestamp",
                                             created_at, updated_at)
            values ('a4000000-0000-0000-0000-000000000013', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                    'a3000000-0000-0000-0000-000000000001', 'Sin cargo', now(), now(), now())
            returning id
        )
        insert into public.transaction_items (id, user_id, transaction_id, type_id, name,
                                              currency, quantity, amount, exchange_rate,
                                              created_at, updated_at)
        select 'a5000000-0000-0000-0000-000000000013', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', id,
               'a0000000-0000-0000-0000-000000000002', 'Sin cargo', 'USD', 1, -20, 950,
               now(), now()
        from t
    $$,
    '23514',
    null,
    'one in another currency without what reached the account is refused'
);

select throws_ok(
    $$
        update public.transactions set account_rate = 1
        where id = 'a4000000-0000-0000-0000-000000000001'
    $$,
    '23514',
    null,
    'as is a conversion on one already in its account''s currency'
);

select throws_ok(
    $$
        update public.transaction_items set exchange_rate = 900
        where id = 'a5000000-0000-0000-0000-000000000011'
    $$,
    '23514',
    null,
    'and a rate to the base currency other than what reached an account in it'
);

select throws_ok(
    $$
        update public.accounts set currency = 'EUR'
        where id = 'a3000000-0000-0000-0000-000000000002'
    $$,
    '23514',
    null,
    'an account with transactions keeps its currency (decision 54)'
);

select lives_ok(
    $$
        update public.accounts set currency = 'EUR'
        where id = 'a3000000-0000-0000-0000-000000000003'
    $$,
    'while one with nothing recorded can still change it'
);

-- Done with; deleted so the rest of the file deals with live ones only.
update public.transactions set deleted_at = now()
where id in ('a4000000-0000-0000-0000-000000000011', 'a4000000-0000-0000-0000-000000000012');
update public.transaction_items set deleted_at = now()
where id in ('a5000000-0000-0000-0000-000000000011', 'a5000000-0000-0000-0000-000000000012');

select is(
    (select account_rate from public.transactions
     where id = 'a4000000-0000-0000-0000-000000000011'),
    950::numeric,
    'the conversion is stored with the transaction'
);

-- The transaction and its items may also come in separate statements, as long
-- as the unit is whole by commit.
set constraints all deferred;

insert into public.transactions (id, user_id, account_id, name, "timestamp",
                                 created_at, updated_at)
values ('a4000000-0000-0000-0000-000000000004', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'a3000000-0000-0000-0000-000000000002', 'Amazon', now(), now(), now());

insert into public.transaction_items (id, user_id, transaction_id, type_id, name, currency,
                                      quantity, amount, exchange_rate, created_at, updated_at)
values ('a5000000-0000-0000-0000-000000000004', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'a4000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000002',
        'Amazon', 'USD', 1, -12.5, 950, now(), now());

select lives_ok(
    'set constraints all immediate',
    'a transaction and its item written in two statements are whole by commit'
);

select is(
    (select base_amount from public.transaction_items
     where id = 'a5000000-0000-0000-0000-000000000004'),
    -11875::numeric,
    'the base amount is the amount at the rate entered'
);

-- Deleting is a tombstone on the transaction and its items.
select lives_ok(
    $$
        update public.transactions set deleted_at = now()
        where id = 'a4000000-0000-0000-0000-000000000004'
    $$,
    'a transaction can be deleted'
);

select lives_ok(
    $$
        update public.transaction_items set deleted_at = now()
        where transaction_id = 'a4000000-0000-0000-0000-000000000004'
    $$,
    'and then its items, which a deleted transaction no longer needs'
);

select throws_ok(
    $$
        insert into public.transactions (id, user_id, account_id, name, "timestamp",
                                         created_at, updated_at)
        values ('a4000000-0000-0000-0000-000000000005', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
                'b3000000-0000-0000-0000-000000000001', 'Plantada', now(), now(), now())
    $$,
    '42501',
    null,
    'nobody can insert a transaction under another user'
);

-- Foreign key checks bypass RLS: these are the doors a plain key leaves open.
select throws_ok(
    $$
        with t as (
            insert into public.transactions (id, user_id, account_id, name, "timestamp",
                                             created_at, updated_at)
            values ('a4000000-0000-0000-0000-000000000006', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                    'b3000000-0000-0000-0000-000000000001', 'Ajena', now(), now(), now())
            returning id
        )
        insert into public.transaction_items (id, user_id, transaction_id, type_id, name,
                                              currency, quantity, amount, exchange_rate,
                                              created_at, updated_at)
        select 'a5000000-0000-0000-0000-000000000006', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', id,
               'a0000000-0000-0000-0000-000000000002', 'Ajena', 'CLP', 1, -1, 1, now(), now()
        from t
    $$,
    '23503',
    null,
    'a transaction cannot be on an account of another user'
);

select throws_ok(
    $$
        insert into public.transaction_items (id, user_id, transaction_id, type_id, name,
                                              currency, quantity, amount, exchange_rate,
                                              created_at, updated_at)
        values ('a5000000-0000-0000-0000-000000000007', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'a4000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001',
                'Colgado', 'CLP', 1, -1, 1, now(), now())
    $$,
    '23503',
    null,
    'an item cannot take a type of another user'
);

select throws_ok(
    $$
        insert into public.transaction_items (id, user_id, transaction_id, type_id, name,
                                              currency, quantity, amount, exchange_rate,
                                              created_at, updated_at)
        values ('a5000000-0000-0000-0000-000000000008', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'b4000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002',
                'Intruso', 'CLP', 1, -1, 1, now(), now())
    $$,
    '23503',
    null,
    'nor be added to a transaction of another user'
);

select is(
    (select count(*) from public.transactions),
    4::bigint,
    'a user sees only their own transactions'
);

select is(
    (select count(*) from public.transaction_items),
    4::bigint,
    'and only their own items'
);

-- Beto, signed in.
set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

with changed as (
    update public.transactions set name = 'Cambiado'
    where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    returning 1
)
select is(count(*), 0::bigint, 'another user cannot edit transactions that are not theirs')
from changed;

with removed as (
    delete from public.transaction_items where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    returning 1
)
select is(count(*), 0::bigint, 'nor remove their items')
from removed;

-- Ana again: purging, as the client does once something is deleted.
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

update public.transaction_types set deleted_at = now()
where id = 'a0000000-0000-0000-0000-000000000002';

select throws_ok(
    $$ delete from public.transaction_types where id = 'a0000000-0000-0000-0000-000000000002' $$,
    '23503',
    null,
    'a type with items cannot be purged before they are reassigned'
);

update public.transaction_items set type_id = 'a0000000-0000-0000-0000-000000000001'
where type_id = 'a0000000-0000-0000-0000-000000000002';

select lives_ok(
    $$ delete from public.transaction_types where id = 'a0000000-0000-0000-0000-000000000002' $$,
    'once reassigned to the wildcard, it can (decision 13)'
);

update public.accounts set deleted_at = now()
where id = 'a3000000-0000-0000-0000-000000000001';
delete from public.accounts where id = 'a3000000-0000-0000-0000-000000000001';

select is(
    (select account_id from public.transactions
     where id = 'a4000000-0000-0000-0000-000000000001'),
    null,
    'purging an account leaves its transactions without one'
);

select is(
    (select count(*) from public.transaction_items
     where transaction_id = 'a4000000-0000-0000-0000-000000000001' and deleted_at is null),
    1::bigint,
    'and keeps them with their items'
);

-- Nobody signed in.
set local role anon;
set local request.jwt.claims = '';

select throws_ok(
    'select count(*) from public.transactions',
    '42501',
    null,
    'the anon key on its own cannot even query transactions'
);

-- Removing a whole user takes their transactions, items and types together.
-- The item's type key is checked at commit, as it is outside this file.
set local role postgres;
set constraints all deferred;

select lives_ok(
    $$ delete from public.users where id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' $$,
    'a user can still be removed with everything they had'
);

select lives_ok(
    'set constraints all immediate',
    'leaving no item behind on a type that is gone'
);

select * from finish();

rollback;
