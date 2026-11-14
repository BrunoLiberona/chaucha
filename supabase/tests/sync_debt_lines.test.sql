-- RF9 · What a debt is made of (decision 166): the detail is never null, a
-- device still running the previous version, which uploads debts without it,
-- neither drops it nor fails, and it stays on its owner's row: the mirror of
-- a shared debt is born without it.
--
-- Run with `supabase test db`, which needs the local stack up.

begin;

-- See rls_accounts.test.sql: this is what lets it run against the hosted project.
set local role postgres;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;

select plan(6);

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

insert into public.transaction_types (id, user_id, name, icon, color, kind, is_system,
                                      created_at, updated_at)
values
    ('a0000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Mercadería', '🧺', '#22c55e', 'EXPENSE', false, now(), now()),
    ('b0000000-0000-0000-0000-000000000099', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'Otros', '📦', '#64748b', 'EXPENSE', true, now(), now());

-- Ana and Beto are connected, and Beto takes whatever she registers with him.
insert into public.contacts (id, user_id, linked_user_id, name, status, debt_permission,
                             created_at, updated_at)
values
    ('a9000000-0000-0000-0000-00000000000b', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Beto', 'ACCEPTED', 'AUTOMATIC', now(), now()),
    ('b9000000-0000-0000-0000-00000000000a', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Ana', 'ACCEPTED', 'AUTOMATIC', now(), now()),
    ('a9000000-0000-0000-0000-00000000000c', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     null, 'Carla', 'NONE', 'NONE', now(), now());

set local role authenticated;
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

-- What Ana owes Carla for the groceries she bought, detailed.
insert into public.debts (id, user_id, created_by_user_id, contact_id, direction, type_id, name,
                          currency, amount, exchange_rate, status, approval_status, date,
                          lines, created_at, updated_at)
values ('d0000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a9000000-0000-0000-0000-00000000000c',
        'PAYABLE', 'a0000000-0000-0000-0000-000000000001', 'Súper', 'CLP', 12570, 1,
        'OPEN', 'AUTO', '2026-11-13',
        '[{"name": "Leche", "amount": 7980}, {"name": "Leche condensada", "amount": 4590}]',
        now(), now());

select col_not_null('public', 'debts', 'lines', 'the detail is never null');

select is(
    (select jsonb_array_length(lines) from public.debts
     where id = 'd0000000-0000-0000-0000-000000000001'),
    2,
    'a debt keeps the lines it was registered with'
);

-- An edit from a device running the previous version, which sends no detail.
update public.debts set lines = null, name = 'Súper Líder', updated_at = now() + interval '1 second'
where id = 'd0000000-0000-0000-0000-000000000001';

select is(
    (select jsonb_array_length(lines) from public.debts
     where id = 'd0000000-0000-0000-0000-000000000001'),
    2,
    'and keeps them when that device renames it'
);

-- A new one from that device, which never had the field.
insert into public.debts (id, user_id, created_by_user_id, contact_id, direction, type_id, name,
                          currency, amount, exchange_rate, status, approval_status, date,
                          lines, created_at, updated_at)
values ('d0000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a9000000-0000-0000-0000-00000000000c',
        'PAYABLE', 'a0000000-0000-0000-0000-000000000001', 'Pan', 'CLP', 2000, 1,
        'OPEN', 'AUTO', '2026-11-13', null, now(), now());

select is(
    (select lines from public.debts where id = 'd0000000-0000-0000-0000-000000000002'),
    '[]'::jsonb,
    'a new debt uploaded without a detail has none'
);

-- Shared with Beto, detailed on Ana's side.
insert into public.debts (id, user_id, created_by_user_id, contact_id, direction, type_id, name,
                          currency, amount, exchange_rate, status, approval_status, date,
                          lines, created_at, updated_at)
values ('d0000000-0000-0000-0000-000000000003', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a9000000-0000-0000-0000-00000000000b',
        'RECEIVABLE', 'a0000000-0000-0000-0000-000000000001', 'Asado', 'CLP', 15000, 1,
        'OPEN', 'AUTO', '2026-11-13', '[{"name": "Carne", "amount": 15000}]', now(), now());

select throws_ok(
    $$
        update public.debts set lines = '{"name": "Carne"}', updated_at = now() + interval '2 seconds'
        where id = 'd0000000-0000-0000-0000-000000000003'
    $$,
    '23514',
    null,
    'the detail is always a list'
);

set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';

select is(
    (select lines from public.debts where shared_id = 'd0000000-0000-0000-0000-000000000003'),
    '[]'::jsonb,
    'the mirror is born without the creator''s detail, which is theirs alone'
);

select * from finish();

rollback;
