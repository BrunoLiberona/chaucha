-- RF13 · Row level security on `public.installment_purchases`, and the rules
-- that keep a purchase in installments meaningful: on a credit card of the
-- same user, its cuotas and splits hanging from it, a cuota paid by the
-- transaction that confirmed it, and all of it gone once the card is purged,
-- also when the purge comes through `push_changes` and something arrives late.
-- And how each card frees the credit they hold, which an older device does
-- not erase.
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

select plan(32);

select table_privs_are(
    'public', 'installment_purchases', 'authenticated',
    array['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
    'a signed-in user gets exactly the privileges the policies filter on purchases in installments'
);

select table_privs_are(
    'public', 'installment_purchases', 'anon',
    array[]::text[],
    'the anon key gets no privileges on purchases in installments'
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

-- Ana's debit account and card, Beto's card, and the types, as superuser and
-- without saying how the cards free their credit, as an older device does.
insert into public.accounts (id, user_id, name, institution, type, currency, initial_balance,
                             credit_limit, statement_closing_day, payment_due_day,
                             created_at, updated_at)
values
    ('a3000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Cuenta RUT', 'BancoEstado', 'SIGHT', 'CLP', 0, null, null, null, now(), now()),
    ('a3000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Visa', 'Banco de Chile', 'CREDIT_CARD', 'CLP', 0, 1000000, 22, 5, now(), now()),
    ('b3000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'Visa de Beto', 'Santander', 'CREDIT_CARD', 'CLP', 0, 500000, 22, 5, now(), now());

select is(
    (select array_agg(installment_release order by name) from public.accounts
     where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
    array[null, 'GRADUAL'],
    'a card frees its credit bit by bit unless told otherwise, and a debit account has no say'
);

insert into public.transaction_types (id, user_id, name, icon, color, kind, is_system,
                                      created_at, updated_at, deleted_at)
values
    ('a0000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Otros', '📦', '#64748b', 'EXPENSE', true, now(), now(), null),
    ('a0000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Tecnología', '💻', '#64748b', 'EXPENSE', false, now(), now(), now()),
    ('b0000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'Otros', '📦', '#64748b', 'EXPENSE', true, now(), now(), null);

insert into public.contacts (id, user_id, name, status, debt_permission, created_at, updated_at)
values ('a9000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'Ana María', 'NONE', 'NONE', now(), now());

insert into public.installment_purchases (id, user_id, account_id, type_id, name, currency,
                                          amount, installments, prior_installments,
                                          first_month, purchase_date, created_at, updated_at)
values ('bc000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        'b3000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001',
        'Bicicleta', 'CLP', 200000, 2, 0, '2026-10', '2026-10-01', now(), now());

-- Ana, signed in, with every check made per statement.
set local role authenticated;
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';
set constraints all immediate;

select lives_ok(
    $$
        insert into public.installment_purchases (id, user_id, account_id, type_id, name,
                                                  currency, amount, installments,
                                                  prior_installments, first_month,
                                                  purchase_date, cuota_amount,
                                                  created_at, updated_at)
        values ('ac000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'a3000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000002',
                'Televisor', 'CLP', 300000, 3, 1, '2026-09', '2026-08-20', null, now(), now())
    $$,
    'a signed-in user can register a purchase in installments on their card'
);

select is(
    (select count(*) from public.installment_purchases),
    1::bigint,
    'and sees only their own'
);

select throws_ok(
    $$
        insert into public.installment_purchases (id, user_id, account_id, type_id, name,
                                                  currency, amount, installments,
                                                  prior_installments, first_month,
                                                  purchase_date, created_at, updated_at)
        values ('bc000000-0000-0000-0000-000000000002', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
                'b3000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001',
                'Casco', 'CLP', 50000, 2, 0, '2026-10', '2026-10-01', now(), now())
    $$,
    '42501',
    null,
    'nobody can register a purchase for another user'
);

select throws_ok(
    $$
        insert into public.installment_purchases (id, user_id, account_id, type_id, name,
                                                  currency, amount, installments,
                                                  prior_installments, first_month,
                                                  purchase_date, created_at, updated_at)
        values ('ac000000-0000-0000-0000-000000000009', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'b3000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001',
                'Casco', 'CLP', 50000, 2, 0, '2026-10', '2026-10-01', now(), now())
    $$,
    '23503',
    null,
    'nor one on a card of another user'
);

select throws_ok(
    $$
        insert into public.installment_purchases (id, user_id, account_id, type_id, name,
                                                  currency, amount, installments,
                                                  prior_installments, first_month,
                                                  purchase_date, created_at, updated_at)
        values ('ac000000-0000-0000-0000-000000000009', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'a3000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001',
                'Casco', 'CLP', 50000, 2, 0, '2026-10', '2026-10-01', now(), now())
    $$,
    '23514',
    'only a credit card bills purchases in installments',
    'only a credit card bills purchases in installments'
);

select throws_ok(
    $$
        insert into public.installment_purchases (id, user_id, account_id, type_id, name,
                                                  currency, amount, installments,
                                                  prior_installments, first_month,
                                                  purchase_date, created_at, updated_at)
        values ('ac000000-0000-0000-0000-000000000009', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'a3000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001',
                'Casco', 'CLP', 50000, 2, 2, '2026-10', '2026-10-01', now(), now())
    $$,
    '23514',
    null,
    'and at least one of its cuotas is billed here (decision 102)'
);

-- Its cuotas, one per month from the first, the first one billed before.
select lives_ok(
    $$
        insert into public.scheduled_occurrences (id, user_id, installment_purchase_id,
                                                  scheduled_date, date, amount, exchange_rate,
                                                  status, edited, created_at, updated_at)
        values
            ('ad000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
             'ac000000-0000-0000-0000-000000000001', '2026-09-01', '2026-09-22', 100000, 1,
             'SKIPPED', false, now(), now()),
            ('ad000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
             'ac000000-0000-0000-0000-000000000001', '2026-10-01', '2026-10-22', 100000, 1,
             'PENDING', false, now(), now()),
            ('ad000000-0000-0000-0000-000000000003', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
             'ac000000-0000-0000-0000-000000000001', '2026-11-01', '2026-11-22', 100000, 1,
             'PENDING', false, now(), now())
    $$,
    'its cuotas are occurrences of the purchase (decision 97)'
);

select throws_ok(
    $$
        insert into public.scheduled_occurrences (id, user_id, installment_purchase_id,
                                                  scheduled_date, date, amount, exchange_rate,
                                                  status, edited, created_at, updated_at)
        values ('ad000000-0000-0000-0000-000000000009', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'ac000000-0000-0000-0000-000000000001', '2026-10-01', '2026-10-22', 100000, 1,
                'PENDING', false, now(), now())
    $$,
    '23505',
    null,
    'one per month, so two devices materializing it do not duplicate it'
);

select throws_ok(
    $$
        insert into public.scheduled_occurrences (id, user_id, scheduled_date, date, amount,
                                                  exchange_rate, status, edited,
                                                  created_at, updated_at)
        values ('ad000000-0000-0000-0000-000000000009', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                '2026-12-01', '2026-12-22', 100000, 1, 'PENDING', false, now(), now())
    $$,
    '23514',
    null,
    'an occurrence still has exactly one parent'
);

select throws_ok(
    $$
        insert into public.scheduled_occurrences (id, user_id, installment_purchase_id,
                                                  scheduled_date, date, amount, exchange_rate,
                                                  status, edited, created_at, updated_at)
        values ('ad000000-0000-0000-0000-000000000009', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'bc000000-0000-0000-0000-000000000001', '2026-12-01', '2026-12-22', 100000, 1,
                'PENDING', false, now(), now())
    $$,
    '23503',
    null,
    'and a cuota never hangs from another user''s purchase'
);

-- Its split with Ana María.
select lives_ok(
    $$
        insert into public.recurring_splits (id, user_id, installment_purchase_id, contact_id,
                                             mode, value, created_at, updated_at)
        values ('ae000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'ac000000-0000-0000-0000-000000000001', 'a9000000-0000-0000-0000-000000000001',
                'PERCENT', 50, now(), now())
    $$,
    'a purchase is split with a person of the circle like a recurrence (decision 101)'
);

select throws_ok(
    $$
        insert into public.recurring_splits (id, user_id, contact_id, mode, value,
                                             created_at, updated_at)
        values ('ae000000-0000-0000-0000-000000000009', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'a9000000-0000-0000-0000-000000000001', 'PERCENT', 50, now(), now())
    $$,
    '23514',
    null,
    'and a split still has exactly one parent'
);

-- Confirming the October cuota with its card transaction.
select lives_ok(
    $$
        with t as (
            insert into public.transactions (id, user_id, account_id, name, "timestamp",
                                             scheduled_occurrence_id, created_at, updated_at)
            values ('a4000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                    'a3000000-0000-0000-0000-000000000002', 'Televisor, cuota 2 de 3',
                    '2026-10-22T15:00:00Z', 'ad000000-0000-0000-0000-000000000002',
                    now(), now())
            returning id
        )
        insert into public.transaction_items (id, user_id, transaction_id, type_id, name,
                                              currency, quantity, amount, exchange_rate,
                                              created_at, updated_at)
        select 'a5000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
               id, 'a0000000-0000-0000-0000-000000000002', 'Televisor', 'CLP', 1, -100000, 1,
               now(), now()
        from t
    $$,
    'a cuota is confirmed by a transaction on the card'
);

select is(
    (select status from public.scheduled_occurrences
     where id = 'ad000000-0000-0000-0000-000000000002'),
    'PAID',
    'which leaves it paid, as a recurrence''s occurrence (decision 67)'
);

select lives_ok(
    $$
        update public.transactions set deleted_at = now(), updated_at = now()
        where id = 'a4000000-0000-0000-0000-000000000001'
    $$,
    'deleting that transaction'
);

select is(
    (select status from public.scheduled_occurrences
     where id = 'ad000000-0000-0000-0000-000000000002'),
    'PENDING',
    'leaves it pending again (decision 42)'
);

-- How the Visa frees its credit, and an older device uploading the card.
select lives_ok(
    $$
        update public.accounts set installment_release = 'AT_END', updated_at = now()
        where id = 'a3000000-0000-0000-0000-000000000002'
    $$,
    'a card can free its credit only at the end'
);

select lives_ok(
    $$
        select public.push_changes(jsonb_build_object('rows', jsonb_build_object('accounts',
            jsonb_build_array(jsonb_build_object(
                'id', 'a3000000-0000-0000-0000-000000000002',
                'user_id', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'name', 'Visa Signature', 'institution', 'Banco de Chile',
                'type', 'CREDIT_CARD', 'currency', 'CLP', 'initial_balance', 0,
                'credit_limit', 1000000, 'statement_closing_day', 22, 'payment_due_day', 5,
                'created_at', now(), 'updated_at', now() + interval '1 second'
            )))))
    $$,
    'a device running the previous version renames the card'
);

select is(
    (select row(name, installment_release)::text from public.accounts
     where id = 'a3000000-0000-0000-0000-000000000002'),
    '("Visa Signature",AT_END)',
    'and the card keeps how it frees its credit'
);

select throws_ok(
    $$
        update public.accounts set currency = 'USD', updated_at = now()
        where id = 'a3000000-0000-0000-0000-000000000002'
    $$,
    '23514',
    null,
    'the currency of a card with purchases in installments is fixed (decision 54)'
);

select is(
    public.push_changes('{
        "rows": {
            "installment_purchases": [{
                "id": "ac000000-0000-0000-0000-000000000003",
                "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                "account_id": "a3000000-0000-0000-0000-000000000002",
                "type_id": "a0000000-0000-0000-0000-000000000001",
                "name": "Bicicleta", "currency": "CLP", "amount": 200000,
                "installments": 2, "prior_installments": 0, "first_month": "2026-11",
                "purchase_date": "2026-10-15", "cuota_amount": 100000,
                "created_at": "2026-10-15T00:00:00Z", "updated_at": "2026-10-15T00:00:00Z"
            }],
            "scheduled_occurrences": [{
                "id": "ad000000-0000-0000-0000-000000000005",
                "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                "installment_purchase_id": "ac000000-0000-0000-0000-000000000003",
                "scheduled_date": "2026-11-01", "date": "2026-11-22", "amount": 100000,
                "exchange_rate": 1, "status": "PENDING", "edited": false,
                "created_at": "2026-10-15T00:00:00Z", "updated_at": "2026-10-15T00:00:00Z"
            }]
        }
    }') - 'now',
    '{"stale": [], "ahead": [], "purged": []}'::jsonb,
    'a device uploads a purchase with its cuotas, the purchase before them'
);

-- Beto, signed in.
set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

with changed as (
    update public.installment_purchases set name = 'Otra'
    where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    returning 1
)
select is(count(*), 0::bigint, 'another user cannot edit purchases that are not theirs')
from changed;

with removed as (
    delete from public.installment_purchases
    where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    returning 1
)
select is(count(*), 0::bigint, 'nor remove them') from removed;

-- Ana again, purging as a device uploads it, with deferred checks.
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';
set constraints all deferred;

select lives_ok(
    $$
        select public.push_changes('{"deletes": [
            {"table": "transaction_types", "id": "a0000000-0000-0000-0000-000000000002"}
        ]}')
    $$,
    'its category can be purged'
);

select ok(
    (select type_id = 'a0000000-0000-0000-0000-000000000001' and updated_at > now()
     from public.installment_purchases where id = 'ac000000-0000-0000-0000-000000000001'),
    'and the purchase goes to the wildcard, as a newer version other devices take (decision 13)'
);

select lives_ok(
    $$
        select public.push_changes('{"deletes": [
            {"table": "scheduled_occurrences", "id": "ad000000-0000-0000-0000-000000000003"},
            {"table": "recurring_splits", "id": "ae000000-0000-0000-0000-000000000001"},
            {"table": "installment_purchases", "id": "ac000000-0000-0000-0000-000000000001"},
            {"table": "accounts", "id": "a3000000-0000-0000-0000-000000000002"}
        ]}')
    $$,
    'the card can be purged, with what the device removed along with it'
);

select is(
    (select count(*) from public.installment_purchases
     where account_id = 'a3000000-0000-0000-0000-000000000002')
    + (select count(*) from public.scheduled_occurrences
       where installment_purchase_id = 'ac000000-0000-0000-0000-000000000001')
    + (select count(*) from public.recurring_splits
       where installment_purchase_id = 'ac000000-0000-0000-0000-000000000001'),
    0::bigint,
    'its purchases go with it, their cuotas and splits too (decision 106)'
);

-- A device that never saw the purge uploads what it had on the card.
select is(
    public.push_changes('{
        "rows": {
            "installment_purchases": [{
                "id": "ac000000-0000-0000-0000-000000000002",
                "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                "account_id": "a3000000-0000-0000-0000-000000000002",
                "type_id": "a0000000-0000-0000-0000-000000000001",
                "name": "Notebook", "currency": "CLP", "amount": 900000,
                "installments": 3, "prior_installments": 0, "first_month": "2026-11",
                "purchase_date": "2026-10-15",
                "created_at": "2026-10-15T00:00:00Z", "updated_at": "2026-10-15T00:00:00Z"
            }],
            "scheduled_occurrences": [{
                "id": "ad000000-0000-0000-0000-000000000004",
                "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                "installment_purchase_id": "ac000000-0000-0000-0000-000000000002",
                "scheduled_date": "2026-11-01", "date": "2026-11-22", "amount": 300000,
                "exchange_rate": 1, "status": "PENDING", "edited": false,
                "created_at": "2026-10-15T00:00:00Z", "updated_at": "2026-10-15T00:00:00Z"
            }]
        }
    }') - 'now',
    '{
        "stale": [], "ahead": [],
        "purged": [
            "installment_purchases:ac000000-0000-0000-0000-000000000002",
            "scheduled_occurrences:ad000000-0000-0000-0000-000000000004"
        ]
    }'::jsonb,
    'a purchase of a purged card arriving late is not written, nor its cuotas, and says so'
);

select lives_ok($$ set constraints all immediate $$, 'and the rest passes the checks at commit');

select * from finish();

rollback;
