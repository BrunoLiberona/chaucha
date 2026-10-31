-- RF13 · A card's capital factor (decision 136): never null, 0 until the
-- user types its available again, and a device still running the previous
-- version, which uploads accounts without it, neither drops it nor fails.
--
-- Run with `supabase test db`, which needs the local stack up.

begin;

-- See rls_accounts.test.sql: this is what lets it run against the hosted project.
set local role postgres;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;

select plan(5);

-- A user whose row id differs from her auth id, as decision 18 makes it.
insert into auth.users (id, email)
values ('11111111-1111-1111-1111-111111111111', 'ana@correo.com');

insert into public.users (id, uid, name, base_currency, timezone, created_at, updated_at)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111',
        'Ana', 'CLP', 'America/Santiago', now(), now());

-- Ana's CMR, written as before the factor existed.
insert into public.accounts (id, user_id, name, institution, type, currency, initial_balance,
                             credit_limit, statement_closing_day, payment_due_day,
                             installment_release, created_at, updated_at)
values ('a4000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'CMR', 'Falabella', 'CREDIT_CARD', 'CLP', 0, 3300000, 24, 10, 'GRADUAL', now(), now());

select col_not_null('public', 'accounts', 'capital_factor', 'the factor is never null');

select is(
    (select capital_factor from public.accounts
     where id = 'a4000000-0000-0000-0000-000000000001'),
    0::double precision,
    'no card has one until the user types its available again'
);

-- Ana, signed in.
set local role authenticated;
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

select public.push_changes(jsonb_build_object('rows', jsonb_build_object('accounts',
    jsonb_build_array(jsonb_build_object(
        'id', 'a4000000-0000-0000-0000-000000000001',
        'user_id', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'name', 'CMR', 'institution', 'Falabella',
        'type', 'CREDIT_CARD', 'currency', 'CLP', 'initial_balance', 0,
        'credit_limit', 3300000, 'statement_closing_day', 24, 'payment_due_day', 10,
        'installment_release', 'GRADUAL', 'capital_factor', 0.003,
        'created_at', now(), 'updated_at', now() + interval '1 second'
    )))));

select is(
    (select capital_factor from public.accounts
     where id = 'a4000000-0000-0000-0000-000000000001'),
    0.003::double precision,
    'a device on the new version stores it'
);

select lives_ok(
    $$
        select public.push_changes(jsonb_build_object('rows', jsonb_build_object('accounts',
            jsonb_build_array(jsonb_build_object(
                'id', 'a4000000-0000-0000-0000-000000000001',
                'user_id', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'name', 'CMR Falabella', 'institution', 'Falabella',
                'type', 'CREDIT_CARD', 'currency', 'CLP', 'initial_balance', 0,
                'credit_limit', 3300000, 'statement_closing_day', 24, 'payment_due_day', 10,
                'installment_release', 'GRADUAL',
                'created_at', now(), 'updated_at', now() + interval '2 seconds'
            )))))
    $$,
    'a device running the previous version renames the card'
);

select is(
    (select row(name, capital_factor)::text from public.accounts
     where id = 'a4000000-0000-0000-0000-000000000001'),
    '("CMR Falabella",0.003)',
    'and it keeps its factor'
);

select * from finish();

rollback;
