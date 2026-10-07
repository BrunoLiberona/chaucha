-- RF7 · Recurring transactions and their occurrences.

create table public.recurring_transactions (
    id                uuid primary key,
    user_id           uuid not null references public.users (id) on delete cascade,
    -- Null only once the account was purged, which also pauses it (see the
    -- trigger below).
    account_id        uuid,
    type_id           uuid not null,
    name              text not null check (length(btrim(name)) > 0),
    currency          text not null check (length(currency) = 3),
    -- Positive: the category's kind signs it when an occurrence is paid.
    amount            numeric not null check (amount > 0),
    recurrence        text not null check (recurrence in ('DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY')),
    start_date        date not null,
    end_date          date,
    total_repetitions integer check (total_repetitions > 0),
    -- Projects a foreign currency while no rate was entered for it (decision 44).
    reference_rate    numeric check (reference_rate > 0),
    status            text not null check (status in ('ACTIVE', 'PAUSED', 'FINISHED')),
    created_at        timestamptz not null,
    updated_at        timestamptz not null,
    deleted_at        timestamptz,

    -- Target of the occurrences' composite key.
    unique (id, user_id),

    -- It ends on a date or after a number of repetitions, never both.
    constraint recurring_transactions_one_end check (num_nonnulls(end_date, total_repetitions) <= 1),
    constraint recurring_transactions_end_after_start check (end_date >= start_date),

    -- Composite so that the account is of the same user: a foreign key check
    -- bypasses RLS. Purging the account leaves the recurrence without one.
    constraint recurring_transactions_account_fkey
        foreign key (account_id, user_id)
        references public.accounts (id, user_id)
        on delete set null (account_id),

    -- Purging a type reassigns its recurrences to the wildcard first, as its
    -- items (decision 13). Checked at commit, like theirs.
    constraint recurring_transactions_type_fkey
        foreign key (type_id, user_id)
        references public.transaction_types (id, user_id)
        on delete no action
        deferrable initially deferred
);

-- Finding an account's and a type's recurrences, to purge them.
create index recurring_transactions_account_id_idx on public.recurring_transactions (account_id);
create index recurring_transactions_type_id_idx on public.recurring_transactions (type_id);

-- RF12 incremental pull: fetch whatever changed since the last sync.
create index recurring_transactions_user_id_updated_at_idx
    on public.recurring_transactions (user_id, updated_at);

-- A recurrence left without its account is paused until it gets another one
-- (MODEL.md § Account), also when a purge is what left it so.
create function public.pause_recurring_without_account()
    returns trigger
    language plpgsql
    set search_path = ''
as $$
begin
    if new.account_id is null and old.account_id is not null then
        new.status := 'PAUSED';
    end if;
    return new;
end;
$$;

create trigger recurring_transactions_pause_without_account
    before update of account_id on public.recurring_transactions
    for each row execute function public.pause_recurring_without_account();

create table public.scheduled_occurrences (
    id                       uuid primary key,
    -- The recurrence's owner, repeated for the composite keys (decision 40).
    user_id                  uuid not null,
    recurring_transaction_id uuid not null,
    -- Its place in the calendar, which never changes; `date` is when it is
    -- due, which the user may move (decision 39).
    scheduled_date           date not null,
    date                     date not null,
    amount                   numeric not null check (amount > 0),
    -- A projection, re-resolved while pending (decision 16).
    exchange_rate            numeric not null check (exchange_rate > 0),
    -- The client computes the same value for its replica, but never sends it.
    base_amount              numeric generated always as (amount * exchange_rate) stored,
    status                   text not null check (status in ('PENDING', 'PAID', 'SKIPPED')),
    edited                   boolean not null default false,
    created_at               timestamptz not null,
    updated_at               timestamptz not null,
    deleted_at               timestamptz,

    -- Target of the transactions' composite key.
    unique (id, user_id),

    -- Generation is idempotent: two devices materializing the same date write
    -- the same row (decision 9). RF12 treats the clash as expected.
    constraint scheduled_occurrences_slot_key unique (recurring_transaction_id, scheduled_date),

    -- The occurrences go with their recurrence when it is removed for good.
    constraint scheduled_occurrences_recurring_fkey
        foreign key (recurring_transaction_id, user_id)
        references public.recurring_transactions (id, user_id)
        on delete cascade
);

create index scheduled_occurrences_user_id_updated_at_idx
    on public.scheduled_occurrences (user_id, updated_at);

-- What paid an occurrence points at it, of the same user. Checked at commit,
-- so the payment and the occurrence's new status are written together in any
-- order; removing an occurrence for good leaves its payment as a manual one.
alter table public.transactions
    add constraint transactions_scheduled_occurrence_fkey
        foreign key (scheduled_occurrence_id, user_id)
        references public.scheduled_occurrences (id, user_id)
        on delete set null (scheduled_occurrence_id)
        deferrable initially deferred;

-- Finding what paid an occurrence.
create index transactions_scheduled_occurrence_id_idx
    on public.transactions (scheduled_occurrence_id);

-- The rest cuts across tables and is checked by the client: a recurrence on
-- an expense or income leaf in its account's currency, and an occurrence paid
-- by at most one live transaction.

alter table public.recurring_transactions enable row level security;
alter table public.scheduled_occurrences enable row level security;

create policy recurring_transactions_select_own on public.recurring_transactions
    for select using (user_id = (select public.current_user_id()));

create policy recurring_transactions_insert_own on public.recurring_transactions
    for insert with check (user_id = (select public.current_user_id()));

create policy recurring_transactions_update_own on public.recurring_transactions
    for update using (user_id = (select public.current_user_id()))
    with check (user_id = (select public.current_user_id()));

-- Ordinary deletion is a tombstone via `deleted_at`; this is for clearing them.
create policy recurring_transactions_delete_own on public.recurring_transactions
    for delete using (user_id = (select public.current_user_id()));

create policy scheduled_occurrences_select_own on public.scheduled_occurrences
    for select using (user_id = (select public.current_user_id()));

create policy scheduled_occurrences_insert_own on public.scheduled_occurrences
    for insert with check (user_id = (select public.current_user_id()));

create policy scheduled_occurrences_update_own on public.scheduled_occurrences
    for update using (user_id = (select public.current_user_id()))
    with check (user_id = (select public.current_user_id()));

create policy scheduled_occurrences_delete_own on public.scheduled_occurrences
    for delete using (user_id = (select public.current_user_id()));

-- Table privileges declared here rather than inherited (decision 19).
revoke all on table public.recurring_transactions from anon, authenticated;
grant select, insert, update, delete on table public.recurring_transactions to authenticated;

revoke all on table public.scheduled_occurrences from anon, authenticated;
grant select, insert, update, delete on table public.scheduled_occurrences to authenticated;
