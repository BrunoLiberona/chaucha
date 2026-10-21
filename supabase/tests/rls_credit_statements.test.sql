-- RF2 · Row level security on `public.credit_statements`, and the rules that
-- keep a statement meaningful: a period of a card of the same user, the
-- transactions moved to it and the transfers paying it of that same card,
-- and all of it gone or left without once the card is purged, also when the
-- purge comes through `push_changes` and something arrives late.
--
-- The checks deferred to commit are made immediate while signed in, so each
-- statement is checked as it ends.
--
-- Run with `supabase test db`, which needs the local stack up.

begin;

-- See rls_accounts.test.sql: this is what lets it run against the hosted project.
set local role postgres;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;

select plan(24);

select table_privs_are(
    'public', 'credit_statements', 'authenticated',
    array['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
    'a signed-in user gets exactly the privileges the policies filter on statements'
);

select table_privs_are(
    'public', 'credit_statements', 'anon',
    array[]::text[],
    'the anon key gets no privileges on statements'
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

-- Ana's debit account and two cards, Beto's card with a statement, and the
-- types, created as superuser before anyone signs in.
insert into public.accounts (id, user_id, name, institution, type, currency, initial_balance,
                             credit_limit, statement_closing_day, payment_due_day,
                             created_at, updated_at)
values
    ('a3000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Cuenta RUT', 'BancoEstado', 'SIGHT', 'CLP', 0, null, null, null, now(), now()),
    ('a3000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Visa', 'Banco de Chile', 'CREDIT_CARD', 'CLP', 0, 1000000, 22, 5, now(), now()),
    ('a3000000-0000-0000-0000-000000000003', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Master', 'Santander', 'CREDIT_CARD', 'CLP', 0, 500000, 10, 25, now(), now()),
    ('b3000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'Visa de Beto', 'Santander', 'CREDIT_CARD', 'CLP', 0, 500000, 22, 5, now(), now());

insert into public.credit_statements (id, user_id, account_id, start_date, end_date, due_date,
                                      edited, created_at, updated_at)
values ('b8000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        'b3000000-0000-0000-0000-000000000001', '2026-09-23', '2026-10-22', '2026-11-05',
        false, now(), now());

insert into public.transaction_types (id, user_id, name, icon, color, kind, is_system,
                                      created_at, updated_at)
values
    ('a0000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Otros', '📦', '#64748b', 'EXPENSE', true, now(), now()),
    ('a0000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Traspaso', '🔁', '#64748b', 'TRANSFER', true, now(), now());

-- Ana's purchase on the Visa, and a payment from her account to it.
with t as (
    insert into public.transactions (id, user_id, account_id, name, "timestamp",
                                     created_at, updated_at)
    values ('a4000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
            'a3000000-0000-0000-0000-000000000002', 'Zapatos', '2026-10-22T15:00:00Z',
            now(), now())
    returning id
)
insert into public.transaction_items (id, user_id, transaction_id, type_id, name, currency,
                                      quantity, amount, exchange_rate, created_at, updated_at)
select 'a5000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', id,
       'a0000000-0000-0000-0000-000000000001', 'Zapatos', 'CLP', 1, -50000, 1, now(), now()
from t;

with transfer as (
    insert into public.transfers (id, user_id, from_account_id, to_account_id, "timestamp",
                                  created_at, updated_at)
    values ('a6000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
            'a3000000-0000-0000-0000-000000000001', 'a3000000-0000-0000-0000-000000000002',
            now(), now(), now())
    returning id
), legs as (
    insert into public.transactions (id, user_id, account_id, name, "timestamp", transfer_id,
                                     created_at, updated_at)
    select leg.id, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', leg.account_id, 'Pago Visa', now(),
           transfer.id, now(), now()
    from transfer, (values
        ('a4000000-0000-0000-0000-000000000002'::uuid,
         'a3000000-0000-0000-0000-000000000001'::uuid),
        ('a4000000-0000-0000-0000-000000000003'::uuid,
         'a3000000-0000-0000-0000-000000000002'::uuid)
    ) as leg (id, account_id)
    returning id, account_id
)
insert into public.transaction_items (id, user_id, transaction_id, type_id, name, currency,
                                      quantity, amount, exchange_rate, created_at, updated_at)
select gen_random_uuid(), 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', legs.id,
       'a0000000-0000-0000-0000-000000000002', 'Pago Visa', 'CLP', 1,
       case when legs.account_id = 'a3000000-0000-0000-0000-000000000001'
            then -50000 else 50000 end,
       1, now(), now()
from legs;

-- Ana, signed in, with every check made per statement.
set local role authenticated;
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';
set constraints all immediate;

select lives_ok(
    $$
        insert into public.credit_statements (id, user_id, account_id, start_date, end_date,
                                              due_date, edited, created_at, updated_at)
        values
            ('a8000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
             'a3000000-0000-0000-0000-000000000002', '2026-09-23', '2026-10-22', '2026-11-05',
             false, now(), now()),
            ('a8000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
             'a3000000-0000-0000-0000-000000000002', '2026-10-23', '2026-11-22', null,
             true, now(), now()),
            ('a8000000-0000-0000-0000-000000000003', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
             'a3000000-0000-0000-0000-000000000003', '2026-09-11', '2026-10-10', '2026-10-25',
             false, now(), now())
    $$,
    'a signed-in user can register the statements of their cards, with or without a due date'
);

select is(
    (select count(*) from public.credit_statements),
    3::bigint,
    'and sees only their own statements'
);

select throws_ok(
    $$
        insert into public.credit_statements (id, user_id, account_id, start_date, end_date,
                                              edited, created_at, updated_at)
        values ('b8000000-0000-0000-0000-000000000002', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
                'b3000000-0000-0000-0000-000000000001', '2026-10-23', '2026-11-22',
                false, now(), now())
    $$,
    '42501',
    null,
    'nobody can register a statement for another user'
);

select throws_ok(
    $$
        insert into public.credit_statements (id, user_id, account_id, start_date, end_date,
                                              edited, created_at, updated_at)
        values ('a8000000-0000-0000-0000-000000000009', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'b3000000-0000-0000-0000-000000000001', '2026-10-23', '2026-11-22',
                false, now(), now())
    $$,
    '23503',
    null,
    'nor one for a card of another user'
);

select throws_ok(
    $$
        insert into public.credit_statements (id, user_id, account_id, start_date, end_date,
                                              edited, created_at, updated_at)
        values ('a8000000-0000-0000-0000-000000000009', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'a3000000-0000-0000-0000-000000000001', '2026-10-23', '2026-11-22',
                false, now(), now())
    $$,
    '23514',
    'only a credit card has statements',
    'only a credit card has statements (decision 22)'
);

select throws_ok(
    $$
        insert into public.credit_statements (id, user_id, account_id, start_date, end_date,
                                              edited, created_at, updated_at)
        values ('a8000000-0000-0000-0000-000000000009', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'a3000000-0000-0000-0000-000000000002', '2026-11-23', '2026-11-22',
                false, now(), now())
    $$,
    '23514',
    null,
    'a period does not end before it starts'
);

select throws_ok(
    $$
        insert into public.credit_statements (id, user_id, account_id, start_date, end_date,
                                              due_date, edited, created_at, updated_at)
        values ('a8000000-0000-0000-0000-000000000009', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'a3000000-0000-0000-0000-000000000002', '2026-11-23', '2026-12-22',
                '2026-12-01', false, now(), now())
    $$,
    '23514',
    null,
    'nor is it due before it closes'
);

-- The transactions moved to a statement by hand.
select lives_ok(
    $$
        update public.transactions set statement_id = 'a8000000-0000-0000-0000-000000000002'
        where id = 'a4000000-0000-0000-0000-000000000001'
    $$,
    'a purchase on the closing day can be moved to the next statement of its card'
);

select throws_ok(
    $$
        update public.transactions set statement_id = 'a8000000-0000-0000-0000-000000000003'
        where id = 'a4000000-0000-0000-0000-000000000001'
    $$,
    '23514',
    'the statement is of another card',
    'but not to a statement of another card'
);

select throws_ok(
    $$
        update public.transactions set statement_id = 'b8000000-0000-0000-0000-000000000001'
        where id = 'a4000000-0000-0000-0000-000000000001'
    $$,
    '23503',
    null,
    'nor to one of another user'
);

select throws_ok(
    $$
        update public.transactions set account_id = 'a3000000-0000-0000-0000-000000000003'
        where id = 'a4000000-0000-0000-0000-000000000001'
    $$,
    '23514',
    'the statement is of another card',
    'and moving it to another card has to leave its statement behind'
);

-- The transfers that pay a statement.
select lives_ok(
    $$
        update public.transfers set statement_id = 'a8000000-0000-0000-0000-000000000001'
        where id = 'a6000000-0000-0000-0000-000000000001'
    $$,
    'a transfer into a card can pay one of its statements'
);

select throws_ok(
    $$
        update public.transfers set statement_id = 'a8000000-0000-0000-0000-000000000003'
        where id = 'a6000000-0000-0000-0000-000000000001'
    $$,
    '23514',
    'the statement is of another card',
    'but not one of a card it does not go into'
);

-- Beto, signed in.
set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

with changed as (
    update public.credit_statements set edited = true
    where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    returning 1
)
select is(count(*), 0::bigint, 'another user cannot edit statements that are not theirs')
from changed;

with removed as (
    delete from public.credit_statements where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    returning 1
)
select is(count(*), 0::bigint, 'nor remove them') from removed;

-- Ana again, purging the Visa as a device uploads it, with deferred checks.
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';
set constraints all deferred;

select lives_ok(
    $$
        select public.push_changes('{"deletes": [
            {"table": "accounts", "id": "a3000000-0000-0000-0000-000000000002"}
        ]}')
    $$,
    'a card can be purged'
);

select is(
    (select count(*) from public.credit_statements
     where account_id = 'a3000000-0000-0000-0000-000000000002'),
    0::bigint,
    'its statements go with it'
);

select is(
    (select statement_id from public.transactions
     where id = 'a4000000-0000-0000-0000-000000000001'),
    null,
    'its purchases stay, without statement'
);

select ok(
    (select statement_id is null and updated_at > now() from public.transfers
     where id = 'a6000000-0000-0000-0000-000000000001'),
    'and the transfer that paid one stays without it, as a newer version other devices take'
);

-- A device that never saw the purge uploads what it had on the card.
select is(
    public.push_changes('{
        "rows": {
            "credit_statements": [{
                "id": "a8000000-0000-0000-0000-000000000004",
                "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                "account_id": "a3000000-0000-0000-0000-000000000002",
                "start_date": "2026-11-23", "end_date": "2026-12-22", "edited": false,
                "created_at": "2026-10-15T00:00:00Z", "updated_at": "2026-10-15T00:00:00Z"
            }]
        },
        "transactions": [{
            "transaction": {
                "id": "a4000000-0000-0000-0000-000000000009",
                "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                "account_id": "a3000000-0000-0000-0000-000000000002",
                "statement_id": "a8000000-0000-0000-0000-000000000004",
                "name": "Libro", "timestamp": "2026-11-24T12:00:00Z",
                "created_at": "2026-10-15T12:00:00Z", "updated_at": "2026-10-15T12:00:00Z"
            },
            "items": [{
                "id": "a5000000-0000-0000-0000-000000000009",
                "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                "transaction_id": "a4000000-0000-0000-0000-000000000009",
                "type_id": "a0000000-0000-0000-0000-000000000001", "name": "Libro",
                "currency": "CLP", "quantity": 1, "amount": -15000, "exchange_rate": 1,
                "position": 0,
                "created_at": "2026-10-15T12:00:00Z", "updated_at": "2026-10-15T12:00:00Z"
            }]
        }]
    }') - 'now',
    '{
        "stale": [], "ahead": [],
        "purged": ["credit_statements:a8000000-0000-0000-0000-000000000004"]
    }'::jsonb,
    'a statement of a purged card arriving late is not written, and says so'
);

select is(
    (select row(account_id, statement_id)::text from public.transactions
     where id = 'a4000000-0000-0000-0000-000000000009'),
    '(,)',
    'and a purchase moved to it arrives without card and without statement'
);

select lives_ok($$ set constraints all immediate $$, 'and the rest passes the checks at commit');

select * from finish();

rollback;
