-- RF6 · What the user paid with money already saved, not with the month's
-- (decision 163): it stays out of the month's budget, the parts adjudicated
-- from it included, and still moves its account's balance. The figures are
-- derived on the client, so the server only keeps the mark.

alter table public.transactions
    add column from_savings boolean not null default false;

-- A device still running the previous version uploads transactions without
-- the field, which `push_changes` reads as null and the column does not take:
-- the transaction keeps the mark it had, or has none, so an edit there never
-- drops it. As in 0024, the stored row is looked up by id, since the upsert's
-- insert runs first.
create function public.keep_from_savings()
    returns trigger
    language plpgsql
    set search_path = ''
as $$
begin
    if new.from_savings is null then
        select t.from_savings into new.from_savings
        from public.transactions t
        where t.id = new.id;
        new.from_savings := coalesce(new.from_savings, false);
    end if;
    return new;
end;
$$;

create trigger transactions_keep_from_savings
    before insert or update on public.transactions
    for each row execute function public.keep_from_savings();
