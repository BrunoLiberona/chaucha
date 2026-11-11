-- RF12b · Push notifications (decision 152): what starts waiting for the user
-- in `/avisos` is worded once for their phone, in the words of the App, and
-- handed to the `push` Edge Function only when the Vault says where it is.
--
-- Run with `supabase test db`, which needs the local stack up.

begin;

-- See rls_accounts.test.sql: this is what lets it run against the hosted project.
set local role postgres;
set local search_path = public, extensions;

create extension if not exists pgtap with schema extensions;

select plan(16);

select is(
    array[
        public.push_money(30000, 'CLP'),
        public.push_money(12.5, 'USD'),
        public.push_money(1234.5, 'EUR'),
        public.push_money(1234567.4, 'CLP')
    ],
    array['$30.000', 'US$12,50', 'EUR 1.234,50', '$1.234.567'],
    'amounts read as the App shows them, with the Chilean separators'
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

insert into public.transaction_types (id, user_id, name, icon, color, kind, is_system,
                                      created_at, updated_at)
values
    ('a0000000-0000-0000-0000-000000000099', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'Otros', '📦', '#64748b', 'EXPENSE', true, now(), now()),
    ('b0000000-0000-0000-0000-000000000099', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'Otros', '📦', '#64748b', 'EXPENSE', true, now(), now());

-- Beto takes what Ana adjudicates him as it comes; Ana reviews what Beto
-- adjudicates her.
insert into public.contacts (id, user_id, linked_user_id, name, status, debt_permission,
                             created_at, updated_at)
values
    ('a9000000-0000-0000-0000-00000000000b', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
     'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Beto', 'ACCEPTED', 'MANUAL_REVIEW', now(), now()),
    ('b9000000-0000-0000-0000-00000000000a', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
     'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Anita', 'ACCEPTED', 'AUTOMATIC', now(), now());

-- A debt of one of them, as their device uploads it.
create function pg_temp.owe(owner uuid, contact uuid, type uuid, debt uuid, name text,
                            amount numeric)
    returns void
    language sql
as $$
    insert into public.debts (id, user_id, created_by_user_id, contact_id, direction, type_id,
                              name, currency, amount, exchange_rate, status, approval_status,
                              created_at, updated_at)
    values (debt, owner, owner, contact, 'RECEIVABLE', type, name, 'CLP', amount, 1, 'OPEN',
            'AUTO', now(), now());
$$;

-- What a user's phone was told since the last look, as title and body.
create function pg_temp.pushed(owner uuid)
    returns text
    language sql
as $$
    with taken as (
        delete from public.push_messages m where m.user_id = owner returning m.*
    )
    select coalesce(string_agg(t.title || ': ' || t.body, ' | ' order by t.id), '') from taken t
$$;

-- What waited in pg_net's queue before this test.
create temp table queued as select count(*)::int as n from net.http_request_queue;

-- The hosted project already has the function's address in the Vault, so what
-- needs it missing, or written by this file, is skipped there.
create temp table hosted as
    select exists (select 1 from vault.secrets where name = 'push_url') as yes;

set local role authenticated;
set constraints all immediate;

-- Ana registers that Beto owes her the barbecue, which he takes as it comes.
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';
select pg_temp.owe(
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a9000000-0000-0000-0000-00000000000b',
    'a0000000-0000-0000-0000-000000000099', 'd0000000-0000-0000-0000-000000000001', 'Asado', 30000
);

-- Beto registers that Ana owes him the cinema, which she reviews.
set local request.jwt.claims = '{"sub": "22222222-2222-2222-2222-222222222222", "role": "authenticated"}';
select pg_temp.owe(
    'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'b9000000-0000-0000-0000-00000000000a',
    'b0000000-0000-0000-0000-000000000099', 'd0000000-0000-0000-0000-000000000003', 'Cine', 9000
);

-- Back to postgres, as at the start: `reset role` would return to the CLI's
-- login role against the hosted project, which finds no pgTAP function.
set local role postgres;

select is(
    pg_temp.pushed('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
    'Novedad: Anita registró «Asado»: le debes $30.000. Ya cuenta en tu presupuesto.',
    'a debt that arrives accepted by itself is told as its notice, by what the user calls the other person'
);

select is(
    pg_temp.pushed('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
    'Espera tu respuesta: Beto dice que le debes $9.000 por «Cine».',
    'one that waits for the answer is told too, though no notice is written for it'
);

select is(
    (select count(*)::int from public.notifications
     where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
    0,
    'and `/avisos` still counts it from the row (decision 113)'
);

-- Ana rejects the cinema.
set local role authenticated;
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';
update public.debts
set approval_status = 'REJECTED', decision_at = now() + interval '1 second',
    updated_at = now() + interval '1 second'
where shared_id = 'd0000000-0000-0000-0000-000000000003';
set local role postgres;

select is(
    pg_temp.pushed('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
    'Novedad: Anita rechazó «Cine».',
    'its creator is told the answer'
);

select is(
    pg_temp.pushed('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
    '',
    'and whoever answered is told nothing about their own answer'
);

-- Ana raises the barbecue: Beto took it as it came, so he is told the change.
set local role authenticated;
set local request.jwt.claims = '{"sub": "11111111-1111-1111-1111-111111111111", "role": "authenticated"}';
update public.debts
set amount = 35000, due_date = '2026-12-01', terms_at = now() + interval '2 seconds',
    updated_at = now() + interval '2 seconds'
where id = 'd0000000-0000-0000-0000-000000000001';
set local role postgres;

select is(
    pg_temp.pushed('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
    'Novedad: Anita cambió «Asado»: ahora le debes $35.000, vence el 01/12/2026.',
    'a change of the terms is told with what is owed now'
);

-- A device uploading the mirror again, unchanged, is not something new.
update public.debts set approval_status = approval_status, deleted_at = deleted_at
where shared_id = 'd0000000-0000-0000-0000-000000000001'
  and user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

select is(
    pg_temp.pushed('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
    '',
    'writing the row again tells nothing twice'
);

-- Beto pays 10.000 of the barbecue: Ana gets the notice to record.
insert into public.debt_payment_notices (id, user_id, debt_id, source_id, amount, paid_at)
values ('e0000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'd0000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-000000000001',
        10000, now());

select is(
    pg_temp.pushed('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
    'Pago por anotar: Beto pagó $10.000 de «Asado».',
    'a payment of the other side to record is told'
);

-- Beto deletes it before Ana records it.
update public.debt_payment_notices set deleted_at = now()
where id = 'e0000000-0000-0000-0000-000000000001';

select is(
    pg_temp.pushed('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
    '',
    'one deleted before the user recorded it simply stops waiting'
);

-- He pays it again.
update public.debt_payment_notices set deleted_at = null
where id = 'e0000000-0000-0000-0000-000000000001';

select is(
    pg_temp.pushed('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
    'Pago por anotar: Beto pagó $10.000 de «Asado».',
    'a payment that comes back waits again and is told again'
);

-- Recording links a transaction of Ana's, which this test does not need: the
-- link check goes for this transaction only.
alter table public.debt_payment_notices
    drop constraint debt_payment_notices_transaction_fkey;
update public.debt_payment_notices set transaction_id = 'f1000000-0000-0000-0000-000000000001'
where id = 'e0000000-0000-0000-0000-000000000001';
update public.debt_payment_notices set deleted_at = now()
where id = 'e0000000-0000-0000-0000-000000000001';

select is(
    pg_temp.pushed('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
    'Pago eliminado: Beto eliminó un pago de $10.000 de «Asado» que anotaste: tu movimiento quedó sin pago detrás.',
    'one the user had recorded is told as deleted, since their movement lost its payment'
);

-- Ana splits the internet with Beto every month, as `share_series` writes
-- it on his side: he reviews it, then she stops and starts sharing it again.
insert into public.shared_series (id, user_id, contact_id, source_id, name, currency, type_id,
                                  approval_status)
values ('c0000000-0000-0000-0000-000000000001', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        'b9000000-0000-0000-0000-00000000000a', 'c1000000-0000-0000-0000-000000000001',
        'Internet', 'CLP', 'b0000000-0000-0000-0000-000000000099', 'PENDING');
update public.shared_series set deleted_at = now()
where id = 'c0000000-0000-0000-0000-000000000001';
update public.shared_series set deleted_at = null
where id = 'c0000000-0000-0000-0000-000000000001';

select is(
    pg_temp.pushed('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
    'Espera tu respuesta: Anita reparte contigo «Internet» cada mes. | Espera tu respuesta: Anita reparte contigo «Internet» cada mes.',
    'a monthly split to answer is told when it arrives, and again when it comes back'
);

-- Nothing goes out while the Vault does not say where.
select case when (select yes from pg_temp.hosted)
    then skip('the hosted project has the function''s address in the Vault', 1)
    else is(
        (select count(*)::int from net.http_request_queue) - (select n from pg_temp.queued),
        0,
        'without the function''s address and secret, messages are only written'
    )
end;

select vault.create_secret('http://push.test/functions/v1/push', 'push_url')
from pg_temp.hosted where not yes;
select vault.create_secret('s3cret', 'push_secret')
from pg_temp.hosted where not yes;
select public.push('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Novedad', 'Hola')
from pg_temp.hosted where not yes;

select case when (select yes from pg_temp.hosted)
    then skip('the hosted project has the function''s address in the Vault', 2)
    else collect_tap(
        is(
            (select row(q.url, q.headers ->> 'Authorization',
                        convert_from(q.body, 'utf8')::jsonb ->> 'body')::text
             from net.http_request_queue q where q.url like 'http://push.test/%'),
            '(http://push.test/functions/v1/push,"Bearer s3cret",Hola)',
            'with them, each message is handed to the function with its secret'
        ),
        is(
            pg_temp.pushed('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
            'Novedad: Hola',
            'the message stays written as well'
        )
    )
end;

select * from finish();

rollback;
