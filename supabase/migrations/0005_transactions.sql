-- RF4 · Transactions and their breakdown into items.

create table public.transactions (
    id                      uuid primary key,
    user_id                 uuid not null references public.users (id) on delete cascade,
    -- Null only once the account was purged (decision 23).
    account_id              uuid,
    name                    text not null check (length(btrim(name)) > 0),
    "timestamp"             timestamptz not null,
    -- The statement and the three origins point at tables that arrive with the
    -- card statements, RF5, RF7 and RF9; each adds its foreign key then.
    statement_id            uuid,
    paid_debt_id            uuid,
    scheduled_occurrence_id uuid,
    transfer_id             uuid,
    created_at              timestamptz not null,
    updated_at              timestamptz not null,
    deleted_at              timestamptz,

    -- Target of the items' composite key.
    unique (id, user_id),

    -- A transaction has at most one origin (RF4); none means manual.
    constraint transactions_one_origin check (
        num_nonnulls(paid_debt_id, scheduled_occurrence_id, transfer_id) <= 1
    ),

    -- Composite so that a transaction can only be on an account of the same
    -- user: a foreign key check bypasses RLS. Purging the account leaves the
    -- transaction without one, still counting in its month (MODEL.md § Account).
    constraint transactions_account_fkey
        foreign key (account_id, user_id)
        references public.accounts (id, user_id)
        on delete set null (account_id)
);

-- Finding an account's transactions, to detach them when it is purged.
create index transactions_account_id_idx on public.transactions (account_id);

-- RF12 incremental pull: fetch whatever changed since the last sync.
create index transactions_user_id_updated_at_idx
    on public.transactions (user_id, updated_at);

create table public.transaction_items (
    id             uuid primary key,
    -- The transaction's owner, repeated so the keys below can require the
    -- transaction and the type to be of the same user (decision 32).
    user_id        uuid not null,
    transaction_id uuid not null,
    type_id        uuid not null,
    name           text not null check (length(btrim(name)) > 0),
    currency       text not null check (length(currency) = 3),
    quantity       integer not null check (quantity > 0),
    -- Signed from the account's side: negative leaves it (decision 30).
    amount         numeric not null check (amount <> 0),
    exchange_rate  numeric not null check (exchange_rate > 0),
    -- Frozen at the rate entered, so a closed month keeps its figures. The
    -- client computes the same value for its replica, but never sends it.
    base_amount    numeric generated always as (amount * exchange_rate) stored,
    created_at     timestamptz not null,
    updated_at     timestamptz not null,
    deleted_at     timestamptz,

    -- The items go with their transaction.
    constraint transaction_items_transaction_fkey
        foreign key (transaction_id, user_id)
        references public.transactions (id, user_id)
        on delete cascade,

    -- Purging a type reassigns its items to the wildcard of its kind first
    -- (decision 13). Nulling them would drop them from every budget, so a
    -- purge that skipped that step fails instead. Checked at commit: deleting a
    -- whole user reaches the types before the cascade reaches the items, and a
    -- purge may reassign and delete in either order.
    constraint transaction_items_type_fkey
        foreign key (type_id, user_id)
        references public.transaction_types (id, user_id)
        on delete no action
        deferrable initially deferred
);

-- Reading a transaction's breakdown, and the cascade when it is deleted.
create index transaction_items_transaction_id_idx
    on public.transaction_items (transaction_id);

-- Finding a type's items, to reassign them when it is purged or nested.
create index transaction_items_type_id_idx on public.transaction_items (type_id);

create index transaction_items_user_id_updated_at_idx
    on public.transaction_items (user_id, updated_at);

-- A live transaction has at least one live item (decision 2), and all of them
-- in the same currency (RF4). Both cut across rows, so they are checked when
-- the transaction commits rather than per statement: the transaction and its
-- items are written together, in whatever order, as one unit (RF12).
create function public.check_transaction_breakdown()
    returns trigger
    language plpgsql
    set search_path = ''
as $$
declare
    target     uuid;
    live_items bigint;
    currencies bigint;
begin
    if tg_table_name = 'transactions' then
        target := new.id;
    elsif tg_op = 'DELETE' then
        target := old.transaction_id;
    else
        target := new.transaction_id;
    end if;

    -- A deleted or removed transaction has no breakdown left to check.
    if not exists (
        select 1 from public.transactions t where t.id = target and t.deleted_at is null
    ) then
        return null;
    end if;

    select count(*), count(distinct i.currency)
    into live_items, currencies
    from public.transaction_items i
    where i.transaction_id = target and i.deleted_at is null;

    if live_items = 0 then
        raise exception 'transaction % has no items', target
            using errcode = 'check_violation';
    end if;
    if currencies > 1 then
        raise exception 'transaction % mixes currencies', target
            using errcode = 'check_violation';
    end if;

    return null;
end;
$$;

create constraint trigger transactions_breakdown_check
    after insert or update on public.transactions
    deferrable initially deferred
    for each row execute function public.check_transaction_breakdown();

create constraint trigger transaction_items_breakdown_check
    after insert or update or delete on public.transaction_items
    deferrable initially deferred
    for each row execute function public.check_transaction_breakdown();

-- The rest cuts across tables and is checked by the client: items on leaves
-- only, a rate of 1 in the user's base currency, and the item's currency being
-- the account's until RF11.

alter table public.transactions enable row level security;
alter table public.transaction_items enable row level security;

create policy transactions_select_own on public.transactions
    for select using (user_id = (select public.current_user_id()));

create policy transactions_insert_own on public.transactions
    for insert with check (user_id = (select public.current_user_id()));

create policy transactions_update_own on public.transactions
    for update using (user_id = (select public.current_user_id()))
    with check (user_id = (select public.current_user_id()));

-- Ordinary deletion is a tombstone via `deleted_at`; this is for clearing them.
create policy transactions_delete_own on public.transactions
    for delete using (user_id = (select public.current_user_id()));

create policy transaction_items_select_own on public.transaction_items
    for select using (user_id = (select public.current_user_id()));

create policy transaction_items_insert_own on public.transaction_items
    for insert with check (user_id = (select public.current_user_id()));

create policy transaction_items_update_own on public.transaction_items
    for update using (user_id = (select public.current_user_id()))
    with check (user_id = (select public.current_user_id()));

create policy transaction_items_delete_own on public.transaction_items
    for delete using (user_id = (select public.current_user_id()));

-- Table privileges declared here rather than inherited (decision 19).
revoke all on table public.transactions, public.transaction_items from anon, authenticated;
grant select, insert, update, delete
    on table public.transactions, public.transaction_items
    to authenticated;
