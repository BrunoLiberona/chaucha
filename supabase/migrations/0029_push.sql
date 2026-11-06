-- RF12b · Push notifications on Android (decision 152): what waits for the
-- user in `/avisos` from the people they are connected with also reaches their
-- phone. Nothing new is told: a notice, a debt or a monthly split to answer, a
-- payment to record and a recorded payment the other side deleted, exactly the
-- groups of `inboxFor` in src/lib/inbox.ts, each told once, when it starts
-- waiting.
--
-- The triggers write each message, already worded, to `push_messages`; a
-- trigger there hands it to the `push` Edge Function, which sends it through
-- Firebase Cloud Messaging to the user's devices. The function's address and
-- secret live in the Vault (`push_url`, `push_secret`): without them, as in
-- the local stack, messages are written and nothing is sent.

create extension if not exists pg_net;

-- The devices that receive a user's notifications, by their FCM token. A
-- phone that signs in with another account moves its token to that account.
create table public.push_tokens (
    token      text primary key,
    user_id    uuid not null references public.users (id) on delete cascade,
    updated_at timestamptz not null default now()
);

create index push_tokens_user_id_idx on public.push_tokens (user_id);

alter table public.push_tokens enable row level security;

create policy push_tokens_select_own on public.push_tokens
    for select using (user_id = (select public.current_user_id()));

revoke all on table public.push_tokens from anon, authenticated;
grant select on table public.push_tokens to authenticated;

-- Registers this device for the caller's notifications, taking the token
-- from whichever account had it before.
create function public.register_push_token(token text)
    returns void
    language plpgsql
    security definer
    set search_path = ''
as $$
declare
    me uuid := public.current_user_id();
begin
    if me is null then
        raise exception 'Sin sesión' using errcode = '42501';
    end if;
    insert into public.push_tokens (token, user_id, updated_at)
    values (register_push_token.token, me, now())
    on conflict on constraint push_tokens_pkey do update
    set user_id = excluded.user_id, updated_at = excluded.updated_at;
end;
$$;

-- Stops sending the caller's notifications to this device, on signing out.
create function public.unregister_push_token(token text)
    returns void
    language sql
    security definer
    set search_path = ''
as $$
    delete from public.push_tokens t
    where t.token = unregister_push_token.token
      and t.user_id = public.current_user_id();
$$;

revoke all on function public.register_push_token(text) from public, anon;
revoke all on function public.unregister_push_token(text) from public, anon;
grant execute on function public.register_push_token(text) to authenticated;
grant execute on function public.unregister_push_token(text) to authenticated;

-- What is sent, already worded. Nobody reads it through the API.
create table public.push_messages (
    id         bigint generated always as identity primary key,
    user_id    uuid not null references public.users (id) on delete cascade,
    title      text not null,
    body       text not null,
    created_at timestamptz not null default now()
);

create index push_messages_user_id_idx on public.push_messages (user_id);

alter table public.push_messages enable row level security;
revoke all on table public.push_messages from anon, authenticated;

-- An amount as the App shows it, `formatMoney` in es-CL: "$30.000",
-- "US$12,50", "EUR 3,00".
create function public.push_money(amount numeric, currency text)
    returns text
    language plpgsql
    immutable
    set search_path = ''
as $$
declare
    decimals int := case
        when currency in ('CLP', 'JPY', 'KRW', 'PYG') then 0
        when currency = 'CLF' then 4
        else 2
    end;
    digits text;
begin
    digits := to_char(
        round(amount, decimals),
        'FM999,999,999,999,990' || case when decimals > 0 then '.' || repeat('0', decimals) else '' end
    );
    digits := translate(digits, ',.', '.,');
    return case currency
        when 'CLP' then '$'
        when 'USD' then 'US$'
        else currency || ' '
    end || digits;
end;
$$;

-- Words a message for a user and hands it on. The Vault holds where to; when
-- it does not, the message is only written.
create function public.push(recipient uuid, title text, body text)
    returns void
    language plpgsql
    security definer
    set search_path = ''
as $$
begin
    insert into public.push_messages (user_id, title, body)
    values (recipient, push.title, push.body);
end;
$$;

create function public.send_push_message()
    returns trigger
    language plpgsql
    security definer
    set search_path = ''
as $$
declare
    url    text;
    secret text;
begin
    -- What was sent a month ago says nothing anymore.
    delete from public.push_messages m
    where m.created_at < now() - interval '30 days';

    select s.decrypted_secret into url from vault.decrypted_secrets s where s.name = 'push_url';
    select s.decrypted_secret into secret
    from vault.decrypted_secrets s where s.name = 'push_secret';
    if url is null or secret is null then
        return null;
    end if;

    perform net.http_post(
        url := url,
        body := jsonb_build_object('user_id', new.user_id, 'title', new.title, 'body', new.body),
        headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'Authorization', 'Bearer ' || secret
        )
    );
    return null;
end;
$$;

create trigger push_messages_send
    after insert on public.push_messages
    for each row execute function public.send_push_message();

-- The notices: a notification arrives, in the words of `/avisos`.
create function public.push_notification()
    returns trigger
    language plpgsql
    security definer
    set search_path = ''
as $$
declare
    who     text;
    debt    public.debts;
    subject text;
    owed    text;
    body    text;
begin
    if new.deleted_at is not null then
        return null;
    end if;

    select coalesce(c.name, new.name) into who
    from (select 1) one
    left join public.contacts c on c.id = new.contact_id and c.user_id = new.user_id;
    select d.* into debt from public.debts d where d.id = new.debt_id and d.user_id = new.user_id;
    subject := '«' || coalesce(new.subject, debt.name, 'una deuda') || '»';
    owed := case when debt.id is null then null else
        case when debt.direction = 'PAYABLE' then 'le debes ' else 'te debe ' end
        || public.push_money(debt.amount, debt.currency)
    end;

    body := case new.kind
        when 'CONNECTION_ACCEPTED' then who || ' aceptó tu invitación: ya están conectados.'
        when 'CONNECTION_REJECTED' then who || ' rechazó tu invitación.'
        when 'CONNECTION_BROKEN' then who
            || ' se desconectó de ti. Las deudas que tenían se quedan, cada uno con la suya.'
        when 'DEBT_RECEIVED' then case when owed is null
            then who || ' registró ' || subject || ' contigo.'
            else who || ' registró ' || subject || ': ' || owed || '. Ya cuenta en tu presupuesto.'
        end
        when 'DEBT_ACCEPTED' then who || ' aceptó ' || subject || '.'
        when 'DEBT_REJECTED' then who || ' rechazó ' || subject || '.'
        when 'DEBT_CHANGED' then case when owed is null
            then who || ' cambió ' || subject || '.'
            else who || ' cambió ' || subject || ': ahora ' || owed
                || coalesce(', vence el ' || to_char(debt.due_date, 'DD/MM/YYYY'), '') || '.'
        end
        when 'DEBT_CANCELLED' then who || ' anuló ' || subject || ': ya no cuenta en tu presupuesto.'
        when 'DEBT_SETTLED' then subject || ' quedó saldada con lo que registró ' || who || '.'
        when 'DEBT_DELETED' then who || ' eliminó ' || subject || '.'
    end;

    if body is not null then
        perform public.push(new.user_id, 'Novedad', body);
    end if;
    return null;
end;
$$;

create trigger notifications_push
    after insert on public.notifications
    for each row execute function public.push_notification();

-- A debt the other side shared that waits for the user's answer: when its
-- mirror arrives, or a change of its terms asks for it again.
create function public.push_debt_to_answer()
    returns trigger
    language plpgsql
    security definer
    set search_path = ''
as $$
declare
    who text;
begin
    if new.user_id = new.created_by_user_id
       or new.approval_status <> 'PENDING'
       or new.deleted_at is not null
       or new.status not in ('OPEN', 'PARTIALLY_PAID')
       or (tg_op = 'UPDATE' and old.approval_status = 'PENDING' and old.deleted_at is null) then
        return null;
    end if;

    select c.name into who from public.contacts c where c.id = new.contact_id;
    perform public.push(
        new.user_id,
        'Espera tu respuesta',
        coalesce(who, 'Alguien')
            || case when new.direction = 'PAYABLE' then ' dice que le debes ' else ' dice que te debe ' end
            || public.push_money(new.amount, new.currency) || ' por «' || new.name || '».'
    );
    return null;
end;
$$;

create trigger debts_push_to_answer
    after insert or update of approval_status, deleted_at, status on public.debts
    for each row execute function public.push_debt_to_answer();

-- Something another user splits with this one every month, to answer.
create function public.push_series_to_answer()
    returns trigger
    language plpgsql
    security definer
    set search_path = ''
as $$
declare
    who text;
begin
    if new.approval_status <> 'PENDING'
       or new.deleted_at is not null
       or (tg_op = 'UPDATE' and old.approval_status = 'PENDING' and old.deleted_at is null) then
        return null;
    end if;

    select c.name into who from public.contacts c where c.id = new.contact_id;
    perform public.push(
        new.user_id,
        'Espera tu respuesta',
        coalesce(who, 'Alguien') || ' reparte contigo «' || new.name || '» cada mes.'
    );
    return null;
end;
$$;

create trigger shared_series_push_to_answer
    after insert or update of approval_status, deleted_at on public.shared_series
    for each row execute function public.push_series_to_answer();

-- A payment of the other side to record, and one the user recorded that the
-- other side deleted.
create function public.push_payment_notice()
    returns trigger
    language plpgsql
    security definer
    set search_path = ''
as $$
declare
    debt  public.debts;
    who   text;
    money text;
begin
    if new.dismissed_at is not null then
        return null;
    end if;

    select d.* into debt from public.debts d where d.id = new.debt_id;
    select c.name into who from public.contacts c where c.id = debt.contact_id;
    who := coalesce(who, 'Alguien');
    money := public.push_money(new.amount, coalesce(debt.currency, 'CLP'));

    -- A payment arrived, or came back after being deleted.
    if new.deleted_at is null and new.transaction_id is null
       and (tg_op = 'INSERT' or old.deleted_at is not null) then
        perform public.push(
            new.user_id,
            'Pago por anotar',
            who || case when debt.direction = 'PAYABLE' then ' cobró ' else ' pagó ' end
                || money || coalesce(' de «' || debt.name || '»', '') || '.'
        );
    -- The other side deleted a payment the user had recorded.
    elsif tg_op = 'UPDATE' and new.deleted_at is not null and old.deleted_at is null
          and new.transaction_id is not null then
        perform public.push(
            new.user_id,
            'Pago eliminado',
            who || ' eliminó un pago de ' || money || coalesce(' de «' || debt.name || '»', '')
                || ' que anotaste: tu movimiento quedó sin pago detrás.'
        );
    end if;
    return null;
end;
$$;

create trigger debt_payment_notices_push
    after insert or update of deleted_at on public.debt_payment_notices
    for each row execute function public.push_payment_notice();

revoke all on function public.push_money(numeric, text) from public, anon, authenticated;
revoke all on function public.push(uuid, text, text) from public, anon, authenticated;
revoke all on function public.send_push_message() from public, anon, authenticated;
revoke all on function public.push_notification() from public, anon, authenticated;
revoke all on function public.push_debt_to_answer() from public, anon, authenticated;
revoke all on function public.push_series_to_answer() from public, anon, authenticated;
revoke all on function public.push_payment_notice() from public, anon, authenticated;
