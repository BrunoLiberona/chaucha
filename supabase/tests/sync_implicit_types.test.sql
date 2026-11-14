-- RF3 · A parent's hidden "Otros" (decision 165): the mark is never null, and
-- a device still running the previous version, which uploads types without
-- it, neither drops it nor fails.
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

-- Casa, and its "Otros" as written before the mark existed.
insert into public.transaction_types (id, user_id, name, icon, color, kind, is_system,
                                      created_at, updated_at)
values ('a0000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'Casa', '🏠', '#78716c', 'EXPENSE', false, now(), now());

insert into public.transaction_types (id, user_id, parent_id, name, icon, color, kind,
                                      is_system, created_at, updated_at)
values ('a0000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'a0000000-0000-0000-0000-000000000001', 'Otros', '📦', '#78716c', 'EXPENSE', false,
        now(), now());

select col_not_null('public', 'transaction_types', 'is_implicit', 'the mark is never null');

select is(
    (select is_implicit from public.transaction_types
     where id = 'a0000000-0000-0000-0000-000000000002'),
    false,
    'no type is hidden until a device with the new version hides it'
);

update public.transaction_types set is_implicit = true, updated_at = now()
where id = 'a0000000-0000-0000-0000-000000000002';

-- What `push_changes` writes for a device running the previous version.
select lives_ok(
    $$
        select public.sync_upsert('transaction_types', jsonb_build_object(
            'id', 'a0000000-0000-0000-0000-000000000002',
            'user_id', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
            'parent_id', 'a0000000-0000-0000-0000-000000000001',
            'name', 'Otros', 'icon', '🧰', 'color', '#78716c', 'kind', 'EXPENSE',
            'is_system', false,
            'created_at', now(), 'updated_at', now() + interval '1 second'
        ))
    $$,
    'a device running the previous version edits the hidden "Otros" as a subcategory'
);

select is(
    (select is_implicit from public.transaction_types
     where id = 'a0000000-0000-0000-0000-000000000002'),
    true,
    'and it stays hidden'
);

-- A new subcategory from that device, which never had the field.
insert into public.transaction_types (id, user_id, parent_id, name, icon, color, kind,
                                      is_system, is_implicit, created_at, updated_at)
values ('a0000000-0000-0000-0000-000000000003', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'a0000000-0000-0000-0000-000000000001', 'Arriendo', '🔑', '#78716c', 'EXPENSE', false,
        null, now(), now());

select is(
    (select is_implicit from public.transaction_types
     where id = 'a0000000-0000-0000-0000-000000000003'),
    false,
    'a new type uploaded without the mark is an ordinary one'
);

select * from finish();

rollback;
