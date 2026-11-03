-- RF9, RF12b · What the other side of a shared debt does is told (decision
-- 145): a debt that arrived accepted by itself, the answer to one the user
-- created, a change of its terms or its cancellation, and a payment that
-- settled it. A debt that waits for the user's answer is counted, not told,
-- and a payment notice set aside stays so.
--
-- Run with `supabase test db`, which needs the local stack up.

begin;

-- See rls_accounts.test.sql: this is what lets it run against the hosted project.
set local role postgres;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;

select plan(12);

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

insert into public.accounts (id, user_id, name, institution, type, currency, initial_balance,
                             created_at, updated_at)
values
    ('b3000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'Cuenta de Beto', 'Santander', 'CHECKING', 'CLP', 0, now(), now());

insert into public.transaction_types (id, user_id, name, icon, color, kind, is_system,
                                      created_at, updated_at)
values
    ('a0000000-0000-0000-0000-000000000099', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Otros', '📦', '#64748b', 'EXPENSE', true, now(), now()),
    ('b0000000-0000-0000-0000-000000000099', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'Otros', '📦', '#64748b', 'EXPENSE', true, now(), now());

-- Beto takes what Ana adjudicates him as it comes; Ana reviews what Beto
-- adjudicates her.
insert into public.contacts (id, user_id, linked_user_id, name, status, debt_permission,
                             created_at, updated_at)
values
    ('a9000000-0000-0000-0000-00000000000b', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Beto', 'ACCEPTED', 'MANUAL_REVIEW', now(), now()),
    ('b9000000-0000-0000-0000-00000000000a', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Anita', 'ACCEPTED', 'AUTOMATIC', now(), now());

-- A debt of one of them, as their device uploads it.
create function pg_temp.owe(owner uuid, contact uuid, type uuid, debt uuid, name text,
                            amount numeric)
    returns void
    language sql
as $$
    insert into public.debts (id, user_id, created_by_user_id, contact_id, direction, type_id,
                              name, currency, amount, exchange_rate, status, approval_status,
                              created_at, updated_at)
    values (debt, owner, owner, contact, 'RECEIVABLE', type, name, 'CLP', amount, 1, 'OPEN',
            'AUTO', now(), now());
$$;

-- What a user was told, as kind and subject, oldest first.
create function pg_temp.told(owner uuid)
    returns text
    language sql
as $$
    select coalesce(string_agg(n.kind || ':' || n.subject, ', ' order by n.created_at, n.kind), '')
    from public.notifications n
    where n.user_id = owner
$$;

set local role authenticated;
set constraints all immediate;

-- Ana registers that Beto owes her the barbecue and the taxi.
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';
select pg_temp.owe(
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a9000000-0000-0000-0000-00000000000b',
    'a0000000-0000-0000-0000-000000000099', 'd0000000-0000-0000-0000-000000000001', 'Asado', 30000
);
select pg_temp.owe(
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a9000000-0000-0000-0000-00000000000b',
    'a0000000-0000-0000-0000-000000000099', 'd0000000-0000-0000-0000-000000000002', 'Taxi', 8000
);

-- Beto registers that Ana owes him the cinema, which she reviews.
set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';
select pg_temp.owe(
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'b9000000-0000-0000-0000-00000000000a',
    'b0000000-0000-0000-0000-000000000099', 'd0000000-0000-0000-0000-000000000003', 'Cine', 9000
);

select is(
    pg_temp.told('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
    'DEBT_RECEIVED:Asado, DEBT_RECEIVED:Taxi',
    'a debt that arrives accepted by itself is told, or the user would not know it is there'
);

select is(
    (select n.name from public.notifications n
     join public.debts d on d.id = n.debt_id and d.user_id = n.user_id
     where d.shared_id = 'd0000000-0000-0000-0000-000000000001'),
    'Anita',
    'on the user''s own row, by what the user calls the other person'
);

set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

select is(
    pg_temp.told('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
    '',
    'one that waits for the answer is counted, not told (decision 113)'
);

-- Ana accepts the cinema.
update public.debts
set approval_status = 'ACCEPTED', decision_at = now() + interval '1 second',
    updated_at = now() + interval '1 second'
where shared_id = 'd0000000-0000-0000-0000-000000000003';

set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

select is(
    pg_temp.told('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
    'DEBT_RECEIVED:Asado, DEBT_RECEIVED:Taxi, DEBT_ACCEPTED:Cine',
    'its creator is told it was accepted, as well as rejected'
);

-- Ana renames the barbecue, then raises it, then cancels the taxi.
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';
update public.debts set name = 'Asado del sábado', updated_at = now() + interval '2 seconds'
where id = 'd0000000-0000-0000-0000-000000000001';

set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

select is(
    (select count(*) from public.notifications where kind = 'DEBT_CHANGED'),
    0::bigint,
    'a new name alone is not told'
);

set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';
update public.debts set amount = 35000, updated_at = now() + interval '3 seconds'
where id = 'd0000000-0000-0000-0000-000000000001';
update public.debts set status = 'CANCELLED', updated_at = now() + interval '4 seconds'
where id = 'd0000000-0000-0000-0000-000000000002';

set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

select is(
    (select string_agg(kind || ':' || subject, ', ' order by kind) from public.notifications
     where kind in ('DEBT_CHANGED', 'DEBT_CANCELLED')),
    'DEBT_CANCELLED:Taxi, DEBT_CHANGED:Asado del sábado',
    'a new amount and a cancellation of a debt the user had accepted are told'
);

-- Beto pays 10.000 of the barbecue, and then the rest.
create function pg_temp.pay(payment uuid, amount numeric)
    returns void
    language sql
as $$
    with paid as (
        insert into public.transactions (id, user_id, account_id, name, timestamp, paid_debt_id,
                                         created_at, updated_at)
        values (payment, 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
                'b3000000-0000-0000-0000-000000000001', 'Pago', now(),
                (select id from public.debts
                 where shared_id = 'd0000000-0000-0000-0000-000000000001'),
                now(), now())
        returning id
    )
    insert into public.transaction_items (id, user_id, transaction_id, type_id, name, currency,
                                          quantity, amount, exchange_rate, position,
                                          created_at, updated_at)
    select gen_random_uuid(), 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', id,
           'b0000000-0000-0000-0000-000000000099', 'Pago', 'CLP', 1, -amount, 1, 0, now(), now()
    from paid;
$$;

select pg_temp.pay('b5000000-0000-0000-0000-000000000001', 10000);

set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

select is(
    (select count(*) from public.notifications where kind = 'DEBT_SETTLED'),
    0::bigint,
    'a payment that leaves something owed waits to be recorded, without a notice of its own'
);

set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';
select pg_temp.pay('b5000000-0000-0000-0000-000000000002', 25000);

set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

select is(
    (select row(n.subject, d.status)::text from public.notifications n
     join public.debts d on d.id = n.debt_id
     where n.kind = 'DEBT_SETTLED'),
    row('Asado del sábado', 'PAID')::text,
    'the one that settles it is told on the other side'
);

select is(
    (select count(*) from public.notifications
     where user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' and kind = 'DEBT_SETTLED'),
    0::bigint,
    'and not to who paid'
);

-- Ana sets aside the first payment instead of recording it.
update public.debt_payment_notices
set dismissed_at = now(), updated_at = now() + interval '5 seconds'
where source_id = 'b5000000-0000-0000-0000-000000000001';

select is(
    (select dismissed_at from public.debt_payment_notices
     where source_id = 'b5000000-0000-0000-0000-000000000001'),
    now(),
    'a notice is set aside by its owner'
);

-- A device on the previous version uploads it again, without the field.
update public.debt_payment_notices
set dismissed_at = null, updated_at = now() + interval '6 seconds'
where source_id = 'b5000000-0000-0000-0000-000000000001';

select is(
    (select dismissed_at from public.debt_payment_notices
     where source_id = 'b5000000-0000-0000-0000-000000000001'),
    now(),
    'and stays set aside'
);

select is(
    (select paid_amount from public.debts where id = 'd0000000-0000-0000-0000-000000000001'),
    35000::numeric,
    'still counting in what was paid'
);

select * from finish();

rollback;
