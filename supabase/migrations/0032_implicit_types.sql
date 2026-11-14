-- RF3 · A parent's hidden "Otros" (decision 165): the leaf that takes what is
-- recorded on the parent itself, so a category with subcategories can still
-- be picked, and whose budget is the parent's general one. The client creates
-- it and converts the visible "Otros" from before, so the server only keeps
-- the mark.

alter table public.transaction_types
    add column is_implicit boolean not null default false;

-- A device still running the previous version uploads types without the
-- field, which `push_changes` reads as null and the column does not take: the
-- type keeps the mark it had, or has none, so an edit there never drops it.
-- As in 0031, the stored row is looked up by id, since the upsert's insert
-- runs first.
create function public.keep_is_implicit()
    returns trigger
    language plpgsql
    set search_path = ''
as $$
begin
    if new.is_implicit is null then
        select t.is_implicit into new.is_implicit
        from public.transaction_types t
        where t.id = new.id;
        new.is_implicit := coalesce(new.is_implicit, false);
    end if;
    return new;
end;
$$;

create trigger transaction_types_keep_is_implicit
    before insert or update on public.transaction_types
    for each row execute function public.keep_is_implicit();
