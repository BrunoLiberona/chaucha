-- RF2 · Weekly set-asides (decision 126): the set-aside account of a card and
-- the card a transfer sets money aside for are of the same user and make
-- sense, and purging either account through `push_changes` leaves what
-- pointed at it without, as a newer version, also when it arrives late.
--
-- The checks deferred to commit are made immediate while signed in, so each
-- statement is checked as it ends.
--
-- Run with `supabase test db`, which needs the local stack up.

begin;

-- See rls_accounts.test.sql: this is what lets it run against the hosted project.
set local role postgres;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;

select plan(16);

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

-- Ana's RUT, her MercadoPago and her Visa; Beto's account and card.
insert into public.accounts (id, user_id, name, institution, type, currency, initial_balance,
                             credit_limit, statement_closing_day, payment_due_day,
                             installment_release, created_at, updated_at)
values
    ('a3000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Cuenta RUT', 'BancoEstado', 'SIGHT', 'CLP', 0, null, null, null, null, now(), now()),
    ('a3000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'MercadoPago', 'Mercado Pago', 'SIGHT', 'CLP', 0, null, null, null, null, now(), now()),
    ('a3000000-0000-0000-0000-000000000003', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Visa', 'Banco de Chile', 'CREDIT_CARD', 'CLP', 0, 1000000, 22, 5, 'GRADUAL', now(), now()),
    ('b3000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'Cuenta de Beto', 'Santander', 'SIGHT', 'CLP', 0, null, null, null, null, now(), now()),
    ('b3000000-0000-0000-0000-000000000002', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'Visa de Beto', 'Santander', 'CREDIT_CARD', 'CLP', 0, 500000, 22, 5, 'GRADUAL', now(), now());

-- Ana, signed in.
set local role authenticated;
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';
set constraints all immediate;

select lives_ok(
    $$
        update public.accounts set set_aside_account_id = 'a3000000-0000-0000-0000-000000000002'
        where id = 'a3000000-0000-0000-0000-000000000003'
    $$,
    'a card sets money aside in another account of its user'
);

select throws_ok(
    $$
        update public.accounts set set_aside_account_id = 'b3000000-0000-0000-0000-000000000001'
        where id = 'a3000000-0000-0000-0000-000000000003'
    $$,
    '23503', null,
    'but not in an account of someone else'
);

select throws_ok(
    $$
        update public.accounts set set_aside_account_id = id
        where id = 'a3000000-0000-0000-0000-000000000003'
    $$,
    '23514', null,
    'nor in itself'
);

select throws_ok(
    $$
        update public.accounts set set_aside_account_id = 'a3000000-0000-0000-0000-000000000002'
        where id = 'a3000000-0000-0000-0000-000000000001'
    $$,
    '23514', null,
    'and only a card sets money aside'
);

-- The transfers below go without legs, which only the check at commit asks
-- for; the set-aside's own checks are not deferred.
set constraints all deferred;

select lives_ok(
    $$
        insert into public.transfers (id, user_id, from_account_id, to_account_id, "timestamp",
                                      set_aside_card_id, set_aside_from, set_aside_to,
                                      created_at, updated_at)
        values ('a6000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'a3000000-0000-0000-0000-000000000001', 'a3000000-0000-0000-0000-000000000002',
                '2026-10-04T15:00:00Z', 'a3000000-0000-0000-0000-000000000003',
                '2026-09-28', '2026-10-04', now(), now())
    $$,
    'a transfer sets money aside for a card of its user, over some days'
);

select throws_ok(
    $$
        insert into public.transfers (id, user_id, from_account_id, to_account_id, "timestamp",
                                      set_aside_card_id, created_at, updated_at)
        values ('a6000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'a3000000-0000-0000-0000-000000000001', 'a3000000-0000-0000-0000-000000000002',
                '2026-10-04T15:00:00Z', 'a3000000-0000-0000-0000-000000000003', now(), now())
    $$,
    '23514', null,
    'never without the days it covers'
);

select throws_ok(
    $$
        insert into public.transfers (id, user_id, from_account_id, to_account_id, "timestamp",
                                      set_aside_card_id, set_aside_from, set_aside_to,
                                      created_at, updated_at)
        values ('a6000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'a3000000-0000-0000-0000-000000000001', 'a3000000-0000-0000-0000-000000000002',
                '2026-10-04T15:00:00Z', 'a3000000-0000-0000-0000-000000000003',
                '2026-10-04', '2026-09-28', now(), now())
    $$,
    '23514', null,
    'nor with them out of order'
);

select throws_ok(
    $$
        insert into public.transfers (id, user_id, from_account_id, to_account_id, "timestamp",
                                      set_aside_card_id, set_aside_from, set_aside_to,
                                      created_at, updated_at)
        values ('a6000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
                'a3000000-0000-0000-0000-000000000001', 'a3000000-0000-0000-0000-000000000002',
                '2026-10-04T15:00:00Z', 'b3000000-0000-0000-0000-000000000002',
                '2026-09-28', '2026-10-04', now(), now())
    $$,
    '23503', null,
    'and never for the card of someone else'
);

-- Purging the card and then MercadoPago, as a device uploads them.

select lives_ok(
    $$
        select public.push_changes('{"deletes": [
            {"table": "accounts", "id": "a3000000-0000-0000-0000-000000000003"}
        ]}')
    $$,
    'a card setting money aside can be purged'
);

select ok(
    (select set_aside_card_id is null and set_aside_from is null and set_aside_to is null
            and to_account_id = 'a3000000-0000-0000-0000-000000000002' and updated_at > now()
     from public.transfers where id = 'a6000000-0000-0000-0000-000000000001'),
    'its set-asides stay as plain transfers, as a newer version other devices take'
);

-- A device that never saw the purge uploads a set-aside for the card.
select is(
    public.push_changes('{
        "transfers": [{
            "transfer": {
                "id": "a6000000-0000-0000-0000-000000000003",
                "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                "from_account_id": "a3000000-0000-0000-0000-000000000001",
                "to_account_id": "a3000000-0000-0000-0000-000000000002",
                "timestamp": "2026-10-11T15:00:00Z",
                "set_aside_card_id": "a3000000-0000-0000-0000-000000000003",
                "set_aside_from": "2026-10-05", "set_aside_to": "2026-10-11",
                "created_at": "2026-10-11T15:00:00Z", "updated_at": "2026-10-11T15:00:00Z"
            },
            "legs": []
        }]
    }') - 'now',
    '{"stale": [], "ahead": [], "purged": []}'::jsonb,
    'a set-aside for a purged card arriving late is written'
);

select is(
    (select row(set_aside_card_id, set_aside_from, set_aside_to)::text
     from public.transfers where id = 'a6000000-0000-0000-0000-000000000003'),
    '(,,)',
    'as a plain transfer'
);

-- Now a second card setting money aside in MercadoPago, and MercadoPago purged.
-- Back to postgres, as at the start: `reset role` would return to the CLI's
-- login role against the hosted project, which cannot write the table.
set local role postgres;
insert into public.accounts (id, user_id, name, institution, type, currency, initial_balance,
                             credit_limit, statement_closing_day, payment_due_day,
                             installment_release, set_aside_account_id, created_at, updated_at)
values ('a3000000-0000-0000-0000-000000000004', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'Master', 'Santander', 'CREDIT_CARD', 'CLP', 0, 500000, 10, 25, 'GRADUAL',
        'a3000000-0000-0000-0000-000000000002', now(), now());
set local role authenticated;

select lives_ok(
    $$
        select public.push_changes('{"deletes": [
            {"table": "accounts", "id": "a3000000-0000-0000-0000-000000000002"}
        ]}')
    $$,
    'the set-aside account can be purged'
);

select ok(
    (select set_aside_account_id is null and updated_at > now()
     from public.accounts where id = 'a3000000-0000-0000-0000-000000000004'),
    'the card setting money aside in it is left without, as a newer version'
);

-- A device that never saw that purge uploads a newer edit of the card naming it.
select is(
    public.push_changes(jsonb_build_object('rows', jsonb_build_object('accounts', jsonb_build_array(
        jsonb_build_object(
            'id', 'a3000000-0000-0000-0000-000000000004',
            'user_id', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
            'name', 'Master Gold', 'institution', 'Santander', 'type', 'CREDIT_CARD',
            'currency', 'CLP', 'initial_balance', 0, 'credit_limit', 500000,
            'statement_closing_day', 10, 'payment_due_day', 25,
            'installment_release', 'GRADUAL',
            'set_aside_account_id', 'a3000000-0000-0000-0000-000000000002',
            'created_at', '2026-10-01T12:00:00Z',
            'updated_at', clock_timestamp() + interval '1 minute'
        )
    )))) - 'now',
    '{"stale": [], "ahead": [], "purged": []}'::jsonb,
    'a card naming a purged set-aside account arriving late is written'
);

select is(
    (select row(name, set_aside_account_id)::text from public.accounts
     where id = 'a3000000-0000-0000-0000-000000000004'),
    '("Master Gold",)',
    'without the purged account'
);

select * from finish();

rollback;
