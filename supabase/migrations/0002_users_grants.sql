-- RF1 · Table privileges on `public.users`.
--
-- RLS only filters rows a role is already allowed to touch; the table grants
-- underneath are a separate layer, and they differ by environment. The local
-- stack grants everything to `anon` and `authenticated`, while hosted projects
-- may grant neither SELECT nor any write, which leaves signed-in users unable to
-- upload their row. Declaring them here makes every environment identical.

-- Start from nothing: TRUNCATE in particular bypasses RLS altogether.
revoke all on table public.users from anon, authenticated;

-- Exactly what the policies in 0001 filter. The anon key is public, ships in the
-- client bundle and has no business with this table.
grant select, insert, update, delete on table public.users to authenticated;
