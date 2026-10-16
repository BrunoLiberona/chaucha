-- RF12 · The exceptions to the last write in `push_changes`: an occurrence is
-- PAID while something live pays it, what arrives late follows the purges
-- done meanwhile, and a clock far ahead of the server's is turned away.
--
-- The checks deferred to commit stay deferred, as when the client pushes;
-- each test that needs them makes them immediate once the push is done.
--
-- Run with `supabase test db`, which needs the local stack up.

begin;

-- See rls_accounts.test.sql: this is what lets it run against the hosted project.
set local role postgres;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;

select plan(34);

insert into auth.users (id, email)
values ('11111111-1111-1111-1111-111111111111', 'ana@correo.com');

insert into public.users (id, uid, name, base_currency, timezone, created_at, updated_at)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111',
        'Ana', 'CLP', 'America/Santiago', now(), now());

-- Ana's wildcards, a type she will purge, and one she keeps.
insert into public.transaction_types (id, user_id, name, icon, color, kind, is_system,
                                      created_at, updated_at)
values
    ('a0000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Otros', '📦', '#64748b', 'EXPENSE', true, now(), now()),
    ('a0000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Traspaso', '🔁', '#64748b', 'TRANSFER', true, now(), now()),
    ('a0000000-0000-0000-0000-000000000003', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Supermercado', '🛒', '#22c55e', 'EXPENSE', false, now(), now()),
    ('a0000000-0000-0000-0000-000000000004', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Luz', '💡', '#eab308', 'EXPENSE', false, now(), now());

-- Her checking account, one she will purge, and her savings.
insert into public.accounts (id, user_id, name, institution, type, currency, initial_balance,
                             created_at, updated_at)
values
    ('a3000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Cuenta RUT', 'BancoEstado', 'SIGHT', 'CLP', 0, now(), now()),
    ('a3000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Vieja', 'Santander', 'CHECKING', 'CLP', 0, now(), now()),
    ('a3000000-0000-0000-0000-000000000003', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Ahorro', 'BancoEstado', 'SAVINGS', 'CLP', 0, now(), now());

-- A person she will purge.
insert into public.contacts (id, user_id, name, status, debt_permission, created_at, updated_at)
values ('a9000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'Pedro', 'NONE', 'NONE', now(), now());

-- The electricity bill every month, and a saving computed from the month.
insert into public.recurring_transactions (id, user_id, account_id, type_id, name, currency,
                                           amount, recurrence, start_date, status,
                                           created_at, updated_at)
values ('a7000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'a3000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000004',
        'Luz', 'CLP', 30000, 'MONTHLY', '2026-10-01', 'ACTIVE',
        '2026-10-01T12:00:00Z', '2026-10-01T12:00:00Z');

insert into public.saving_schedules (id, user_id, account_id, source_account_id, name, currency,
                                     recurrence, start_date, status, amount_mode,
                                     created_at, updated_at)
values ('a6000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'a3000000-0000-0000-0000-000000000003', 'a3000000-0000-0000-0000-000000000001',
        'Lo que sobre', 'CLP', 'MONTHLY', '2026-10-31', 'ACTIVE', 'REMAINING_INCOME',
        '2026-10-01T12:00:00Z', '2026-10-01T12:00:00Z');

insert into public.scheduled_occurrences (id, user_id, recurring_transaction_id,
                                          saving_schedule_id, scheduled_date, date, amount,
                                          exchange_rate, status, created_at, updated_at)
values
    ('a8000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'a7000000-0000-0000-0000-000000000001', null, '2026-10-05', '2026-10-05', 30000, 1,
     'PENDING', '2026-10-01T12:00:00Z', '2026-10-01T12:00:00Z'),
    ('a8000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     null, 'a6000000-0000-0000-0000-000000000001', '2026-10-31', '2026-10-31', 0, 1,
     'PENDING', '2026-10-01T12:00:00Z', '2026-10-01T12:00:00Z');

-- Another device purges the account, the type and the person.
delete from public.accounts where id = 'a3000000-0000-0000-0000-000000000002';
delete from public.transaction_types where id = 'a0000000-0000-0000-0000-000000000003';
delete from public.contacts where id = 'a9000000-0000-0000-0000-000000000001';

-- Ana pushes from here on.
set local role authenticated;
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';

-- One device pays the bill.
select is(
    public.push_changes('{
        "rows": {"scheduled_occurrences": [{
            "id": "a8000000-0000-0000-0000-000000000001",
            "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
            "recurring_transaction_id": "a7000000-0000-0000-0000-000000000001",
            "saving_schedule_id": null,
            "scheduled_date": "2026-10-05", "date": "2026-10-05", "amount": 30000,
            "exchange_rate": 1, "status": "PAID", "edited": false,
            "created_at": "2026-10-01T12:00:00Z", "updated_at": "2026-10-10T10:00:00Z"
        }]},
        "transactions": [{
            "transaction": {
                "id": "a4000000-0000-0000-0000-000000000001",
                "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                "account_id": "a3000000-0000-0000-0000-000000000001",
                "name": "Luz", "timestamp": "2026-10-10T10:00:00Z",
                "scheduled_occurrence_id": "a8000000-0000-0000-0000-000000000001",
                "created_at": "2026-10-10T10:00:00Z", "updated_at": "2026-10-10T10:00:00Z"
            },
            "items": [{
                "id": "a5000000-0000-0000-0000-000000000001",
                "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                "transaction_id": "a4000000-0000-0000-0000-000000000001",
                "type_id": "a0000000-0000-0000-0000-000000000004", "name": "Luz",
                "currency": "CLP", "quantity": 1, "amount": -30000, "exchange_rate": 1,
                "position": 0,
                "created_at": "2026-10-10T10:00:00Z", "updated_at": "2026-10-10T10:00:00Z"
            }]
        }]
    }') -> 'stale',
    '[]'::jsonb,
    'a payment goes up with its occurrence'
);

-- The other, which never saw it, skips it later by its own clock.
select is(
    public.push_changes('{"rows": {"scheduled_occurrences": [{
        "id": "a8000000-0000-0000-0000-000000000001",
        "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
        "recurring_transaction_id": "a7000000-0000-0000-0000-000000000001",
        "saving_schedule_id": null,
        "scheduled_date": "2026-10-05", "date": "2026-10-07", "amount": 30000,
        "exchange_rate": 1, "status": "SKIPPED", "edited": true,
        "created_at": "2026-10-01T12:00:00Z", "updated_at": "2026-10-10T11:00:00Z"
    }]}}') -> 'stale',
    '[]'::jsonb,
    'a newer skip is written like any newer edit'
);

select lives_ok($$ set constraints all immediate $$, 'and passes the checks at commit');
set constraints all deferred;

select results_eq(
    $$ select status, date, updated_at from public.scheduled_occurrences
       where id = 'a8000000-0000-0000-0000-000000000001' $$,
    $$ values ('PAID'::text, '2026-10-07'::date, '2026-10-10T11:00:00Z'::timestamptz) $$,
    'but the occurrence stays paid, since its payment exists, keeping the rest of the edit '
    'and its time'
);

-- A second payment made offline on another device.
select is(
    public.push_changes('{"transactions": [{
        "transaction": {
            "id": "a4000000-0000-0000-0000-000000000002",
            "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
            "account_id": "a3000000-0000-0000-0000-000000000001",
            "name": "Luz otra vez", "timestamp": "2026-10-10T12:00:00Z",
            "scheduled_occurrence_id": "a8000000-0000-0000-0000-000000000001",
            "created_at": "2026-10-10T12:00:00Z", "updated_at": "2026-10-10T12:00:00Z"
        },
        "items": [{
            "id": "a5000000-0000-0000-0000-000000000002",
            "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
            "transaction_id": "a4000000-0000-0000-0000-000000000002",
            "type_id": "a0000000-0000-0000-0000-000000000004", "name": "Luz",
            "currency": "CLP", "quantity": 1, "amount": -30000, "exchange_rate": 1,
            "position": 0,
            "created_at": "2026-10-10T12:00:00Z", "updated_at": "2026-10-10T12:00:00Z"
        }]
    }]}') -> 'stale',
    '[]'::jsonb,
    'a second payment of the same occurrence is kept, since it moved money too'
);

-- The first payment is deleted.
select is(
    public.push_changes('{"transactions": [{
        "transaction": {
            "id": "a4000000-0000-0000-0000-000000000001",
            "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
            "account_id": "a3000000-0000-0000-0000-000000000001",
            "name": "Luz", "timestamp": "2026-10-10T10:00:00Z",
            "scheduled_occurrence_id": "a8000000-0000-0000-0000-000000000001",
            "created_at": "2026-10-10T10:00:00Z", "updated_at": "2026-10-10T13:00:00Z",
            "deleted_at": "2026-10-10T13:00:00Z"
        },
        "items": [{
            "id": "a5000000-0000-0000-0000-000000000001",
            "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
            "transaction_id": "a4000000-0000-0000-0000-000000000001",
            "type_id": "a0000000-0000-0000-0000-000000000004", "name": "Luz",
            "currency": "CLP", "quantity": 1, "amount": -30000, "exchange_rate": 1,
            "position": 0,
            "created_at": "2026-10-10T10:00:00Z", "updated_at": "2026-10-10T13:00:00Z",
            "deleted_at": "2026-10-10T13:00:00Z"
        }]
    }]}') -> 'stale',
    '[]'::jsonb,
    'deleting a payment goes up'
);

select lives_ok($$ set constraints all immediate $$, 'and passes the checks at commit');
set constraints all deferred;

select is(
    (select status from public.scheduled_occurrences
     where id = 'a8000000-0000-0000-0000-000000000001'),
    'PAID',
    'an occurrence still paid by another payment stays paid'
);

-- The second payment is deleted too, by a version that also says it skipped.
select is(
    public.push_changes('{"transactions": [{
        "transaction": {
            "id": "a4000000-0000-0000-0000-000000000002",
            "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
            "account_id": "a3000000-0000-0000-0000-000000000001",
            "name": "Luz otra vez", "timestamp": "2026-10-10T12:00:00Z",
            "scheduled_occurrence_id": "a8000000-0000-0000-0000-000000000001",
            "created_at": "2026-10-10T12:00:00Z", "updated_at": "2026-10-10T14:00:00Z",
            "deleted_at": "2026-10-10T14:00:00Z"
        },
        "items": [{
            "id": "a5000000-0000-0000-0000-000000000002",
            "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
            "transaction_id": "a4000000-0000-0000-0000-000000000002",
            "type_id": "a0000000-0000-0000-0000-000000000004", "name": "Luz",
            "currency": "CLP", "quantity": 1, "amount": -30000, "exchange_rate": 1,
            "position": 0,
            "created_at": "2026-10-10T12:00:00Z", "updated_at": "2026-10-10T14:00:00Z",
            "deleted_at": "2026-10-10T14:00:00Z"
        }]
    }]}') -> 'stale',
    '[]'::jsonb,
    'deleting the last payment goes up'
);

select lives_ok($$ set constraints all immediate $$, 'and passes the checks at commit');
set constraints all deferred;

select results_eq(
    $$ select status, updated_at from public.scheduled_occurrences
       where id = 'a8000000-0000-0000-0000-000000000001' $$,
    $$ values ('PENDING'::text, '2026-10-10T11:00:00Z'::timestamptz) $$,
    'an occurrence paid by nothing is pending again (decision 42), its time unmoved'
);

-- The saving is executed by a transfer, while another device had skipped it.
select is(
    public.push_changes('{
        "rows": {"scheduled_occurrences": [{
            "id": "a8000000-0000-0000-0000-000000000002",
            "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
            "recurring_transaction_id": null,
            "saving_schedule_id": "a6000000-0000-0000-0000-000000000001",
            "scheduled_date": "2026-10-31", "date": "2026-10-31", "amount": 0,
            "exchange_rate": 1, "status": "SKIPPED", "edited": false,
            "created_at": "2026-10-01T12:00:00Z", "updated_at": "2026-10-11T12:00:00Z"
        }]},
        "transfers": [{
            "transfer": {
                "id": "ab000000-0000-0000-0000-000000000001",
                "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                "from_account_id": "a3000000-0000-0000-0000-000000000001",
                "to_account_id": "a3000000-0000-0000-0000-000000000003",
                "timestamp": "2026-10-11T10:00:00Z", "exchange_rate": null,
                "scheduled_occurrence_id": "a8000000-0000-0000-0000-000000000002",
                "created_at": "2026-10-11T10:00:00Z", "updated_at": "2026-10-11T10:00:00Z"
            },
            "legs": [
                {"transaction": {
                    "id": "a4000000-0000-0000-0000-000000000003",
                    "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                    "account_id": "a3000000-0000-0000-0000-000000000001",
                    "name": "Lo que sobre", "timestamp": "2026-10-11T10:00:00Z",
                    "transfer_id": "ab000000-0000-0000-0000-000000000001",
                    "created_at": "2026-10-11T10:00:00Z", "updated_at": "2026-10-11T10:00:00Z"
                 },
                 "items": [{
                    "id": "a5000000-0000-0000-0000-000000000003",
                    "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                    "transaction_id": "a4000000-0000-0000-0000-000000000003",
                    "type_id": "a0000000-0000-0000-0000-000000000002", "name": "Lo que sobre",
                    "currency": "CLP", "quantity": 1, "amount": -50000, "exchange_rate": 1,
                    "position": 0,
                    "created_at": "2026-10-11T10:00:00Z", "updated_at": "2026-10-11T10:00:00Z"
                 }]},
                {"transaction": {
                    "id": "a4000000-0000-0000-0000-000000000004",
                    "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                    "account_id": "a3000000-0000-0000-0000-000000000003",
                    "name": "Lo que sobre", "timestamp": "2026-10-11T10:00:00Z",
                    "transfer_id": "ab000000-0000-0000-0000-000000000001",
                    "created_at": "2026-10-11T10:00:00Z", "updated_at": "2026-10-11T10:00:00Z"
                 },
                 "items": [{
                    "id": "a5000000-0000-0000-0000-000000000004",
                    "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                    "transaction_id": "a4000000-0000-0000-0000-000000000004",
                    "type_id": "a0000000-0000-0000-0000-000000000002", "name": "Lo que sobre",
                    "currency": "CLP", "quantity": 1, "amount": 50000, "exchange_rate": 1,
                    "position": 0,
                    "created_at": "2026-10-11T10:00:00Z", "updated_at": "2026-10-11T10:00:00Z"
                 }]}
            ]
        }]
    }') -> 'stale',
    '[]'::jsonb,
    'a saving goes up executed, and skipped by a newer version'
);

select lives_ok($$ set constraints all immediate $$, 'and passes the checks at commit');
set constraints all deferred;

select results_eq(
    $$ select status, amount from public.scheduled_occurrences
       where id = 'a8000000-0000-0000-0000-000000000002' $$,
    $$ values ('PAID'::text, 50000::numeric) $$,
    'the executed saving stays paid, with the amount that arrived'
);

-- What another device wrote offline against what was purged meanwhile.
select is(
    public.push_changes('{
        "rows": {
            "accounts": [{
                "id": "a3000000-0000-0000-0000-000000000002",
                "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                "name": "Vieja renombrada", "institution": "Santander", "type": "CHECKING",
                "currency": "CLP", "initial_balance": 0,
                "created_at": "2026-10-01T12:00:00Z", "updated_at": "2026-10-12T12:00:00Z"
            }],
            "transaction_types": [
                {"id": "a0000000-0000-0000-0000-000000000003",
                 "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                 "name": "Supermercado", "icon": "🛒", "color": "#22c55e", "kind": "EXPENSE",
                 "is_system": false,
                 "created_at": "2026-10-01T12:00:00Z", "updated_at": "2026-10-12T12:00:00Z"},
                {"id": "a0000000-0000-0000-0000-000000000005",
                 "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                 "parent_id": "a0000000-0000-0000-0000-000000000003",
                 "name": "Frutas", "icon": "🍎", "color": "#22c55e", "kind": "EXPENSE",
                 "is_system": false,
                 "created_at": "2026-10-12T12:00:00Z", "updated_at": "2026-10-12T12:00:00Z"}
            ],
            "budgets": [{
                "id": "ac000000-0000-0000-0000-000000000001",
                "type_id": "a0000000-0000-0000-0000-000000000003",
                "year": 2026, "month": 10, "amount": 100000,
                "created_at": "2026-10-12T12:00:00Z", "updated_at": "2026-10-12T12:00:00Z"
            }],
            "recurring_transactions": [{
                "id": "a7000000-0000-0000-0000-000000000002",
                "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                "account_id": "a3000000-0000-0000-0000-000000000002",
                "type_id": "a0000000-0000-0000-0000-000000000003",
                "name": "Feria", "currency": "CLP", "amount": 20000, "recurrence": "WEEKLY",
                "start_date": "2026-10-12", "status": "ACTIVE",
                "created_at": "2026-10-12T12:00:00Z", "updated_at": "2026-10-12T12:00:00Z"
            }],
            "recurring_splits": [{
                "id": "ad000000-0000-0000-0000-000000000001",
                "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                "recurring_transaction_id": "a7000000-0000-0000-0000-000000000001",
                "contact_id": "a9000000-0000-0000-0000-000000000001",
                "mode": "PERCENT", "value": 50,
                "created_at": "2026-10-12T12:00:00Z", "updated_at": "2026-10-12T12:00:00Z"
            }],
            "debts": [{
                "id": "ae000000-0000-0000-0000-000000000001",
                "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                "created_by_user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                "contact_id": "a9000000-0000-0000-0000-000000000001",
                "direction": "PAYABLE", "type_id": "a0000000-0000-0000-0000-000000000003",
                "name": "Almuerzo", "currency": "CLP", "amount": 8000, "paid_amount": 0,
                "exchange_rate": 1, "status": "OPEN", "approval_status": "AUTO",
                "created_at": "2026-10-12T12:00:00Z", "updated_at": "2026-10-12T12:00:00Z"
            }]
        },
        "transactions": [{
            "transaction": {
                "id": "a4000000-0000-0000-0000-000000000005",
                "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                "account_id": "a3000000-0000-0000-0000-000000000002",
                "name": "Supermercado", "timestamp": "2026-10-12T12:00:00Z",
                "created_at": "2026-10-12T12:00:00Z", "updated_at": "2026-10-12T12:00:00Z"
            },
            "items": [{
                "id": "a5000000-0000-0000-0000-000000000005",
                "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
                "transaction_id": "a4000000-0000-0000-0000-000000000005",
                "type_id": "a0000000-0000-0000-0000-000000000003", "name": "Pan",
                "currency": "CLP", "quantity": 1, "amount": -2000, "exchange_rate": 1,
                "position": 0,
                "created_at": "2026-10-12T12:00:00Z", "updated_at": "2026-10-12T12:00:00Z"
            }]
        }]
    }') - 'now',
    '{
        "stale": [], "ahead": [],
        "purged": [
            "accounts:a3000000-0000-0000-0000-000000000002",
            "transaction_types:a0000000-0000-0000-0000-000000000003",
            "budgets:ac000000-0000-0000-0000-000000000001",
            "recurring_splits:ad000000-0000-0000-0000-000000000001"
        ]
    }'::jsonb,
    'what a purge leaves meaningless is not written, and says so'
);

select lives_ok($$ set constraints all immediate $$, 'and the rest passes the checks at commit');
set constraints all deferred;

select is(
    (select count(*) from public.accounts where id = 'a3000000-0000-0000-0000-000000000002'),
    0::bigint,
    'a pending edit does not bring a purged account back'
);

select is(
    (select count(*) from public.transaction_types
     where id = 'a0000000-0000-0000-0000-000000000003'),
    0::bigint,
    'nor a purged default type, whose id every device derives the same'
);

select is(
    (select parent_id from public.transaction_types
     where id = 'a0000000-0000-0000-0000-000000000005'),
    null,
    'a subcategory of a purged type arrives as a root'
);

select is(
    (select type_id from public.transaction_items
     where id = 'a5000000-0000-0000-0000-000000000005'),
    'a0000000-0000-0000-0000-000000000001'::uuid,
    'an item of a purged type goes to the wildcard that received the rest (decision 13)'
);

select results_eq(
    $$ select account_id, updated_at from public.transactions
       where id = 'a4000000-0000-0000-0000-000000000005' $$,
    $$ values (null::uuid, '2026-10-12T12:00:00Z'::timestamptz) $$,
    'a transaction on a purged account arrives without it (decision 23), at its own time'
);

select results_eq(
    $$ select account_id, type_id, status from public.recurring_transactions
       where id = 'a7000000-0000-0000-0000-000000000002' $$,
    $$ values (null::uuid, 'a0000000-0000-0000-0000-000000000001'::uuid, 'PAUSED'::text) $$,
    'a recurrence on a purged account and type arrives paused, on the wildcard'
);

select results_eq(
    $$ select contact_id, type_id from public.debts
       where id = 'ae000000-0000-0000-0000-000000000001' $$,
    $$ values (null::uuid, 'a0000000-0000-0000-0000-000000000001'::uuid) $$,
    'an open debt for a purged person arrives without person (decision 47)'
);

-- The same purchase sent again, as a retry would.
select is(
    public.push_changes('{"transactions": [{
        "transaction": {
            "id": "a4000000-0000-0000-0000-000000000005",
            "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
            "account_id": null,
            "name": "Supermercado repetido", "timestamp": "2026-10-12T12:00:00Z",
            "created_at": "2026-10-12T12:00:00Z", "updated_at": "2026-10-12T12:00:00Z"
        },
        "items": []
    }]}') - 'now',
    '{"stale": [], "ahead": [], "purged": []}'::jsonb,
    'a unit as new as the stored one is not written, nor said to lose'
);

-- A clock far ahead of the server's.
select is(
    public.push_changes(format('{"rows": {"accounts": [{
        "id": "a3000000-0000-0000-0000-000000000001",
        "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
        "name": "Del futuro", "institution": "BancoEstado", "type": "SIGHT",
        "currency": "CLP", "initial_balance": 0,
        "created_at": "2026-10-01T12:00:00Z", "updated_at": "%s"
    }]}}', clock_timestamp() + interval '10 minutes')::jsonb) -> 'ahead',
    '["accounts:a3000000-0000-0000-0000-000000000001"]'::jsonb,
    'a row stamped more than 5 minutes ahead of the server comes back as ahead'
);

select is(
    (select name from public.accounts where id = 'a3000000-0000-0000-0000-000000000001'),
    'Cuenta RUT',
    'and is not written'
);

select is(
    public.push_changes(format('{"rows": {"accounts": [{
        "id": "a3000000-0000-0000-0000-000000000001",
        "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
        "name": "Algo adelantado", "institution": "BancoEstado", "type": "SIGHT",
        "currency": "CLP", "initial_balance": 0,
        "created_at": "2026-10-01T12:00:00Z", "updated_at": "%s"
    }]}}', clock_timestamp() + interval '4 minutes')::jsonb) - 'now',
    '{"stale": [], "ahead": [], "purged": []}'::jsonb,
    'a clock a few minutes ahead is still within what the server takes'
);

select is(
    public.push_changes(format('{"transactions": [{
        "transaction": {
            "id": "a4000000-0000-0000-0000-000000000009",
            "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
            "account_id": "a3000000-0000-0000-0000-000000000001",
            "name": "Del futuro", "timestamp": "2026-10-12T12:00:00Z",
            "created_at": "2026-10-12T12:00:00Z", "updated_at": "2026-10-12T12:00:00Z"
        },
        "items": [{
            "id": "a5000000-0000-0000-0000-000000000009",
            "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
            "transaction_id": "a4000000-0000-0000-0000-000000000009",
            "type_id": "a0000000-0000-0000-0000-000000000001", "name": "Pan",
            "currency": "CLP", "quantity": 1, "amount": -2000, "exchange_rate": 1,
            "position": 0,
            "created_at": "2026-10-12T12:00:00Z", "updated_at": "%s"
        }]
    }]}', clock_timestamp() + interval '1 hour')::jsonb) -> 'ahead',
    '["transaction:a4000000-0000-0000-0000-000000000009"]'::jsonb,
    'a unit is ahead when its newest row is, and none of its rows is written'
);

select ok(
    (public.push_changes('{}') ->> 'now')::timestamptz
        between clock_timestamp() - interval '1 minute' and clock_timestamp(),
    'every answer carries the server''s time, for the client to estimate its offset'
);

-- A purchase already in the cloud on an account this device then purges.
select is(
    public.push_changes('{"transactions": [{
        "transaction": {
            "id": "a4000000-0000-0000-0000-000000000006",
            "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
            "account_id": "a3000000-0000-0000-0000-000000000003",
            "name": "Retiro", "timestamp": "2026-10-13T12:00:00Z",
            "created_at": "2026-10-13T12:00:00Z", "updated_at": "2026-10-13T12:00:00Z"
        },
        "items": [{
            "id": "a5000000-0000-0000-0000-000000000006",
            "user_id": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
            "transaction_id": "a4000000-0000-0000-0000-000000000006",
            "type_id": "a0000000-0000-0000-0000-000000000001", "name": "Retiro",
            "currency": "CLP", "quantity": 1, "amount": -5000, "exchange_rate": 1,
            "position": 0,
            "created_at": "2026-10-13T12:00:00Z", "updated_at": "2026-10-13T12:00:00Z"
        }]
    }]}') -> 'stale',
    '[]'::jsonb,
    'a purchase on the savings account goes up'
);

select lives_ok(
    $$ select public.push_changes('{"deletes": [
        {"table": "accounts", "id": "a3000000-0000-0000-0000-000000000003"}
    ]}') $$,
    'and the account is purged, with the saving still on it'
);

select results_eq(
    $$ select account_id, updated_at > '2026-10-13T12:00:00Z' from public.transactions
       where id = 'a4000000-0000-0000-0000-000000000006' $$,
    $$ values (null::uuid, true) $$,
    'the purchase is left without it as a newer version, which a device that already had it '
    'takes on its next pull'
);

-- Removing the user altogether, payments and occurrences included, still works.
set local role postgres;

select lives_ok(
    $$ delete from auth.users where id = '11111111-1111-1111-1111-111111111111' $$,
    'a whole user can still be removed'
);

select lives_ok(
    $$ set constraints all immediate $$,
    'and deriving the paid occurrences at commit does not stand in the way'
);

select * from finish();
rollback;
