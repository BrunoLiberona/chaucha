-- RF12b · The devices that receive a user's push notifications (decision
-- 152): a user registers their own device and only sees their own, a phone
-- that signs in with another account stops receiving the first one's, and
-- nobody reads what is sent.
--
-- Run with `supabase test db`, which needs the local stack up.

begin;

-- See rls_accounts.test.sql: this is what lets it run against the hosted project.
set local role postgres;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;

select plan(10);

select table_privs_are(
    'public', 'push_tokens', 'authenticated', array['SELECT'],
    'a signed-in user only reads tokens: the functions write them'
);

select table_privs_are(
    'public', 'push_tokens', 'anon', array[]::text[],
    'the anon key gets nothing on tokens'
);

select table_privs_are(
    'public', 'push_tokens', 'service_role', array['DELETE', 'SELECT'],
    'the push function reads a user''s devices and drops the gone ones, explicitly: the hosted project grants nothing by itself'
);

select table_privs_are(
    'public', 'push_messages', 'authenticated', array[]::text[],
    'nobody reads what is sent through the API'
);

select ok(
    not has_function_privilege('anon', 'public.register_push_token(text)', 'execute')
    and not has_function_privilege('anon', 'public.unregister_push_token(text)', 'execute')
    and not has_function_privilege('authenticated', 'public.push(uuid, text, text)', 'execute'),
    'only a signed-in user registers a device, and nobody sends a message by hand'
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

set local role authenticated;

-- Ana registers her phone and Beto his.
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';
select public.register_push_token('phone-of-ana');
select public.register_push_token('phone-of-ana');
set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';
select public.register_push_token('phone-of-beto');

select results_eq(
    'select token from public.push_tokens',
    array['phone-of-beto'],
    'a user sees only their own devices'
);

-- Beto tries to stop Ana's phone.
select public.unregister_push_token('phone-of-ana');

set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

select results_eq(
    'select token from public.push_tokens',
    array['phone-of-ana'],
    'registering twice keeps one row, and nobody unregisters someone else''s device'
);

-- Beto signs in on Ana's phone.
set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';
select public.register_push_token('phone-of-ana');

select results_eq(
    'select token from public.push_tokens order by token',
    array['phone-of-ana', 'phone-of-beto'],
    'a phone signed in with another account receives that account''s notifications'
);

set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

select is_empty(
    'select token from public.push_tokens',
    'and no longer the first one''s'
);

-- Beto signs out on it.
set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';
select public.unregister_push_token('phone-of-ana');

select results_eq(
    'select token from public.push_tokens',
    array['phone-of-beto'],
    'signing out stops the device'
);

select * from finish();

rollback;
