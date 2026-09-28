-- RF2 · Bank accounts.

-- Owner of the rows a signed-in session may touch (decision 20).
--
-- `user_id` points at `public.users.id`, the id the user got in local mode, and
-- not at `auth.uid()`: decision 18 keeps that local id through sign-up so that
-- nothing created offline needs its `user_id` rewritten. Policies therefore
-- compare against this function instead of `auth.uid()` directly.
--
-- Security invoker on purpose: the lookup runs under the caller's own RLS on
-- `users`, which already only shows their row, so it needs no privileges beyond
-- the caller's. Policies call it as `(select public.current_user_id())`, which
-- Postgres evaluates once per statement instead of once per row.
create function public.current_user_id()
returns uuid
language sql
stable
security invoker
set search_path = ''
as $$
    select id from public.users where uid = auth.uid()
$$;

revoke all on function public.current_user_id() from public, anon;
grant execute on function public.current_user_id() to authenticated;

create table public.accounts (
    id                    uuid primary key,
    user_id               uuid not null references public.users (id) on delete cascade,
    name                  text not null check (length(btrim(name)) > 0),
    institution           text not null check (length(btrim(institution)) > 0),
    type                  text not null
        check (type in ('CHECKING', 'SIGHT', 'SAVINGS', 'CREDIT_CARD', 'CREDIT_LINE')),
    currency              text not null check (length(currency) = 3),
    -- Every type has one (decision 21): on credit accounts it is minus the debt
    -- the account started with.
    initial_balance       numeric not null default 0,
    credit_limit          numeric check (credit_limit > 0),
    statement_closing_day smallint check (statement_closing_day between 1 and 31),
    payment_due_day       smallint check (payment_due_day between 1 and 31),
    payment_account_id    uuid,
    created_at            timestamptz not null,
    updated_at            timestamptz not null,
    deleted_at            timestamptz,

    -- Target of the composite key below.
    unique (id, user_id),

    -- A limit is what makes an account a credit one.
    constraint accounts_credit_limit_by_type check (
        (type in ('CREDIT_CARD', 'CREDIT_LINE')) = (credit_limit is not null)
    ),

    -- Only cards have a statement to pay (decision 22).
    constraint accounts_statement_only_on_cards check (
        type = 'CREDIT_CARD'
        or (statement_closing_day is null and payment_due_day is null
            and payment_account_id is null)
    ),

    constraint accounts_not_paid_by_itself check (payment_account_id <> id),

    -- Composite so that a card can only be paid from an account of the same
    -- user: a foreign key check bypasses RLS, and a plain one would let anyone
    -- point at another user's account id. Purging the paying account nulls only
    -- the reference, never `user_id` (MODEL.md § Borrado lógico y purgado).
    constraint accounts_payment_account_fkey
        foreign key (payment_account_id, user_id)
        references public.accounts (id, user_id)
        on delete set null (payment_account_id)
);

-- Whether the paying account is a debit one is checked by the client: it cuts
-- across rows, and a trigger for it would also have to fire when the paying
-- account changes type.

-- Purging looks up the cards that pay from the account being removed.
create index accounts_payment_account_id_idx on public.accounts (payment_account_id);

-- RF12 incremental pull: fetch whatever changed since the last sync.
create index accounts_user_id_updated_at_idx on public.accounts (user_id, updated_at);

alter table public.accounts enable row level security;

create policy accounts_select_own on public.accounts
    for select using (user_id = (select public.current_user_id()));

create policy accounts_insert_own on public.accounts
    for insert with check (user_id = (select public.current_user_id()));

create policy accounts_update_own on public.accounts
    for update using (user_id = (select public.current_user_id()))
    with check (user_id = (select public.current_user_id()));

-- Physical deletion is purging; ordinary deletion is logical via `deleted_at`.
create policy accounts_delete_own on public.accounts
    for delete using (user_id = (select public.current_user_id()));

-- Table privileges declared here rather than inherited (decision 19).
revoke all on table public.accounts from anon, authenticated;
grant select, insert, update, delete on table public.accounts to authenticated;
