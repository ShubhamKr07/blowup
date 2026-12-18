-- Part 2 of 4: market dashboard. Spec: docs/superpowers/specs/2026-12-18-market-dashboard-design.md, section 4.1 (top N and cycle).
-- Applied through the Supabase connector; kept here so the project can be rebuilt.

-- The top N each run used (the runs already pushed used 10) and the keyword rotation cycle each run belongs to
-- (the runs already pushed are cycle 0).
alter table public.runs add column top_n int;
alter table public.runs add column cycle int;
update public.runs set top_n = 10, cycle = 0;

-- push_run as in 0001, except that the on-conflict update list gains top_n = excluded.top_n and cycle = excluded.cycle
-- (the insert already takes every run field).
create or replace function public.push_run(run jsonb, rows jsonb)
returns int
language plpgsql
set search_path = ''
as $$
declare
  n int;
begin
  -- Every row must belong to this run (a missing run_id counts as different): checked before any write.
  if exists (select 1 from jsonb_array_elements(push_run.rows) r
             where r ->> 'run_id' is distinct from push_run.run ->> 'run_id') then
    raise exception 'push_run: every row must belong to run %', push_run.run ->> 'run_id';
  end if;
  insert into public.runs
  select * from jsonb_populate_record(null::public.runs, push_run.run || jsonb_build_object('pushed_at', now()))
  on conflict (run_id) do update set
    started_at = excluded.started_at,
    ended_at = excluded.ended_at,
    keywords = excluded.keywords,
    pins = excluded.pins,
    rows = excluded.rows,
    status = excluded.status,
    blinkit_requests = excluded.blinkit_requests,
    nominatim_requests = excluded.nominatim_requests,
    errors = excluded.errors,
    left_out = excluded.left_out,
    error = excluded.error,
    duplicates_dropped = excluded.duplicates_dropped,
    files_missing = excluded.files_missing,
    top_n = excluded.top_n,
    cycle = excluded.cycle,
    pushed_at = excluded.pushed_at;  -- now(), in the same transaction as the rows below
  delete from public.results where run_id = push_run.run ->> 'run_id';
  insert into public.results
  select * from jsonb_populate_recordset(null::public.results, push_run.rows);
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Same grants as 0001 (create or replace keeps them; stated again so this file stands alone).
revoke execute on function public.push_run(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.push_run(jsonb, jsonb) to service_role;
