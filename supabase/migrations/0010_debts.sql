-- RF9 · Debts with the people of the circle, and the transactions that pay
-- them.

-- Target of the composite key from a debt to the item it was adjudicated from.
alter table public.transaction_items
    add constraint transaction_items_id_user_id_key unique (id, user_id);

create table public.debts (
    id                 uuid primary key,
    user_id            uuid not null references public.users (id) on delete cascade,
    -- Who created it, the same on both mirror rows of a shared debt
    -- (decision 10). Until RF12 shares debts, always the owner.
    created_by_user_id uuid not null references public.users (id) on delete cascade,
    -- The person on the other side; null only once they were purged, which
    -- only settled debts allow (MODEL.md § Contact), or for a debt that
    -- arrived after the purge (decision 47).
    contact_id         uuid,
    -- Ties the two mirror rows of a shared debt (decision 5); null until RF12.
    shared_id          uuid,
    direction          text not null check (direction in ('RECEIVABLE', 'PAYABLE')),
    type_id            uuid not null,
    name               text not null check (length(btrim(name)) > 0 and length(name) <= 80),
    currency           text not null check (length(currency) = 3),
    amount             numeric not null check (amount > 0),
    -- Derived from the transactions that pay it, never a counter (decision 17):
    -- the trigger below recomputes it whatever the client sends.
    paid_amount        numeric not null default 0,
    exchange_rate      numeric not null check (exchange_rate > 0),
    -- Frozen at the rate of the debt, so a closed month keeps its figures.
    -- The client computes the same values for its replica, but never sends
    -- them.
    base_amount        numeric generated always as (amount * exchange_rate) stored,
    paid_base_amount   numeric generated always as (paid_amount * exchange_rate) stored,
    status             text not null
        check (status in ('OPEN', 'PARTIALLY_PAID', 'PAID', 'CANCELLED')),
    approval_status    text not null
        check (approval_status in ('AUTO', 'PENDING', 'ACCEPTED', 'REJECTED')),
    -- A debt without one weighs on no month (RF9).
    due_date           date,
    paid_at            timestamptz,
    -- The item it was adjudicated from (RF4, RF7), and the overpaid debt it
    -- reverses (decision 7).
    origin_id          uuid,
    origin_debt_id     uuid,
    created_at         timestamptz not null,
    updated_at         timestamptz not null,
    deleted_at         timestamptz,

    -- Target of the payments' and the inverse debts' composite keys.
    unique (id, user_id),

    -- Nobody creates debts on behalf of someone else until RF12 shares them.
    constraint debts_created_by_owner check (created_by_user_id = user_id),

    -- A person of the same circle. Purging them is refused while a debt is
    -- open (trigger below), and leaves the settled ones without them.
    constraint debts_contact_fkey
        foreign key (contact_id, user_id)
        references public.contacts (id, user_id)
        on delete set null (contact_id),

    -- Purging a type reassigns its debts to the wildcard of its kind first
    -- (decision 13), as with its items. Checked at commit, for the same
    -- reasons.
    constraint debts_type_fkey
        foreign key (type_id, user_id)
        references public.transaction_types (id, user_id)
        on delete no action
        deferrable initially deferred,

    -- An item of the same user. Items are tombstoned, so this cascade only
    -- runs when a whole user goes away.
    constraint debts_origin_fkey
        foreign key (origin_id, user_id)
        references public.transaction_items (id, user_id)
        on delete cascade
        deferrable initially deferred,

    constraint debts_origin_debt_fkey
        foreign key (origin_debt_id, user_id)
        references public.debts (id, user_id)
        on delete set null (origin_debt_id)
);

-- Finding a person's debts, to block or detach them when the person is purged.
create index debts_contact_id_idx on public.debts (contact_id);

-- Finding a type's debts, to reassign them when it is purged or nested.
create index debts_type_id_idx on public.debts (type_id);

-- Finding the debts adjudicated from an item, and the inverse of a debt.
create index debts_origin_id_idx on public.debts (origin_id);
create index debts_origin_debt_id_idx on public.debts (origin_debt_id);

create index debts_user_id_updated_at_idx on public.debts (user_id, updated_at);

-- A transaction that pays a debt points at it, of the same user. Checked at
-- commit, so a payment and its debt can be written in any order; removing a
-- debt for good leaves its payments as manual ones.
alter table public.transactions
    add constraint transactions_paid_debt_fkey
        foreign key (paid_debt_id, user_id)
        references public.debts (id, user_id)
        on delete set null (paid_debt_id)
        deferrable initially deferred;

-- Finding what pays a debt, which its paid amount is derived from.
create index transactions_paid_debt_id_idx on public.transactions (paid_debt_id);

-- What was paid of a debt is the sum of the live transactions that pay it,
-- leaving the account on a debt the user owes and entering it on one owed to
-- them (decision 17). Two payments made offline on two devices are two rows
-- that add up; a counter would lose one. The status follows, except a
-- cancellation, which is the user's call.
create function public.derive_debt_paid()
    returns trigger
    language plpgsql
    set search_path = ''
as $$
declare
    paid numeric;
begin
    select coalesce(sum(i.amount), 0) * (case when new.direction = 'PAYABLE' then -1 else 1 end)
    into paid
    from public.transactions t
    join public.transaction_items i on i.transaction_id = t.id
    where t.paid_debt_id = new.id
      and t.deleted_at is null
      and i.deleted_at is null;

    new.paid_amount := paid;
    if new.status <> 'CANCELLED' then
        new.status := case
            when paid >= new.amount then 'PAID'
            when paid > 0 then 'PARTIALLY_PAID'
            else 'OPEN'
        end;
    end if;
    return new;
end;
$$;

create trigger debts_derive_paid
    before insert or update on public.debts
    for each row execute function public.derive_debt_paid();

-- A payment, or an item of one, changed: the debts it paid and pays derive
-- their paid amount again, which fires the trigger above. A payment goes in
-- its debt's currency until RF11. Checked at commit, when the transaction and
-- its items were written together, in any order (RF12).
create function public.refresh_paid_debts()
    returns trigger
    language plpgsql
    set search_path = ''
as $$
declare
    debt_ids uuid[];
begin
    if tg_table_name = 'transactions' then
        debt_ids := array[
            case when tg_op <> 'INSERT' then old.paid_debt_id end,
            case when tg_op <> 'DELETE' then new.paid_debt_id end
        ];
    else
        select array_agg(t.paid_debt_id)
        into debt_ids
        from public.transactions t
        where t.id in (
            case when tg_op <> 'INSERT' then old.transaction_id end,
            case when tg_op <> 'DELETE' then new.transaction_id end
        );
    end if;

    if exists (
        select 1
        from public.debts d
        join public.transactions t on t.paid_debt_id = d.id and t.deleted_at is null
        join public.transaction_items i on i.transaction_id = t.id and i.deleted_at is null
        where d.id = any (debt_ids) and i.currency <> d.currency
    ) then
        raise exception 'a debt is paid in its own currency'
            using errcode = 'check_violation';
    end if;

    update public.debts set paid_amount = paid_amount where id = any (debt_ids);
    return null;
end;
$$;

create constraint trigger transactions_refresh_paid_debts
    after insert or update or delete on public.transactions
    deferrable initially deferred
    for each row execute function public.refresh_paid_debts();

create constraint trigger transaction_items_refresh_paid_debts
    after insert or update or delete on public.transaction_items
    deferrable initially deferred
    for each row execute function public.refresh_paid_debts();

-- A person with an open debt cannot be purged: a debt still owed with nobody
-- on the other side means nothing (MODEL.md § Contact). Deleting the whole
-- user, which takes the person and the debts along, is not a purge.
create function public.keep_contact_with_open_debts()
    returns trigger
    language plpgsql
    set search_path = ''
as $$
begin
    if exists (select 1 from public.users u where u.id = old.user_id)
       and exists (
           select 1 from public.debts d
           where d.contact_id = old.id
             and d.deleted_at is null
             and d.status in ('OPEN', 'PARTIALLY_PAID')
       ) then
        raise exception 'contact % has open debts', old.id
            using errcode = 'restrict_violation';
    end if;
    return old;
end;
$$;

create trigger contacts_keep_with_open_debts
    before delete on public.contacts
    for each row execute function public.keep_contact_with_open_debts();

-- The rest cuts across tables and is checked by the client: a debt on an
-- expense leaf, a rate of 1 in the user's base currency, a debt born from an
-- item owed to the user, in the item's currency and rate, and the parts of an
-- item adding up to at most the item.

alter table public.debts enable row level security;

-- Only the owner, for now. What a linked person may see of a shared debt
-- arrives with RF12.
create policy debts_select_own on public.debts
    for select using (user_id = (select public.current_user_id()));

create policy debts_insert_own on public.debts
    for insert with check (user_id = (select public.current_user_id()));

create policy debts_update_own on public.debts
    for update using (user_id = (select public.current_user_id()))
    with check (user_id = (select public.current_user_id()));

-- Ordinary deletion is a tombstone via `deleted_at`.
create policy debts_delete_own on public.debts
    for delete using (user_id = (select public.current_user_id()));

-- Table privileges declared here rather than inherited (decision 19).
revoke all on table public.debts from anon, authenticated;
grant select, insert, update, delete on table public.debts to authenticated;
