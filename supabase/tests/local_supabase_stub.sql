-- LOCAL POSTGRES ONLY. Never run this against the Supabase project (it already has all of this).
-- Gives a throwaway Postgres what Supabase provides before the migrations run: the four roles, the auth schema with
-- auth.email(), schema usage, and the default privileges Supabase sets on the public schema (every new table and
-- function is open to anon, authenticated and service_role, which is why the migrations revoke explicitly).
-- Run it first, then 0001 to 0006, then insert one first admin (see the access checks).

do $$
declare
  r text;
begin
  foreach r in array array['anon', 'authenticated', 'service_role', 'supabase_auth_admin'] loop
    if not exists (select 1 from pg_roles where rolname = r) then
      execute format('create role %I nologin', r);
    end if;
  end loop;
end $$;

-- service_role skips row level security in Supabase (the sweep's push_run depends on that).
alter role service_role bypassrls;

create schema if not exists auth;

create or replace function auth.email() returns text
language sql stable
as $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'email' $$;

grant usage on schema public, auth to anon, authenticated, service_role, supabase_auth_admin;
grant execute on function auth.email() to anon, authenticated, service_role, supabase_auth_admin;

alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
