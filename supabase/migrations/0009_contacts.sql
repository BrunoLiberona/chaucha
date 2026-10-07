-- RF8 · The people of the user's circle, and the splits of the recurrences
-- shared with them (RF7).

create table public.contacts (
    id              uuid primary key,
    -- The owner; MODEL.md's original `ownerId` (decision 45).
    user_id         uuid not null references public.users (id) on delete cascade,
    -- An account of the App the person is linked to; null until connections
    -- arrive with RF12, and again if that account goes away.
    linked_user_id  uuid references public.users (id) on delete set null,
    name            text not null check (length(btrim(name)) > 0 and length(name) <= 60),
    status          text not null check (status in ('NONE', 'PENDING', 'ACCEPTED', 'REJECTED')),
    debt_permission text not null
        check (debt_permission in ('NONE', 'MANUAL_REVIEW', 'AUTOMATIC')),
    created_at      timestamptz not null,
    updated_at      timestamptz not null,
    deleted_at      timestamptz,

    -- Target of the splits' composite key.
    unique (id, user_id),

    -- An account of the App is in someone's circle at most once.
    constraint contacts_owner_linked_key unique (user_id, linked_user_id)
);

-- RF12 incremental pull: fetch whatever changed since the last sync.
create index contacts_user_id_updated_at_idx on public.contacts (user_id, updated_at);

create table public.recurring_splits (
    id                       uuid primary key,
    -- The recurrence's owner, repeated for the composite keys (decision 48).
    user_id                  uuid not null,
    recurring_transaction_id uuid not null,
    contact_id               uuid not null,
    mode                     text not null check (mode in ('FIXED', 'PERCENT')),
    -- A fixed amount in the recurrence's currency, or a percentage of each
    -- occurrence.
    value                    numeric not null check (value > 0),
    created_at               timestamptz not null,
    updated_at               timestamptz not null,
    deleted_at               timestamptz,

    constraint recurring_splits_percent_check check (mode <> 'PERCENT' or value <= 100),

    -- A person has at most one part of a recurrence; the id is derived from
    -- both, so two devices write the same row.
    constraint recurring_splits_person_key unique (recurring_transaction_id, contact_id),

    -- The splits go with their recurrence when it is removed for good.
    constraint recurring_splits_recurring_fkey
        foreign key (recurring_transaction_id, user_id)
        references public.recurring_transactions (id, user_id)
        on delete cascade,

    -- And with their person when the person is purged (decision 46).
    constraint recurring_splits_contact_fkey
        foreign key (contact_id, user_id)
        references public.contacts (id, user_id)
        on delete cascade
);

-- Finding a person's splits, and the cascade when they are purged.
create index recurring_splits_contact_id_idx on public.recurring_splits (contact_id);

create index recurring_splits_user_id_updated_at_idx
    on public.recurring_splits (user_id, updated_at);

-- The rest cuts across rows and is checked by the client: splits only on an
-- expense recurrence, and percentages adding up to at most 100.

alter table public.contacts enable row level security;
alter table public.recurring_splits enable row level security;

-- Only the owner, for now. What a linked person may see of a shared debt
-- arrives with RF12.
create policy contacts_select_own on public.contacts
    for select using (user_id = (select public.current_user_id()));

create policy contacts_insert_own on public.contacts
    for insert with check (user_id = (select public.current_user_id()));

create policy contacts_update_own on public.contacts
    for update using (user_id = (select public.current_user_id()))
    with check (user_id = (select public.current_user_id()));

-- Ordinary deletion is a tombstone via `deleted_at`; this is purging.
create policy contacts_delete_own on public.contacts
    for delete using (user_id = (select public.current_user_id()));

create policy recurring_splits_select_own on public.recurring_splits
    for select using (user_id = (select public.current_user_id()));

create policy recurring_splits_insert_own on public.recurring_splits
    for insert with check (user_id = (select public.current_user_id()));

create policy recurring_splits_update_own on public.recurring_splits
    for update using (user_id = (select public.current_user_id()))
    with check (user_id = (select public.current_user_id()));

create policy recurring_splits_delete_own on public.recurring_splits
    for delete using (user_id = (select public.current_user_id()));

-- Table privileges declared here rather than inherited (decision 19).
revoke all on table public.contacts from anon, authenticated;
grant select, insert, update, delete on table public.contacts to authenticated;

revoke all on table public.recurring_splits from anon, authenticated;
grant select, insert, update, delete on table public.recurring_splits to authenticated;
