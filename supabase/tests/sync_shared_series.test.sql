-- RF7, RF9, RF12b · What a connected user will owe of a recurrence another
-- one splits with them: the series and their part of each occurrence written
-- on their side, following edits of the occurrences and the splits, and the
-- debt of a paid occurrence arriving accepted in the category they chose,
-- unless it asks for more than was projected (decision 119).
--
-- Run with `supabase test db`, which needs the local stack up.

begin;

-- See rls_accounts.test.sql: this is what lets it run against the hosted project.
set local role postgres;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;

select plan(22);

select table_privs_are(
    'public', 'shared_series', 'authenticated', array['SELECT', 'INSERT', 'UPDATE'],
    'a signed-in user uploads a shared series only to answer it'
);

select table_privs_are(
    'public', 'shared_occurrences', 'authenticated', array['SELECT'],
    'and only reads the occurrences'
);

select table_privs_are(
    'public', 'shared_series', 'anon', array[]::text[],
    'the anon key gets nothing on shared series'
);

select table_privs_are(
    'public', 'shared_occurrences', 'anon', array[]::text[],
    'nor on their occurrences'
);

insert into auth.users (id, email)
values
    ('11111111-1111-1111-1111-111111111111', 'pauly@correo.com'),
    ('22222222-2222-2222-2222-222222222222', 'bruno@correo.com');

insert into public.users (id, uid, name, base_currency, timezone, created_at, updated_at)
values
    ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111',
     'Pauly', 'CLP', 'America/Santiago', now(), now()),
    ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', '22222222-2222-2222-2222-222222222222',
     'Bruno', 'CLP', 'America/Santiago', now(), now());

insert into public.accounts (id, user_id, name, institution, type, currency, initial_balance,
                             created_at, updated_at)
values ('a3000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'Cuenta de Pauly', 'BancoEstado', 'SIGHT', 'CLP', 0, now(), now());

insert into public.transaction_types (id, user_id, name, icon, color, kind, is_system,
                                      created_at, updated_at)
values
    ('a0000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Música', '🎵', '#64748b', 'EXPENSE', false, now(), now()),
    ('b0000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'Suscripciones', '📺', '#64748b', 'EXPENSE', false, now(), now()),
    ('b0000000-0000-0000-0000-000000000099', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'Otros', '📦', '#64748b', 'EXPENSE', true, now(), now());

-- Connected; Bruno reviews what Pauly adjudicates him.
insert into public.contacts (id, user_id, linked_user_id, name, status, debt_permission,
                             created_at, updated_at)
values
    ('a9000000-0000-0000-0000-00000000000b', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Bruno', 'ACCEPTED', 'AUTOMATIC', now(), now()),
    ('b9000000-0000-0000-0000-00000000000a', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Pauly', 'ACCEPTED', 'MANUAL_REVIEW', now(), now());

-- Pauly pays Spotify, 6.000 a month, half of it Bruno's.
insert into public.recurring_transactions (id, user_id, account_id, type_id, name, currency,
                                           amount, recurrence, start_date, status,
                                           created_at, updated_at)
values ('a7000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'a3000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001',
        'Spotify', 'CLP', 6000, 'MONTHLY', '2026-11-05', 'ACTIVE', now(), now());

insert into public.recurring_splits (id, user_id, recurring_transaction_id, contact_id, mode,
                                     value, created_at, updated_at)
values ('a1000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'a7000000-0000-0000-0000-000000000001', 'a9000000-0000-0000-0000-00000000000b',
        'PERCENT', 50, now(), now());

insert into public.scheduled_occurrences (id, user_id, recurring_transaction_id, scheduled_date,
                                          date, amount, exchange_rate, status,
                                          created_at, updated_at)
values
    ('a8000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'a7000000-0000-0000-0000-000000000001', '2026-11-05', '2026-11-05', 6000, 1, 'PENDING',
     now(), now()),
    ('a8000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'a7000000-0000-0000-0000-000000000001', '2026-12-05', '2026-12-05', 6000, 1, 'PENDING',
     now(), now()),
    ('a8000000-0000-0000-0000-000000000003', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'a7000000-0000-0000-0000-000000000001', '2027-01-05', '2027-01-05', 6000, 1, 'PENDING',
     now(), now());

-- Paying an occurrence: the transaction with its item, and the debt of
-- Bruno's part born from the item, as the client writes them.
create function pg_temp.pay(occurrence uuid, payment uuid, item uuid, debt uuid, part numeric)
    returns void
    language sql
as $$
    with paid as (
        insert into public.transactions (id, user_id, account_id, name, timestamp,
                                         scheduled_occurrence_id, created_at, updated_at)
        values (payment, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'a3000000-0000-0000-0000-000000000001', 'Spotify', now(), occurrence, now(), now())
        returning id
    ), line as (
        insert into public.transaction_items (id, user_id, transaction_id, type_id, name, currency,
                                              quantity, amount, exchange_rate, position,
                                              created_at, updated_at)
        select item, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', id,
               'a0000000-0000-0000-0000-000000000001', 'Spotify', 'CLP', 1, -6000, 1, 0, now(), now()
        from paid
        returning id
    )
    insert into public.debts (id, user_id, created_by_user_id, contact_id, direction, type_id,
                              name, currency, amount, exchange_rate, status, approval_status,
                              due_date, origin_id, created_at, updated_at)
    select debt, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
           'a9000000-0000-0000-0000-00000000000b', 'RECEIVABLE',
           'a0000000-0000-0000-0000-000000000001', 'Spotify', 'CLP', part, 1, 'OPEN', 'AUTO',
           '2026-11-05', id, now(), now()
    from line;
$$;

set local role authenticated;
set constraints all immediate;

-- Bruno.
set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

select is(
    (select row(s.name, s.type_id, s.approval_status, s.contact_id)::text
     from public.shared_series s),
    row('Spotify', 'b0000000-0000-0000-0000-000000000099'::uuid, 'PENDING',
        'b9000000-0000-0000-0000-00000000000a'::uuid)::text,
    'a recurrence split with a connected user reaches them as a series, waiting for an answer'
);

select results_eq(
    $$ select date, amount, status from public.shared_occurrences order by date $$,
    $$ values ('2026-11-05'::date, 3000::numeric, 'PENDING'::text),
              ('2026-12-05'::date, 3000::numeric, 'PENDING'::text),
              ('2027-01-05'::date, 3000::numeric, 'PENDING'::text) $$,
    'with their part of each occurrence, month by month'
);

update public.shared_series
set name = 'Nada', approval_status = 'ACCEPTED', decision_at = now(),
    type_id = 'b0000000-0000-0000-0000-000000000001', updated_at = now()
where source_id = 'a7000000-0000-0000-0000-000000000001';

select is(
    (select row(name, approval_status, type_id)::text from public.shared_series),
    row('Spotify', 'ACCEPTED', 'b0000000-0000-0000-0000-000000000001'::uuid)::text,
    'they accept it and choose its category, but do not rename it'
);

select throws_ok(
    $$ update public.shared_occurrences set amount = 1 $$,
    '42501',
    null,
    'nor change their part'
);

select throws_ok(
    $$
        insert into public.shared_series (user_id, source_id, name, currency, type_id,
                                          approval_status)
        values ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', gen_random_uuid(), 'Falsa', 'CLP',
                'b0000000-0000-0000-0000-000000000001', 'ACCEPTED')
    $$,
    '42501',
    null,
    'nor make one up'
);

-- Pauly.
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

select is(
    (select count(*) from public.shared_series),
    0::bigint,
    'the creator sees nothing of the other side'
);

update public.scheduled_occurrences set amount = 8000, edited = true, updated_at = now()
where id = 'a8000000-0000-0000-0000-000000000002';
update public.recurring_splits set mode = 'FIXED', value = 9000, updated_at = now()
where id = 'a1000000-0000-0000-0000-000000000001';

set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

select results_eq(
    $$ select amount from public.shared_occurrences order by date $$,
    $$ values (6000::numeric), (8000::numeric), (6000::numeric) $$,
    'the part follows the occurrences and the split, never above the occurrence (decision 49)'
);

select is(
    (select approval_status from public.shared_series),
    'PENDING',
    'and one that asks for more waits for an answer again (decision 169)'
);

-- An edit from a device that had not seen the raise carries the old answer.
update public.shared_series
set approval_status = 'ACCEPTED', decision_at = now(), updated_at = now() + interval '1 second';

select is(
    (select approval_status from public.shared_series),
    'PENDING',
    'which the answer given before does not give'
);

update public.shared_series
set approval_status = 'ACCEPTED', decision_at = now() + interval '1 minute',
    updated_at = now() + interval '1 minute';

select is(
    (select approval_status from public.shared_series),
    'ACCEPTED',
    'and a new one does'
);

-- Pauly goes back to half, and pays November with Bruno's part as a debt.
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';
update public.recurring_splits set mode = 'PERCENT', value = 50, updated_at = now()
where id = 'a1000000-0000-0000-0000-000000000001';
select pg_temp.pay('a8000000-0000-0000-0000-000000000001', 'a5000000-0000-0000-0000-000000000001',
                   'a6000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001',
                   3000);

set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

select is(
    (select status from public.shared_occurrences where date = '2026-11-05'),
    'PAID',
    'a paid occurrence stops being projected'
);

select is(
    (select row(direction, amount, approval_status, type_id)::text from public.debts
     where shared_id = 'd0000000-0000-0000-0000-000000000001'),
    row('PAYABLE', 3000::numeric, 'ACCEPTED',
        'b0000000-0000-0000-0000-000000000001'::uuid)::text,
    'and its debt arrives accepted in the category of the series, despite the manual review'
);

-- December's debt asks for more than was projected.
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';
select pg_temp.pay('a8000000-0000-0000-0000-000000000002', 'a5000000-0000-0000-0000-000000000002',
                   'a6000000-0000-0000-0000-000000000002', 'd0000000-0000-0000-0000-000000000002',
                   5000);

set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

select is(
    (select approval_status from public.debts
     where shared_id = 'd0000000-0000-0000-0000-000000000002'),
    'PENDING',
    'one asking for more than was projected waits for an answer (RF8)'
);

-- Pauly stops splitting it.
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';
update public.recurring_splits set deleted_at = now(), updated_at = now()
where id = 'a1000000-0000-0000-0000-000000000001';

set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

select is(
    (select row(s.deleted_at is not null, count(o.*) filter (where o.deleted_at is null))::text
     from public.shared_series s join public.shared_occurrences o on o.series_id = s.id
     group by s.deleted_at),
    row(true, 0::bigint)::text,
    'a series nobody splits any longer goes, with its occurrences'
);

-- She splits it again, and the series comes back as it was answered.
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';
update public.recurring_splits set deleted_at = null, updated_at = now() + interval '1 second'
where id = 'a1000000-0000-0000-0000-000000000001';

set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

select is(
    (select row(deleted_at, approval_status)::text from public.shared_series),
    row(null::timestamptz, 'ACCEPTED')::text,
    'splitting it again brings the series back, answered as it was'
);

select is(
    (select count(*) from public.shared_occurrences
     where deleted_at is null and status = 'PENDING'),
    1::bigint,
    'with what is still to pay'
);

-- Bruno purges the category he chose: the series goes to his wildcard.
set local role postgres;
update public.transaction_types set deleted_at = now()
where id = 'b0000000-0000-0000-0000-000000000001';
update public.debts set type_id = 'b0000000-0000-0000-0000-000000000099'
where type_id = 'b0000000-0000-0000-0000-000000000001';
delete from public.transaction_types where id = 'b0000000-0000-0000-0000-000000000001';

select is(
    (select type_id from public.shared_series
     where source_id = 'a7000000-0000-0000-0000-000000000001'),
    'b0000000-0000-0000-0000-000000000099'::uuid,
    'purging its category moves the series to the wildcard (decision 13)'
);

-- Bruno unlinks Pauly.
set local role authenticated;
set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';
select public.unlink_contact('b9000000-0000-0000-0000-00000000000a');

select is(
    (select deleted_at is not null from public.shared_series),
    true,
    'breaking the connection takes the series away'
);

select * from finish();

rollback;
