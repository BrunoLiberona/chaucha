-- RF12 · Uploading through `push_changes`: the last write wins by the
-- client's `updated_at`, a transaction with its items and a transfer with its
-- legs are decided whole, the server stamps `synced_at`, and every row still
-- goes through RLS.
--
-- The checks deferred to commit stay deferred here, as they are when the
-- client pushes: each test that needs them makes them immediate once the push
-- is done, which runs whatever was pending at that point.
--
-- Run with `supabase test db`, which needs the local stack up.

begin;

-- See rls_accounts.test.sql: this is what lets it run against the hosted project.
set local role postgres;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;

select plan(25);

select function_privs_are(
    'public', 'push_changes', array['jsonb'], 'anon', array[]::text[],
    'the anon key cannot push'
);

select function_privs_are(
    'public', 'push_changes', array['jsonb'], 'authenticated', array['EXECUTE'],
    'a signed-in user can push'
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

-- Ana's wildcards, and an account of Beto's.
insert into public.transaction_types (id, user_id, name, icon, color, kind, is_system,
                                      created_at, updated_at)
values
    ('a0000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Otros', '📦', '#64748b', 'EXPENSE', true, now(), now()),
    ('a0000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Traspaso', '🔁', '#64748b', 'TRANSFER', true, now(), now());

insert into public.accounts (id, user_id, name, institution, type, currency, initial_balance,
                             created_at, updated_at)
values ('b3000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        'Cuenta de Beto', 'Santander', 'CHECKING', 'CLP', 0, now(), now());

-- Ana pushes from here on.
set local role authenticated;
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

-- An account, then an older and an equally old version of it.
select is(
    public.push_changes('{"rows": {"accounts": [{
        "id": "a3000000-0000-0000-0000-000000000001",
        "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
        "name": "Cuenta RUT", "institution": "BancoEstado", "type": "SIGHT",
        "currency": "CLP", "initial_balance": 0,
        "credit_limit": null, "statement_closing_day": null, "payment_due_day": null,
        "payment_account_id": null,
        "created_at": "2026-10-01T12:00:00Z", "updated_at": "2026-10-02T12:00:00Z",
        "deleted_at": null, "synced_at": "2000-01-01T00:00:00Z"
    }]}}') -> 'stale',
    '[]'::jsonb,
    'a new row goes in'
);

select ok(
    (select synced_at > '2000-01-01' from public.accounts
     where id = 'a3000000-0000-0000-0000-000000000001'),
    'the server stamps synced_at, whatever the client sends'
);

select is(
    public.push_changes('{"rows": {"accounts": [{
        "id": "a3000000-0000-0000-0000-000000000001",
        "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
        "name": "Nombre viejo", "institution": "BancoEstado", "type": "SIGHT",
        "currency": "CLP", "initial_balance": 0,
        "created_at": "2026-10-01T12:00:00Z", "updated_at": "2026-10-01T18:00:00Z"
    }]}}') -> 'stale',
    '["accounts:a3000000-0000-0000-0000-000000000001"]'::jsonb,
    'an edit older than the stored row loses, and says so'
);

select is(
    public.push_changes('{"rows": {"accounts": [{
        "id": "a3000000-0000-0000-0000-000000000001",
        "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
        "name": "Mismo instante", "institution": "BancoEstado", "type": "SIGHT",
        "currency": "CLP", "initial_balance": 0,
        "created_at": "2026-10-01T12:00:00Z", "updated_at": "2026-10-02T12:00:00Z"
    }]}}') -> 'stale',
    '[]'::jsonb,
    'an edit as old as the stored row is the same version sent twice: not written, and not '
    'said to lose, since nothing was lost'
);

select is(
    (select name from public.accounts where id = 'a3000000-0000-0000-0000-000000000001'),
    'Cuenta RUT',
    'neither of them was written'
);

-- A newer one, sent offline a day later, still wins by when it was made.
create temporary table synced_before on commit drop as
select synced_at from public.accounts where id = 'a3000000-0000-0000-0000-000000000001';

select is(
    public.push_changes('{"rows": {"accounts": [{
        "id": "a3000000-0000-0000-0000-000000000001",
        "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
        "name": "Cuenta RUT personal", "institution": "BancoEstado", "type": "SIGHT",
        "currency": "CLP", "initial_balance": 0,
        "created_at": "2026-10-01T12:00:00Z", "updated_at": "2026-10-03T12:00:00Z"
    }]}}') -> 'stale',
    '[]'::jsonb,
    'a newer edit wins'
);

select ok(
    (select a.synced_at > b.synced_at
     from public.accounts a, synced_before b
     where a.id = 'a3000000-0000-0000-0000-000000000001'),
    'and moves synced_at forward, which is what the pull walks'
);

-- RLS still applies to every row.
select throws_ok(
    $$ select public.push_changes('{"rows": {"accounts": [{
        "id": "a3000000-0000-0000-0000-000000000009",
        "user_id": "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
        "name": "Para Beto", "institution": "BancoEstado", "type": "SIGHT",
        "currency": "CLP", "initial_balance": 0,
        "created_at": "2026-10-01T12:00:00Z", "updated_at": "2026-10-01T12:00:00Z"
    }]}}') $$,
    '42501',
    null,
    'nobody pushes a row on behalf of someone else'
);

-- Newer than Beto's row, so only RLS can stop it, and not so far ahead that
-- the server's clock would.
select throws_ok(
    format($$ select public.push_changes('{"rows": {"accounts": [{
        "id": "b3000000-0000-0000-0000-000000000001",
        "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
        "name": "Ahora es mía", "institution": "Santander", "type": "CHECKING",
        "currency": "CLP", "initial_balance": 0,
        "created_at": "2026-10-01T12:00:00Z", "updated_at": "%s"
    }]}}') $$, clock_timestamp() + interval '1 minute'),
    '42501',
    null,
    'nor takes over someone else''s row by its id'
);

-- A transaction with its two items, in one push.
select lives_ok(
    $$ select public.push_changes('{"transactions": [{
        "transaction": {
            "id": "a4000000-0000-0000-0000-000000000001",
            "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
            "account_id": "a3000000-0000-0000-0000-000000000001", "account_rate": null,
            "name": "Supermercado", "timestamp": "2026-10-05T15:00:00Z",
            "statement_id": null, "paid_debt_id": null, "scheduled_occurrence_id": null,
            "transfer_id": null,
            "created_at": "2026-10-05T15:00:00Z", "updated_at": "2026-10-05T15:00:00Z",
            "deleted_at": null
        },
        "items": [
            {"id": "a5000000-0000-0000-0000-000000000001",
             "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
             "transaction_id": "a4000000-0000-0000-0000-000000000001",
             "type_id": "a0000000-0000-0000-0000-000000000001", "name": "Pan",
             "currency": "CLP", "quantity": 1, "amount": -2000, "exchange_rate": 1,
             "base_amount": 999999, "position": 0,
             "created_at": "2026-10-05T15:00:00Z", "updated_at": "2026-10-05T15:00:00Z",
             "deleted_at": null},
            {"id": "a5000000-0000-0000-0000-000000000002",
             "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
             "transaction_id": "a4000000-0000-0000-0000-000000000001",
             "type_id": "a0000000-0000-0000-0000-000000000001", "name": "Leche",
             "currency": "CLP", "quantity": 1, "amount": -1500, "exchange_rate": 1,
             "position": 1,
             "created_at": "2026-10-05T15:00:00Z", "updated_at": "2026-10-05T15:00:00Z",
             "deleted_at": null}
        ]
    }]}') $$,
    'a transaction goes up with its items'
);

select lives_ok(
    $$ set constraints all immediate $$,
    'and passes the checks deferred to commit, since both went in together'
);
set constraints all deferred;

select is(
    (select base_amount from public.transaction_items
     where id = 'a5000000-0000-0000-0000-000000000001'),
    -2000::numeric,
    'a generated column is derived, whatever the client sends'
);

-- An older version of it, with a breakdown nobody has anymore.
select is(
    public.push_changes('{"transactions": [{
        "transaction": {
            "id": "a4000000-0000-0000-0000-000000000001",
            "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
            "account_id": "a3000000-0000-0000-0000-000000000001",
            "name": "Supermercado viejo", "timestamp": "2026-10-05T15:00:00Z",
            "created_at": "2026-10-05T15:00:00Z", "updated_at": "2026-10-05T14:00:00Z"
        },
        "items": [
            {"id": "a5000000-0000-0000-0000-000000000003",
             "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
             "transaction_id": "a4000000-0000-0000-0000-000000000001",
             "type_id": "a0000000-0000-0000-0000-000000000001", "name": "Queso",
             "currency": "CLP", "quantity": 1, "amount": -4000, "exchange_rate": 1,
             "position": 0,
             "created_at": "2026-10-05T14:00:00Z", "updated_at": "2026-10-05T14:00:00Z"}
        ]
    }]}') -> 'stale',
    '["transaction:a4000000-0000-0000-0000-000000000001"]'::jsonb,
    'an older version of a transaction loses whole'
);

select is(
    (select count(*) from public.transaction_items
     where transaction_id = 'a4000000-0000-0000-0000-000000000001'),
    2::bigint,
    'and none of its items is written, so the breakdown never mixes two versions'
);

-- A newer one that only edits an item and drops the other.
select is(
    public.push_changes('{"transactions": [{
        "transaction": {
            "id": "a4000000-0000-0000-0000-000000000001",
            "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
            "account_id": "a3000000-0000-0000-0000-000000000001",
            "name": "Supermercado", "timestamp": "2026-10-05T15:00:00Z",
            "created_at": "2026-10-05T15:00:00Z", "updated_at": "2026-10-05T15:00:00Z"
        },
        "items": [
            {"id": "a5000000-0000-0000-0000-000000000001",
             "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
             "transaction_id": "a4000000-0000-0000-0000-000000000001",
             "type_id": "a0000000-0000-0000-0000-000000000001", "name": "Pan",
             "currency": "CLP", "quantity": 2, "amount": -4000, "exchange_rate": 1,
             "position": 0,
             "created_at": "2026-10-05T15:00:00Z", "updated_at": "2026-10-06T09:00:00Z"}
        ]
    }]}') -> 'stale',
    '[]'::jsonb,
    'editing only an item is a newer version of its transaction'
);

select is(
    (select array_agg(name order by name) from public.transaction_items
     where transaction_id = 'a4000000-0000-0000-0000-000000000001' and deleted_at is null),
    array['Pan'],
    'the winning breakdown replaces the stored one, leaving a tombstone on the item it lacks'
);

-- A transfer with its legs and their items, in one push.
select lives_ok(
    $$ select public.push_changes('{
        "rows": {"accounts": [{
            "id": "a3000000-0000-0000-0000-000000000002",
            "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
            "name": "Ahorro", "institution": "BancoEstado", "type": "SAVINGS",
            "currency": "CLP", "initial_balance": 0,
            "created_at": "2026-10-01T12:00:00Z", "updated_at": "2026-10-01T12:00:00Z"
        }]},
        "transfers": [{
            "transfer": {
                "id": "a6000000-0000-0000-0000-000000000001",
                "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                "from_account_id": "a3000000-0000-0000-0000-000000000001",
                "to_account_id": "a3000000-0000-0000-0000-000000000002",
                "timestamp": "2026-10-07T12:00:00Z", "exchange_rate": null,
                "scheduled_occurrence_id": null,
                "created_at": "2026-10-07T12:00:00Z", "updated_at": "2026-10-07T12:00:00Z"
            },
            "legs": [
                {"transaction": {
                    "id": "a4000000-0000-0000-0000-000000000002",
                    "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                    "account_id": "a3000000-0000-0000-0000-000000000001",
                    "name": "Traspaso", "timestamp": "2026-10-07T12:00:00Z",
                    "transfer_id": "a6000000-0000-0000-0000-000000000001",
                    "created_at": "2026-10-07T12:00:00Z", "updated_at": "2026-10-07T12:00:00Z"},
                 "items": [{"id": "a5000000-0000-0000-0000-000000000011",
                    "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                    "transaction_id": "a4000000-0000-0000-0000-000000000002",
                    "type_id": "a0000000-0000-0000-0000-000000000002", "name": "Traspaso",
                    "currency": "CLP", "quantity": 1, "amount": -50000, "exchange_rate": 1,
                    "position": 0,
                    "created_at": "2026-10-07T12:00:00Z", "updated_at": "2026-10-07T12:00:00Z"}]},
                {"transaction": {
                    "id": "a4000000-0000-0000-0000-000000000003",
                    "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                    "account_id": "a3000000-0000-0000-0000-000000000002",
                    "name": "Traspaso", "timestamp": "2026-10-07T12:00:00Z",
                    "transfer_id": "a6000000-0000-0000-0000-000000000001",
                    "created_at": "2026-10-07T12:00:00Z", "updated_at": "2026-10-07T12:00:00Z"},
                 "items": [{"id": "a5000000-0000-0000-0000-000000000012",
                    "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                    "transaction_id": "a4000000-0000-0000-0000-000000000003",
                    "type_id": "a0000000-0000-0000-0000-000000000002", "name": "Traspaso",
                    "currency": "CLP", "quantity": 1, "amount": 50000, "exchange_rate": 1,
                    "position": 0,
                    "created_at": "2026-10-07T12:00:00Z", "updated_at": "2026-10-07T12:00:00Z"}]}
            ]
        }]
    }') $$,
    'a transfer goes up with its legs and their items'
);

select lives_ok(
    $$ set constraints all immediate $$,
    'and passes the check of its legs at commit'
);
set constraints all deferred;

-- Two devices materializing the same date of a recurrence with different ids.
select lives_ok(
    $$ select public.push_changes('{"rows": {
        "recurring_transactions": [{
            "id": "a7000000-0000-0000-0000-000000000001",
            "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
            "account_id": "a3000000-0000-0000-0000-000000000001",
            "type_id": "a0000000-0000-0000-0000-000000000001", "name": "Arriendo",
            "currency": "CLP", "amount": 400000, "recurrence": "MONTHLY",
            "start_date": "2026-10-01", "status": "ACTIVE",
            "created_at": "2026-10-01T12:00:00Z", "updated_at": "2026-10-01T12:00:00Z"
        }],
        "scheduled_occurrences": [{
            "id": "a8000000-0000-0000-0000-000000000001",
            "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
            "recurring_transaction_id": "a7000000-0000-0000-0000-000000000001",
            "scheduled_date": "2026-11-01", "date": "2026-11-01", "amount": 400000,
            "exchange_rate": 1, "status": "PENDING", "edited": false,
            "created_at": "2026-10-01T12:00:00Z", "updated_at": "2026-10-01T12:00:00Z"
        }]
    }}') $$,
    'a recurrence goes up with its first occurrence'
);

select is(
    public.push_changes('{"rows": {"scheduled_occurrences": [{
        "id": "a8000000-0000-0000-0000-000000000002",
        "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
        "recurring_transaction_id": "a7000000-0000-0000-0000-000000000001",
        "scheduled_date": "2026-11-01", "date": "2026-11-01", "amount": 400000,
        "exchange_rate": 1, "status": "PENDING", "edited": false,
        "created_at": "2026-10-02T12:00:00Z", "updated_at": "2026-10-02T12:00:00Z"
    }]}}') -> 'stale',
    '["scheduled_occurrences:a8000000-0000-0000-0000-000000000002"]'::jsonb,
    'a second occurrence for the same date is dropped as expected, not refused (decision 9)'
);

-- Purging a type another device used without this one knowing.
insert into public.transaction_types (id, user_id, name, icon, color, kind, is_system,
                                      created_at, updated_at, deleted_at)
values ('a0000000-0000-0000-0000-000000000003', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'Mascotas', '🐶', '#64748b', 'EXPENSE', false, now(), now(), now());

update public.transaction_items
set type_id = 'a0000000-0000-0000-0000-000000000003'
where id = 'a5000000-0000-0000-0000-000000000001';

select lives_ok(
    $$ select public.push_changes('{"deletes": [
        {"table": "transaction_types", "id": "a0000000-0000-0000-0000-000000000003"}
    ]}') $$,
    'purging a type goes up as a removal'
);

select is(
    (select type_id from public.transaction_items
     where id = 'a5000000-0000-0000-0000-000000000001'),
    'a0000000-0000-0000-0000-000000000001'::uuid,
    'and reassigns to the wildcard what used it, also rows the purging device never saw'
);

select throws_ok(
    $$ select public.push_changes('{"deletes": [
        {"table": "transactions", "id": "a4000000-0000-0000-0000-000000000001"}
    ]}') $$,
    '23514',
    null,
    'only purgeable rows are removed for good; everything else leaves a tombstone'
);

select * from finish();
rollback;
