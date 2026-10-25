-- RF9, RF12b · Payments of a shared debt: a payment either side registers
-- reaches the other as a notice that counts in what was paid on both sides;
-- recording it in an account does not count it twice nor tell it back;
-- editing or deleting the payment moves the notice; and a debt shared on
-- request brings along the payments it already had.
--
-- Run with `supabase test db`, which needs the local stack up.

begin;

-- See rls_accounts.test.sql: this is what lets it run against the hosted project.
set local role postgres;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;

select plan(17);

select table_privs_are(
    'public', 'debt_payment_notices', 'authenticated', array['SELECT', 'INSERT', 'UPDATE'],
    'a signed-in user uploads notices only to record them'
);

select table_privs_are(
    'public', 'debt_payment_notices', 'anon', array[]::text[],
    'the anon key gets nothing on notices'
);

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
    ('a3000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Cuenta RUT', 'BancoEstado', 'SIGHT', 'CLP', 0, now(), now()),
    ('b3000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'Cuenta de Beto', 'Santander', 'CHECKING', 'CLP', 0, now(), now());

insert into public.transaction_types (id, user_id, name, icon, color, kind, is_system,
                                      created_at, updated_at)
values
    ('a0000000-0000-0000-0000-000000000099', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Otros', '📦', '#64748b', 'EXPENSE', true, now(), now()),
    ('b0000000-0000-0000-0000-000000000099', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'Otros', '📦', '#64748b', 'EXPENSE', true, now(), now());

insert into public.contacts (id, user_id, linked_user_id, name, status, debt_permission,
                             created_at, updated_at)
values
    ('a9000000-0000-0000-0000-00000000000b', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Beto', 'ACCEPTED', 'AUTOMATIC', now(), now()),
    ('b9000000-0000-0000-0000-00000000000a', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Ana', 'ACCEPTED', 'AUTOMATIC', now(), now());

-- Beto owes Ana 30.000 for the barbecue, which she registered.
insert into public.debts (id, user_id, created_by_user_id, contact_id, direction, type_id, name,
                          currency, amount, exchange_rate, status, approval_status,
                          created_at, updated_at)
values ('d0000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a9000000-0000-0000-0000-00000000000b',
        'RECEIVABLE', 'a0000000-0000-0000-0000-000000000099', 'Asado', 'CLP', 30000, 1,
        'OPEN', 'AUTO', now(), now());

-- A payment of a debt: a transaction with its single item, as one statement.
create function pg_temp.pay(owner uuid, account uuid, type uuid, payment uuid, debt uuid,
                            amount numeric)
    returns void
    language sql
as $$
    with paid as (
        insert into public.transactions (id, user_id, account_id, name, timestamp, paid_debt_id,
                                         created_at, updated_at)
        values (payment, owner, account, 'Pago', now(), debt, now(), now())
        returning id
    )
    insert into public.transaction_items (id, user_id, transaction_id, type_id, name, currency,
                                          quantity, amount, exchange_rate, position,
                                          created_at, updated_at)
    select gen_random_uuid(), owner, id, type, 'Pago', 'CLP', 1, amount, 1, 0, now(), now()
    from paid;
$$;

set local role authenticated;
set constraints all immediate;

-- Beto pays 10.000 of it.
set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';
select pg_temp.pay(
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'b3000000-0000-0000-0000-000000000001',
    'b0000000-0000-0000-0000-000000000099', 'b5000000-0000-0000-0000-000000000001',
    (select id from public.debts where shared_id = 'd0000000-0000-0000-0000-000000000001'),
    -10000
);

select is(
    (select row(paid_amount, status)::text from public.debts
     where shared_id = 'd0000000-0000-0000-0000-000000000001'),
    row(10000::numeric, 'PARTIALLY_PAID')::text,
    'a payment counts on the side that registered it'
);

select is(
    (select count(*) from public.debt_payment_notices),
    0::bigint,
    'and tells that side nothing'
);

set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

select is(
    (select row(source_id, amount, transaction_id)::text from public.debt_payment_notices),
    row('b5000000-0000-0000-0000-000000000001'::uuid, 10000::numeric, null::uuid)::text,
    'the other side gets a notice of what was paid'
);

select is(
    (select row(paid_amount, status)::text from public.debts
     where id = 'd0000000-0000-0000-0000-000000000001'),
    row(10000::numeric, 'PARTIALLY_PAID')::text,
    'which counts in what was paid on that side too (decision 118)'
);

select is(
    (select count(*) from public.transactions),
    0::bigint,
    'without seeing the payment itself'
);

update public.debt_payment_notices set amount = 1, deleted_at = now(), updated_at = now();

select is(
    (select row(amount, deleted_at)::text from public.debt_payment_notices),
    row(10000::numeric, null::timestamptz)::text,
    'nobody changes what a notice says'
);

select throws_ok(
    $$
        insert into public.debt_payment_notices (id, user_id, debt_id, source_id, amount, paid_at)
        values (gen_random_uuid(), 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'd0000000-0000-0000-0000-000000000001', gen_random_uuid(), 99999, now())
    $$,
    '42501',
    null,
    'nor makes one up'
);

-- Ana records it in her account, in one upload with the notice, as a device does.
set constraints all deferred;
select pg_temp.pay(
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a3000000-0000-0000-0000-000000000001',
    'a0000000-0000-0000-0000-000000000099', 'a5000000-0000-0000-0000-000000000001',
    'd0000000-0000-0000-0000-000000000001', 10000
);
update public.debt_payment_notices
set transaction_id = 'a5000000-0000-0000-0000-000000000001', updated_at = now() + interval '1 second';

select lives_ok($$ set constraints all immediate $$, 'recording a notice passes the checks at commit');

select is(
    (select paid_amount from public.debts where id = 'd0000000-0000-0000-0000-000000000001'),
    10000::numeric,
    'and does not count the payment twice'
);

set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

select is(
    row(
        (select count(*) from public.debt_payment_notices),
        (select paid_amount from public.debts
         where shared_id = 'd0000000-0000-0000-0000-000000000001')
    )::text,
    row(0::bigint, 10000::numeric)::text,
    'nor tells it back as a payment of its own'
);

-- Beto corrects his payment to 12.000, and then deletes it.
update public.transaction_items set amount = -12000, updated_at = now() + interval '2 seconds'
where transaction_id = 'b5000000-0000-0000-0000-000000000001';

set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

select is(
    (select row(n.amount, d.paid_amount)::text
     from public.debt_payment_notices n join public.debts d on d.id = n.debt_id),
    row(12000::numeric, 12000::numeric)::text,
    'correcting the payment corrects its notice'
);

set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';
update public.transactions set deleted_at = now(), updated_at = now() + interval '3 seconds'
where id = 'b5000000-0000-0000-0000-000000000001';

set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

select is(
    (select row(n.deleted_at is not null, d.paid_amount)::text
     from public.debt_payment_notices n join public.debts d on d.id = n.debt_id),
    row(true, 0::numeric)::text,
    'deleting it removes the notice, and the record of it no longer counts'
);

-- Ana registers a collection herself.
select pg_temp.pay(
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a3000000-0000-0000-0000-000000000001',
    'a0000000-0000-0000-0000-000000000099', 'a5000000-0000-0000-0000-000000000002',
    'd0000000-0000-0000-0000-000000000001', 5000
);

set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

select is(
    (select row(n.amount, d.paid_amount)::text
     from public.debt_payment_notices n join public.debts d on d.id = n.debt_id),
    row(5000::numeric, 5000::numeric)::text,
    'a collection the creator registers reaches the other side the same way'
);

-- A debt from while Beto took nothing from Ana, already half paid, shared later.
set local role postgres;
update public.contacts set debt_permission = 'NONE' where id = 'b9000000-0000-0000-0000-00000000000a';
insert into public.debts (id, user_id, created_by_user_id, contact_id, direction, type_id, name,
                          currency, amount, exchange_rate, status, approval_status,
                          created_at, updated_at)
values ('d0000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a9000000-0000-0000-0000-00000000000b',
        'RECEIVABLE', 'a0000000-0000-0000-0000-000000000099', 'Cine', 'CLP', 8000, 1,
        'OPEN', 'AUTO', now(), now());
select pg_temp.pay(
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a3000000-0000-0000-0000-000000000001',
    'a0000000-0000-0000-0000-000000000099', 'a5000000-0000-0000-0000-000000000003',
    'd0000000-0000-0000-0000-000000000002', 4000
);
update public.contacts set debt_permission = 'AUTOMATIC'
where id = 'b9000000-0000-0000-0000-00000000000a';

set local role authenticated;
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

select lives_ok(
    $$ select public.share_debt('d0000000-0000-0000-0000-000000000002') $$,
    'a half-paid debt from before is shared on request'
);

set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

select is(
    (select row(d.paid_amount, d.status)::text from public.debts d
     where d.shared_id = 'd0000000-0000-0000-0000-000000000002'),
    row(4000::numeric, 'PARTIALLY_PAID')::text,
    'and the other side gets it with what was already paid'
);

select * from finish();

rollback;
