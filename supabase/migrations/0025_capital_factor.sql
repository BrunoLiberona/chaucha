-- RF13 · What a card's bank holds of its purchases in installments with
-- interest beyond the amortization this app estimates, as a fraction of it
-- (decision 136). Worked out with the initial balance when the gap is too
-- small to be a debt, so it fades with their capital; 0 otherwise, and
-- always on a debit account.

alter table public.accounts
    add column capital_factor double precision not null default 0;

-- A device still running the previous version uploads accounts without the
-- field, which `push_changes` reads as null and the column does not take: the
-- account keeps the factor it had, or none. As in 0024, the stored row is
-- looked up by id, since the upsert's insert runs first.
create function public.keep_capital_factor()
    returns trigger
    language plpgsql
    set search_path = ''
as $$
begin
    if new.capital_factor is null then
        select a.capital_factor into new.capital_factor
        from public.accounts a
        where a.id = new.id;
        new.capital_factor := coalesce(new.capital_factor, 0);
    end if;
    return new;
end;
$$;

create trigger accounts_keep_capital_factor
    before insert or update on public.accounts
    for each row execute function public.keep_capital_factor();
