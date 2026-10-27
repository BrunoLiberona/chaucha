-- RF6 · Accounts marked as surplus (decision 127): the mark is never null,
-- only a debit account carries it, and a device still running the previous
-- version, which uploads accounts without it, neither drops it nor fails.
--
-- Run with `supabase test db`, which needs the local stack up.

begin;

-- See rls_accounts.test.sql: this is what lets it run against the hosted project.
set local role postgres;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;

select plan(9);

-- A user whose row id differs from her auth id, as decision 18 makes it.
insert into auth.users (id, email)
values ('11111111-1111-1111-1111-111111111111', 'ana@correo.com');

insert into public.users (id, uid, name, base_currency, timezone, created_at, updated_at)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111',
        'Ana', 'CLP', 'America/Santiago', now(), now());

-- Ana's MercadoPago and her Visa, written as before the mark existed.
insert into public.accounts (id, user_id, name, institution, type, currency, initial_balance,
                             credit_limit, statement_closing_day, payment_due_day,
                             installment_release, created_at, updated_at)
values
    ('a3000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'MercadoPago', 'Mercado Pago', 'SIGHT', 'CLP', 0, null, null, null, null, now(), now()),
    ('a3000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Visa', 'Banco de Chile', 'CREDIT_CARD', 'CLP', 0, 1000000, 22, 5, 'GRADUAL', now(), now());

select col_not_null('public', 'accounts', 'counts_in_surplus', 'the mark is never null');

select is(
    (select bool_or(counts_in_surplus) from public.accounts
     where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
    false,
    'no account counts as surplus until the user marks it'
);

-- Ana, signed in.
set local role authenticated;
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

select lives_ok(
    $$
        update public.accounts set counts_in_surplus = true, updated_at = now()
        where id = 'a3000000-0000-0000-0000-000000000001'
    $$,
    'a debit account can be marked as surplus'
);

update public.accounts set counts_in_surplus = true, updated_at = now()
where id = 'a3000000-0000-0000-0000-000000000002';

select is(
    (select counts_in_surplus from public.accounts
     where id = 'a3000000-0000-0000-0000-000000000002'),
    false,
    'a card is never surplus, since it closes owing'
);

select lives_ok(
    $$
        select public.push_changes(jsonb_build_object('rows', jsonb_build_object('accounts',
            jsonb_build_array(jsonb_build_object(
                'id', 'a3000000-0000-0000-0000-000000000001',
                'user_id', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'name', 'Mercado Pago', 'institution', 'Mercado Pago',
                'type', 'SIGHT', 'currency', 'CLP', 'initial_balance', 0,
                'created_at', now(), 'updated_at', now() + interval '1 second'
            )))))
    $$,
    'a device running the previous version renames the marked account'
);

select is(
    (select row(name, counts_in_surplus)::text from public.accounts
     where id = 'a3000000-0000-0000-0000-000000000001'),
    '("Mercado Pago",t)',
    'and it keeps its mark'
);

select lives_ok(
    $$
        select public.push_changes(jsonb_build_object('rows', jsonb_build_object('accounts',
            jsonb_build_array(jsonb_build_object(
                'id', 'a3000000-0000-0000-0000-000000000003',
                'user_id', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'name', 'Cuenta RUT', 'institution', 'BancoEstado',
                'type', 'SIGHT', 'currency', 'CLP', 'initial_balance', 0,
                'created_at', now(), 'updated_at', now()
            )))))
    $$,
    'that device registers an account of its own'
);

select is(
    (select counts_in_surplus from public.accounts
     where id = 'a3000000-0000-0000-0000-000000000003'),
    false,
    'which is not surplus'
);

select public.push_changes(jsonb_build_object('rows', jsonb_build_object('accounts',
    jsonb_build_array(jsonb_build_object(
        'id', 'a3000000-0000-0000-0000-000000000001',
        'user_id', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'name', 'Mercado Pago', 'institution', 'Mercado Pago',
        'type', 'SIGHT', 'currency', 'CLP', 'initial_balance', 0,
        'counts_in_surplus', false,
        'created_at', now(), 'updated_at', now() + interval '2 seconds'
    )))));

select is(
    (select counts_in_surplus from public.accounts
     where id = 'a3000000-0000-0000-0000-000000000001'),
    false,
    'while a device on the new version takes the mark off'
);

select * from finish();

rollback;
