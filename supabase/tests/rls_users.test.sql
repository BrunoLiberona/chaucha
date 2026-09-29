-- RF1 · Row level security on `public.users`.
--
-- This is the one part of the project where a mistake is a data leak rather
-- than a bug: without these policies any signed-in account could read every
-- other account's rows. The client cannot check it — whatever it sends is
-- exactly what an attacker would send — so the check has to happen inside the
-- database.
--
-- Run with `supabase test db`, which needs the local stack up (`supabase
-- start`) and therefore Docker.

begin;

-- Against the hosted project the CLI connects as `cli_login_postgres`, a member
-- of `postgres` that does not inherit its privileges, and whose search path
-- lacks `extensions`, where pgTAP lives. Locally it already connects as
-- `postgres` with `extensions` on its path, so this changes nothing there.
set local role postgres;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;

select plan(12);

-- Policies only filter rows a role is already allowed to touch. The grants
-- underneath differ between the local stack and hosted projects, so the exact
-- set is pinned here: no TRUNCATE, which bypasses RLS, and nothing for anon.
select table_privs_are(
    'public', 'users', 'authenticated',
    array['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
    'a signed-in user gets exactly the privileges the policies filter'
);

select table_privs_are(
    'public', 'users', 'anon',
    array[]::text[],
    'the anon key gets no privileges on the table at all'
);

-- Two accounts, created as superuser: `public.users.uid` has a foreign key to
-- `auth.users`, so the identities must exist before any row points at them.
insert into auth.users (id, email)
values
    ('11111111-1111-1111-1111-111111111111', 'ana@correo.com'),
    ('22222222-2222-2222-2222-222222222222', 'beto@correo.com');

-- Ana, signed in. `auth.uid()` reads the `sub` claim, which is what setting
-- `request.jwt.claims` simulates.
set local role authenticated;
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

select lives_ok(
    $$
        insert into public.users (id, uid, name, base_currency, timezone, created_at, updated_at)
        values (
            'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
            '11111111-1111-1111-1111-111111111111',
            'Ana', 'CLP', 'America/Santiago', now(), now()
        )
    $$,
    'a signed-in user can insert their own row'
);

select throws_ok(
    $$
        insert into public.users (id, uid, name, base_currency, timezone, created_at, updated_at)
        values (
            'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
            '22222222-2222-2222-2222-222222222222',
            'Beto suplantado', 'CLP', 'America/Santiago', now(), now()
        )
    $$,
    '42501',
    null,
    'nobody can insert a row belonging to another account'
);

select is(
    (select count(*) from public.users),
    1::bigint,
    'a user sees their own row'
);

select is(
    (select name from public.users where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
    'Ana',
    'and reads it whole'
);

-- This is what uploading preferences does (`pushUser` upserts the row).
with changed as (
    update public.users set base_currency = 'USD'
    where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    returning 1
)
select is(
    count(*),
    1::bigint,
    'a user can edit their own row'
) from changed;

-- Beto, signed in. Ana's row already exists and must be invisible to him.
set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

select is(
    (select count(*) from public.users),
    0::bigint,
    'another account sees nothing, not even that the row exists'
);

-- Postgres only allows a data-modifying CTE at the top level, so the assertion
-- goes in the outer select instead of wrapping the CTE in a subquery.
with changed as (
    update public.users set name = 'Robado' where uid = '11111111-1111-1111-1111-111111111111'
    returning 1
)
select is(
    count(*),
    0::bigint,
    'another account cannot edit a row that is not theirs'
) from changed;

with removed as (
    delete from public.users where uid = '11111111-1111-1111-1111-111111111111'
    returning 1
)
select is(
    count(*),
    0::bigint,
    'another account cannot delete a row that is not theirs'
) from removed;

-- Nobody signed in: this is the role the anon key gets, which is the one
-- shipped in the client bundle and therefore public.
set local role anon;
-- SET does not accept null; `auth.uid()` turns an empty setting into null.
set local request.jwt.claims = '';

select throws_ok(
    'select count(*) from public.users',
    '42501',
    null,
    'the anon key on its own cannot even query the table'
);

set local role postgres;

select is(
    (select name from public.users where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
    'Ana',
    'and the row was never actually touched'
);

select * from finish();

rollback;
