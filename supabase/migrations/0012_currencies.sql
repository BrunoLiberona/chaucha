-- RF11 · Transactions in a currency other than their account's, and an
-- account's currency fixed once something is recorded in it.

-- How many units of the account's currency one unit of the items' currency is
-- worth, when they differ (decision 55). Null when they are the same, which is
-- every transaction before RF11.
alter table public.transactions
    add column account_rate numeric check (account_rate > 0);

-- A transaction on an account converts to the account's currency exactly when
-- its items are in another one, and on an account in the user's base currency
-- that conversion is the items' own rate, so the balance and the budget cannot
-- disagree. It cuts across the transaction, its items, its account and its
-- user, so like the breakdown it is checked when the transaction commits. A
-- transaction left without account by a purge keeps whatever it had, and one
-- whose items mix currencies is left to the breakdown check.
create function public.check_transaction_account_rate()
    returns trigger
    language plpgsql
    set search_path = ''
as $$
declare
    target           uuid;
    rate             numeric;
    account_currency text;
    base_currency    text;
    item_currency    text;
    currencies       bigint;
begin
    if tg_table_name = 'transactions' then
        target := new.id;
    elsif tg_op = 'DELETE' then
        target := old.transaction_id;
    else
        target := new.transaction_id;
    end if;

    select t.account_rate, a.currency, u.base_currency
    into rate, account_currency, base_currency
    from public.transactions t
    join public.accounts a on a.id = t.account_id
    join public.users u on u.id = t.user_id
    where t.id = target and t.deleted_at is null;

    -- Deleted, removed, or without account: nothing to convert to.
    if not found then
        return null;
    end if;

    select min(i.currency), count(distinct i.currency)
    into item_currency, currencies
    from public.transaction_items i
    where i.transaction_id = target and i.deleted_at is null;

    if currencies <> 1 then
        return null;
    end if;

    if item_currency = account_currency and rate is not null then
        raise exception 'transaction % is in its account''s currency and converts nothing', target
            using errcode = 'check_violation';
    end if;
    if item_currency <> account_currency and rate is null then
        raise exception 'transaction % needs what reached its account in %', target, account_currency
            using errcode = 'check_violation';
    end if;
    if item_currency <> account_currency
        and account_currency = base_currency
        and exists (
            select 1 from public.transaction_items i
            where i.transaction_id = target and i.deleted_at is null and i.exchange_rate <> rate
        )
    then
        raise exception 'transaction % converts to the base currency at two rates', target
            using errcode = 'check_violation';
    end if;

    return null;
end;
$$;

create constraint trigger transactions_account_conversion_check
    after insert or update on public.transactions
    deferrable initially deferred
    for each row execute function public.check_transaction_account_rate();

create constraint trigger transaction_items_account_conversion_check
    after insert or update or delete on public.transaction_items
    deferrable initially deferred
    for each row execute function public.check_transaction_account_rate();

-- An account's currency is fixed once its transactions, recurrences or the
-- savings it receives hold amounts in it (decision 54): changing it would turn
-- them into amounts of another currency. Deleted ones do not fix it.
create function public.check_account_currency()
    returns trigger
    language plpgsql
    set search_path = ''
as $$
begin
    if new.currency is not distinct from old.currency then
        return new;
    end if;

    if exists (
        select 1 from public.transactions t
        where t.account_id = old.id and t.deleted_at is null
    ) or exists (
        select 1 from public.recurring_transactions r
        where r.account_id = old.id and r.deleted_at is null
    ) or exists (
        select 1 from public.saving_schedules s
        where s.account_id = old.id and s.deleted_at is null
    ) then
        raise exception 'account % already has amounts in %', old.id, old.currency
            using errcode = 'check_violation';
    end if;

    return new;
end;
$$;

create trigger accounts_currency_check
    before update of currency on public.accounts
    for each row execute function public.check_account_currency();
