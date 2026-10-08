-- RF10 · Savings, their occurrences, and the transfers that execute them.

create table public.saving_schedules (
    id                uuid primary key,
    user_id           uuid not null references public.users (id) on delete cascade,
    -- Where the money goes and where it comes from. Null only once the
    -- account was purged, which also pauses the saving (trigger below).
    account_id        uuid,
    source_account_id uuid,
    name              text not null check (length(btrim(name)) > 0 and length(name) <= 80),
    -- The destination account's.
    currency          text not null check (length(currency) = 3),
    recurrence        text not null check (recurrence in ('DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY')),
    start_date        date not null,
    end_date          date,
    total_repetitions integer check (total_repetitions > 0),
    status            text not null check (status in ('ACTIVE', 'PAUSED', 'FINISHED')),
    amount_mode       text not null
        check (amount_mode in ('FIXED', 'REMAINING_BUDGET', 'REMAINING_INCOME')),
    amount            numeric check (amount > 0),
    min_amount        numeric check (min_amount > 0),
    max_amount        numeric check (max_amount > 0),
    -- Projects a fixed foreign amount while no rate was entered (decision 44).
    reference_rate    numeric check (reference_rate > 0),
    created_at        timestamptz not null,
    updated_at        timestamptz not null,
    deleted_at        timestamptz,

    -- Target of the occurrences' composite key.
    unique (id, user_id),

    -- It ends on a date or after a number of repetitions, never both, as a
    -- recurrence does.
    constraint saving_schedules_one_end check (num_nonnulls(end_date, total_repetitions) <= 1),
    constraint saving_schedules_end_after_start check (end_date >= start_date),

    -- A fixed amount, or a computed one within optional bounds.
    constraint saving_schedules_amount_mode check (
        (amount_mode = 'FIXED' and amount is not null and min_amount is null
            and max_amount is null)
        or (amount_mode <> 'FIXED' and amount is null)
    ),
    constraint saving_schedules_bounds check (min_amount <= max_amount),

    -- Money moves between two different accounts.
    constraint saving_schedules_distinct_accounts check (account_id <> source_account_id),

    -- Composite so that each account is of the same user: a foreign key check
    -- bypasses RLS. Purging an account leaves the saving without it.
    constraint saving_schedules_account_fkey
        foreign key (account_id, user_id)
        references public.accounts (id, user_id)
        on delete set null (account_id),
    constraint saving_schedules_source_account_fkey
        foreign key (source_account_id, user_id)
        references public.accounts (id, user_id)
        on delete set null (source_account_id)
);

-- Finding an account's savings, to pause them when it is deleted or purged.
create index saving_schedules_account_id_idx on public.saving_schedules (account_id);
create index saving_schedules_source_account_id_idx
    on public.saving_schedules (source_account_id);

create index saving_schedules_user_id_updated_at_idx
    on public.saving_schedules (user_id, updated_at);

-- The rest cuts across tables and is checked by the client: the computed
-- modes only in the base currency, and the currency being the destination's.

-- A saving left without either account is paused until it gets another one
-- (MODEL.md § Account), also when a purge is what left it so.
create function public.pause_saving_without_account()
    returns trigger
    language plpgsql
    set search_path = ''
as $$
begin
    if (new.account_id is null and old.account_id is not null)
       or (new.source_account_id is null and old.source_account_id is not null) then
        new.status := 'PAUSED';
    end if;
    return new;
end;
$$;

create trigger saving_schedules_pause_without_account
    before update of account_id, source_account_id on public.saving_schedules
    for each row execute function public.pause_saving_without_account();

-- An occurrence belongs to a recurrence or to a saving, exactly one of the two.
alter table public.scheduled_occurrences
    alter column recurring_transaction_id drop not null,
    add column saving_schedule_id uuid,
    add constraint scheduled_occurrences_one_parent
        check (num_nonnulls(recurring_transaction_id, saving_schedule_id) = 1),
    -- Generation is idempotent for savings too (decision 9).
    add constraint scheduled_occurrences_saving_slot_key
        unique (saving_schedule_id, scheduled_date),
    -- The occurrences go with their saving when it is removed for good.
    add constraint scheduled_occurrences_saving_fkey
        foreign key (saving_schedule_id, user_id)
        references public.saving_schedules (id, user_id)
        on delete cascade;

-- A computed saving's occurrence carries 0 until it is executed: the month's
-- figures resolve it. Everything else is for more than zero.
alter table public.scheduled_occurrences
    drop constraint scheduled_occurrences_amount_check,
    add constraint scheduled_occurrences_amount_check check (
        amount > 0 or (saving_schedule_id is not null and status <> 'PAID' and amount = 0)
    );

-- Finding a saving's occurrences, and the cascade when it is removed.
create index scheduled_occurrences_saving_schedule_id_idx
    on public.scheduled_occurrences (saving_schedule_id);

-- The transfer that executed an occurrence of a saving points at it, of the
-- same user (decision 51). Checked at commit, so the transfer and the
-- occurrence's new status are written together in any order; removing the
-- occurrence for good leaves the transfer as a plain one.
alter table public.transfers
    add column scheduled_occurrence_id uuid,
    add constraint transfers_scheduled_occurrence_fkey
        foreign key (scheduled_occurrence_id, user_id)
        references public.scheduled_occurrences (id, user_id)
        on delete set null (scheduled_occurrence_id)
        deferrable initially deferred;

create index transfers_scheduled_occurrence_id_idx on public.transfers (scheduled_occurrence_id);

alter table public.saving_schedules enable row level security;

create policy saving_schedules_select_own on public.saving_schedules
    for select using (user_id = (select public.current_user_id()));

create policy saving_schedules_insert_own on public.saving_schedules
    for insert with check (user_id = (select public.current_user_id()));

create policy saving_schedules_update_own on public.saving_schedules
    for update using (user_id = (select public.current_user_id()))
    with check (user_id = (select public.current_user_id()));

-- Ordinary deletion is a tombstone via `deleted_at`.
create policy saving_schedules_delete_own on public.saving_schedules
    for delete using (user_id = (select public.current_user_id()));

-- Table privileges declared here rather than inherited (decision 19).
revoke all on table public.saving_schedules from anon, authenticated;
grant select, insert, update, delete on table public.saving_schedules to authenticated;
