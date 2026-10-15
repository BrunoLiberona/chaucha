-- RF12 · The record of purges (0014_purges.sql): each purge of an account, a
-- type or a person leaves a row every device pulls and replays, a type's
-- with the wildcard that received its references; each user reads only
-- their own, and nobody writes it but the trigger.
--
-- Run with `supabase test db`, which needs the local stack up.

begin;

-- See rls_accounts.test.sql: this is what lets it run against the hosted project.
set local role postgres;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;

select plan(10);

select table_privs_are(
    'public', 'purges', 'authenticated', array['SELECT'],
    'a signed-in user can only read the record of purges'
);

select table_privs_are(
    'public', 'purges', 'anon', array[]::text[],
    'the anon key gets no privileges on the record of purges'
);

-- Two users whose row ids differ from their auth ids, as decision 18 makes them.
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

-- An account, the Otros wildcard, Mascotas and a person of Ana's, and an
-- account of Beto's.
insert into public.accounts (id, user_id, name, institution, type, currency, initial_balance,
                             created_at, updated_at, deleted_at)
values
    ('a3000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Cuenta RUT', 'BancoEstado', 'SIGHT', 'CLP', 0, now(), now(), now()),
    ('b3000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'Cuenta de Beto', 'Santander', 'CHECKING', 'CLP', 0, now(), now(), null);

insert into public.transaction_types (id, user_id, name, icon, color, kind, is_system,
                                      created_at, updated_at, deleted_at)
values
    ('a0000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Otros', '📦', '#64748b', 'EXPENSE', true, now(), now(), null),
    ('a0000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Mascotas', '🐶', '#64748b', 'EXPENSE', false, now(), now(), now());

insert into public.contacts (id, user_id, name, status, debt_permission,
                            created_at, updated_at, deleted_at)
values ('a9000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'Carla', 'NONE', 'NONE', now(), now(), now());

-- Ana purges, as her devices do.
set local role authenticated;
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

delete from public.accounts where id = 'a3000000-0000-0000-0000-000000000001';
delete from public.transaction_types where id = 'a0000000-0000-0000-0000-000000000002';
delete from public.contacts where id = 'a9000000-0000-0000-0000-000000000001';

select results_eq(
    $$ select table_name, row_id, replacement_id from public.purges
       where table_name = 'accounts' $$,
    $$ values ('accounts', 'a3000000-0000-0000-0000-000000000001'::uuid, null::uuid) $$,
    'purging an account leaves a record of it'
);

select results_eq(
    $$ select table_name, row_id, replacement_id from public.purges
       where table_name = 'transaction_types' $$,
    $$ values ('transaction_types', 'a0000000-0000-0000-0000-000000000002'::uuid,
               'a0000000-0000-0000-0000-000000000001'::uuid) $$,
    'purging a type records the wildcard of its kind, which received its references'
);

select results_eq(
    $$ select table_name, row_id from public.purges where table_name = 'contacts' $$,
    $$ values ('contacts', 'a9000000-0000-0000-0000-000000000001'::uuid) $$,
    'purging a person leaves a record of it'
);

select ok(
    (select bool_and(synced_at is not null and user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')
     from public.purges),
    'each record is the purging user''s, stamped for the pull'
);

select throws_ok(
    $$ insert into public.purges (user_id, table_name, row_id)
       values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'accounts',
               'a3000000-0000-0000-0000-000000000009') $$,
    '42501',
    null,
    'nobody records a purge by hand, which would make every device purge a row'
);

-- Beto reads only his own record, which is empty.
set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

select is(
    (select count(*) from public.purges),
    0::bigint,
    'a user does not see what someone else purged'
);

-- Removing Beto altogether takes his account along, and that is no purge.
set local role postgres;

select lives_ok(
    $$ delete from public.users where id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' $$,
    'a whole user can still be removed'
);

select is(
    (select count(*) from public.purges where user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
    0::bigint,
    'and leaves no record of the rows that went with them'
);

select * from finish();
rollback;
