-- RF12 · The record of what was purged, so every device can purge it too.
--
-- A purge removes rows for good, and a removed row is never pulled: a device
-- that only reads what changed would keep it forever. Each purge of an
-- account, a type or a person leaves a row here instead, kept forever, since
-- nobody knows how long a device may stay offline (decision 63). For a type
-- it also says which wildcard received its references (decision 13), so what
-- arrives late can follow them.

create table public.purges (
    id             uuid primary key default gen_random_uuid(),
    user_id        uuid not null references public.users (id) on delete cascade,
    table_name     text not null check (table_name in ('accounts', 'transaction_types', 'contacts')),
    row_id         uuid not null,
    -- The wildcard a purged type's references went to; null for the rest.
    replacement_id uuid,
    purged_at      timestamptz not null default clock_timestamp(),
    -- Written once, so the insert's own time is when it reached the server.
    synced_at      timestamptz not null default clock_timestamp()
);

create index purges_user_id_synced_at_idx on public.purges (user_id, synced_at);

-- Records a purge as it happens. Deleting a whole user, which takes all their
-- rows along, is not a purge: the user is already gone by the time their
-- accounts are, and there is nobody left to tell.
create function public.record_purge()
    returns trigger
    language plpgsql
    security definer
    set search_path = ''
as $$
declare
    wildcard uuid;
begin
    if not exists (select 1 from public.users u where u.id = old.user_id) then
        return old;
    end if;

    if tg_table_name = 'transaction_types' then
        select t.id into wildcard
        from public.transaction_types t
        where t.user_id = old.user_id and t.kind = old.kind and t.is_system;
    end if;

    insert into public.purges (user_id, table_name, row_id, replacement_id)
    values (old.user_id, tg_table_name, old.id, wildcard);
    return old;
end;
$$;

revoke all on function public.record_purge() from public, anon, authenticated;

create trigger accounts_record_purge
    after delete on public.accounts
    for each row execute function public.record_purge();

create trigger transaction_types_record_purge
    after delete on public.transaction_types
    for each row execute function public.record_purge();

create trigger contacts_record_purge
    after delete on public.contacts
    for each row execute function public.record_purge();

alter table public.purges enable row level security;

create policy purges_select_own on public.purges
    for select using (user_id = (select public.current_user_id()));

-- Only read: the trigger writes it, as its owner, and nothing edits it.
revoke all on table public.purges from anon, authenticated;
grant select on table public.purges to authenticated;
