-- RF7 · Row level security on `public.recurring_transactions` and
-- `public.scheduled_occurrences`, and the rules that keep them consistent:
-- everything of one user, one occurrence per calendar date, an account purge
-- that pauses, a type purge that cannot leave a recurrence without one, and a
-- purchase in installments that ends (decision 92).
--
-- The deferred checks are made immediate, since this file rolls back: each
-- statement is then checked as it ends.
--
-- Run with `supabase test db`, which needs the local stack up.

begin;

-- See rls_accounts.test.sql: this is what lets it run against the hosted project.
set local role postgres;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;

select plan(31);

select table_privs_are(
    'public', 'recurring_transactions', 'authenticated',
    array['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
    'a signed-in user gets exactly the privileges the policies filter on recurrences'
);

select table_privs_are(
    'public', 'scheduled_occurrences', 'authenticated',
    array['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
    'and on their occurrences'
);

select table_privs_are(
    'public', 'recurring_transactions', 'anon',
    array[]::text[],
    'the anon key gets no privileges on recurrences'
);

select table_privs_are(
    'public', 'scheduled_occurrences', 'anon',
    array[]::text[],
    'nor on occurrences'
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

-- Each one's account, the Otros wildcard and Arriendo, created as superuser
-- before anyone signs in.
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
     'Otros', '🧾', '#64748b', 'EXPENSE', true, now(), now()),
    ('a0000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Arriendo', '🏠', '#64748b', 'EXPENSE', false, now(), now()),
    ('b0000000-0000-0000-0000-000000000002', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'Arriendo', '🏠', '#64748b', 'EXPENSE', false, now(), now());

-- Beto's rent, with its first occurrence.
insert into public.recurring_transactions (id, user_id, account_id, type_id, name, currency,
                                           amount, recurrence, start_date, status,
                                           created_at, updated_at)
values ('b7000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        'b3000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002',
        'Arriendo', 'CLP', 400000, 'MONTHLY', '2026-10-05', 'ACTIVE', now(), now());

insert into public.scheduled_occurrences (id, user_id, recurring_transaction_id, scheduled_date,
                                          date, amount, exchange_rate, status,
                                          created_at, updated_at)
values ('b8000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        'b7000000-0000-0000-0000-000000000001', '2026-10-05', '2026-10-05', 400000, 1,
        'PENDING', now(), now());

-- Ana, signed in, with every check made per statement.
set local role authenticated;
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';
set constraints all immediate;

select lives_ok(
    $$
        insert into public.recurring_transactions (id, user_id, account_id, type_id, name,
                                                   currency, amount, recurrence, start_date,
                                                   total_repetitions, status,
                                                   created_at, updated_at)
        values ('a7000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'a3000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002',
                'Arriendo', 'CLP', 450000, 'MONTHLY', '2026-10-05', 12, 'ACTIVE', now(), now())
    $$,
    'a signed-in user can register a recurrence on their account and category'
);

select lives_ok(
    $$
        insert into public.scheduled_occurrences (id, user_id, recurring_transaction_id,
                                                  scheduled_date, date, amount, exchange_rate,
                                                  status, created_at, updated_at)
        values
            ('a8000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
             'a7000000-0000-0000-0000-000000000001', '2026-10-05', '2026-10-05', 450000, 1,
             'PENDING', now(), now()),
            ('a8000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
             'a7000000-0000-0000-0000-000000000001', '2026-11-05', '2026-11-02', 12.5, 1000,
             'PENDING', now(), now())
    $$,
    'and its occurrences, one moved to another day'
);

select is(
    (select base_amount from public.scheduled_occurrences
     where id = 'a8000000-0000-0000-0000-000000000002'),
    12500::numeric,
    'an occurrence''s base amount is its amount times its rate (decision 16)'
);

select throws_ok(
    $$
        insert into public.scheduled_occurrences (id, user_id, recurring_transaction_id,
                                                  scheduled_date, date, amount, exchange_rate,
                                                  status, created_at, updated_at)
        values ('a8000000-0000-0000-0000-000000000003', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'a7000000-0000-0000-0000-000000000001', '2026-10-05', '2026-10-05', 450000, 1,
                'PENDING', now(), now())
    $$,
    '23505',
    null,
    'a calendar date has a single occurrence, so generating it twice cannot duplicate it'
);

select lives_ok(
    $$
        update public.recurring_transactions set is_installment = true
        where id = 'a7000000-0000-0000-0000-000000000001'
    $$,
    'a recurrence that ends after its repetitions can be a purchase in installments'
);

select throws_ok(
    $$
        update public.recurring_transactions set total_repetitions = null
        where id = 'a7000000-0000-0000-0000-000000000001'
    $$,
    '23514',
    null,
    'but not one that never ends, which would hold the card forever'
);

select lives_ok(
    $$
        select public.sync_upsert(
            'recurring_transactions',
            to_jsonb(r) - 'is_installment'
                || jsonb_build_object('updated_at', now() + interval '1 second'),
            true
        )
        from public.recurring_transactions r
        where r.id = 'a7000000-0000-0000-0000-000000000001'
    $$,
    'a device on the previous version can still upload it without the field'
);

select is(
    (select is_installment from public.recurring_transactions
     where id = 'a7000000-0000-0000-0000-000000000001'),
    true,
    'and leaves it a purchase in installments, as it was'
);

select throws_ok(
    $$
        insert into public.recurring_transactions (id, user_id, account_id, type_id, name,
                                                   currency, amount, recurrence, start_date,
                                                   end_date, total_repetitions, status,
                                                   created_at, updated_at)
        values ('a7000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'a3000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002',
                'Doble', 'CLP', 1000, 'MONTHLY', '2026-10-05', '2027-10-05', 12, 'ACTIVE',
                now(), now())
    $$,
    '23514',
    null,
    'a recurrence ends on a date or after a number of repetitions, not both'
);

select throws_ok(
    $$
        insert into public.recurring_transactions (id, user_id, account_id, type_id, name,
                                                   currency, amount, recurrence, start_date,
                                                   status, created_at, updated_at)
        values ('a7000000-0000-0000-0000-000000000003', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'a3000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002',
                'Negativo', 'CLP', -1000, 'MONTHLY', '2026-10-05', 'ACTIVE', now(), now())
    $$,
    '23514',
    null,
    'its amount is positive: the category signs it'
);

select throws_ok(
    $$
        insert into public.recurring_transactions (id, user_id, account_id, type_id, name,
                                                   currency, amount, recurrence, start_date,
                                                   status, created_at, updated_at)
        values ('b7000000-0000-0000-0000-000000000002', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
                'b3000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002',
                'Ajena', 'CLP', 1000, 'MONTHLY', '2026-10-05', 'ACTIVE', now(), now())
    $$,
    '42501',
    null,
    'nobody can insert a recurrence under another user'
);

-- Foreign key checks bypass RLS: these are the doors a plain key leaves open.
select throws_ok(
    $$
        insert into public.recurring_transactions (id, user_id, account_id, type_id, name,
                                                   currency, amount, recurrence, start_date,
                                                   status, created_at, updated_at)
        values ('a7000000-0000-0000-0000-000000000004', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'b3000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002',
                'Cuenta ajena', 'CLP', 1000, 'MONTHLY', '2026-10-05', 'ACTIVE', now(), now())
    $$,
    '23503',
    null,
    'a recurrence cannot be on an account of another user'
);

select throws_ok(
    $$
        insert into public.recurring_transactions (id, user_id, account_id, type_id, name,
                                                   currency, amount, recurrence, start_date,
                                                   status, created_at, updated_at)
        values ('a7000000-0000-0000-0000-000000000005', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'a3000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002',
                'Categoría ajena', 'CLP', 1000, 'MONTHLY', '2026-10-05', 'ACTIVE', now(), now())
    $$,
    '23503',
    null,
    'nor in a category of another user'
);

select throws_ok(
    $$
        insert into public.scheduled_occurrences (id, user_id, recurring_transaction_id,
                                                  scheduled_date, date, amount, exchange_rate,
                                                  status, created_at, updated_at)
        values ('a8000000-0000-0000-0000-000000000004', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'b7000000-0000-0000-0000-000000000001', '2026-11-05', '2026-11-05', 1, 1,
                'PENDING', now(), now())
    $$,
    '23503',
    null,
    'nor can an occurrence hang from a recurrence of another user'
);

select throws_ok(
    $$
        insert into public.transactions (id, user_id, account_id, name, "timestamp",
                                         scheduled_occurrence_id, created_at, updated_at)
        values ('a4000000-0000-0000-0000-000000000009', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'a3000000-0000-0000-0000-000000000001', 'Pago ajeno', now(),
                'b8000000-0000-0000-0000-000000000001', now(), now())
    $$,
    '23503',
    null,
    'nor can a transaction pay an occurrence of another user'
);

select is(
    (select count(*) from public.recurring_transactions),
    1::bigint,
    'a user sees only their own recurrences'
);

select is(
    (select count(*) from public.scheduled_occurrences),
    2::bigint,
    'and only their own occurrences'
);

-- Paying an occurrence: the transaction, its item and the new status may come
-- in separate statements, as long as it all holds by commit.
set constraints all deferred;

insert into public.transactions (id, user_id, account_id, name, "timestamp",
                                 scheduled_occurrence_id, created_at, updated_at)
values ('a4000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'a3000000-0000-0000-0000-000000000001', 'Arriendo', now(),
        'a8000000-0000-0000-0000-000000000001', now(), now());

insert into public.transaction_items (id, user_id, transaction_id, type_id, name, currency,
                                      quantity, amount, exchange_rate, created_at, updated_at)
values ('a5000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'a4000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002',
        'Arriendo', 'CLP', 1, -450000, 1, now(), now());

update public.scheduled_occurrences set status = 'PAID', updated_at = now()
where id = 'a8000000-0000-0000-0000-000000000001';

select lives_ok(
    'set constraints all immediate',
    'an occurrence and the transaction that pays it are written together'
);

-- Beto, signed in.
set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

with changed as (
    update public.recurring_transactions set amount = 1
    where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    returning 1
)
select is(count(*), 0::bigint, 'another user cannot edit recurrences that are not theirs')
from changed;

with changed as (
    update public.scheduled_occurrences set status = 'SKIPPED'
    where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    returning 1
)
select is(count(*), 0::bigint, 'nor skip their occurrences') from changed;

with removed as (
    delete from public.recurring_transactions
    where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    returning 1
)
select is(count(*), 0::bigint, 'nor remove them') from removed;

-- Ana again: purging the account leaves the recurrence paused and without one.
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

delete from public.accounts where id = 'a3000000-0000-0000-0000-000000000001';

select is(
    (select account_id from public.recurring_transactions
     where id = 'a7000000-0000-0000-0000-000000000001'),
    null,
    'purging the account leaves the recurrence without one'
);

select is(
    (select status from public.recurring_transactions
     where id = 'a7000000-0000-0000-0000-000000000001'),
    'PAUSED',
    'and paused until it gets another (RF2)'
);

-- Purging a type without reassigning its recurrence first is refused.
select throws_ok(
    $$
        delete from public.transaction_types where id = 'a0000000-0000-0000-0000-000000000002'
    $$,
    '23503',
    null,
    'a category cannot be purged while a recurrence still uses it'
);

update public.transaction_items set type_id = 'a0000000-0000-0000-0000-000000000001'
where type_id = 'a0000000-0000-0000-0000-000000000002';

select lives_ok(
    $$
        with moved as (
            update public.recurring_transactions
            set type_id = 'a0000000-0000-0000-0000-000000000001'
            where type_id = 'a0000000-0000-0000-0000-000000000002'
            returning 1
        )
        delete from public.transaction_types where id = 'a0000000-0000-0000-0000-000000000002'
    $$,
    'once reassigned to the wildcard, the category can be purged (decision 13)'
);

-- Removing a recurrence for good takes its occurrences and leaves the payment.
delete from public.recurring_transactions where id = 'a7000000-0000-0000-0000-000000000001';

select is(
    (select count(*) from public.scheduled_occurrences),
    0::bigint,
    'removing a recurrence for good takes its occurrences with it'
);

select is(
    (select scheduled_occurrence_id from public.transactions
     where id = 'a4000000-0000-0000-0000-000000000001'),
    null,
    'and leaves what paid them as a manual transaction'
);

select * from finish();

rollback;
