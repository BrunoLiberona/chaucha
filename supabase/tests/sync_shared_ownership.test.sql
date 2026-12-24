-- RF9, RF12b · What a connected user with a modified client cannot do to
-- others through what is shared with them (decision 169): mix in with the
-- series of whoever shares with them, or get around manual review.
--
-- Run with `supabase test db`, which needs the local stack up.

begin;

-- See rls_accounts.test.sql: this is what lets it run against the hosted project.
set local role postgres;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;

select plan(12);

-- Ana shares with Beto and Carla; Beto and Carla are connected too.
insert into auth.users (id, email)
values
    ('11111111-1111-1111-1111-111111111111', 'ana@correo.com'),
    ('22222222-2222-2222-2222-222222222222', 'beto@correo.com'),
    ('33333333-3333-3333-3333-333333333333', 'carla@correo.com');

insert into public.users (id, uid, name, base_currency, timezone, created_at, updated_at)
values
    ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111',
     'Ana', 'CLP', 'America/Santiago', now(), now()),
    ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '22222222-2222-2222-2222-222222222222',
     'Beto', 'CLP', 'America/Santiago', now(), now()),
    ('cccccccc-cccc-cccc-cccc-cccccccccccc', '33333333-3333-3333-3333-333333333333',
     'Carla', 'USD', 'America/Santiago', now(), now());

insert into public.accounts (id, user_id, name, institution, type, currency, initial_balance,
                             credit_limit, statement_closing_day, payment_due_day,
                             created_at, updated_at)
values
    ('a3000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Visa', 'Banco',
     'CREDIT_CARD', 'CLP', 0, 1000000, 20, 5, now(), now()),
    ('b3000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Visa', 'Banco',
     'CREDIT_CARD', 'CLP', 0, 1000000, 20, 5, now(), now());

insert into public.transaction_types (id, user_id, name, icon, color, kind, is_system,
                                      created_at, updated_at)
values
    ('a0000000-0000-0000-0000-000000000099', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Otros', '📦',
     '#64748b', 'EXPENSE', true, now(), now()),
    ('b0000000-0000-0000-0000-000000000099', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Otros', '📦',
     '#64748b', 'EXPENSE', true, now(), now()),
    ('c0000000-0000-0000-0000-000000000099', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'Otros', '📦',
     '#64748b', 'EXPENSE', true, now(), now());

insert into public.contacts (id, user_id, linked_user_id, name, status, debt_permission,
                             created_at, updated_at)
values
    ('a9000000-0000-0000-0000-00000000000b', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Beto', 'ACCEPTED', 'MANUAL_REVIEW', now(), now()),
    ('b9000000-0000-0000-0000-00000000000a', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Ana', 'ACCEPTED', 'MANUAL_REVIEW', now(), now()),
    ('a9000000-0000-0000-0000-00000000000c', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'cccccccc-cccc-cccc-cccc-cccccccccccc', 'Carla', 'ACCEPTED', 'MANUAL_REVIEW', now(), now()),
    ('c9000000-0000-0000-0000-00000000000a', 'cccccccc-cccc-cccc-cccc-cccccccccccc',
     'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Ana', 'ACCEPTED', 'MANUAL_REVIEW', now(), now()),
    ('b9000000-0000-0000-0000-00000000000c', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'cccccccc-cccc-cccc-cccc-cccccccccccc', 'Carla', 'ACCEPTED', 'MANUAL_REVIEW', now(), now()),
    ('c9000000-0000-0000-0000-00000000000b', 'cccccccc-cccc-cccc-cccc-cccccccccccc',
     'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Beto', 'ACCEPTED', 'MANUAL_REVIEW', now(), now());

set local role authenticated;
set constraints all immediate;

-- Ana's rent: 10% Beto's, 50% Carla's, who accepts it.
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';
insert into public.recurring_transactions (id, user_id, account_id, type_id, name, currency,
                                           amount, recurrence, start_date, status,
                                           created_at, updated_at)
values ('a7000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'a3000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000099',
        'Arriendo', 'CLP', 100000, 'MONTHLY', '2026-11-05', 'ACTIVE', now(), now());
insert into public.scheduled_occurrences (id, user_id, recurring_transaction_id, scheduled_date,
                                          date, amount, exchange_rate, status,
                                          created_at, updated_at)
values ('a8000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'a7000000-0000-0000-0000-000000000001', '2026-11-05', '2026-11-05', 100000, 1, 'PENDING',
        now(), now());
insert into public.recurring_splits (id, user_id, recurring_transaction_id, contact_id, mode,
                                     value, created_at, updated_at)
values
    ('a1000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'a7000000-0000-0000-0000-000000000001', 'a9000000-0000-0000-0000-00000000000b', 'PERCENT', 10,
     now(), now()),
    ('a1000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'a7000000-0000-0000-0000-000000000001', 'a9000000-0000-0000-0000-00000000000c', 'PERCENT', 50,
     now(), now());

set local request.jwt.claims = '{"sub": "33333333-3333-3333-3333-333333333333", "role": "authenticated"}';
update public.shared_series
set approval_status = 'ACCEPTED', exchange_rate = 0.001, decision_at = now(), updated_at = now();

-- Beto, who knows the id of what Ana shares, registers a purchase under it
-- with an occurrence of his own, split with Carla.
set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

select is(
    (select source_id from public.shared_series),
    'a7000000-0000-0000-0000-000000000001'::uuid,
    'whoever something is shared with knows its id'
);

insert into public.installment_purchases (id, user_id, account_id, type_id, name, currency, amount,
                                          installments, prior_installments, first_month,
                                          purchase_date, created_at, updated_at)
values ('a7000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        'b3000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000099',
        'Falsa', 'CLP', 10, 3, 0, '2026-12', '2026-11-05', now(), now());
insert into public.scheduled_occurrences (id, user_id, installment_purchase_id, scheduled_date,
                                          date, amount, exchange_rate, status,
                                          created_at, updated_at)
values ('b8000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        'a7000000-0000-0000-0000-000000000001', '2026-12-05', '2026-12-05', 9000000, 1, 'PENDING',
        now(), now());
insert into public.recurring_splits (id, user_id, installment_purchase_id, contact_id, mode,
                                     value, created_at, updated_at)
values ('b1000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        'a7000000-0000-0000-0000-000000000001', 'b9000000-0000-0000-0000-00000000000c', 'PERCENT', 100,
        now(), now());

-- And Ana touches hers, which writes it to everyone again.
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';
update public.recurring_transactions set updated_at = now() + interval '1 second'
where id = 'a7000000-0000-0000-0000-000000000001';

set local request.jwt.claims = '{"sub": "33333333-3333-3333-3333-333333333333", "role": "authenticated"}';

select is(
    (select row(name, contact_id, approval_status)::text from public.shared_series),
    row('Arriendo', 'c9000000-0000-0000-0000-00000000000a'::uuid, 'ACCEPTED')::text,
    'a series stays of whoever shared it, though another uses its id'
);

select results_eq(
    $$ select date, amount from public.shared_occurrences $$,
    $$ values ('2026-11-05'::date, 50000::numeric) $$,
    'with only their occurrences, and only their splits scaling the part'
);

-- Ana stops sharing it, and Beto shares his under the same id.
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';
update public.recurring_splits set deleted_at = now(), updated_at = now() + interval '1 second'
where id = 'a1000000-0000-0000-0000-000000000002';
set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';
update public.installment_purchases set updated_at = now() + interval '1 second'
where id = 'a7000000-0000-0000-0000-000000000001';

set local request.jwt.claims = '{"sub": "33333333-3333-3333-3333-333333333333", "role": "authenticated"}';

select is(
    (select row(name, contact_id, approval_status, deleted_at is null)::text
     from public.shared_series),
    row('Falsa', 'c9000000-0000-0000-0000-00000000000b'::uuid, 'PENDING', true)::text,
    'what another person shares does not take over the answer given to the first'
);

-- Manual review. Beto shares a purchase of 3.000 a month, which Carla accepts.
set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';
update public.installment_purchases set deleted_at = now(), updated_at = now() + interval '2 seconds'
where id = 'a7000000-0000-0000-0000-000000000001';
insert into public.recurring_transactions (id, user_id, account_id, type_id, name, currency,
                                           amount, recurrence, start_date, status,
                                           created_at, updated_at)
values ('b7000000-0000-0000-0000-000000000002', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        'b3000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000099',
        'Spotify', 'CLP', 3000, 'MONTHLY', '2026-11-05', 'ACTIVE', now(), now());
insert into public.scheduled_occurrences (id, user_id, recurring_transaction_id, scheduled_date,
                                          date, amount, exchange_rate, status,
                                          created_at, updated_at)
values ('b8000000-0000-0000-0000-000000000002', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        'b7000000-0000-0000-0000-000000000002', '2026-11-05', '2026-11-05', 3000, 1, 'PENDING',
        now(), now());
insert into public.recurring_splits (id, user_id, recurring_transaction_id, contact_id, mode,
                                     value, created_at, updated_at)
values ('b1000000-0000-0000-0000-000000000002', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        'b7000000-0000-0000-0000-000000000002', 'b9000000-0000-0000-0000-00000000000c', 'PERCENT', 100,
        now(), now());

set local request.jwt.claims = '{"sub": "33333333-3333-3333-3333-333333333333", "role": "authenticated"}';
update public.shared_series
set approval_status = 'ACCEPTED', exchange_rate = 0.001, decision_at = now(), updated_at = now()
where source_id = 'b7000000-0000-0000-0000-000000000002';

-- He pays it, and asks for it more than once.
set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';
set constraints all deferred;
insert into public.transactions (id, user_id, account_id, name, timestamp,
                                 scheduled_occurrence_id, created_at, updated_at)
values ('b5000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        'b3000000-0000-0000-0000-000000000001', 'Spotify', now(),
        'b8000000-0000-0000-0000-000000000002', now(), now());
insert into public.transaction_items (id, user_id, transaction_id, type_id, name, currency,
                                      quantity, amount, exchange_rate, position,
                                      created_at, updated_at)
values ('b6000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        'b5000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000099',
        'Spotify', 'CLP', 1, -3000, 1, 0, now(), now());
set constraints all immediate;

create function pg_temp.ask(debt uuid, currency text, direction text, amount numeric)
    returns void
    language sql
as $$
    insert into public.debts (id, user_id, created_by_user_id, contact_id, direction, type_id,
                              name, currency, amount, exchange_rate, status, approval_status,
                              origin_id, created_at, updated_at)
    values (debt, 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
            'b9000000-0000-0000-0000-00000000000c', direction,
            'b0000000-0000-0000-0000-000000000099', 'Spotify', currency, amount, 1, 'OPEN',
            'AUTO', 'b6000000-0000-0000-0000-000000000001', now(), now())
$$;
select pg_temp.ask('dddddddd-dddd-dddd-dddd-ddddddddddd1', 'USD', 'RECEIVABLE', 3000);
update public.debts set deleted_at = now(), updated_at = now() + interval '1 second'
where id = 'dddddddd-dddd-dddd-dddd-ddddddddddd1';
select pg_temp.ask('dddddddd-dddd-dddd-dddd-ddddddddddd2', 'CLP', 'RECEIVABLE', 3000);
select pg_temp.ask('dddddddd-dddd-dddd-dddd-ddddddddddd3', 'CLP', 'RECEIVABLE', 3000);

set local request.jwt.claims = '{"sub": "33333333-3333-3333-3333-333333333333", "role": "authenticated"}';

select is(
    (select approval_status from public.debts
     where shared_id = 'dddddddd-dddd-dddd-dddd-ddddddddddd1'),
    'PENDING',
    'a debt in another currency than the series is not accepted by it'
);

select is(
    (select approval_status from public.debts
     where shared_id = 'dddddddd-dddd-dddd-dddd-ddddddddddd2'),
    'ACCEPTED',
    'the one projected is'
);

select is(
    (select approval_status from public.debts
     where shared_id = 'dddddddd-dddd-dddd-dddd-ddddddddddd3'),
    'PENDING',
    'and a second one for the same occurrence is not'
);

-- The accepted debt moves to Carla's own currency, for the same number.
set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';
update public.debts set currency = 'USD', updated_at = now() + interval '1 second'
where id = 'dddddddd-dddd-dddd-dddd-ddddddddddd2';

set local request.jwt.claims = '{"sub": "33333333-3333-3333-3333-333333333333", "role": "authenticated"}';

select is(
    (select row(currency, approval_status)::text from public.debts
     where shared_id = 'dddddddd-dddd-dddd-dddd-ddddddddddd2'),
    row('USD', 'PENDING')::text,
    'an accepted debt that changes currency waits for an answer again'
);

-- Another occurrence, for more than any so far.
set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';
insert into public.scheduled_occurrences (id, user_id, recurring_transaction_id, scheduled_date,
                                          date, amount, exchange_rate, status,
                                          created_at, updated_at)
values ('b8000000-0000-0000-0000-000000000003', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        'b7000000-0000-0000-0000-000000000002', '2026-12-05', '2026-12-05', 3000, 1, 'PENDING',
        now(), now());

set local request.jwt.claims = '{"sub": "33333333-3333-3333-3333-333333333333", "role": "authenticated"}';

select is(
    (select approval_status from public.shared_series
     where source_id = 'b7000000-0000-0000-0000-000000000002'),
    'ACCEPTED',
    'a new month for the same leaves the series accepted'
);

set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';
insert into public.scheduled_occurrences (id, user_id, recurring_transaction_id, scheduled_date,
                                          date, amount, exchange_rate, status,
                                          created_at, updated_at)
values ('b8000000-0000-0000-0000-000000000004', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        'b7000000-0000-0000-0000-000000000002', '2027-01-05', '2027-01-05', 900000, 1, 'PENDING',
        now(), now());

set local request.jwt.claims = '{"sub": "33333333-3333-3333-3333-333333333333", "role": "authenticated"}';

select is(
    (select approval_status from public.shared_series
     where source_id = 'b7000000-0000-0000-0000-000000000002'),
    'PENDING',
    'and one for more asks again'
);

set local role postgres;

select is(
    (select count(*) from pg_proc
     where pronamespace = 'public'::regnamespace and proname = 'sync_shared_series'),
    1::bigint,
    'nothing looks a series up by its source alone any longer'
);

select ok(
    not has_function_privilege('authenticated', 'public.sync_shared_series(uuid, uuid)', 'execute')
    and not has_function_privilege('authenticated', 'public.shared_parts(uuid, uuid, uuid)', 'execute')
    and not has_function_privilege('authenticated', 'public.answerable_invite(text)', 'execute'),
    'and no client calls what writes for others'
);

select * from finish();

rollback;
