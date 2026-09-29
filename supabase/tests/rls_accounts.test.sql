-- RF2 Â· Row level security on `public.accounts`.
--
-- The policies compare `user_id` with `current_user_id()` rather than with
-- `auth.uid()` (decision 20), because `user_id` holds the local id the user had
-- before signing up (decision 18). That indirection is exactly what could leak
-- if written wrong, so it is tested through the same doors a client uses.
--
-- Run with `supabase test db`, which needs the local stack up.

begin;

-- Against the hosted project the CLI connects as `cli_login_postgres`, a member
-- of `postgres` that does not inherit its privileges, and whose search path
-- lacks `extensions`, where pgTAP lives. Locally it already connects as
-- `postgres` with `extensions` on its path, so this changes nothing there.
set local role postgres;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;

select plan(16);

select table_privs_are(
    'public', 'accounts', 'authenticated',
    array['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
    'a signed-in user gets exactly the privileges the policies filter'
);

select table_privs_are(
    'public', 'accounts', 'anon',
    array[]::text[],
    'the anon key gets no privileges on the table at all'
);

-- Two accounts, each with its user row. The row ids differ from the auth ids on
-- purpose: that is the situation decision 18 creates, and a policy written
-- against `auth.uid()` would pass a test where they happened to coincide.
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

-- Beto's account, created as superuser so it exists before anyone signs in.
insert into public.accounts (id, user_id, name, institution, type, currency, created_at, updated_at)
values ('b0000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        'Cuenta de Beto', 'BancoEstado', 'SIGHT', 'CLP', now(), now());

-- Ana, signed in.
set local role authenticated;
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

select is(
    public.current_user_id(),
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid,
    'the session resolves to the local id of its user row, not to the auth id'
);

select lives_ok(
    $$
        insert into public.accounts (id, user_id, name, institution, type, currency,
                                     initial_balance, created_at, updated_at)
        values ('a0000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'Cuenta RUT', 'BancoEstado', 'SIGHT', 'CLP', 250000, now(), now())
    $$,
    'a signed-in user can insert an account of their own'
);

select lives_ok(
    $$
        insert into public.accounts (id, user_id, name, institution, type, currency,
                                     initial_balance, credit_limit, statement_closing_day,
                                     payment_due_day, payment_account_id, created_at, updated_at)
        values ('a0000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'Visa', 'Banco de Chile', 'CREDIT_CARD', 'CLP', -300000, 1500000, 25, 5,
                'a0000000-0000-0000-0000-000000000001', now(), now())
    $$,
    'and a card paid from it'
);

select throws_ok(
    $$
        insert into public.accounts (id, user_id, name, institution, type, currency,
                                     created_at, updated_at)
        values ('a0000000-0000-0000-0000-000000000003', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
                'Plantada', 'BancoEstado', 'SIGHT', 'CLP', now(), now())
    $$,
    '42501',
    null,
    'nobody can insert an account under another user'
);

-- A foreign key check bypasses RLS, which is why the paying account's key is
-- composite with `user_id`.
select throws_ok(
    $$
        insert into public.accounts (id, user_id, name, institution, type, currency,
                                     credit_limit, payment_account_id, created_at, updated_at)
        values ('a0000000-0000-0000-0000-000000000004', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'Mastercard', 'Santander', 'CREDIT_CARD', 'CLP', 500000,
                'b0000000-0000-0000-0000-000000000001', now(), now())
    $$,
    '23503',
    null,
    'a card cannot be paid from an account of another user'
);

select is(
    (select count(*) from public.accounts),
    2::bigint,
    'a user sees only their own accounts'
);

-- Beto, signed in.
set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

select is(
    (select array_agg(name) from public.accounts),
    array['Cuenta de Beto'],
    'another user sees only theirs, not even that Ana''s exist'
);

with changed as (
    update public.accounts set name = 'Robada'
    where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    returning 1
)
select is(count(*), 0::bigint, 'another user cannot edit accounts that are not theirs')
from changed;

with removed as (
    delete from public.accounts where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    returning 1
)
select is(count(*), 0::bigint, 'another user cannot purge accounts that are not theirs')
from removed;

select throws_ok(
    $$
        update public.accounts set user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
        where id = 'b0000000-0000-0000-0000-000000000001'
    $$,
    '42501',
    null,
    'nobody can hand an account over to another user'
);

-- Ana again: purging the paying account.
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

delete from public.accounts where id = 'a0000000-0000-0000-0000-000000000001';

select is(
    (select payment_account_id from public.accounts
     where id = 'a0000000-0000-0000-0000-000000000002'),
    null,
    'purging the paying account leaves the card without one'
);

select is(
    (select user_id from public.accounts where id = 'a0000000-0000-0000-0000-000000000002'),
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid,
    'and keeps the card''s owner: only the reference is nulled'
);

-- Nobody signed in.
set local role anon;
set local request.jwt.claims = '';

select throws_ok(
    'select count(*) from public.accounts',
    '42501',
    null,
    'the anon key on its own cannot even query the table'
);

set local role postgres;

select is(
    (select name from public.accounts where id = 'b0000000-0000-0000-0000-000000000001'),
    'Cuenta de Beto',
    'and Beto''s account was never actually touched'
);

select * from finish();

rollback;
