-- RF4 · The order of a transaction's items (decision 33).
--
-- Item ids are random, so nothing else keeps the breakdown in the order it was
-- written. Rows written before this migration, if any, start at 0 and fall back
-- to their creation time.

alter table public.transaction_items
    add column position smallint not null default 0 check (position >= 0);
