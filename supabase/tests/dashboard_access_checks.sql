-- Rerunnable access checks (spec section 8, test 2). Two parts, split at the LOCAL ONLY line below.
--
-- Part 1 (above the line) is safe anywhere, including the live project through execute_sql: it only adds and removes
-- rows with fixture names (emails ending @example.test, PINs 000000 and 000001, run IDs test-access-*) and never
-- removes the last admin. It needs at least one other admin already in team (live: the owner; local: the seed admin,
-- see below), so deleting its own fixture admin is always allowed.
-- Part 2 (below the line) removes real admins on purpose: LOCAL throwaway Postgres only. It refuses to run if team
-- holds any email that does not end in @example.test.
--
-- Local order: createdb; local_supabase_stub.sql; 0001 to 0006; then
--   insert into public.team (email, role) values ('seed-admin@example.test', 'admin');
-- then this file (and the other two check files). Any failed check raises an error. No Blinkit requests.

-- Run the statement as a role with the given email in the JWT claims; returns the number of rows it touched
-- as text, 'denied' for a privilege or row level security refusal, or the error message.
create or replace function pg_temp.try_as(who_role text, who_email text, stmt text) returns text language plpgsql as $$
declare
  n bigint;
  res text;
begin
  perform set_config('request.jwt.claims', json_build_object('email', who_email)::text, true);
  execute format('set local role %I', who_role);
  begin
    execute stmt;
    get diagnostics n = row_count;
    res := n::text;
  exception when insufficient_privilege then
    res := 'denied';
  when others then
    res := sqlerrm;
  end;
  reset role;
  return res;
end $$;

-- The number in the first cell of a "select count(*)..." run as that role; denied counts as 0 (nothing readable).
create or replace function pg_temp.visible(who_role text, who_email text, q text) returns bigint language plpgsql as $$
declare
  n bigint;
begin
  perform set_config('request.jwt.claims', json_build_object('email', who_email)::text, true);
  execute format('set local role %I', who_role);
  begin
    execute q into n;
  exception when insufficient_privilege then
    n := 0;
  end;
  reset role;
  return n;
end $$;

do $$
begin
  assert exists (select 1 from public.team where role = 'admin' and email <> 'admin@example.test'),
    'Insert a first admin into team before running these checks (see the header).';
end $$;

delete from public.team where email in ('admin@example.test', 'viewer@example.test', 'newmember@example.test');
delete from public.runs where run_id like 'test-access-%';
delete from public.pins where pin in ('000000', '000001');
delete from public.keywords where keyword in ('tz access kw', 'tz access kw2');
delete from public.brand_aliases where alias_key in ('tz admin alias', 'tz viewer alias');

insert into public.team (email, role) values ('admin@example.test', 'admin'), ('viewer@example.test', 'viewer');
insert into public.pins (pin, search) values ('000000', false);
insert into public.keywords (keyword, category, active) values ('tz access kw', 'Tz C1', false);
insert into public.brand_aliases values ('tz viewer alias', 'Tz V');
insert into public.runs (run_id, status, top_n) values ('test-access-run', 'done', 10);
insert into public.results (run_id, observed_at, keyword, region, pin_code, category, slot, brand, size,
                            selling_price_rs, mrp_rs, sponsored, merchant_store_id, merchant_type)
values ('test-access-run', '2020-04-01T10:00:00+05:30', 'tz access kw', 'TzR1', '000000', 'Tz C1', 1, 'Tz Access',
        '50 ml', 100, 100, false, 'tzacc1', 'express');

-- Row level security is on for every table in public (a table added later without it fails here).
do $$
declare
  off text;
begin
  select string_agg(c.relname, ', ') into off
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity;
  assert off is null, 'row level security is off for: ' || off;
  assert (select count(*) >= 6 from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity), 'fewer than six tables have row level security';
end $$;

-- Grants: team and brand_aliases are closed to anon and public; the hook only to supabase_auth_admin;
-- push_run only to service_role.
do $$
declare
  t text;
begin
  foreach t in array array['public.team', 'public.brand_aliases'] loop
    assert not has_table_privilege('anon', t, 'select'), t || ': anon can select';
    assert not has_table_privilege('anon', t, 'insert'), t || ': anon can insert';
    assert has_table_privilege('authenticated', t, 'select'), t || ': authenticated cannot select';
    assert not exists (select 1 from pg_class c, aclexplode(c.relacl) a where c.oid = t::regclass and a.grantee = 0),
      t || ': granted to public';
  end loop;

  foreach t in array array['public.team', 'public.brand_aliases', 'public.runs', 'public.results', 'public.pins', 'public.keywords'] loop
    assert not has_table_privilege('authenticated', t, 'truncate'), t || ': authenticated can truncate';
    assert not has_table_privilege('anon', t, 'truncate'), t || ': anon can truncate';
  end loop;

  assert has_function_privilege('supabase_auth_admin', 'public.hook_before_user_created(jsonb)', 'execute'),
    'hook: supabase_auth_admin cannot execute';
  assert not has_function_privilege('anon', 'public.hook_before_user_created(jsonb)', 'execute'), 'hook: anon can execute';
  assert not has_function_privilege('authenticated', 'public.hook_before_user_created(jsonb)', 'execute'), 'hook: authenticated can execute';
  assert not has_function_privilege('service_role', 'public.hook_before_user_created(jsonb)', 'execute'), 'hook: service_role can execute';
  assert not exists (select 1 from pg_proc p, aclexplode(p.proacl) a
                     where p.oid = 'public.hook_before_user_created(jsonb)'::regprocedure and a.grantee = 0), 'hook: granted to public';

  assert has_function_privilege('service_role', 'public.push_run(jsonb, jsonb)', 'execute'), 'push_run: service_role cannot execute';
  assert not has_function_privilege('anon', 'public.push_run(jsonb, jsonb)', 'execute'), 'push_run: anon can execute';
  assert not has_function_privilege('authenticated', 'public.push_run(jsonb, jsonb)', 'execute'), 'push_run: authenticated can execute';
  assert not has_function_privilege('supabase_auth_admin', 'public.push_run(jsonb, jsonb)', 'execute'), 'push_run: auth admin can execute';

  assert not has_function_privilege('anon', 'public.is_member()', 'execute'), 'is_member: anon can execute';
  assert not has_function_privilege('anon', 'public.is_admin()', 'execute'), 'is_admin: anon can execute';
  assert has_function_privilege('authenticated', 'public.is_member()', 'execute'), 'is_member: authenticated cannot execute';
end $$;

-- Reads: a member sees everything; a non-member and anon see nothing, from every table, the view and the functions.
do $$
declare
  jan constant text := '''{"from": "2020-04-01", "to": "2020-04-30"}''';
  q text;
  who record;
begin
  -- A member (the viewer): the fixture rows are visible.
  assert pg_temp.visible('authenticated', 'viewer@example.test', 'select count(*) from public.runs where run_id = ''test-access-run''') = 1, 'member: runs';
  assert pg_temp.visible('authenticated', 'viewer@example.test', 'select count(*) from public.results where run_id = ''test-access-run''') = 1, 'member: results';
  assert pg_temp.visible('authenticated', 'viewer@example.test', 'select count(*) from public.pins where pin = ''000000''') = 1, 'member: pins';
  assert pg_temp.visible('authenticated', 'viewer@example.test', 'select count(*) from public.keywords where keyword = ''tz access kw''') = 1, 'member: keywords';
  assert pg_temp.visible('authenticated', 'viewer@example.test', 'select count(*) from public.team') = (select count(*) from public.team), 'member: team';
  assert pg_temp.visible('authenticated', 'viewer@example.test', 'select count(*) from public.brand_aliases') = (select count(*) from public.brand_aliases), 'member: brand_aliases';
  assert pg_temp.visible('authenticated', 'viewer@example.test', 'select count(*) from public.slots where run_id = ''test-access-run''') = 1, 'member: slots view';
  assert pg_temp.visible('authenticated', 'viewer@example.test', 'select slots from public.m_kpis(' || jan || ')') = 1, 'member: m_kpis';
  assert pg_temp.visible('authenticated', 'viewer@example.test', 'select count(*) from public.m_explore(' || jan || ', 1, 10)') = 1, 'member: m_explore';
  assert pg_temp.visible('authenticated', 'ADMIN@Example.test', 'select count(*) from public.runs where run_id = ''test-access-run''') = 1, 'member: email case does not matter';

  -- Not on the team (authenticated) and logged out (anon, no email): nothing.
  for who in select * from (values ('authenticated', 'stranger@example.test'), ('anon', null)) as w(r, e) loop
    foreach q in array array[
      'select count(*) from public.runs',
      'select count(*) from public.results',
      'select count(*) from public.pins',
      'select count(*) from public.keywords',
      'select count(*) from public.team',
      'select count(*) from public.brand_aliases',
      'select count(*) from public.slots',
      'select coalesce(sum(slots), 0) from public.m_kpis(' || jan || ')',
      'select count(*) from public.m_sos_by_brand(' || jan || ')',
      'select count(*) from public.m_explore(' || jan || ', 1, 10)',
      'select count(data_as_of) from public.m_data_as_of()'] loop
      assert pg_temp.visible(who.r, who.e, q) = 0, who.r || ' reads something: ' || q;
    end loop;
  end loop;

  -- Removing a person's team row cuts access at once.
  delete from public.team where email = 'viewer@example.test';
  assert pg_temp.visible('authenticated', 'viewer@example.test', 'select count(*) from public.runs') = 0, 'removed member still reads';
  insert into public.team (email, role) values ('viewer@example.test', 'viewer');
end $$;

-- Writes: a viewer's and a stranger's are refused, an admin's succeed; nobody writes runs or results.
do $$
begin
  assert pg_temp.try_as('authenticated', 'viewer@example.test', 'insert into public.pins (pin, search) values (''000001'', false)') = 'denied', 'viewer inserted a pin';
  assert pg_temp.try_as('authenticated', 'viewer@example.test', 'update public.pins set city = ''x'' where pin = ''000000''') = '0', 'viewer updated a pin';
  assert pg_temp.try_as('authenticated', 'viewer@example.test', 'delete from public.pins where pin = ''000000''') = '0', 'viewer deleted a pin';
  assert pg_temp.try_as('authenticated', 'viewer@example.test', 'insert into public.keywords (keyword) values (''tz access kw2'')') = 'denied', 'viewer inserted a keyword';
  assert pg_temp.try_as('authenticated', 'viewer@example.test', 'insert into public.brand_aliases values (''tz admin alias'', ''X'')') = 'denied', 'viewer inserted an alias';
  assert pg_temp.try_as('authenticated', 'viewer@example.test', 'insert into public.team (email, role) values (''newmember@example.test'', ''viewer'')') = 'denied', 'viewer inserted a team row';
  assert pg_temp.try_as('authenticated', 'viewer@example.test', 'update public.team set role = ''admin'' where email = ''viewer@example.test''') = '0', 'viewer promoted himself';
  assert pg_temp.try_as('authenticated', 'viewer@example.test', 'delete from public.team where email = ''admin@example.test''') = '0', 'viewer deleted a team row';
  assert pg_temp.try_as('authenticated', 'viewer@example.test', 'update public.keywords set active = true where keyword = ''tz access kw''') = '0', 'viewer updated a keyword';
  assert pg_temp.try_as('authenticated', 'viewer@example.test', 'delete from public.keywords where keyword = ''tz access kw''') = '0', 'viewer deleted a keyword';
  assert pg_temp.try_as('authenticated', 'viewer@example.test', 'update public.brand_aliases set brand = ''X''') = '0', 'viewer updated an alias';
  assert pg_temp.try_as('authenticated', 'viewer@example.test', 'delete from public.brand_aliases') = '0', 'viewer deleted an alias';
  assert exists (select 1 from public.team where email = 'admin@example.test')
    and (select not active from public.keywords where keyword = 'tz access kw')
    and exists (select 1 from public.brand_aliases where alias_key = 'tz viewer alias' and brand = 'Tz V'), 'a viewer write changed a row';
  assert pg_temp.try_as('authenticated', 'stranger@example.test', 'insert into public.pins (pin, search) values (''000001'', false)') = 'denied', 'stranger inserted a pin';
  assert pg_temp.try_as('anon', null, 'insert into public.pins (pin, search) values (''000001'', false)') = 'denied', 'anon inserted a pin';

  assert pg_temp.try_as('authenticated', 'admin@example.test', 'insert into public.pins (pin, search) values (''000001'', false)') = '1', 'admin could not insert a pin';
  assert pg_temp.try_as('authenticated', 'admin@example.test', 'update public.pins set city = ''x'' where pin = ''000001''') = '1', 'admin could not update a pin';
  assert pg_temp.try_as('authenticated', 'admin@example.test', 'delete from public.pins where pin = ''000001''') = '1', 'admin could not delete a pin';
  assert pg_temp.try_as('authenticated', 'admin@example.test', 'insert into public.keywords (keyword, category, active) values (''tz access kw2'', ''Tz C1'', false)') = '1', 'admin could not insert a keyword';
  assert pg_temp.try_as('authenticated', 'admin@example.test', 'update public.keywords set category_rank = 3 where category = ''Tz C1''') = '2', 'admin could not update a category';
  assert pg_temp.try_as('authenticated', 'admin@example.test', 'delete from public.keywords where keyword = ''tz access kw2''') = '1', 'admin could not delete a keyword';
  assert pg_temp.try_as('authenticated', 'admin@example.test', 'insert into public.brand_aliases values (''tz admin alias'', ''Tz X'')') = '1', 'admin could not insert an alias';
  assert pg_temp.try_as('authenticated', 'admin@example.test', 'delete from public.brand_aliases where alias_key = ''tz admin alias''') = '1', 'admin could not delete an alias';
  assert pg_temp.try_as('authenticated', 'admin@example.test', 'insert into public.team (email, role) values (''newmember@example.test'', ''viewer'')') = '1', 'admin could not add a team member';
  assert pg_temp.try_as('authenticated', 'admin@example.test', 'update public.team set role = ''admin'' where email = ''newmember@example.test''') = '1', 'admin could not change a role';
  assert pg_temp.try_as('authenticated', 'admin@example.test', 'delete from public.team where email = ''newmember@example.test''') = '1', 'admin could not remove a team member';

  -- Not even an admin writes runs or results.
  assert pg_temp.try_as('authenticated', 'admin@example.test', 'insert into public.runs (run_id) values (''test-access-x'')') = 'denied', 'admin inserted a run';
  assert pg_temp.try_as('authenticated', 'admin@example.test', 'update public.runs set status = ''error''') = '0', 'admin updated a run';
  assert pg_temp.try_as('authenticated', 'admin@example.test', 'delete from public.results') = '0', 'admin deleted results';
  assert (select status = 'done' from public.runs where run_id = 'test-access-run'), 'a run was changed';
  assert (select count(*) = 1 from public.results where run_id = 'test-access-run'), 'results were changed';
end $$;

-- push_run: the service role only.
do $$
begin
  assert pg_temp.try_as('service_role', null, 'select public.push_run(''{"run_id": "test-access-push", "status": "done", "duplicates_dropped": 0, "files_missing": false}''::jsonb, ''[]''::jsonb)') = '1', 'service_role could not push';
  assert exists (select 1 from public.runs where run_id = 'test-access-push'), 'the push left no run';
  assert pg_temp.try_as('authenticated', 'admin@example.test', 'select public.push_run(''{"run_id": "test-access-push2", "status": "done", "duplicates_dropped": 0, "files_missing": false}''::jsonb, ''[]''::jsonb)') = 'denied', 'authenticated pushed';
  assert pg_temp.try_as('anon', null, 'select public.push_run(''{"run_id": "test-access-push2", "status": "done", "duplicates_dropped": 0, "files_missing": false}''::jsonb, ''[]''::jsonb)') = 'denied', 'anon pushed';
  assert not exists (select 1 from public.runs where run_id = 'test-access-push2'), 'a refused push left a run';
end $$;

-- The sign-up hook.
do $$
declare
  refuse constant jsonb := '{"error": {"http_code": 403, "message": "This email is not on the team. Ask an admin to add you."}}';
begin
  assert public.hook_before_user_created('{"user": {"email": "admin@example.test"}}') = '{}'::jsonb, 'hook: team email refused';
  assert public.hook_before_user_created('{"user": {"email": "Viewer@Example.test"}}') = '{}'::jsonb, 'hook: email case matters';
  assert public.hook_before_user_created('{"user": {"email": "stranger@example.test"}}') = refuse, 'hook: stranger not refused with the 403 message';
  assert public.hook_before_user_created('{"user": {}}') = refuse, 'hook: no email not refused';
  assert public.hook_before_user_created('{}') = refuse, 'hook: no user not refused';
  assert pg_temp.try_as('supabase_auth_admin', null, 'select public.hook_before_user_created(''{"user": {"email": "x@example.test"}}''::jsonb)') = '1', 'hook: supabase_auth_admin cannot call it';
  assert pg_temp.try_as('authenticated', 'admin@example.test', 'select public.hook_before_user_created(''{}''::jsonb)') = 'denied', 'hook: authenticated can call it';
  assert pg_temp.try_as('anon', null, 'select public.hook_before_user_created(''{}''::jsonb)') = 'denied', 'hook: anon can call it';
  assert pg_temp.try_as('service_role', null, 'select public.hook_before_user_created(''{}''::jsonb)') = 'denied', 'hook: service_role can call it';
end $$;

delete from public.runs where run_id like 'test-access-%';
delete from public.pins where pin in ('000000', '000001');
delete from public.keywords where keyword in ('tz access kw', 'tz access kw2');
delete from public.brand_aliases where alias_key in ('tz admin alias', 'tz viewer alias');
delete from public.team where email in ('admin@example.test', 'viewer@example.test', 'newmember@example.test');
select 'access checks (part 1) passed' as result,
       (select count(*) from public.runs where run_id like 'test-access-%') as runs_left_behind,
       (select count(*) from public.team where email in ('admin@example.test', 'viewer@example.test', 'newmember@example.test')) as team_left_behind;

-- ===== LOCAL ONLY below: removes admins on purpose. Never run this part against the Supabase project. =====

do $$
begin
  assert not exists (select 1 from public.team where email not like '%@example.test'),
    'Refusing to run: team holds a real email. This part is for the local throwaway database only.';
  assert (select count(*) = 1 from public.team where role = 'admin' and email = 'seed-admin@example.test'),
    'Expected exactly one admin, seed-admin@example.test (see the header).';
end $$;

-- The last admin cannot be removed or demoted, by anyone, one row at a time or in bulk.
do $$
declare
  refuse constant text := 'The team must keep at least one admin.';
begin
  assert pg_temp.try_as('authenticated', 'seed-admin@example.test', 'delete from public.team where email = ''seed-admin@example.test''') = refuse, 'the last admin deleted himself';
  assert pg_temp.try_as('authenticated', 'seed-admin@example.test', 'update public.team set role = ''viewer'' where email = ''seed-admin@example.test''') = refuse, 'the last admin demoted himself';
  assert pg_temp.try_as('authenticated', 'seed-admin@example.test', 'delete from public.team') = refuse, 'bulk delete removed the last admin';
  assert pg_temp.try_as('postgres', null, 'delete from public.team') = refuse, 'the postgres role removed the last admin';
  assert (select count(*) = 1 from public.team where role = 'admin'), 'the last admin is gone';

  -- With a second admin, one can go; then the other is the last.
  assert pg_temp.try_as('authenticated', 'seed-admin@example.test', 'insert into public.team (email, role) values (''admin2@example.test'', ''admin''), (''viewer2@example.test'', ''viewer'')') = '2', 'could not add two members';
  assert pg_temp.try_as('authenticated', 'seed-admin@example.test', 'update public.team set role = ''viewer'' where email = ''admin2@example.test''') = '1', 'could not demote one of two admins';
  assert pg_temp.try_as('authenticated', 'seed-admin@example.test', 'delete from public.team where email = ''viewer2@example.test''') = '1', 'could not remove a viewer';
  assert pg_temp.try_as('authenticated', 'seed-admin@example.test', 'update public.team set role = ''admin'' where email = ''admin2@example.test''') = '1', 'could not promote';
  assert pg_temp.try_as('authenticated', 'admin2@example.test', 'delete from public.team where email = ''seed-admin@example.test''') = '1', 'could not remove one of two admins';
  assert pg_temp.try_as('authenticated', 'admin2@example.test', 'delete from public.team where email = ''admin2@example.test''') = refuse, 'the last admin deleted himself (second)';
  -- Put the seed admin back and drop the fixture admin.
  insert into public.team (email, role) values ('seed-admin@example.test', 'admin');
  delete from public.team where email = 'admin2@example.test';
  assert (select count(*) = 1 from public.team where role = 'admin' and email = 'seed-admin@example.test'), 'the seed admin is not back';
  -- An admin may remove or re-email their own row while another admin remains (RLS hides the team once they are gone).
  assert pg_temp.try_as('authenticated', 'seed-admin@example.test', 'insert into public.team (email, role) values (''a1@example.test'', ''admin'')') = '1', 'could not add a1';
  assert pg_temp.try_as('authenticated', 'a1@example.test', 'update public.team set email = ''a1b@example.test'' where email = ''a1@example.test''') = '1', 'admin could not change own email';
  assert pg_temp.try_as('authenticated', 'a1b@example.test', 'delete from public.team where email = ''a1b@example.test''') = '1', 'admin could not delete own row';
  -- Demoting the last admin, and a statement removing every admin, are refused.
  assert pg_temp.try_as('postgres', null, 'insert into public.team (email, role) values (''a2@example.test'', ''admin'')') = '1', 'could not add a2';
  assert pg_temp.try_as('authenticated', 'seed-admin@example.test', 'delete from public.team where role = ''admin''') = refuse, 'deleting every admin in one statement succeeded';
  assert pg_temp.try_as('authenticated', 'seed-admin@example.test', 'delete from public.team where email = ''seed-admin@example.test''') = '1', 'could not remove one of two admins (third)';
  assert pg_temp.try_as('authenticated', 'a2@example.test', 'update public.team set role = ''viewer'' where email = ''a2@example.test''') = refuse, 'the last admin demoted himself (third)';
  assert pg_temp.try_as('authenticated', 'a2@example.test', 'delete from public.team where email = ''a2@example.test''') = refuse, 'the last admin deleted himself (third)';
  insert into public.team (email, role) values ('seed-admin@example.test', 'admin');
  delete from public.team where email = 'a2@example.test';
end $$;

select 'access checks (part 2, local only) passed' as result, (select count(*) from public.team) as team_rows;
