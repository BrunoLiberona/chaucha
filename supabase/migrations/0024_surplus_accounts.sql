-- RF6 · Accounts the user marks by hand as surplus (decision 127): what they
-- closed the month before with shows apart in the month's summary. Which ones
-- is the user's call, not their type's; only a debit account can be one,
-- since a credit account closes owing. The figure is derived, never stored.

alter table public.accounts
    add column counts_in_surplus boolean not null default false,
    add constraint accounts_surplus_only_debit check (
        not counts_in_surplus or type not in ('CREDIT_CARD', 'CREDIT_LINE')
    );

-- A device still running the previous version uploads accounts without the
-- field, which `push_changes` reads as null and the column does not take: the
-- account keeps the mark it had, or has none, so an edit there never drops it.
-- A credit account has none. As in 0018, the stored row is looked up by id,
-- since the upsert's insert runs first.
create function public.keep_counts_in_surplus()
    returns trigger
    language plpgsql
    set search_path = ''
as $$
begin
    if new.type in ('CREDIT_CARD', 'CREDIT_LINE') then
        new.counts_in_surplus := false;
    elsif new.counts_in_surplus is null then
        select a.counts_in_surplus into new.counts_in_surplus
        from public.accounts a
        where a.id = new.id;
        new.counts_in_surplus := coalesce(new.counts_in_surplus, false);
    end if;
    return new;
end;
$$;

create trigger accounts_keep_counts_in_surplus
    before insert or update on public.accounts
    for each row execute function public.keep_counts_in_surplus();
