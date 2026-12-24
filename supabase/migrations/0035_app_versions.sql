-- The oldest version of the Android app that still works (decision 172). The
-- phone only updates when its user installs a new APK, so a change it cannot
-- live with raises this number, and the app asks to update before going on.
-- It is raised by hand, once the APK that satisfies it is published:
--
--     update public.app_versions set minimum_build = 360 where platform = 'android';
create table public.app_versions (
    platform      text primary key check (platform = 'android'),
    minimum_build integer not null default 1 check (minimum_build > 0)
);

insert into public.app_versions (platform) values ('android');

-- Anyone reads it, since the app is also used without an account, and no
-- client writes it.
alter table public.app_versions enable row level security;

create policy app_versions_select on public.app_versions
    for select to anon, authenticated using (true);

revoke all on public.app_versions from public, anon, authenticated;
grant select on public.app_versions to anon, authenticated;
