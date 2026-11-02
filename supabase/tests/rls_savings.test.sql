-- RF10 · Row level security on `public.saving_schedules`, and the rules that
-- keep a saving meaningful: between two accounts of the same user, fixed or
-- computed, its occurrences with exactly one parent, and the transfer that
-- executes one pointing at an occurrence of the same user.
--
-- Run with `supabase test db`, which needs the local stack up.

begin;

-- See rls_accounts.test.sql: this is what lets it run against the hosted project.
set local role postgres;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;

select plan(19);

select table_privs_are(
    'public', 'saving_schedules', 'authenticated',
    array['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
    'a signed-in user gets exactly the privileges the policies filter on savings'
);

select table_privs_are(
    'public', 'saving_schedules', 'anon',
    array[]::text[],
    'the anon key gets no privileges on savings'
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

-- Ana's two accounts and Beto's one, and a saving of Beto's, created as
-- superuser before anyone signs in.
insert into public.accounts (id, user_id, name, institution, type, currency, initial_balance,
                             created_at, updated_at)
values
    ('a3000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Cuenta RUT', 'BancoEstado', 'SIGHT', 'CLP', 0, now(), now()),
    ('a3000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Cuenta de ahorro', 'BancoEstado', 'SAVINGS', 'CLP', 0, now(), now()),
    ('b3000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'Cuenta de Beto', 'Santander', 'CHECKING', 'CLP', 0, now(), now()),
    ('b3000000-0000-0000-0000-000000000002', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'Ahorro de Beto', 'Santander', 'SAVINGS', 'CLP', 0, now(), now());

insert into public.saving_schedules (id, user_id, account_id, source_account_id, name, currency,
                                     recurrence, start_date, status, amount_mode, amount,
                                     created_at, updated_at)
values ('b4000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        'b3000000-0000-0000-0000-000000000002', 'b3000000-0000-0000-0000-000000000001',
        'De Beto', 'CLP', 'MONTHLY', '2026-10-25', 'ACTIVE', 'FIXED', 1000, now(), now());

-- Ana, signed in.
set local role authenticated;
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

select lives_ok(
    $$
        insert into public.saving_schedules (id, user_id, account_id, source_account_id, name,
                                             currency, recurrence, start_date, status,
                                             amount_mode, amount, min_amount, max_amount,
                                             created_at, updated_at)
        values
            ('a4000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
             'a3000000-0000-0000-0000-000000000002', 'a3000000-0000-0000-0000-000000000001',
             'Fondo', 'CLP', 'MONTHLY', '2026-10-25', 'ACTIVE', 'FIXED', 100000, null, null,
             now(), now()),
            ('a4000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
             'a3000000-0000-0000-0000-000000000002', 'a3000000-0000-0000-0000-000000000001',
             'Sobrante', 'CLP', 'MONTHLY', '2026-10-28', 'ACTIVE', 'REMAINING_BUDGET', null,
             10000, 50000, now(), now())
    $$,
    'a signed-in user can register a fixed saving and a computed one'
);

select is(
    (select count(*) from public.saving_schedules),
    2::bigint,
    'and sees only their own savings'
);

select throws_ok(
    $$
        insert into public.saving_schedules (id, user_id, account_id, source_account_id, name,
                                             currency, recurrence, start_date, status,
                                             amount_mode, amount, created_at, updated_at)
        values ('b4000000-0000-0000-0000-000000000002', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
                'b3000000-0000-0000-0000-000000000002', 'b3000000-0000-0000-0000-000000000001',
                'Intruso', 'CLP', 'MONTHLY', '2026-10-25', 'ACTIVE', 'FIXED', 1, now(), now())
    $$,
    '42501',
    null,
    'nobody can register a saving for another user'
);

select throws_ok(
    $$
        insert into public.saving_schedules (id, user_id, account_id, source_account_id, name,
                                             currency, recurrence, start_date, status,
                                             amount_mode, amount, created_at, updated_at)
        values ('a4000000-0000-0000-0000-000000000003', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'b3000000-0000-0000-0000-000000000002', 'a3000000-0000-0000-0000-000000000001',
                'Ajeno', 'CLP', 'MONTHLY', '2026-10-25', 'ACTIVE', 'FIXED', 1, now(), now())
    $$,
    '23503',
    null,
    'nor save into an account of another user'
);

select throws_ok(
    $$
        insert into public.saving_schedules (id, user_id, account_id, source_account_id, name,
                                             currency, recurrence, start_date, status,
                                             amount_mode, amount, created_at, updated_at)
        values ('a4000000-0000-0000-0000-000000000004', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'a3000000-0000-0000-0000-000000000001', 'a3000000-0000-0000-0000-000000000001',
                'Mismo', 'CLP', 'MONTHLY', '2026-10-25', 'ACTIVE', 'FIXED', 1, now(), now())
    $$,
    '23514',
    null,
    'a saving moves money between two different accounts'
);

select throws_ok(
    $$
        insert into public.saving_schedules (id, user_id, account_id, source_account_id, name,
                                             currency, recurrence, start_date, status,
                                             amount_mode, amount, created_at, updated_at)
        values ('a4000000-0000-0000-0000-000000000005', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'a3000000-0000-0000-0000-000000000002', 'a3000000-0000-0000-0000-000000000001',
                'Mixto', 'CLP', 'MONTHLY', '2026-10-25', 'ACTIVE', 'REMAINING_INCOME', 1000,
                now(), now())
    $$,
    '23514',
    null,
    'a computed saving has no fixed amount'
);

select throws_ok(
    $$
        insert into public.saving_schedules (id, user_id, account_id, source_account_id, name,
                                             currency, recurrence, start_date, status,
                                             amount_mode, min_amount, max_amount,
                                             created_at, updated_at)
        values ('a4000000-0000-0000-0000-000000000006', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'a3000000-0000-0000-0000-000000000002', 'a3000000-0000-0000-0000-000000000001',
                'Al revés', 'CLP', 'MONTHLY', '2026-10-25', 'ACTIVE', 'REMAINING_BUDGET', 50000,
                10000, now(), now())
    $$,
    '23514',
    null,
    'and its minimum does not pass its top'
);

select lives_ok(
    $$
        insert into public.saving_schedules (id, user_id, account_id, source_account_id, name,
                                             currency, recurrence, start_date, status,
                                             amount_mode, created_at, updated_at)
        values
            ('a4000000-0000-0000-0000-000000000007', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
             'a3000000-0000-0000-0000-000000000002', 'a3000000-0000-0000-0000-000000000001',
             'No gastar', 'CLP', 'MONTHLY', '2026-11-01', 'ACTIVE', 'UNBUDGETED_INCOME',
             now(), now()),
            ('a4000000-0000-0000-0000-000000000008', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
             'a3000000-0000-0000-0000-000000000002', 'a3000000-0000-0000-0000-000000000001',
             'Excedente', 'CLP', 'MONTHLY', '2026-11-01', 'ACTIVE', 'SURPLUS', now(), now())
    $$,
    'a saving can take what the income leaves over the budget, or an account''s surplus'
);

select throws_ok(
    $$
        insert into public.saving_schedules (id, user_id, account_id, source_account_id, name,
                                             currency, recurrence, start_date, status,
                                             amount_mode, created_at, updated_at)
        values ('a4000000-0000-0000-0000-000000000009', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'a3000000-0000-0000-0000-000000000002', 'a3000000-0000-0000-0000-000000000001',
                'Inventado', 'CLP', 'MONTHLY', '2026-11-01', 'ACTIVE', 'WHATEVER_IS_LEFT',
                now(), now())
    $$,
    '23514',
    null,
    'and no way the app does not know'
);

-- Occurrences: of a saving, a computed one at 0 until executed.
select lives_ok(
    $$
        insert into public.scheduled_occurrences (id, user_id, saving_schedule_id,
                                                   scheduled_date, date, amount, exchange_rate,
                                                   status, created_at, updated_at)
        values
            ('a7000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
             'a4000000-0000-0000-0000-000000000001', '2026-10-25', '2026-10-25', 100000, 1,
             'PENDING', now(), now()),
            ('a7000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
             'a4000000-0000-0000-0000-000000000002', '2026-10-28', '2026-10-28', 0, 1,
             'PENDING', now(), now())
    $$,
    'a saving lays out its occurrences, a computed one at 0 until executed'
);

select throws_ok(
    $$
        update public.scheduled_occurrences set status = 'PAID'
        where id = 'a7000000-0000-0000-0000-000000000002'
    $$,
    '23514',
    null,
    'an executed occurrence moved something'
);

select throws_ok(
    $$
        insert into public.scheduled_occurrences (id, user_id, saving_schedule_id,
                                                   scheduled_date, date, amount, exchange_rate,
                                                   status, created_at, updated_at)
        values ('a7000000-0000-0000-0000-000000000003', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'a4000000-0000-0000-0000-000000000001', '2026-10-25', '2026-10-26', 1, 1,
                'PENDING', now(), now())
    $$,
    '23505',
    null,
    'a calendar date of a saving has a single occurrence'
);

select throws_ok(
    $$
        insert into public.scheduled_occurrences (id, user_id, scheduled_date, date, amount,
                                                   exchange_rate, status, created_at, updated_at)
        values ('a7000000-0000-0000-0000-000000000004', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                '2026-10-25', '2026-10-25', 1, 1, 'PENDING', now(), now())
    $$,
    '23514',
    null,
    'an occurrence belongs to a recurrence or a saving'
);

select throws_ok(
    $$
        insert into public.scheduled_occurrences (id, user_id, saving_schedule_id,
                                                   scheduled_date, date, amount, exchange_rate,
                                                   status, created_at, updated_at)
        values ('a7000000-0000-0000-0000-000000000005', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'b4000000-0000-0000-0000-000000000001', '2026-10-25', '2026-10-25', 1, 1,
                'PENDING', now(), now())
    $$,
    '23503',
    null,
    'nor can it hang from a saving of another user'
);

-- Beto, signed in.
set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

with changed as (
    update public.saving_schedules set amount = 1
    where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    returning 1
)
select is(count(*), 0::bigint, 'another user cannot edit savings not theirs') from changed;

-- Ana again: purging an account pauses what saved into it.
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

update public.accounts set deleted_at = now()
where id = 'a3000000-0000-0000-0000-000000000002';
delete from public.accounts where id = 'a3000000-0000-0000-0000-000000000002';

select results_eq(
    $$
        select account_id, status from public.saving_schedules
        where id = 'a4000000-0000-0000-0000-000000000001'
    $$,
    $$ values (null::uuid, 'PAUSED'::text) $$,
    'purging an account leaves its savings without it, and paused'
);

-- Removing a saving for good takes its occurrences.
delete from public.saving_schedules where id = 'a4000000-0000-0000-0000-000000000002';

select is(
    (select count(*) from public.scheduled_occurrences
     where saving_schedule_id = 'a4000000-0000-0000-0000-000000000002'),
    0::bigint,
    'removing a saving for good takes its occurrences with it'
);

select * from finish();

rollback;
