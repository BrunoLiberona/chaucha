-- RF5 · Transfers between two of the user's accounts.

create table public.transfers (
    id              uuid primary key,
    user_id         uuid not null references public.users (id) on delete cascade,
    -- Null only once the account was purged (decision 23): the transfer
    -- survives with that leg orphaned.
    from_account_id uuid,
    to_account_id   uuid,
    "timestamp"     timestamptz not null,
    -- How much of the destination's currency one unit of the origin's bought;
    -- null when both accounts share a currency.
    exchange_rate   numeric check (exchange_rate > 0),
    created_at      timestamptz not null,
    updated_at      timestamptz not null,
    deleted_at      timestamptz,

    -- Target of the legs' composite key.
    unique (id, user_id),

    constraint transfers_distinct_accounts check (from_account_id <> to_account_id),

    -- Composite so that both accounts are of the same user: a foreign key
    -- check bypasses RLS. Purging an account leaves only its side null.
    constraint transfers_from_account_fkey
        foreign key (from_account_id, user_id)
        references public.accounts (id, user_id)
        on delete set null (from_account_id),

    constraint transfers_to_account_fkey
        foreign key (to_account_id, user_id)
        references public.accounts (id, user_id)
        on delete set null (to_account_id)
);

-- Finding an account's transfers, to detach them when it is purged.
create index transfers_from_account_id_idx on public.transfers (from_account_id);
create index transfers_to_account_id_idx on public.transfers (to_account_id);

-- RF12 incremental pull: fetch whatever changed since the last sync.
create index transfers_user_id_updated_at_idx on public.transfers (user_id, updated_at);

-- The legs point at their transfer, of the same user. Checked at commit, so a
-- transfer and its legs are written together in whatever order; removing a
-- transfer for good takes its legs with it.
alter table public.transactions
    add constraint transactions_transfer_fkey
        foreign key (transfer_id, user_id)
        references public.transfers (id, user_id)
        on delete cascade
        deferrable initially deferred;

-- Finding a transfer's legs, and the cascade when it is removed.
create index transactions_transfer_id_idx on public.transactions (transfer_id);

-- A transfer is created with exactly two live legs, one on each of its
-- accounts (MODEL.md § Transfer). Only on creation: purging an account leaves
-- a leg without one afterwards. Checked at commit, like the breakdown.
create function public.check_transfer_legs()
    returns trigger
    language plpgsql
    set search_path = ''
as $$
declare
    legs      bigint;
    from_legs bigint;
    to_legs   bigint;
begin
    select count(*),
           count(*) filter (where t.account_id is not distinct from new.from_account_id),
           count(*) filter (where t.account_id is not distinct from new.to_account_id)
    into legs, from_legs, to_legs
    from public.transactions t
    where t.transfer_id = new.id and t.deleted_at is null;

    if legs <> 2 or from_legs = 0 or to_legs = 0 then
        raise exception 'transfer % needs one leg on each of its accounts', new.id
            using errcode = 'check_violation';
    end if;

    return null;
end;
$$;

create constraint trigger transfers_legs_check
    after insert on public.transfers
    deferrable initially deferred
    for each row execute function public.check_transfer_legs();

-- The rest cuts across tables and is checked by the client: the legs' single
-- items in a category of kind Transfer, with opposite signs, and in each
-- account's currency.

alter table public.transfers enable row level security;

create policy transfers_select_own on public.transfers
    for select using (user_id = (select public.current_user_id()));

create policy transfers_insert_own on public.transfers
    for insert with check (user_id = (select public.current_user_id()));

create policy transfers_update_own on public.transfers
    for update using (user_id = (select public.current_user_id()))
    with check (user_id = (select public.current_user_id()));

-- Ordinary deletion is a tombstone via `deleted_at`; this is for clearing them.
create policy transfers_delete_own on public.transfers
    for delete using (user_id = (select public.current_user_id()));

-- Table privileges declared here rather than inherited (decision 19).
revoke all on table public.transfers from anon, authenticated;
grant select, insert, update, delete on table public.transfers to authenticated;
