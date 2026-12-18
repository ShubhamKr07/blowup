-- Part 2 of 4: market dashboard. Spec: docs/superpowers/specs/2026-12-18-market-dashboard-design.md, section 4.6.
-- Applied through the Supabase connector; kept here so the project can be rebuilt.

create table public.team (
  email text primary key check (email = lower(email)),
  role text not null check (role in ('admin', 'viewer')),
  added_at timestamptz not null default now()
);

-- Part 1 switched row level security on for its four tables; this file does it for its own new table
-- (brand_aliases was done in 0003). All privileges are revoked from anon and public; the policies below decide
-- what authenticated may do.
alter table public.team enable row level security;
revoke all on table public.team from anon, authenticated, public;
grant select, insert, update, delete on table public.team to authenticated;

-- Security definer, so the policies can ask about team without recursing into team's own row level security.
create function public.is_member()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.team where email = lower(auth.email()))
$$;

create function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.team where email = lower(auth.email()) and role = 'admin')
$$;

-- Supabase also grants execute on new functions to anon, authenticated and service_role by default.
revoke execute on function public.is_member(), public.is_admin() from public, anon;
grant execute on function public.is_member(), public.is_admin() to authenticated;

-- The functions are wrapped in (select ...) so Postgres evaluates them once per query, not once per row.
-- Read: members. The sweep writes runs and results through push_run (service role), so no write policy exists there.
create policy runs_select on public.runs for select to authenticated using ((select public.is_member()));
create policy results_select on public.results for select to authenticated using ((select public.is_member()));
create policy pins_select on public.pins for select to authenticated using ((select public.is_member()));
create policy keywords_select on public.keywords for select to authenticated using ((select public.is_member()));
create policy brand_aliases_select on public.brand_aliases for select to authenticated using ((select public.is_member()));
create policy brand_name_counts_select on public.brand_name_counts for select to authenticated using ((select public.is_member()));
create policy team_select on public.team for select to authenticated using ((select public.is_member()));

-- Write: admins, on the four tables the dashboard edits.
create policy pins_insert on public.pins for insert to authenticated with check ((select public.is_admin()));
create policy pins_update on public.pins for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy pins_delete on public.pins for delete to authenticated using ((select public.is_admin()));
create policy keywords_insert on public.keywords for insert to authenticated with check ((select public.is_admin()));
create policy keywords_update on public.keywords for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy keywords_delete on public.keywords for delete to authenticated using ((select public.is_admin()));
create policy brand_aliases_insert on public.brand_aliases for insert to authenticated with check ((select public.is_admin()));
create policy brand_aliases_update on public.brand_aliases for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy brand_aliases_delete on public.brand_aliases for delete to authenticated using ((select public.is_admin()));
create policy team_insert on public.team for insert to authenticated with check ((select public.is_admin()));
create policy team_update on public.team for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy team_delete on public.team for delete to authenticated using ((select public.is_admin()));

-- The team can never lock itself out: a change that leaves no admin is refused. Not locked on purpose (spec 4.6,
-- accepted limit): two admins demoting or removing each other at the same instant can both pass; the way back is
-- to add an admin from the Supabase dashboard.
create function public.team_keep_admin()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Before the row changes, so the caller is still a member and sees the team. Rows this statement already changed
  -- are visible here, so a bulk delete of every admin still stops at the last one.
  if old.role = 'admin' and (tg_op = 'DELETE' or new.role <> 'admin')
     and not exists (select 1 from public.team where role = 'admin' and email <> old.email) then
    raise exception 'The team must keep at least one admin.';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

create trigger team_keep_admin before update or delete on public.team
  for each row execute function public.team_keep_admin();

-- Defense in depth: Supabase grants new tables everything; nobody needs truncate, references or trigger through the API.
-- (team and brand_aliases are revoked at creation; service_role keeps its grants for push_run.)
revoke truncate, references, trigger on public.runs, public.results, public.pins, public.keywords from anon, authenticated;

-- Supabase Auth, Before User Created hook (Auth Hooks in the dashboard): allow a sign-up only for an email on the
-- team. Returns {} to allow, or an error object with http_code 403 and the message below to refuse.
create function public.hook_before_user_created(event jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.team where email = lower(event -> 'user' ->> 'email')) then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object('error', jsonb_build_object(
    'http_code', 403,
    'message', 'This email is not on the team. Ask an admin to add you.'));
end;
$$;

-- Only Supabase Auth may run it. service_role is revoked too: Supabase grants it execute on new functions by default.
grant usage on schema public to supabase_auth_admin;
grant execute on function public.hook_before_user_created(jsonb) to supabase_auth_admin;
revoke execute on function public.hook_before_user_created(jsonb) from authenticated, anon, public, service_role;
