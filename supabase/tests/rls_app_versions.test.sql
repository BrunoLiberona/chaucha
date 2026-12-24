-- The oldest version of the app that still works (decision 172): everyone
-- reads it, with or without an account, and no client changes it, or anybody
-- could lock everyone else out.
--
-- Run with `supabase test db`, which needs the local stack up.

begin;

-- See rls_accounts.test.sql: this is what lets it run against the hosted project.
set local role postgres;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;

select plan(5);

select table_privs_are(
    'public', 'app_versions', 'anon', array['SELECT'],
    'the anon key only reads it'
);

select table_privs_are(
    'public', 'app_versions', 'authenticated', array['SELECT'],
    'and so does a signed-in user'
);

select is(
    (select relrowsecurity from pg_class where oid = 'public.app_versions'::regclass),
    true,
    'row level security is on'
);

set local role anon;

select is(
    (select count(*) from public.app_versions where platform = 'android'),
    1::bigint,
    'someone without an account sees the minimum'
);

select throws_ok(
    $$ update public.app_versions set minimum_build = 999999 $$,
    '42501',
    null,
    'and cannot raise it'
);

select * from finish();

rollback;
