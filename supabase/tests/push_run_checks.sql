-- Rerunnable checks for public.push_run (spec section 7, test 8). Run the whole file through the Supabase
-- connector's execute_sql right after the migration, and again any time. Any failed check raises an error, so the
-- script fails loudly. It uses the test-only run ID 'test-push_run-checks' (real run IDs are YYYY-MM-DD_HHMMSS)
-- and deletes it at the start (in case an earlier run was cut short) and at the end. No Blinkit requests.

delete from public.runs where run_id = 'test-push_run-checks';  -- its results go with it (on delete cascade)

do $$
declare
  test_id constant text := 'test-push_run-checks';
  test_run jsonb := jsonb_build_object(
    'run_id', 'test-push_run-checks', 'started_at', '2026-01-05T09:00:00+05:30',
    'ended_at', '2026-01-05T09:05:00+05:30', 'keywords', jsonb_build_array('test keyword'), 'pins', 1,
    'rows', 2, 'status', 'done', 'blinkit_requests', 1, 'nominatim_requests', 0, 'errors', 0,
    'left_out', '[]'::jsonb, 'error', '', 'duplicates_dropped', 0, 'files_missing', false);
  row1 jsonb := jsonb_build_object('run_id', 'test-push_run-checks', 'pin_code', '110017',
    'keyword', 'test keyword', 'slot', 1, 'brand', 'A', 'observed_at', '2026-01-05T09:01:00+05:30');
  row2 jsonb := row1 || '{"slot": 2, "brand": "B"}';
  old_time constant timestamptz := '2000-01-01T00:00:00Z';
  n int;
begin
  -- 1. A normal push stores the run and its rows and sets pushed_at.
  n := public.push_run(test_run, jsonb_build_array(row1, row2));
  assert n = 2, 'normal push: push_run did not return 2';
  assert (select count(*) from public.results where run_id = test_id) = 2, 'normal push: results is not 2 rows';
  assert (select pushed_at is not null and status = 'done' from public.runs where run_id = test_id),
    'normal push: run row or pushed_at missing';

  -- 2. A repeat push replaces the rows: same count, new values in.
  n := public.push_run(test_run, jsonb_build_array(row1 || '{"brand": "A2"}', row2));
  assert n = 2 and (select count(*) from public.results where run_id = test_id) = 2, 'repeat push: count changed';
  assert (select brand from public.results where run_id = test_id and slot = 1) = 'A2',
    'repeat push: new value not stored';

  -- 3. A duplicate primary key fails the whole call: run row, results and pushed_at unchanged.
  --    (pushed_at is set to an old time first: now() is fixed inside one transaction, so a leaked write would show.)
  update public.runs set pushed_at = old_time where run_id = test_id;
  begin
    perform public.push_run(test_run || '{"status": "partial"}', jsonb_build_array(row1, row1));
    raise exception 'duplicate key push was accepted';
  exception when unique_violation then
    null;
  end;
  assert (select status = 'done' and pushed_at = old_time from public.runs where run_id = test_id),
    'duplicate key push changed the run row or pushed_at';
  assert (select count(*) from public.results where run_id = test_id) = 2
    and (select brand from public.results where run_id = test_id and slot = 1) = 'A2',
    'duplicate key push changed the results';

  -- 4. A row for a different run, or with no run_id, is refused and changes nothing.
  begin
    perform public.push_run(test_run || '{"status": "partial"}', jsonb_build_array(row1, row2 || '{"run_id": "other-run"}'));
    raise exception 'row for another run was accepted';
  exception when raise_exception then
    if sqlerrm not like 'push_run: every row must belong to run%' then raise; end if;
  end;
  begin
    perform public.push_run(test_run || '{"status": "partial"}', jsonb_build_array(row1, row2 - 'run_id'));
    raise exception 'row with no run_id was accepted';
  exception when raise_exception then
    if sqlerrm not like 'push_run: every row must belong to run%' then raise; end if;
  end;
  assert (select status = 'done' and pushed_at = old_time from public.runs where run_id = test_id),
    'refused push changed the run row or pushed_at';
  assert (select count(*) from public.results where run_id = test_id) = 2, 'refused push changed the results';
  assert not exists (select 1 from public.runs where run_id = 'other-run'), 'refused push created another run';

  -- 5. files_missing and pushed_at are set by the same call; a later full push clears files_missing.
  update public.runs set pushed_at = null where run_id = test_id;
  n := public.push_run(test_run || '{"files_missing": true}', '[]'::jsonb);
  assert n = 0 and (select count(*) from public.results where run_id = test_id) = 0,
    'files_missing push: rows were left';
  assert (select files_missing and pushed_at is not null from public.runs where run_id = test_id),
    'files_missing push: files_missing or pushed_at not set';
  n := public.push_run(test_run, jsonb_build_array(row1, row2));
  assert n = 2 and (select not files_missing from public.runs where run_id = test_id),
    'full push: files_missing not cleared';

  -- 6. top_n is stored from the run record, and a re-push updates it.
  assert (select top_n is null from public.runs where run_id = test_id), 'top_n: a record without top_n gave a value';
  n := public.push_run(test_run || '{"top_n": 7}', jsonb_build_array(row1, row2));
  assert (select top_n = 7 from public.runs where run_id = test_id), 'top_n push: top_n not stored';
  n := public.push_run(test_run || '{"top_n": 5}', jsonb_build_array(row1, row2));
  assert (select top_n = 5 from public.runs where run_id = test_id), 'top_n re-push: top_n not updated';

  -- 7. cycle is stored from the run record, and a re-push updates it.
  n := public.push_run(test_run || '{"cycle": 3}', jsonb_build_array(row1, row2));
  assert (select cycle = 3 from public.runs where run_id = test_id), 'cycle push: cycle not stored';
  n := public.push_run(test_run || '{"cycle": 4}', jsonb_build_array(row1, row2));
  assert (select cycle = 4 from public.runs where run_id = test_id), 'cycle re-push: cycle not updated';
end $$;

delete from public.runs where run_id = 'test-push_run-checks';
select 'push_run checks passed' as result, (select count(*) from public.runs where run_id = 'test-push_run-checks') as left_behind;
