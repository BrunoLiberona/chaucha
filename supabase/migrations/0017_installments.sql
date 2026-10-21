-- RF2 · A recurrence may be a purchase in installments on a credit card,
-- whose cuotas still to come the card's available credit holds (decision 92).
-- Being on a card and an expense crosses tables and is checked by the client;
-- here, that it ends, since an endless purchase would hold the card forever.

alter table public.recurring_transactions
    add column is_installment boolean not null default false,
    add constraint recurring_transactions_installment_ends check (
        not is_installment or end_date is not null or total_repetitions is not null
    );

-- A device still running the previous version uploads recurrences without
-- the field, which `push_changes` reads as null: it keeps what the row
-- already was, and a new one is no purchase in installments. The upload is an
-- upsert, whose insert runs first even when the row exists, so the stored
-- row is looked up by id rather than read from `old`.
create function public.keep_installment()
    returns trigger
    language plpgsql
    set search_path = ''
as $$
begin
    if new.is_installment is null then
        select r.is_installment into new.is_installment
        from public.recurring_transactions r
        where r.id = new.id;
        new.is_installment := coalesce(new.is_installment, false);
    end if;
    return new;
end;
$$;

create trigger recurring_transactions_keep_installment
    before insert or update on public.recurring_transactions
    for each row execute function public.keep_installment();
