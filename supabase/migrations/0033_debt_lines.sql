-- RF9 · What a debt is made of (decision 166): lines with a name and a
-- positive amount in the debt's currency, whose sum is the amount. It is the
-- user's own detail, kept on their row; the server never copies it to a
-- mirror, whose columns it lists one by one.

alter table public.debts
    add column lines jsonb not null default '[]'::jsonb,
    add constraint debts_lines_array check (jsonb_typeof(lines) = 'array');

-- A device still running the previous version uploads debts without the
-- field, which `push_changes` reads as null and the column does not take: the
-- debt keeps the detail it had, or has none, so an edit there never drops it.
-- As in 0031, the stored row is looked up by id, since the upsert's insert
-- runs first.
create function public.keep_debt_lines()
    returns trigger
    language plpgsql
    set search_path = ''
as $$
begin
    if new.lines is null then
        select d.lines into new.lines
        from public.debts d
        where d.id = new.id;
        new.lines := coalesce(new.lines, '[]'::jsonb);
    end if;
    return new;
end;
$$;

create trigger debts_keep_lines
    before insert or update on public.debts
    for each row execute function public.keep_debt_lines();
