-- RF3 · Transaction types and their budgets.

create table public.transaction_types (
    id         uuid primary key,
    user_id    uuid not null references public.users (id) on delete cascade,
    parent_id  uuid,
    name       text not null check (length(btrim(name)) > 0),
    -- An emoji, stored as is.
    icon       text not null check (length(icon) > 0),
    color      text not null check (color ~ '^#[0-9a-f]{6}$'),
    kind       text not null check (kind in ('EXPENSE', 'INCOME', 'TRANSFER')),
    is_system  boolean not null default false,
    created_at timestamptz not null,
    updated_at timestamptz not null,
    deleted_at timestamptz,

    -- Target of the composite key below.
    unique (id, user_id),

    constraint transaction_types_not_own_parent check (parent_id <> id),

    -- The wildcards are where purging reassigns to (decision 13), so they stay
    -- active roots: deleted, they would leave purging without a destination;
    -- nested, the items reassigned to them would hang from a parent.
    constraint transaction_types_system_is_active_root check (
        not is_system or (parent_id is null and deleted_at is null)
    ),

    -- Composite so that a type can only hang from another type of the same
    -- user: a foreign key check bypasses RLS. Purging a parent promotes its
    -- children to roots, which is what nulling the reference does.
    constraint transaction_types_parent_fkey
        foreign key (parent_id, user_id)
        references public.transaction_types (id, user_id)
        on delete set null (parent_id)
);

-- One wildcard per kind and user: purging looks it up by kind.
create unique index transaction_types_one_system_per_kind_idx
    on public.transaction_types (user_id, kind) where is_system;

-- The rest of the tree rules cut across rows and are checked by the client:
-- one level deep, a child with its parent's kind, no children under a wildcard,
-- and budgets only on expense leaves. A trigger for them would also have to
-- fire when the parent changes, and would make the order of a sync matter.

-- Finding a type's children, to promote them when it is deleted or purged.
create index transaction_types_parent_id_idx on public.transaction_types (parent_id);

-- RF12 incremental pull: fetch whatever changed since the last sync.
create index transaction_types_user_id_updated_at_idx
    on public.transaction_types (user_id, updated_at);

-- The constant budget of a type, in force from `valid_from` (decision 11).
create table public.budget_rules (
    id         uuid primary key,
    type_id    uuid not null references public.transaction_types (id) on delete cascade,
    -- A calendar month as `YYYY-MM`, the same text the client stores.
    valid_from text not null check (valid_from ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
    amount     numeric not null check (amount >= 0),
    created_at timestamptz not null,
    updated_at timestamptz not null,
    deleted_at timestamptz,

    unique (type_id, valid_from)
);

-- The budget of one specific month, which beats the rule in force.
create table public.budgets (
    id         uuid primary key,
    type_id    uuid not null references public.transaction_types (id) on delete cascade,
    year       smallint not null check (year between 2000 and 9999),
    month      smallint not null check (month between 1 and 12),
    amount     numeric not null check (amount >= 0),
    created_at timestamptz not null,
    updated_at timestamptz not null,
    deleted_at timestamptz,

    unique (type_id, year, month)
);

-- The unique constraints above already index `type_id` first, which is what
-- listing a type's budgets and the cascade on purge look up. The sync pull
-- goes through the type, since budgets carry no `user_id` of their own.
create index budget_rules_updated_at_idx on public.budget_rules (updated_at);
create index budgets_updated_at_idx on public.budgets (updated_at);

alter table public.transaction_types enable row level security;
alter table public.budget_rules enable row level security;
alter table public.budgets enable row level security;

create policy transaction_types_select_own on public.transaction_types
    for select using (user_id = (select public.current_user_id()));

create policy transaction_types_insert_own on public.transaction_types
    for insert with check (user_id = (select public.current_user_id()));

create policy transaction_types_update_own on public.transaction_types
    for update using (user_id = (select public.current_user_id()))
    with check (user_id = (select public.current_user_id()));

-- Physical deletion is purging; ordinary deletion is logical via `deleted_at`.
create policy transaction_types_delete_own on public.transaction_types
    for delete using (user_id = (select public.current_user_id()));

-- Budgets have no `user_id` (MODEL.md § Budget): they belong to whoever owns
-- their type. The subquery runs under the caller's RLS on `transaction_types`,
-- so another user's type is simply not found, even though the foreign key
-- check alone would accept its id.
create policy budget_rules_own on public.budget_rules
    for all
    using (exists (
        select 1 from public.transaction_types t
        where t.id = type_id and t.user_id = (select public.current_user_id())
    ))
    with check (exists (
        select 1 from public.transaction_types t
        where t.id = type_id and t.user_id = (select public.current_user_id())
    ));

create policy budgets_own on public.budgets
    for all
    using (exists (
        select 1 from public.transaction_types t
        where t.id = type_id and t.user_id = (select public.current_user_id())
    ))
    with check (exists (
        select 1 from public.transaction_types t
        where t.id = type_id and t.user_id = (select public.current_user_id())
    ));

-- Table privileges declared here rather than inherited (decision 19).
revoke all on table public.transaction_types, public.budget_rules, public.budgets
    from anon, authenticated;
grant select, insert, update, delete
    on table public.transaction_types, public.budget_rules, public.budgets
    to authenticated;
