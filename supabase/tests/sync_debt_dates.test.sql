-- RF9, RF12b · The day each debt arose (decision 141): a device that does
-- not send it gets the day of the debt's transaction, or of its registration,
-- or keeps the one it had; on a shared debt it is one more of the creator's
-- terms, which the mirror is born with and follows.
--
-- Run with `supabase test db`, which needs the local stack up.

begin;

-- See rls_accounts.test.sql: this is what lets it run against the hosted project.
set local role postgres;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;

select plan(9);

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

insert into public.transaction_types (id, user_id, name, icon, color, kind, is_system,
                                      created_at, updated_at)
values
    ('a0000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Salud', '💊', '#64748b', 'EXPENSE', false, now(), now()),
    ('b0000000-0000-0000-0000-000000000099', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'Otros', '📦', '#64748b', 'EXPENSE', true, now(), now());

-- Ana and Beto are connected, and Beto takes whatever she adjudicates him.
insert into public.contacts (id, user_id, linked_user_id, name, status, debt_permission,
                             created_at, updated_at)
values
    ('a9000000-0000-0000-0000-00000000000b', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Beto', 'ACCEPTED', 'AUTOMATIC', now(), now()),
    ('b9000000-0000-0000-0000-00000000000a', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Ana', 'ACCEPTED', 'AUTOMATIC', now(), now());

insert into public.accounts (id, user_id, name, institution, type, currency, initial_balance,
                             credit_limit, statement_closing_day, payment_due_day,
                             created_at, updated_at)
values ('a3000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'Cuenta RUT', 'BancoEstado', 'SIGHT', 'CLP', 0, null, null, null, now(), now());

-- A pharmacy bill at 23:00 of 30 September in Santiago, already October in UTC.
insert into public.transactions (id, user_id, account_id, name, "timestamp",
                                 created_at, updated_at)
values ('a4000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'a3000000-0000-0000-0000-000000000001', 'Farmacia', '2026-10-01T02:00:00Z',
        now(), now());
insert into public.transaction_items (id, user_id, transaction_id, type_id, name, currency,
                                      quantity, amount, exchange_rate, created_at, updated_at)
values ('a5000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'a4000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001',
        'Farmacia', 'CLP', 1, -30000, 1, now(), now());

-- Ana, signed in on a device that does not know about dates yet.
set local role authenticated;
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

insert into public.debts (id, user_id, created_by_user_id, contact_id, direction, type_id, name,
                          currency, amount, exchange_rate, status, approval_status, origin_id,
                          created_at, updated_at)
values ('d0000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a9000000-0000-0000-0000-00000000000b',
        'RECEIVABLE', 'a0000000-0000-0000-0000-000000000001', 'Farmacia', 'CLP', 10000, 1,
        'OPEN', 'AUTO', 'a5000000-0000-0000-0000-000000000001',
        '2026-10-03T15:00:00Z', '2026-10-03T15:00:00Z');

select is(
    (select date from public.debts where id = 'd0000000-0000-0000-0000-000000000001'),
    '2026-09-30'::date,
    'an adjudicated debt uploaded without a date falls on its transaction''s day where she lives'
);

insert into public.debts (id, user_id, created_by_user_id, contact_id, direction, type_id, name,
                          currency, amount, exchange_rate, status, approval_status,
                          created_at, updated_at)
values ('d0000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a9000000-0000-0000-0000-00000000000b',
        'PAYABLE', 'a0000000-0000-0000-0000-000000000001', 'Préstamo', 'CLP', 5000, 1,
        'OPEN', 'AUTO', '2026-10-05T01:00:00Z', '2026-10-05T01:00:00Z');

select is(
    (select date from public.debts where id = 'd0000000-0000-0000-0000-000000000002'),
    '2026-10-04'::date,
    'any other falls on the day it was registered'
);

-- Beto sees the bill on the day Ana spent, though she registered it later.
set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

select is(
    (select date from public.debts where shared_id = 'd0000000-0000-0000-0000-000000000001'),
    '2026-09-30'::date,
    'the mirror is born on its creator''s date, which the other side cannot derive'
);

update public.debts set date = '2026-01-01', updated_at = now() + interval '1 second'
where shared_id = 'd0000000-0000-0000-0000-000000000001';

select is(
    (select date from public.debts where shared_id = 'd0000000-0000-0000-0000-000000000001'),
    '2026-09-30'::date,
    'and the other side cannot move it'
);

-- Ana moves the bill to another day.
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

update public.debts set date = '2026-09-25', updated_at = '2026-10-06T15:00:00Z'
where id = 'd0000000-0000-0000-0000-000000000001';

select is(
    (select terms_at from public.debts where id = 'd0000000-0000-0000-0000-000000000001'),
    '2026-10-06T15:00:00Z'::timestamptz,
    'a new date is a change of terms, stamped'
);

-- An edit from the old device sends no date.
update public.debts set date = null, name = 'Farmacia Cruz Verde',
                        updated_at = '2026-10-07T15:00:00Z'
where id = 'd0000000-0000-0000-0000-000000000001';

select is(
    (select date from public.debts where id = 'd0000000-0000-0000-0000-000000000001'),
    '2026-09-25'::date,
    'an upload without the date keeps the one it had'
);

update public.debts set date = null, updated_at = '2026-10-08T15:00:00Z'
where id = 'd0000000-0000-0000-0000-000000000001';

select is(
    (select terms_at from public.debts where id = 'd0000000-0000-0000-0000-000000000001'),
    '2026-10-07T15:00:00Z'::timestamptz,
    'and changes no terms by itself'
);

set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

select is(
    (select row(date, name)::text from public.debts
     where shared_id = 'd0000000-0000-0000-0000-000000000001'),
    row('2026-09-25'::date, 'Farmacia Cruz Verde')::text,
    'the mirror follows the creator''s date with the rest of her terms'
);

select ok(
    (select bool_and(date is not null) from public.debts),
    'no debt is left without a date'
);

select * from finish();

rollback;
