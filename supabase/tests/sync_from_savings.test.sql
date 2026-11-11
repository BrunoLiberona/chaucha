-- RF6 · What the user paid with money already saved (decision 163): the mark
-- is never null, and a device still running the previous version, which
-- uploads transactions without it, neither drops it nor fails.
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

insert into public.accounts (id, user_id, name, institution, type, currency, initial_balance,
                             created_at, updated_at)
values ('a3000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'Cuenta RUT', 'BancoEstado', 'SIGHT', 'CLP', 0, now(), now());

insert into public.transaction_types (id, user_id, name, icon, color, kind, is_system,
                                      created_at, updated_at)
values ('a0000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'Vacaciones', '🏖️', '#0ea5e9', 'EXPENSE', false, now(), now());

-- Ana's cabin booking, written as before the mark existed.
with t as (
    insert into public.transactions (id, user_id, account_id, name, "timestamp",
                                     created_at, updated_at)
    values ('a4000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
            'a3000000-0000-0000-0000-000000000001', 'Reserva cabaña', now(), now(), now())
    returning id
)
insert into public.transaction_items (id, user_id, transaction_id, type_id, name, currency,
                                      quantity, amount, exchange_rate, created_at, updated_at)
select 'a5000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', id,
       'a0000000-0000-0000-0000-000000000001', 'Reserva cabaña', 'CLP', 1, -250000, 1,
       now(), now()
from t;

select col_not_null('public', 'transactions', 'from_savings', 'the mark is never null');

select is(
    (select from_savings from public.transactions
     where id = 'a4000000-0000-0000-0000-000000000001'),
    false,
    'nothing was paid with savings until the user marks it'
);

update public.transactions set from_savings = true, updated_at = now()
where id = 'a4000000-0000-0000-0000-000000000001';

-- What `push_changes` writes for a device running the previous version.
select lives_ok(
    $$
        select public.sync_upsert('transactions', jsonb_build_object(
            'id', 'a4000000-0000-0000-0000-000000000001',
            'user_id', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
            'account_id', 'a3000000-0000-0000-0000-000000000001',
            'name', 'Reserva cabaña en Reñaca', 'timestamp', now(),
            'created_at', now(), 'updated_at', now() + interval '1 second'
        ))
    $$,
    'a device running the previous version renames the marked transaction'
);

select is(
    (select from_savings from public.transactions
     where id = 'a4000000-0000-0000-0000-000000000001'),
    true,
    'and the transaction keeps being paid with savings'
);

-- A new one from that device, which never had the field.
with t as (
    insert into public.transactions (id, user_id, account_id, name, "timestamp", from_savings,
                                     created_at, updated_at)
    values ('a4000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
            'a3000000-0000-0000-0000-000000000001', 'Almuerzo', now(), null, now(), now())
    returning id
)
insert into public.transaction_items (id, user_id, transaction_id, type_id, name, currency,
                                      quantity, amount, exchange_rate, created_at, updated_at)
select 'a5000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', id,
       'a0000000-0000-0000-0000-000000000001', 'Almuerzo', 'CLP', 1, -8500, 1, now(), now()
from t;

select is(
    (select from_savings from public.transactions
     where id = 'a4000000-0000-0000-0000-000000000002'),
    false,
    'a new transaction uploaded without the mark is not paid with savings'
);

select * from finish();

rollback;
