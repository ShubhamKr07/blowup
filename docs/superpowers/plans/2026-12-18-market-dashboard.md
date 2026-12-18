# Market Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A private, invite-only web dashboard (GitHub Pages) over the Supabase project `blinkit-data`: who owns Blinkit search by brand, category, keyword and PIN, organic or paid, at what price and discount, from which kind of dark store; plus team, PIN, keyword and brand-alias administration. Every number is a SQL function in Supabase; the page only draws them.

**Architecture:** Five migrations (`0002` to `0006`). `0002` records each run's top N and keyword rotation cycle (`runs.top_n`, `runs.cycle`; the sweep keeps a cycle counter that goes up each time its keyword cursor wraps). `0003` adds `brand_key()`, `brand_aliases`, the `slots` view (day, brand, paid, offer, discount, parsed pack size, unit price) and `filtered_slots(f)` with the top-N cap and the `cycle` filter. `0004` and `0005` add the `m_*` metric functions; `0004` applies the mixed-keyword rules of spec 4.4a (keyword-balanced shares, like-for-like changes with coverage counts, latest-reading trends). `0006` adds `team`, row level security policies, the last-admin trigger and the sign-up hook. `dashboard/` is plain HTML, CSS and JS with no build step: supabase-js v2 and ECharts 5 from jsDelivr (pinned, with integrity hashes); pure helpers and chart option builders are tested with `node --test`. SQL is tested by rerunnable check files, first in a throwaway local Postgres 18, then live.

**Tech Stack:** Postgres 15+ (Supabase), plpgsql and SQL functions, supabase-js 2.120.1, ECharts 5.6.0, vanilla JS, `node --test` (Node 26 here, no npm packages), GitHub Pages with GitHub Actions, the Supabase connector (MCP) for migrations and live SQL checks.

**Spec:** `docs/superpowers/specs/2026-12-18-market-dashboard-design.md` (approved; source of truth). Part 1 plan: `docs/superpowers/plans/2026-12-18-supabase-data.md`.

## Global Constraints

- The spec is the source of truth. A plan step that contradicts it is a plan bug: stop and ask the owner before changing the spec (an approved rule changes only with the owner's OK).
- All commands run from `/Users/shubhamkr/blowup` unless a step says otherwise. Python is `/Users/shubhamkr/blowup/.venv/bin/python`.
- SQL functions are `security invoker`, `stable`, `set search_path = ''`, except `is_member`, `is_admin` and `hook_before_user_created`, which are `security definer`, `set search_path = ''`. Always schema-qualify names (`public.`).
- Ratios are returned as numbers from 0 to 1; the page formats them. Days are India days: `(observed_at at time zone 'Asia/Kolkata')::date`.
- The highlighted brand is a page-side emphasis only: it never enters a denominator and is not a filter.
- Charts: never two y axes; at most 8 categorical colours; organic = dark blue, paid = light blue of the same hue plus a hatch; a highlighted brand in the accent, all others grey. The palette is validated in Task 10.
- `dashboard/`: no build step and no npm dependencies. CDN scripts carry exact versions, `integrity="sha384-..."` and `crossorigin="anonymous"`. Tests use only `node:test` and `node:assert`.
- Secrets: the owner's email never appears in the repo (placeholders like `admin@example.test` only). Never read `scrape/supabase.env`, `bridge/.env` or any `.env` file, and never print the portal process environment. The secret key never leaves the Mac; the publishable key is public by design and is the only key in `dashboard/config.js`.
- Local SQL verification uses Postgres 18 at `/opt/homebrew/bin` (`initdb`, `pg_ctl`, `psql`, `createdb`, `dropdb`) in a throwaway data directory under `/Users/shubhamkr/.claude/jobs/0b8f51aa/tmp/`. Task 1 Step 5 starts it; Task 5 Step 7 stops it. Nothing local touches Supabase or Blinkit.
- Project rule (CLAUDE.md): invoke `andrej-karpathy-skills:karpathy-guidelines` and `ponytail:ponytail` before writing code (test code is exempt from minimising), and `ponytail:ponytail-review` on the review pass.
- Commit messages end with a blank line, then `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- The launchd job ticks the working copy of `scrape/scheduled_sweep.py` every 15 minutes. Task 1's change is safe before migration `0002` is applied: `push_run` ignores a JSON key that has no column.

## Decisions this plan makes where the spec is silent (flag to owner)

- Migrations are `0002_top_n`, `0003_dashboard_data`, `0004_dashboard_metrics`, `0005_dashboard_metrics_more`, `0006_dashboard_access` (the spec's single `0002_dashboard.sql` split by theme; contents unchanged).
- The sweep's run record gains `top_n` (the Top N the run used) and `cycle` (the cycle it started in); `run_row` sends `rec.get("top_n", 10)` and `rec.get("cycle", 0)`, so older `runs.jsonl` lines and `error` records send 10 and 0, the same values migration `0002` gives the runs already pushed.
- The cycle counter lives in `state.json` (`cycle`, default 0) and goes up in the same locked step that moves the cursor, when `cursor + keywords_this_run >= number_of_keywords` (the cursor wraps). Cycle 0 therefore holds the five pilot runs and the first new pass. A run's record carries the cycle it started in.
- `cycle` in `f`: dates are not required and are ignored; `f_range` of a cycle is the day span of its slots; the previous period is cycle - 1 (`f_prev`). `m_filter_options` also takes a cycle.
- The latest cycle number reaches the page as a new column `latest_cycle` of `m_data_as_of` (one row: latest push and newest cycle); `m_filter_options` gains `keyword_categories` (keyword to category) so the page can narrow the keyword menu to a category.
- `m_kpis` no longer returns previous-period counts: counts show no change (4.4a rule 2). It returns the headline numbers, the like-for-like shares (current, previous, change) and the coverage counts (current and matched keywords and keyword x PIN pairs).
- Trend (rule 4): a point is each India day with slots in the range (each ISO week with slots, at the week's end, when the range is longer than 31 days); R = `cycle_window_days()` = the length in days (India days of `runs.started_at`, first to last, inclusive) of the newest cycle older than the newest one, else 18. `slots` and `period_slots` in the trend rows count the slots read at that point. Look-back reaches R - 1 days before `from`.
- Test-only cycle numbers 900 to 902 keep the SQL checks independent of real cycles; the "R is 18" check runs before the fixture and is skipped (with a notice) on a database that already has a real completed cycle.
- `filtered_slots` is built from helpers: `f_list` (a list filter, validated), `f_range` (the checked dates), `base_slots` (filters, no cap), `top_n_cap` (N). Metric functions that need the previous period use `f_prev`. All are `security invoker`.
- Error texts: `Filters need "from" and "to" dates (YYYY-MM-DD).`, `The "from" date is after the "to" date.`, `The date range is longer than 366 days.`, `<key> must be a list of text values.`, `page must be 1 or more.`, `page_size must be between 1 and 500.`, `The team must keep at least one admin.`
- The "All" preset is the last 366 days (the most the database accepts), so it is shown as "All" but caps there.
- Filters in the page are single-choice menus (one region, one PIN, ...); the SQL takes lists, and the URL and state carry one value each.
- `anon` calling a metric function gets "permission denied" rather than an empty result, because `brand_aliases` is closed to `anon` (spec 4.6) and the `slots` view reads it. Either way nothing is readable; the access checks accept both.
- `hook_before_user_created` is also revoked from `service_role` (Supabase grants every new function to `anon`, `authenticated` and `service_role` by default), so that only `supabase_auth_admin` can run it, as spec test 2 requires. `is_member`/`is_admin` are revoked from `anon` and `public`, granted to `authenticated`.
- `service_role` has `BYPASSRLS` in Supabase; the local stub gives it the same, so `push_run` works there.
- PostgREST returns at most 1000 rows per request, so the page's `Dash.rpc` reads metric results in pages of 1000 until a short page.
- Brand aliases: the page asks the database (`brand_key` RPC) for the key, so the rule is never duplicated in JS. The raw-names list reads at most 20,000 slots of the current date range.
- Number formats use Indian digit grouping (`en-IN`, e.g. `12,34,567`).

Overkill check: the plan adds no framework, no build, no server and no client state library; the one new file type beyond the spec's list is `charts.js`, `tabs.js` and `admin.js` (small, loaded by plain script tags) so that pure builders can be tested in node. No simpler design meets the spec's "SQL functions plus a static page" and its tests.

## File map

| File | Change | Responsibility |
|---|---|---|
| `scrape/scheduled_sweep.py` | modify | run record and `run_row` carry `top_n`; selftest |
| `supabase/migrations/0002_top_n.sql` | create | `runs.top_n`, `push_run` stores it |
| `supabase/migrations/0003_dashboard_data.sql` | create | `brand_key`, `brand_aliases`, `slots`, `filtered_slots` and helpers |
| `supabase/migrations/0004_dashboard_metrics.sql` | create | `m_kpis`, `m_sos_*`, `m_filter_options`, `m_data_as_of` |
| `supabase/migrations/0005_dashboard_metrics_more.sql` | create | the other `m_*` functions |
| `supabase/migrations/0006_dashboard_access.sql` | create | `team`, policies, last-admin trigger, sign-up hook |
| `supabase/tests/push_run_checks.sql` | modify | `top_n` stored and updated |
| `supabase/tests/dashboard_checks.sql` | create | rerunnable data-layer checks |
| `supabase/tests/dashboard_access_checks.sql` | create | rerunnable access checks (part 2 local only) |
| `supabase/tests/local_supabase_stub.sql` | create | roles and `auth.email()` for a local Postgres |
| `dashboard/index.html`, `config.js`, `metrics.js`, `style.css`, `app.js` | create | frame, login, filters, cards |
| `dashboard/charts.js`, `tabs.js`, `admin.js` | create | option builders, read-only tabs, Admin tab |
| `dashboard/test/app.test.js`, `charts.test.js` | create | `node --test` |
| `.github/workflows/pages.yml` | create | deploy `dashboard/` to GitHub Pages |

---

### Task 1: Top N and cycle per run

**Files:**
- Create: `supabase/migrations/0002_top_n.sql`
- Modify: `supabase/tests/push_run_checks.sql`
- Modify: `scrape/scheduled_sweep.py` (`run` cursor step and record, `run_row`, selftest: `_t_push`, `_t_migration`, new `_t_top_n` and `_t_cycle`)

**Interfaces:**
- Consumes: `run_row`, `find_run`, `load_state`, `update_state`, `change_state`, `_SHEET` (3 keywords), `_fake_page`, `_warm_cache`, `_error_record` (part 1); `public.push_run(run jsonb, rows jsonb) returns int`.
- Produces:
  - `state.json` key `"cycle": int` (default 0): goes up by 1 in the same `change_state` step that moves the cursor, exactly when the cursor wraps (`cursor + step >= len(keywords)`, with at least one keyword).
  - run record keys `"top_n": int` (the `sheet["top_n"]` the run used) and `"cycle": int` (the cycle the run started in) in `runs.jsonl`.
  - `run_row(rec: dict, files_missing: bool) -> dict` gains `"top_n": rec.get("top_n", 10)` and `"cycle": rec.get("cycle", 0)`.
  - SQL: `public.runs.top_n int` (existing rows 10) and `public.runs.cycle int` (existing rows 0); `push_run` unchanged except `top_n = excluded.top_n` and `cycle = excluded.cycle` in its on-conflict update list; same grants and revokes.

- [ ] **Step 1: Write the failing tests**

Invoke `andrej-karpathy-skills:karpathy-guidelines` and `ponytail:ponytail` first (project rule). Then in `scrape/scheduled_sweep.py`:

1. In `_t_push`, replace
```python
        assert first["run"]["duplicates_dropped"] == 0
```
with
```python
        assert first["run"]["duplicates_dropped"] == 0 and first["run"]["top_n"] == 10 and first["run"]["cycle"] == 0
```
2. Add these two tests right before `def _t_migration():`
```python
def _t_top_n():
    import contextlib
    import io
    _warm_cache()
    with contextlib.redirect_stdout(io.StringIO()):
        rec = run({**_SHEET, "top_n": 5}, DEFAULT_CONFIG, "2026-01-05_090000",
                  search_fn=lambda kw, loc: (200, _fake_page()), sleep=lambda s: None)
    saved = read_json(DIR / "runs" / "2026-01-05_090000.json", [])
    assert rec["top_n"] == 5 and find_run("2026-01-05_090000")["top_n"] == 5   # the record carries the top N it used
    assert len(saved) == 15 and {r["Slot"] for r in saved} == {1, 2, 3, 4, 5}
    assert run_row(rec, False)["top_n"] == 5
    old = {k: v for k, v in rec.items() if k != "top_n"}          # a runs.jsonl line from before the top N was recorded
    assert run_row(old, False)["top_n"] == 10 and run_row(_error_record("2026-01-05_110000"), False)["top_n"] == 10


def _t_cycle():
    import contextlib
    import io
    _warm_cache()
    ok = lambda kw, loc: (200, _fake_page())  # noqa: E731
    cycles = []
    with contextlib.redirect_stdout(io.StringIO()):
        # 3 keywords, 1 per run: runs 1 to 3 are one pass, so the counter goes up exactly when the third run wraps the cursor.
        for i in range(1, 5):
            rec = run(_SHEET, DEFAULT_CONFIG, f"2026-01-05_0{i}0000", search_fn=ok, sleep=lambda s: None)
            cycles.append((rec["cycle"], load_state().get("cycle", 0)))
        # 2 keywords per run from cursor 0: run a ends at 2 (no wrap), run b wraps (2 + 2 >= 3), run c wraps again (1 + 2 >= 3).
        update_state(cursor=0, cycle=7)
        wide = {**DEFAULT_CONFIG, "keywords_per_run": 2}
        a = run(_SHEET, wide, "2026-01-05_050000", search_fn=ok, sleep=lambda s: None)
        b = run(_SHEET, wide, "2026-01-05_060000", search_fn=ok, sleep=lambda s: None)
        c = run(_SHEET, wide, "2026-01-05_070000", search_fn=ok, sleep=lambda s: None)
    assert cycles == [(0, 0), (0, 0), (0, 1), (1, 1)]             # record = cycle the run started in; state counts wraps
    assert (a["cycle"], b["cycle"], c["cycle"]) == (7, 7, 8) and load_state()["cycle"] == 9
    assert find_run("2026-01-05_030000")["cycle"] == 0 and run_row(find_run("2026-01-05_040000"), False)["cycle"] == 1
    old = {k: v for k, v in rec.items() if k != "cycle"}          # a runs.jsonl line from before the cycle was recorded
    assert run_row(old, False)["cycle"] == 0 and run_row(_error_record("2026-01-05_110000"), False)["cycle"] == 0
    # No keywords at all: nothing to wrap, the counter stays.
    update_state(cursor=0, cycle=3)
    with contextlib.redirect_stdout(io.StringIO()):
        run({**_SHEET, "keywords": []}, DEFAULT_CONFIG, "2026-01-05_080000", search_fn=ok, sleep=lambda s: None)
    assert load_state()["cycle"] == 3


```
3. In `_t_migration`, replace
```python
    assert set(columns("runs")) == set(run_row(_error_record("2026-01-05_110000"), False)) | {"pushed_at"}
```
with
```python
    assert set(columns("runs")) | {"top_n", "cycle"} == set(run_row(_error_record("2026-01-05_110000"), False)) | {"pushed_at"}
```
4. In `_t_migration`, replace the line `    checks = (HERE.parent / "supabase" / "tests" / "push_run_checks.sql").read_text(encoding="utf-8")` with
```python
    top_n_sql = (HERE.parent / "supabase" / "migrations" / "0002_top_n.sql").read_text(encoding="utf-8")
    assert "top_n" not in sql and "cycle" not in sql              # 0001 stays as it was applied
    assert "alter table public.runs add column top_n int;" in top_n_sql and "alter table public.runs add column cycle int;" in top_n_sql
    assert "update public.runs set top_n = 10, cycle = 0;" in top_n_sql
    assert "    top_n = excluded.top_n,\n    cycle = excluded.cycle,\n" in top_n_sql and "every row must belong to run" in top_n_sql
    assert "revoke execute on function public.push_run(jsonb, jsonb) from public, anon, authenticated;" in top_n_sql
    assert "grant execute on function public.push_run(jsonb, jsonb) to service_role;" in top_n_sql
    checks = (HERE.parent / "supabase" / "tests" / "push_run_checks.sql").read_text(encoding="utf-8")
```
and, right after the line `    assert "public.push_run(" in checks and checks.count("delete from public.runs where run_id = 'test-push_run-checks'") == 2`, add
```python
    assert '"top_n": 7' in checks and '"top_n": 5' in checks       # top_n stored, then updated on a re-push
    assert '"cycle": 3' in checks and '"cycle": 4' in checks       # cycle too
```
5. In `supabase/tests/push_run_checks.sql`, replace
```sql
    'full push: files_missing not cleared';
end $$;
```
with
```sql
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
```

- [ ] **Step 2: Run to see it fail**

Run: `.venv/bin/python scrape/scheduled_sweep.py --selftest 2>&1 | tail -4`
Expected: FAIL in `_t_push` with `KeyError: 'top_n'`.

- [ ] **Step 3: Implement**

In `scrape/scheduled_sweep.py`, in `run()` replace
```python
        cursor = state.get("cursor", 0)
        state["cursor"] = (cursor + min(cfg["keywords_per_run"], len(keywords))) % max(len(keywords), 1)
        return cursor

    chosen = pick_keywords(keywords, change_state(advance), cfg["keywords_per_run"])
```
with
```python
        cursor, cycle = state.get("cursor", 0), state.get("cycle", 0)
        step = min(cfg["keywords_per_run"], len(keywords))
        state["cursor"] = (cursor + step) % max(len(keywords), 1)
        if keywords and cursor + step >= len(keywords):   # the cursor wrapped: the next run starts a new pass (cycle)
            state["cycle"] = cycle + 1
        return cursor, cycle                              # this run belongs to the cycle it starts in

    cursor, cycle = change_state(advance)
    chosen = pick_keywords(keywords, cursor, cfg["keywords_per_run"])
```
and in the record (`runs.jsonl` line) replace
```python
        "left_out": left_out, "errors": errors, "error": error, "duplicates_dropped": dropped,
    }
```
with
```python
        "left_out": left_out, "errors": errors, "error": error, "duplicates_dropped": dropped,
        "top_n": sheet["top_n"], "cycle": cycle,
    }
```
and in `run_row()` replace
```python
            "duplicates_dropped": rec.get("duplicates_dropped", 0),  # older runs.jsonl lines have none
            "files_missing": files_missing}
```
with
```python
            "duplicates_dropped": rec.get("duplicates_dropped", 0),  # older runs.jsonl lines have none
            "top_n": rec.get("top_n", 10),  # lines from before the top N was recorded used 10
            "cycle": rec.get("cycle", 0),   # and belong to cycle 0
            "files_missing": files_missing}
```
Create `supabase/migrations/0002_top_n.sql`:

```sql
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
```

- [ ] **Step 4: Run to see the selftest pass**

Run: `.venv/bin/python scrape/scheduled_sweep.py --selftest 2>&1 | tail -5`
Expected: `ok _t_top_n`, `ok _t_cycle`, `ok _t_migration`, `selftest passed`.

- [ ] **Step 5: Verify the SQL in a throwaway local Postgres 18**

Start the database and create two helper scripts (all outside the repo, under the job's tmp directory):

```bash
T=/Users/shubhamkr/.claude/jobs/0b8f51aa/tmp/plancheck
/opt/homebrew/bin/initdb -D $T/pg18 -U postgres --auth=trust -E UTF8 >/dev/null
/opt/homebrew/bin/pg_ctl -D $T/pg18 -o "-p 54329 -k $T" -l $T/pg18.log -w start | tail -1
cat > $T/fresh.sh <<'SH'
#!/bin/zsh
# usage: fresh.sh <sql files relative to the repo>... : a new database t1 with the Supabase roles, then those files
T=/Users/shubhamkr/.claude/jobs/0b8f51aa/tmp/plancheck
export PGHOST=$T PGPORT=54329 PGUSER=postgres
cd /Users/shubhamkr/blowup
/opt/homebrew/bin/dropdb --if-exists t1 && /opt/homebrew/bin/createdb t1 || exit 1
if [ -f supabase/tests/local_supabase_stub.sql ]; then
  /opt/homebrew/bin/psql -X -q -v ON_ERROR_STOP=1 -d t1 -f supabase/tests/local_supabase_stub.sql || exit 1
else  # before Task 5 creates the stub: just the roles the migrations grant to
  for r in anon authenticated service_role supabase_auth_admin; do
    /opt/homebrew/bin/psql -X -q -d postgres -tAc "select 1 from pg_roles where rolname='$r'" | grep -q 1 \
      || /opt/homebrew/bin/psql -X -q -d postgres -c "create role $r nologin"
  done
fi
for f in "$@"; do /opt/homebrew/bin/psql -X -q -v ON_ERROR_STOP=1 -d t1 -f "$f" || exit 1; done
SH
cat > $T/p.sh <<'SH'
#!/bin/zsh
# usage: p.sh <psql args>: psql against the local database t1, stopping at the first error
T=/Users/shubhamkr/.claude/jobs/0b8f51aa/tmp/plancheck
PGHOST=$T PGPORT=54329 PGUSER=postgres exec /opt/homebrew/bin/psql -X -v ON_ERROR_STOP=1 -d t1 "$@"
SH
chmod +x $T/fresh.sh $T/p.sh
```
Expected: `server started`.

Run:
```bash
T=/Users/shubhamkr/.claude/jobs/0b8f51aa/tmp/plancheck
$T/fresh.sh supabase/migrations/0001_init.sql supabase/migrations/0002_top_n.sql && $T/p.sh -f supabase/tests/push_run_checks.sql | tail -3
```
Expected: a row `push_run checks passed | 0`. (Without `0002` the new check 6 fails with `column "top_n" does not exist`.)

- [ ] **Step 6: Commit**

```bash
git add supabase/migrations/0002_top_n.sql supabase/tests/push_run_checks.sql scrape/scheduled_sweep.py
git commit -m "Runs record their top N and cycle; push_run stores and updates them

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Data layer: brands, slots view, filters

**Files:**
- Create: `supabase/migrations/0003_dashboard_data.sql`
- Create: `supabase/tests/dashboard_checks.sql`

**Interfaces:**
- Consumes: `public.results`, `public.runs` (with `top_n` and `cycle`, Task 1).
- Produces (all in schema `public`):
  - `brand_key(t text) returns text` (immutable, strict).
  - table `brand_aliases (alias_key text primary key check (alias_key = brand_key(alias_key)), brand text not null)`, row level security on, all privileges revoked from `anon` and `public`, `select, insert, update, delete` granted to `authenticated`.
  - view `slots` (`security_invoker = true`): every `results` column plus `day date`, `brand_key text`, `brand_display text`, `is_paid boolean`, `has_offer boolean`, `discount_pct_calc numeric`, `pack_qty numeric`, `pack_unit text`, `unit_price numeric`.
  - `f_list(f jsonb, k text) returns text[]`, `f_cycle(f jsonb) returns int` (null when `cycle` is missing or null; error `cycle must be a whole number.` otherwise), `f_range(f jsonb) returns table (d1 date, d2 date)` (the checked dates; for a cycle, the days its slots span), `base_slots(f jsonb) returns setof slots`, `top_n_cap(f jsonb) returns int`, `filtered_slots(f jsonb) returns setof slots`.
  - `f` keys: `from`, `to` (`YYYY-MM-DD`, required unless `cycle` is given), `cycle` (whole number; when present the slots are the runs of that cycle and `from`/`to` are ignored), `regions`, `pins`, `categories`, `keywords`, `merchant_types` (text arrays; empty, null or missing = all).
  - `supabase/tests/dashboard_checks.sql` with a marker line `-- >>> NEW CHECKS GO ABOVE THIS LINE <<<` that Tasks 3 and 4 insert above.

- [ ] **Step 1: Write the failing test**

Invoke `andrej-karpathy-skills:karpathy-guidelines` and `ponytail:ponytail`. Create `supabase/tests/dashboard_checks.sql`:

```sql
-- Rerunnable checks for the dashboard data layer (spec section 8, tests 1, 2a and 3). Run the whole file through the
-- Supabase connector's execute_sql (or psql) after each migration, and again any time. Any failed check raises an
-- error, so the script fails loudly. The fixture uses run IDs starting 'test-dash-', brands starting 'Tz ', regions
-- 'TzR1'/'TzR2', PINs 900001 to 900003 and days between 2019-12 and 2020-03, so it never touches or sees live data.
-- Run cycles 900 to 902 are test-only numbers far above any real cycle. It is deleted at the start (in case an
-- earlier run was cut short) and at the end. No Blinkit requests.

create or replace function pg_temp.expect_error(q text, msg text) returns void language plpgsql as $$
begin
  execute q;
  raise exception 'expected an error from: %', q;
exception when others then
  if sqlerrm <> msg then
    raise exception 'wrong error from %: got "%", wanted "%"', q, sqlerrm, msg;
  end if;
end $$;

create or replace function pg_temp.near(a numeric, b numeric) returns boolean language sql as $$
  select coalesce(abs(a - b) < 0.000001, false)
$$;

delete from public.runs where run_id like 'test-dash-%';  -- its results go with it (on delete cascade)
delete from public.brand_aliases where alias_key = 'tz be minimalist';

-- Fixture (hand-computed expected values in the checks below refer to these rows).
-- test-dash-1 (cycle 901, top N 10): four searches in January 2020; test-dash-1b (cycle 901) has no rows and only
-- makes cycle 901 span 10 to 16 January (7 days). test-dash-top2 (cycle 902, top N 2): one search in February.
-- test-dash-prev (cycle 900, top N missing): one search in December 2019 (the period before January).
-- test-dash-sizes (cycle 902, top N 50): one search of 23 sizes, March 2020. test-dash-tr1 and test-dash-tr2
-- (cycle 902): four searches in April 2020 for the trend checks (a pair searched twice, a window running out).
insert into public.runs (run_id, status, top_n, cycle, started_at, pushed_at) values
  ('test-dash-1', 'done', 10, 901, '2020-01-10T09:00:00+05:30', '2020-01-20T00:00:00Z'),
  ('test-dash-1b', 'done', 10, 901, '2020-01-16T09:00:00+05:30', '2020-01-20T00:00:00Z'),
  ('test-dash-top2', 'done', 2, 902, '2020-02-10T09:00:00+05:30', '2020-02-11T00:00:00Z'),
  ('test-dash-prev', 'done', null, 900, '2019-12-20T09:00:00+05:30', '2019-12-21T00:00:00Z'),
  ('test-dash-sizes', 'done', 50, 902, '2020-03-01T09:00:00+05:30', '2020-03-02T00:00:00Z'),
  ('test-dash-tr1', 'done', 10, 902, '2020-04-01T09:00:00+05:30', '2020-04-04T00:00:00Z'),
  ('test-dash-tr2', 'done', 10, 902, '2020-04-03T09:00:00+05:30', '2020-04-13T00:00:00Z');

insert into public.brand_aliases (alias_key, brand) values ('tz be minimalist', 'Tz Minimalist');

insert into public.results (run_id, observed_at, keyword, region, pin_code, category, slot, brand, size,
                            selling_price_rs, mrp_rs, sponsored, offer, merchant_store_id, merchant_type)
select 'test-dash-1', t.obs::timestamptz, t.kw, t.region, t.pin, t.cat, t.slot, t.brand, t.size,
       t.price, t.mrp, t.sponsored, t.offer, t.store, t.mtype
from (values
  -- S1: pin 900001, kw1, 2020-01-10 10:00 India
  ('2020-01-10T10:00:00+05:30', 'tz kw1', 'TzR1', '900001', 'Tz C1', 1, 'Tz Alpha', '50 ml', 100, 125, true, 'Rs 25 OFF', 'tzs1', 'express'),
  ('2020-01-10T10:00:00+05:30', 'tz kw1', 'TzR1', '900001', 'Tz C1', 2, 'Tz Beta', '50 ml', 80, 100, false, null, 'tzs1', 'express'),
  ('2020-01-10T10:00:00+05:30', 'tz kw1', 'TzR1', '900001', 'Tz C1', 3, 'Tz Alpha', '100 ml', 180, 200, false, '10% off', 'tzs2', 'longtail'),
  ('2020-01-10T10:00:00+05:30', 'tz kw1', 'TzR1', '900001', 'Tz C1', 4, 'Tz Dot & Key', '2 x 50 ml', 150, 150, false, null, 'tzs2', 'longtail'),
  -- S2: pin 900001, kw2, 2020-01-10 10:05 India
  ('2020-01-10T10:05:00+05:30', 'tz kw2', 'TzR1', '900001', 'Tz C2', 1, 'Tz Beta', '30 ml', 60, 60, true, 'Rs 5 OFF', 'tzs1', 'express'),
  ('2020-01-10T10:05:00+05:30', 'tz kw2', 'TzR1', '900001', 'Tz C2', 2, 'Tz Alpha', '30 ml', 45, 50, false, null, 'tzs1', 'express'),
  ('2020-01-10T10:05:00+05:30', 'tz kw2', 'TzR1', '900001', 'Tz C2', 3, 'TZ DOT & KEY', '1 l', 500, 500, false, null, 'tzs3', 'super_longtail'),
  -- S3: pin 900002, kw1, 2020-01-14 00:30 India (= 2020-01-13 19:00 UTC: the India day is the 14th)
  ('2020-01-14T00:30:00+05:30', 'tz kw1', 'TzR1', '900002', 'Tz C1', 1, 'Tz Gamma', '50 ml', 70, 70, false, null, 'tzs4', 'express'),
  ('2020-01-14T00:30:00+05:30', 'tz kw1', 'TzR1', '900002', 'Tz C1', 2, 'Tz Alpha', '50 ml', 110, 125, true, null, 'tzs4', 'express'),
  ('2020-01-14T00:30:00+05:30', 'tz kw1', 'TzR1', '900002', 'Tz C1', 3, 'Tz Beta', 'pack of 3', 300, 300, false, '', 'tzs5', 'longtail'),
  -- S4: pin 900003, kw1, 2020-01-16 11:00 India
  ('2020-01-16T11:00:00+05:30', 'tz kw1', 'TzR2', '900003', 'Tz C1', 1, 'Tz Beta', '50 ml', 90, 100, true, '10% off', 'tzs6', 'express'),
  ('2020-01-16T11:00:00+05:30', 'tz kw1', 'TzR2', '900003', 'Tz C1', 2, 'Tz Dot & Key', '100 ml', 170, 170, false, null, 'tzs7', 'longtail'),
  ('2020-01-16T11:00:00+05:30', 'tz kw1', 'TzR2', '900003', 'Tz C1', 3, 'Tz Alpha', '100 ml', 190, 200, false, null, 'tzs6', 'express'),
  ('2020-01-16T11:00:00+05:30', 'tz kw1', 'TzR2', '900003', 'Tz C1', 4, 'Tz Minimalist', '1.5 kg', 600, 600, false, null, 'tzs7', 'longtail'),
  ('2020-01-16T11:00:00+05:30', 'tz kw1', 'TzR2', '900003', 'Tz C1', 5, 'Tz Be Minimalist', '1.5 kg', 540, 600, null, null, null, null)
) as t(obs, kw, region, pin, cat, slot, brand, size, price, mrp, sponsored, offer, store, mtype);

insert into public.results (run_id, observed_at, keyword, region, pin_code, category, slot, brand, size,
                            selling_price_rs, mrp_rs, sponsored, merchant_store_id, merchant_type)
values
  ('test-dash-top2', '2020-02-10T10:00:00+05:30', 'tz kw1', 'TzR1', '900001', 'Tz C1', 1, 'Tz Alpha', '50 ml', 100, 100, false, 'tzs1', 'express'),
  ('test-dash-top2', '2020-02-10T10:00:00+05:30', 'tz kw1', 'TzR1', '900001', 'Tz C1', 2, 'Tz Beta', '50 ml', 100, 100, true, 'tzs1', 'express'),
  ('test-dash-top2', '2020-02-10T10:00:00+05:30', 'tz kw1', 'TzR1', '900001', 'Tz C1', 3, 'Tz Gamma', '50 ml', 100, 100, false, 'tzs1', 'express'),
  ('test-dash-prev', '2019-12-20T10:00:00+05:30', 'tz kw1', 'TzR1', '900001', 'Tz C1', 1, 'Tz Alpha', '50 ml', 100, 100, false, 'tzs1', 'express'),
  ('test-dash-prev', '2019-12-20T10:00:00+05:30', 'tz kw1', 'TzR1', '900001', 'Tz C1', 2, 'Tz Beta', '50 ml', 100, 100, true, 'tzs1', 'express'),
  -- April: A (pair kw1/900001, 1 April), B (kw2/900002, 2 April), C (kw1/900001 again, 3 April), D (kw2/900003, 12 April)
  ('test-dash-tr1', '2020-04-01T10:00:00+05:30', 'tz kw1', 'TzR1', '900001', 'Tz C1', 1, 'Tz Alpha', '50 ml', 100, 100, false, 'tzs1', 'express'),
  ('test-dash-tr1', '2020-04-01T10:00:00+05:30', 'tz kw1', 'TzR1', '900001', 'Tz C1', 2, 'Tz Beta', '50 ml', 100, 100, false, 'tzs1', 'express'),
  ('test-dash-tr1', '2020-04-02T10:00:00+05:30', 'tz kw2', 'TzR1', '900002', 'Tz C2', 1, 'Tz Gamma', '30 ml', 100, 100, false, 'tzs4', 'express'),
  ('test-dash-tr1', '2020-04-02T10:00:00+05:30', 'tz kw2', 'TzR1', '900002', 'Tz C2', 2, 'Tz Alpha', '30 ml', 100, 100, false, 'tzs4', 'express'),
  ('test-dash-tr2', '2020-04-03T10:00:00+05:30', 'tz kw1', 'TzR1', '900001', 'Tz C1', 1, 'Tz Beta', '50 ml', 100, 100, false, 'tzs1', 'express'),
  ('test-dash-tr2', '2020-04-03T10:00:00+05:30', 'tz kw1', 'TzR1', '900001', 'Tz C1', 2, 'Tz Gamma', '50 ml', 100, 100, false, 'tzs1', 'express'),
  ('test-dash-tr2', '2020-04-12T10:00:00+05:30', 'tz kw2', 'TzR2', '900003', 'Tz C2', 1, 'Tz Alpha', '30 ml', 100, 100, false, 'tzs6', 'express'),
  ('test-dash-tr2', '2020-04-12T10:00:00+05:30', 'tz kw2', 'TzR2', '900003', 'Tz C2', 2, 'Tz Beta', '30 ml', 100, 100, false, 'tzs6', 'express');

-- Sizes: no brand (shows as '(no brand)'); price 100, MRP 120 except '10 ml' (MRP 0) and 'pack of 3' (no MRP).
insert into public.results (run_id, observed_at, keyword, region, pin_code, category, slot, brand, size,
                            selling_price_rs, mrp_rs)
select 'test-dash-sizes', '2020-03-01T10:00:00+05:30', 'tz kw1', 'TzR1', '900001', 'Tz C1', s.n, null, s.size, 100,
       case s.size when '10 ml' then 0 when 'pack of 3' then null else 120 end
from (select row_number() over () as n, size
      from unnest(array['10 ml', '100 g', '100 ml', '118 ml', '120 ml', '15 ml', '150 ml', '25 ml', '30 g', '30 ml',
                        '400 ml', '45 ml', '50 g', '50 ml', '60 g', '75 g', '80 ml', '2 x 50 ml', '1 l', '1.5 kg',
                        'pack of 3', '2×50ML', ' 1 L ']) as size) s;

-- brand_key (spec 4.2).
do $$
begin
  assert public.brand_key('Dot & Key') = 'dot and key', 'brand_key: Dot & Key';
  assert public.brand_key('DOT & KEY') = 'dot and key', 'brand_key: DOT & KEY';
  assert public.brand_key('Dot and Key') = 'dot and key', 'brand_key: Dot and Key';
  assert public.brand_key('  Mama-Earth!!   Co. ') = 'mamaearth co', 'brand_key: punctuation and spaces';
  assert public.brand_key('') = '', 'brand_key: empty';
  assert public.brand_key(null) is null, 'brand_key: null';
  begin
    insert into public.brand_aliases values ('Not Normalised', 'X');
    raise exception 'an alias key that is not normalised was accepted';
  exception when check_violation then
    null;
  end;
end $$;

-- The slots view (spec 4.3): columns, brands, day, paid, offer, discount.
do $$
declare
  missing text;
begin
  select string_agg(column_name, ', ') into missing
  from information_schema.columns c
  where table_schema = 'public' and table_name = 'results'
    and not exists (select 1 from information_schema.columns v
                    where v.table_schema = 'public' and v.table_name = 'slots' and v.column_name = c.column_name);
  assert missing is null, 'slots view lacks results columns: ' || missing;
  assert (select count(*) = 9 from information_schema.columns
          where table_schema = 'public' and table_name = 'slots'
            and column_name in ('day', 'brand_key', 'brand_display', 'is_paid', 'has_offer', 'discount_pct_calc',
                                'pack_qty', 'pack_unit', 'unit_price')), 'slots view lacks an added column';
  assert (select reloptions @> array['security_invoker=true'] from pg_class where oid = 'public.slots'::regclass),
    'slots view is not security_invoker';

  -- brand_display: most frequent raw name (2 x 'Tz Dot & Key' against 1 x 'TZ DOT & KEY'); alias joins 'Tz Be Minimalist'.
  assert (select count(distinct brand_display) = 1 and min(brand_display) = 'Tz Dot & Key'
          from public.slots where run_id = 'test-dash-1' and brand_key = 'tz dot and key'), 'brand_display: Dot & Key';
  assert (select count(*) = 2 and count(distinct brand_display) = 1 and min(brand_display) = 'Tz Minimalist'
          from public.slots where run_id = 'test-dash-1' and brand_key in ('tz minimalist', 'tz be minimalist')),
    'brand_display: alias';
  assert (select count(*) = 15 from public.slots where run_id = 'test-dash-1'), 'slots: fixture is not 15 rows';
  assert (select min(brand_display) = '(no brand)' and count(*) = 23 from public.slots where run_id = 'test-dash-sizes'),
    'brand_display: no brand';

  -- day is the India date: 00:30 India on the 14th is still the 13th in UTC.
  assert (select min(day) = date '2020-01-14' and max(day) = date '2020-01-14'
          from public.slots where run_id = 'test-dash-1' and pin_code = '900002'), 'day: not the India date';

  -- is_paid (null counts as false), has_offer (null and '' are no offer), discount_pct_calc.
  assert (select is_paid from public.slots where run_id = 'test-dash-1' and pin_code = '900003' and slot = 1), 'is_paid true';
  assert (select not is_paid from public.slots where run_id = 'test-dash-1' and pin_code = '900003' and slot = 5), 'is_paid null';
  assert (select has_offer from public.slots where run_id = 'test-dash-1' and pin_code = '900001' and keyword = 'tz kw1' and slot = 1), 'has_offer';
  assert (select not has_offer from public.slots where run_id = 'test-dash-1' and pin_code = '900001' and keyword = 'tz kw1' and slot = 2), 'has_offer null';
  assert (select not has_offer from public.slots where run_id = 'test-dash-1' and pin_code = '900002' and slot = 3), 'has_offer empty string';
  assert (select pg_temp.near(discount_pct_calc, 0.2) from public.slots
          where run_id = 'test-dash-1' and pin_code = '900001' and keyword = 'tz kw1' and slot = 1), 'discount_pct_calc 20%';
  assert (select discount_pct_calc = 0 from public.slots where run_id = 'test-dash-1' and pin_code = '900002' and slot = 1),
    'discount_pct_calc 0 when MRP = price';
  assert (select discount_pct_calc is null from public.slots where run_id = 'test-dash-sizes' and size = '10 ml'),
    'discount_pct_calc null when MRP is 0';
  assert (select discount_pct_calc is null from public.slots where run_id = 'test-dash-sizes' and size = 'pack of 3'),
    'discount_pct_calc null when MRP is missing';
end $$;

-- Pack size parsing (spec 4.3) and unit price.
do $$
declare
  bad text;
begin
  select string_agg(e.size, ', ') into bad
  from (values
    ('10 ml', 10, 'ml'), ('100 g', 100, 'g'), ('100 ml', 100, 'ml'), ('118 ml', 118, 'ml'), ('120 ml', 120, 'ml'),
    ('15 ml', 15, 'ml'), ('30 g', 30, 'g'), ('30 ml', 30, 'ml'), ('400 ml', 400, 'ml'), ('45 ml', 45, 'ml'),
    ('50 g', 50, 'g'), ('60 g', 60, 'g'), ('75 g', 75, 'g'), ('80 ml', 80, 'ml'), ('150 ml', 150, 'ml'),
    ('25 ml', 25, 'ml'), ('50 ml', 50, 'ml'), ('2 x 50 ml', 100, 'ml'), ('1 l', 1000, 'ml'), ('1.5 kg', 1500, 'g'),
    ('2×50ML', 100, 'ml'), (' 1 L ', 1000, 'ml')
  ) as e(size, qty, unit)
  left join public.slots s on s.run_id = 'test-dash-sizes' and s.size = e.size
  where s.pack_qty is distinct from e.qty or s.pack_unit is distinct from e.unit;
  assert bad is null, 'pack size parse wrong for: ' || bad;
  assert (select pack_qty is null and pack_unit is null and unit_price is null
          from public.slots where run_id = 'test-dash-sizes' and size = 'pack of 3'), 'pack of 3 must not parse';
  assert (select pg_temp.near(unit_price, 100) from public.slots where run_id = 'test-dash-sizes' and size = '2 x 50 ml'),
    'unit_price of 2 x 50 ml at 100 rupees: 100 per 100 ml';
  assert (select pg_temp.near(unit_price, 100.0 / 1500 * 100) from public.slots
          where run_id = 'test-dash-sizes' and size = '1.5 kg'), 'unit_price of 1.5 kg';
  assert (select count(*) = 22 from public.slots where run_id = 'test-dash-sizes' and pack_qty is not null),
    'exactly one size (pack of 3) is unparsed';
end $$;

-- Filters and their errors (spec 4.4).
do $$
declare
  jan constant jsonb := '{"from": "2020-01-01", "to": "2020-01-31"}';
begin
  assert (select count(*) = 15 from public.filtered_slots(jan)), 'filter: January is 15 slots';
  assert (select count(*) = 15 from public.filtered_slots(jan || '{"regions": [], "pins": null}')), 'filter: empty or null list = all';
  assert (select count(*) = 5 from public.filtered_slots(jan || '{"regions": ["TzR2"]}')), 'filter: regions';
  assert (select count(*) = 10 from public.filtered_slots(jan || '{"pins": ["900001", "900002"]}')), 'filter: pins';
  assert (select count(*) = 3 from public.filtered_slots(jan || '{"categories": ["Tz C2"]}')), 'filter: categories';
  assert (select count(*) = 12 from public.filtered_slots(jan || '{"keywords": ["tz kw1"]}')), 'filter: keywords';
  assert (select count(*) = 8 from public.filtered_slots(jan || '{"merchant_types": ["express"]}')), 'filter: merchant types';
  assert (select count(*) = 3 from public.filtered_slots(jan || '{"regions": ["TzR1"], "merchant_types": ["longtail"]}')),
    'filter: two keys combine with and';
  assert (select count(*) = 0 from public.filtered_slots('{"from": "2020-06-01", "to": "2020-06-30"}')), 'filter: empty range';
  assert (select count(*) = 3 from public.filtered_slots('{"from": "2020-01-14", "to": "2020-01-14"}')),
    'filter: one day, India date';
  perform * from public.filtered_slots('{"from": "2020-01-01", "to": "2020-12-31"}');  -- 366 days is allowed

  perform pg_temp.expect_error('select * from public.filtered_slots(''{}'')',
    'Filters need "from" and "to" dates (YYYY-MM-DD).');
  perform pg_temp.expect_error('select * from public.filtered_slots(null)',
    'Filters need "from" and "to" dates (YYYY-MM-DD).');
  perform pg_temp.expect_error('select * from public.filtered_slots(''[]'')',
    'Filters need "from" and "to" dates (YYYY-MM-DD).');
  perform pg_temp.expect_error('select * from public.filtered_slots(''{"from": "2020-01-01"}'')',
    'Filters need "from" and "to" dates (YYYY-MM-DD).');
  perform pg_temp.expect_error('select * from public.filtered_slots(''{"from": "2020-13-45", "to": "2020-01-01"}'')',
    'Filters need "from" and "to" dates (YYYY-MM-DD).');
  perform pg_temp.expect_error('select * from public.filtered_slots(''{"from": "2020-01-31", "to": "2020-01-01"}'')',
    'The "from" date is after the "to" date.');
  perform pg_temp.expect_error('select * from public.filtered_slots(''{"from": "2019-01-01", "to": "2020-01-31"}'')',
    'The date range is longer than 366 days.');
  perform pg_temp.expect_error('select * from public.filtered_slots(''{"from": "2020-01-01", "to": "2021-01-01"}'')',
    'The date range is longer than 366 days.');
  perform pg_temp.expect_error('select * from public.filtered_slots(''{"from": "2020-01-01", "to": "2020-01-31", "regions": "TzR1"}'')',
    'regions must be a list of text values.');
  perform pg_temp.expect_error('select * from public.filtered_slots(''{"from": "2020-01-01", "to": "2020-01-31", "pins": [900001]}'')',
    'pins must be a list of text values.');
end $$;

-- Top N per run (spec 4.1): slot <= the smallest top_n among the runs in the filtered slots; null counts as 10.
do $$
declare
  jan constant jsonb := '{"from": "2020-01-01", "to": "2020-01-31"}';
begin
  assert public.top_n_cap(jan) = 10, 'top N: January alone is 10';
  assert (select count(*) = 15 from public.filtered_slots(jan)), 'top N: January keeps all 15 slots';
  assert public.top_n_cap('{"from": "2020-01-01", "to": "2020-02-29"}') = 2, 'top N: January plus February is 2';
  assert (select count(*) = 10 and max(slot) = 2 from public.filtered_slots('{"from": "2020-01-01", "to": "2020-02-29"}')),
    'top N: five searches keep slots 1 and 2 only';
  assert public.top_n_cap('{"from": "2019-12-01", "to": "2019-12-31"}') = 10, 'top N: a run with top_n null counts as 10';
  assert (select count(*) = 2 from public.filtered_slots('{"from": "2019-12-01", "to": "2019-12-31"}')), 'top N: null run keeps its slots';
  assert public.top_n_cap('{"from": "2020-06-01", "to": "2020-06-30"}') = 10, 'top N: no slots gives 10';
  assert public.top_n_cap(jan || '{"keywords": ["tz kw2"]}') = 10, 'top N: filters apply before N is chosen';
  assert public.top_n_cap('{"from": "2020-02-01", "to": "2020-03-31"}') = 2, 'top N: February plus March is 2';
end $$;

-- The cycle filter (spec 4.4): the runs of that cycle replace the dates, which are then not required.
do $$
begin
  assert public.f_cycle('{"cycle": 901}') = 901, 'f_cycle: 901';
  assert public.f_cycle('{}') is null and public.f_cycle('{"cycle": null}') is null, 'f_cycle: missing or null';
  assert (select count(*) = 15 from public.filtered_slots('{"cycle": 901}')), 'cycle 901 is the 15 January slots';
  assert (select count(*) = 2 from public.filtered_slots('{"cycle": 900}')), 'cycle 900 is the December slots';
  assert (select count(*) = 15 from public.filtered_slots('{"cycle": 901, "from": "nonsense"}')), 'with a cycle the dates are ignored';
  assert (select count(*) = 5 from public.filtered_slots('{"cycle": 901, "regions": ["TzR2"]}')), 'cycle combines with other filters';
  assert (select count(*) = 0 from public.filtered_slots('{"cycle": 12345}')), 'a cycle with no runs is empty, not an error';
  -- Cycle 902 holds the February, March and April runs; N = 2 (test-dash-top2): 2 slots from each of 6 searches.
  assert public.top_n_cap('{"cycle": 902}') = 2, 'top N: the cycle picks N from its own runs';
  assert (select count(*) = 12 and max(slot) = 2 from public.filtered_slots('{"cycle": 902}')), 'cycle 902 keeps slots 1 and 2';
  assert (select d1 = date '2020-01-10' and d2 = date '2020-01-16' from public.f_range('{"cycle": 901}')), 'f_range of a cycle is its days';
  assert (select d1 = d2 from public.f_range('{"cycle": 12345}')), 'f_range of an empty cycle is one day';
  perform pg_temp.expect_error('select * from public.filtered_slots(''{"cycle": "x"}'')', 'cycle must be a whole number.');
  perform pg_temp.expect_error('select * from public.filtered_slots(''{"cycle": 1.5}'')', 'cycle must be a whole number.');
  perform pg_temp.expect_error('select * from public.filtered_slots(''{"cycle": true}'')', 'cycle must be a whole number.');
  perform pg_temp.expect_error('select * from public.filtered_slots(''{"cycle": null}'')', 'Filters need "from" and "to" dates (YYYY-MM-DD).');
end $$;

-- >>> NEW CHECKS GO ABOVE THIS LINE <<<

delete from public.runs where run_id like 'test-dash-%';
delete from public.brand_aliases where alias_key = 'tz be minimalist';
select 'dashboard checks passed' as result,
       (select count(*) from public.runs where run_id like 'test-dash-%') as runs_left_behind,
       (select count(*) from public.brand_aliases where alias_key = 'tz be minimalist') as aliases_left_behind;
```

- [ ] **Step 2: Run to see it fail**

```bash
T=/Users/shubhamkr/.claude/jobs/0b8f51aa/tmp/plancheck
$T/fresh.sh supabase/migrations/0001_init.sql supabase/migrations/0002_top_n.sql && $T/p.sh -f supabase/tests/dashboard_checks.sql 2>&1 | grep ERROR
```
Expected: `ERROR:  relation "public.brand_aliases" does not exist`.

- [ ] **Step 3: Implement**

Create `supabase/migrations/0003_dashboard_data.sql`:

```sql
-- Part 2 of 4: market dashboard. Spec: docs/superpowers/specs/2026-12-18-market-dashboard-design.md, sections 4.1 to 4.4.
-- Applied through the Supabase connector; kept here so the project can be rebuilt.

-- 4.2: one normalised key per brand: lower case, & becomes "and", everything that is not a letter, digit or space
-- removed, runs of spaces collapsed, trimmed. 'Dot & Key', 'DOT & KEY' and 'Dot and Key' all give 'dot and key'.
create function public.brand_key(t text)
returns text
language sql
immutable
strict
set search_path = ''
as $$
  select btrim(regexp_replace(
           regexp_replace(lower(replace(t, '&', ' and ')), '[^[:alnum:] ]', '', 'g'),
           ' +', ' ', 'g'))
$$;

-- 4.2: the admin's corrections for names the rule cannot join (e.g. 'be minimalist' to 'Minimalist').
create table public.brand_aliases (
  alias_key text primary key check (alias_key = public.brand_key(alias_key)),
  brand text not null
);
alter table public.brand_aliases enable row level security;
revoke all on table public.brand_aliases from anon, public;
grant select, insert, update, delete on table public.brand_aliases to authenticated;

-- 4.3: every results column, plus what the metrics need. security_invoker: the view runs with the caller's
-- permissions, so row level security on results and brand_aliases applies.
create view public.slots with (security_invoker = true) as
with names as (
  -- the most frequent raw brand per key over all slots; ties: alphabetically first
  select distinct on (k) k, brand
  from (select public.brand_key(brand) as k, brand, count(*) as n
        from public.results
        where brand is not null and public.brand_key(brand) <> ''
        group by 1, 2) c
  order by k, n desc, brand
), parsed as (
  select r.*,
         regexp_match(r.size, '^\s*(?:(\d+)\s*[x×]\s*)?(\d+(?:\.\d+)?)\s*(ml|l|g|kg)\s*$', 'i') as m
  from public.results r
)
select p.run_id, p.observed_at, p.source, p.keyword, p.region, p.city, p.pin_code, p.platform, p.category, p.area,
       p.slot, p.product, p.size, p.selling_price_rs, p.mrp_rs, p.sponsored, p.in_stock, p.brand, p.matched_alias,
       p.read, p.notes, p.screenshot, p.check_key, p.product_id, p.merchant_store_id, p.merchant_type,
       p.eta_identifier, p.product_type, p.category_l0, p.category_l1, p.category_l2, p.rating, p.offer,
       p.offer_type, p.discount_rs, p.discount_pct, p.inventory_units, p.inventory_limit, p.inventory_text,
       p.currency, p.badge, p.product_state, p.ad_type, p.ad_campaign_id, p.ad_subcampaign_id, p.ad_cost_id,
       p.ad_asset_id, p.widget_type, p.widget_variation, p.product_highlights_id, p.search_result_reason,
       (p.observed_at at time zone 'Asia/Kolkata')::date as day,
       public.brand_key(coalesce(p.brand, '')) as brand_key,
       case when public.brand_key(coalesce(p.brand, '')) = '' then '(no brand)'
            else coalesce(a.brand, n.brand) end as brand_display,
       coalesce(p.sponsored, false) as is_paid,
       coalesce(btrim(p.offer), '') <> '' as has_offer,
       case when p.mrp_rs > 0 and p.selling_price_rs is not null
            then (p.mrp_rs - p.selling_price_rs) / p.mrp_rs end as discount_pct_calc,
       case when p.m is not null
            then coalesce(p.m[1]::numeric, 1) * p.m[2]::numeric
                 * case when lower(p.m[3]) in ('l', 'kg') then 1000 else 1 end end as pack_qty,
       case lower(p.m[3]) when 'ml' then 'ml' when 'l' then 'ml' when 'g' then 'g' when 'kg' then 'g' end as pack_unit,
       case when p.m is not null and p.selling_price_rs is not null
                 and coalesce(p.m[1]::numeric, 1) * p.m[2]::numeric > 0
            then p.selling_price_rs
                 / (coalesce(p.m[1]::numeric, 1) * p.m[2]::numeric
                    * case when lower(p.m[3]) in ('l', 'kg') then 1000 else 1 end) * 100 end as unit_price
from parsed p
left join public.brand_aliases a on a.alias_key = public.brand_key(coalesce(p.brand, ''))
left join names n on n.k = public.brand_key(coalesce(p.brand, ''));

-- 4.4: the filter list for one key: missing or null is empty (= all); anything but a list of text is an error.
create function public.f_list(f jsonb, k text)
returns text[]
language plpgsql
stable
set search_path = ''
as $$
begin
  if f -> k is null or jsonb_typeof(f -> k) = 'null' then
    return '{}';
  end if;
  if jsonb_typeof(f -> k) <> 'array'
     or exists (select 1 from jsonb_array_elements(f -> k) e where jsonb_typeof(e) <> 'string') then
    raise exception '% must be a list of text values.', k;
  end if;
  return array(select jsonb_array_elements_text(f -> k));
end;
$$;

-- 4.4: the optional cycle filter: null when missing, else a whole number.
create function public.f_cycle(f jsonb)
returns int
language plpgsql
stable
set search_path = ''
as $$
begin
  if f -> 'cycle' is null or jsonb_typeof(f -> 'cycle') = 'null' then
    return null;
  end if;
  if jsonb_typeof(f -> 'cycle') <> 'number' or (f ->> 'cycle')::numeric <> trunc((f ->> 'cycle')::numeric) then
    raise exception 'cycle must be a whole number.';
  end if;
  return (f ->> 'cycle')::int;
end;
$$;

-- 4.4: the checked date range. Every metric function starts here, so a malformed f gets one plain message.
-- With a cycle the dates are not required and are ignored: the range is the days that cycle's slots span
-- (today, if it has none).
create function public.f_range(f jsonb)
returns table (d1 date, d2 date)
language plpgsql
stable
set search_path = ''
as $$
declare
  c int;
  a date;
  b date;
begin
  if jsonb_typeof(f) is distinct from 'object' then
    raise exception 'Filters need "from" and "to" dates (YYYY-MM-DD).';
  end if;
  c := public.f_cycle(f);
  if c is not null then
    select min((r.observed_at at time zone 'Asia/Kolkata')::date), max((r.observed_at at time zone 'Asia/Kolkata')::date)
      into a, b
    from public.results r join public.runs u on u.run_id = r.run_id
    where u.cycle = c;
    return query select coalesce(a, (now() at time zone 'Asia/Kolkata')::date), coalesce(b, (now() at time zone 'Asia/Kolkata')::date);
    return;
  end if;
  if coalesce(f ->> 'from', '') !~ '^\d{4}-\d{2}-\d{2}$' or coalesce(f ->> 'to', '') !~ '^\d{4}-\d{2}-\d{2}$' then
    raise exception 'Filters need "from" and "to" dates (YYYY-MM-DD).';
  end if;
  begin
    a := (f ->> 'from')::date;
    b := (f ->> 'to')::date;
  exception when others then
    raise exception 'Filters need "from" and "to" dates (YYYY-MM-DD).';
  end;
  if a > b then
    raise exception 'The "from" date is after the "to" date.';
  end if;
  if b - a + 1 > 366 then
    raise exception 'The date range is longer than 366 days.';
  end if;
  return query select a, b;
end;
$$;

-- 4.4: the slots that match f (the days of from..to, or the runs of the cycle), before the top-N cap.
create function public.base_slots(f jsonb)
returns setof public.slots
language plpgsql
stable
set search_path = ''
as $$
declare
  r record;
  cyc int := public.f_cycle(f);
  regions text[] := public.f_list(f, 'regions');
  pins text[] := public.f_list(f, 'pins');
  cats text[] := public.f_list(f, 'categories');
  kws text[] := public.f_list(f, 'keywords');
  mts text[] := public.f_list(f, 'merchant_types');
begin
  select * into r from public.f_range(f);
  return query
    select s.* from public.slots s
    where (case when cyc is null then s.day between r.d1 and r.d2
                else s.run_id in (select u.run_id from public.runs u where u.cycle = cyc) end)
      and (cardinality(regions) = 0 or s.region = any (regions))
      and (cardinality(pins) = 0 or s.pin_code = any (pins))
      and (cardinality(cats) = 0 or s.category = any (cats))
      and (cardinality(kws) = 0 or s.keyword = any (kws))
      and (cardinality(mts) = 0 or s.merchant_type = any (mts));
end;
$$;

-- 4.1: N = the smallest top_n among the runs in the filtered slots (a run with top_n null counts as 10); 10 if none.
create function public.top_n_cap(f jsonb)
returns int
language sql
stable
set search_path = ''
as $$
  select coalesce(min(coalesce(r.top_n, 10)), 10)::int
  from public.runs r
  where r.run_id in (select b.run_id from public.base_slots(f) b)
$$;

-- 4.4: the filtered slots every metric works from: base_slots, keeping slot <= N.
create function public.filtered_slots(f jsonb)
returns setof public.slots
language plpgsql
stable
set search_path = ''
as $$
declare
  n int := public.top_n_cap(f);
begin
  return query select b.* from public.base_slots(f) b where b.slot <= n;
end;
$$;
```

- [ ] **Step 4: Run to see it pass, twice (rerunnable)**

```bash
T=/Users/shubhamkr/.claude/jobs/0b8f51aa/tmp/plancheck
$T/fresh.sh supabase/migrations/0001_init.sql supabase/migrations/0002_top_n.sql supabase/migrations/0003_dashboard_data.sql \
  && $T/p.sh -f supabase/tests/dashboard_checks.sql | tail -3 && $T/p.sh -f supabase/tests/dashboard_checks.sql | tail -3
```
Expected, both times: a row `dashboard checks passed | 0 | 0` (nothing left behind).

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/0003_dashboard_data.sql supabase/tests/dashboard_checks.sql
git commit -m "Dashboard data layer: brand_key, brand_aliases, slots view, filtered_slots

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Metrics: KPIs, share of search, trend (mixed keyword sets, spec 4.4a)

**Files:**
- Create: `supabase/migrations/0004_dashboard_metrics.sql`
- Modify: `supabase/tests/dashboard_checks.sql` (insert checks above the marker line)

**Interfaces:**
- Consumes: `filtered_slots`, `base_slots`, `top_n_cap`, `f_range`, `f_list`, `f_cycle` (Task 2); `runs.cycle`, `runs.started_at`. Fixture, `pg_temp.expect_error`, `pg_temp.near` (Task 2's test file).
- Produces (arguments `f jsonb`; rows ordered as noted). Rule numbers are spec 4.4a: 1 keyword-balanced shares, 2 like-for-like changes, 3 coverage, 4 latest reading per keyword x PIN.
  - `f_prev(f jsonb) returns jsonb`: `f` with `from`/`to` moved to the same number of days immediately before, or `cycle` - 1 when `f` has a cycle.
  - `latest_cycle() returns int` (newest `runs.cycle`), `cycle_days(c int) returns int` (days from the first to the last `started_at` India day of cycle `c`, inclusive; null if none), `cycle_window_days() returns int` (R: `cycle_days` of the newest cycle older than the newest one, else 18).
  - `m_kpis(f) returns table (top_n int, searches bigint, slots bigint, brands bigint, paid_share numeric, express_share numeric, lfl_paid_share numeric, lfl_paid_share_prev numeric, paid_share_change numeric, lfl_express_share numeric, lfl_express_share_prev numeric, express_share_change numeric, current_keywords bigint, current_pairs bigint, matched_keywords bigint, matched_pairs bigint)`, one row. The two headline shares are keyword-balanced over all current slots; `lfl_*` and `*_change` use only matched keyword x PIN pairs (null when there are none); counts have no change.
  - `m_sos_by_brand(f) returns table (brand text, slots bigint, organic_slots bigint, paid_slots bigint, total_slots bigint, keywords bigint, sos numeric, organic_sos numeric, paid_sos numeric, weighted_sos numeric)`, most slots first; slot counts are plain totals, the four shares keyword-balanced (brand SoS adds up to 1).
  - `m_sos_by_region(f) returns table (brand text, place text, place_kind text, slots bigint, place_slots bigint, keywords bigint, sos numeric)`; `place_kind` is `'region'`, or `'pin'` when exactly one region is filtered; keyword-balanced within the cell.
  - `m_sos_trend(f jsonb, brands text[]) returns table (period date, brand text, slots bigint, period_slots bigint, sos numeric, keywords_covered bigint)`; a point per India day (per ISO week, at the week's end, for ranges over 31 days; per day of the cycle when `f` has one), each reading the latest search per keyword x PIN in the R days ending there.
  - `m_filter_options(f) returns table (regions text[], pins text[], categories text[], keywords text[], merchant_types text[], keyword_categories jsonb)`, one row, ignoring every filter but the dates (or cycle); `keyword_categories` maps keyword to category.
  - `m_data_as_of() returns table (data_as_of timestamptz, latest_cycle int)`, one row.

- [ ] **Step 1: Write the failing test**

In `supabase/tests/dashboard_checks.sql` make two insertions.

(a) Immediately above the line `-- Fixture (hand-computed expected values in the checks below refer to these rows).` insert:

```sql
-- R falls back to 18 days until a cycle has completed (checked here, before the fixture adds completed cycles; skipped
-- on a database whose real runs already include a completed cycle).
do $$
begin
  if exists (select 1 from public.runs where cycle < (select max(cycle) from public.runs)) then
    raise notice 'skipped: this database already has a completed cycle (R = %)', public.cycle_window_days();
  else
    assert public.cycle_window_days() = 18, 'R must be 18 until a cycle has completed';
  end if;
end $$;
```

(b) Immediately above the line `-- >>> NEW CHECKS GO ABOVE THIS LINE <<<` (keep the marker line) insert:

```sql
-- m_kpis (spec 4.4a, 4.5): headline numbers from every slot of the period, shares keyword-balanced (rule 1),
-- changes like for like on matched keyword x PIN pairs (rule 2), coverage counts (rule 3).
-- January 2020 against December 2019 (the 31 days before). Keywords: kw1 (S1, S3, S4: 12 slots) and kw2 (S2: 3 slots).
do $$
declare
  jan constant jsonb := '{"from": "2020-01-01", "to": "2020-01-31"}';
  k record;
  c record;
begin
  select * into k from public.m_kpis(jan);
  assert k.top_n = 10, 'm_kpis: top_n';
  assert k.searches = 4 and k.slots = 15 and k.brands = 5, 'm_kpis: searches, slots, brands';
  -- Paid slots: kw1 3 of 12, kw2 1 of 3. The keyword-balanced share is (1/4 + 1/3) / 2 = 7/24, not the pooled 4/15.
  assert pg_temp.near(k.paid_share, 7.0 / 24), 'm_kpis: paid share is the mean over keywords';
  assert abs(k.paid_share - 4.0 / 15) > 0.01, 'm_kpis: paid share must differ from the pooled ratio here';
  -- Express slots: kw1 6 of 12, kw2 2 of 3: (1/2 + 2/3) / 2 = 7/12.
  assert pg_temp.near(k.express_share, 7.0 / 12), 'm_kpis: express share is the mean over keywords';
  -- Matched pairs: only (kw1, 900001) was searched in both periods (S1 in January, S0 in December).
  assert k.matched_pairs = 1 and k.matched_keywords = 1 and k.current_pairs = 4 and k.current_keywords = 2,
    'm_kpis: coverage is 1 of 2 keywords and 1 of 4 pairs';
  -- On that pair alone: January S1 paid 1 of 4, express 2 of 4; December S0 paid 1 of 2, express 2 of 2.
  assert pg_temp.near(k.lfl_paid_share, 0.25) and pg_temp.near(k.lfl_paid_share_prev, 0.5)
         and pg_temp.near(k.paid_share_change, -0.25), 'm_kpis: like-for-like paid share';
  assert pg_temp.near(k.lfl_express_share, 0.5) and pg_temp.near(k.lfl_express_share_prev, 1)
         and pg_temp.near(k.express_share_change, -0.5), 'm_kpis: like-for-like express share';

  -- The same two periods chosen as cycle 901 against cycle 900.
  select * into c from public.m_kpis('{"cycle": 901}');
  assert c.slots = 15 and pg_temp.near(c.paid_share, k.paid_share) and pg_temp.near(c.paid_share_change, -0.25)
         and c.matched_pairs = 1 and c.current_pairs = 4, 'm_kpis: cycle 901 against 900';

  -- No overlap: 16 January (S4: kw1, PIN 900003) against 15 January (nothing): changes empty, headline still there.
  select * into k from public.m_kpis('{"from": "2020-01-16", "to": "2020-01-16"}');
  assert k.slots = 5 and k.current_pairs = 1 and k.matched_pairs = 0 and k.matched_keywords = 0, 'm_kpis: no overlap coverage';
  assert k.paid_share_change is null and k.express_share_change is null and k.lfl_paid_share is null, 'm_kpis: no overlap, no change';
  assert pg_temp.near(k.paid_share, 0.2) and pg_temp.near(k.express_share, 0.4), 'm_kpis: no overlap, headline stays';

  -- January plus February: N falls to 2 and every number counts slots 1 and 2 only (5 searches, 10 slots).
  select * into k from public.m_kpis('{"from": "2020-01-01", "to": "2020-02-29"}');
  assert k.top_n = 2 and k.searches = 5 and k.slots = 10, 'm_kpis: N = 2 over January and February';
  -- A range with no slots: zeros, ratios null.
  select * into k from public.m_kpis('{"from": "2020-06-01", "to": "2020-06-30"}');
  assert k.slots = 0 and k.paid_share is null and k.express_share is null and k.top_n = 10 and k.current_keywords = 0,
    'm_kpis: empty range';
  perform pg_temp.expect_error('select * from public.m_kpis(''{}'')', 'Filters need "from" and "to" dates (YYYY-MM-DD).');
end $$;

-- m_sos_by_brand, keyword-balanced (rule 1). Per keyword (slots in kw1 = 12, in kw2 = 3):
-- Alpha 4 and 1, Beta 3 and 1, Dot & Key 2 and 1, Gamma 1 and 0, Minimalist 2 and 0 (alias joined).
-- SoS = mean of the per-keyword shares: Alpha (4/12 + 1/3)/2 = 1/3, Beta (3/12 + 1/3)/2 = 7/24, Dot & Key
-- (2/12 + 1/3)/2 = 1/4, Gamma 1/24, Minimalist 1/12 (the pooled ratios would be 5/15, 4/15, 3/15, 1/15, 2/15).
-- Weighted (sum of 1/slot, per keyword: all slots 372/60 in kw1 and 110/60 in kw2): Alpha (130/372 + 3/11)/2 ...
do $$
declare
  jan constant jsonb := '{"from": "2020-01-01", "to": "2020-01-31"}';
  a record;
  b record;
begin
  assert array(select brand from public.m_sos_by_brand(jan))
         = array['Tz Alpha', 'Tz Beta', 'Tz Dot & Key', 'Tz Minimalist', 'Tz Gamma'], 'm_sos_by_brand: order by slots';
  select * into a from public.m_sos_by_brand(jan) where brand = 'Tz Alpha';
  assert a.slots = 5 and a.organic_slots = 3 and a.paid_slots = 2 and a.total_slots = 15 and a.keywords = 2,
    'm_sos_by_brand: Alpha counts are plain totals';
  assert pg_temp.near(a.sos, 1.0 / 3) and pg_temp.near(a.organic_sos, 0.25) and pg_temp.near(a.paid_sos, 1.0 / 12),
    'm_sos_by_brand: Alpha SoS (organic 1/4, paid 1/12)';
  assert pg_temp.near(a.weighted_sos, (130.0 / 372 + 3.0 / 11) / 2), 'm_sos_by_brand: Alpha weighted SoS';
  select * into b from public.m_sos_by_brand(jan) where brand = 'Tz Beta';
  assert b.slots = 4 and b.organic_slots = 2 and b.paid_slots = 2, 'm_sos_by_brand: Beta counts';
  assert pg_temp.near(b.sos, 7.0 / 24) and abs(b.sos - 4.0 / 15) > 0.01, 'm_sos_by_brand: Beta SoS is 7/24, not the pooled 4/15';
  assert pg_temp.near(b.organic_sos, 1.0 / 12) and pg_temp.near(b.paid_sos, 5.0 / 24), 'm_sos_by_brand: Beta organic 1/12, paid 5/24';
  assert pg_temp.near(b.weighted_sos, (110.0 / 372 + 6.0 / 11) / 2), 'm_sos_by_brand: Beta weighted SoS';
  assert (select pg_temp.near(sos, 0.25) and pg_temp.near(weighted_sos, (45.0 / 372 + 2.0 / 11) / 2) and organic_slots = 3 and paid_slots = 0
          from public.m_sos_by_brand(jan) where brand = 'Tz Dot & Key'), 'm_sos_by_brand: Dot & Key (names joined)';
  assert (select pg_temp.near(sos, 1.0 / 24) and pg_temp.near(weighted_sos, (60.0 / 372) / 2)
          from public.m_sos_by_brand(jan) where brand = 'Tz Gamma'), 'm_sos_by_brand: Gamma';
  assert (select slots = 2 and pg_temp.near(sos, 1.0 / 12) and pg_temp.near(weighted_sos, (27.0 / 372) / 2)
          from public.m_sos_by_brand(jan) where brand = 'Tz Minimalist'), 'm_sos_by_brand: alias joined into Minimalist';
  assert (select pg_temp.near(sum(sos), 1) and pg_temp.near(sum(weighted_sos), 1) and pg_temp.near(sum(organic_sos) + sum(paid_sos), 1)
          from public.m_sos_by_brand(jan)), 'm_sos_by_brand: brand shares add up to 1';
  assert (select bool_and(pg_temp.near(sos, organic_sos + paid_sos)) from public.m_sos_by_brand(jan)),
    'm_sos_by_brand: organic plus paid is SoS';
  -- With one keyword filtered every rule gives the plain definition: Alpha 4 of 12, Beta 3 of 12.
  assert (select keywords = 1 and pg_temp.near(sos, 4.0 / 12) from public.m_sos_by_brand(jan || '{"keywords": ["tz kw1"]}') where brand = 'Tz Alpha'),
    'm_sos_by_brand: one keyword gives the plain share';
  assert (select pg_temp.near(sos, 0.25) from public.m_sos_by_brand(jan || '{"keywords": ["tz kw1"]}') where brand = 'Tz Beta'),
    'm_sos_by_brand: one keyword, Beta';
  assert (select pg_temp.near(sos, 1.0 / 3) from public.m_sos_by_brand('{"cycle": 901}') where brand = 'Tz Alpha'),
    'm_sos_by_brand: by cycle';
  assert (select sum(slots) = 10 from public.m_sos_by_brand('{"from": "2020-01-01", "to": "2020-02-29"}')),
    'm_sos_by_brand: N = 2 counts 10 slots';
end $$;

-- m_sos_by_region: brand x region; brand x PIN when exactly one region is filtered. Keyword-balanced within the cell.
-- TzR1 has kw1 7 slots (S1, S3) and kw2 3 slots; TzR2 has kw1 5 slots (S4).
do $$
declare
  jan constant jsonb := '{"from": "2020-01-01", "to": "2020-01-31"}';
begin
  assert (select count(*) = 8 and min(place_kind) = 'region' and max(place_kind) = 'region'
          from public.m_sos_by_region(jan)), 'm_sos_by_region: 8 brand-region rows';
  assert (select slots = 4 and place_slots = 10 and keywords = 2 and pg_temp.near(sos, (3.0 / 7 + 1.0 / 3) / 2)
          from public.m_sos_by_region(jan) where brand = 'Tz Alpha' and place = 'TzR1'), 'm_sos_by_region: Alpha in TzR1 is 8/21';
  assert (select slots = 1 and place_slots = 5 and keywords = 1 and pg_temp.near(sos, 0.2)
          from public.m_sos_by_region(jan) where brand = 'Tz Alpha' and place = 'TzR2'), 'm_sos_by_region: Alpha in TzR2';
  assert (select slots = 2 and pg_temp.near(sos, 0.4)
          from public.m_sos_by_region(jan) where brand = 'Tz Minimalist' and place = 'TzR2'), 'm_sos_by_region: alias joined';
  assert (select pg_temp.near(sum(sos), 1) from public.m_sos_by_region(jan) where place = 'TzR1'), 'm_sos_by_region: a region adds up to 1';
  -- Exactly one region: PINs. PIN 900001: kw1 4 slots (S1), kw2 3 slots (S2); PIN 900002: kw1 3 slots (S3).
  assert (select count(*) = 6 and min(place_kind) = 'pin' and max(place_kind) = 'pin'
          from public.m_sos_by_region(jan || '{"regions": ["TzR1"]}')), 'm_sos_by_region: one region gives PINs';
  assert (select slots = 3 and place_slots = 7 and pg_temp.near(sos, (2.0 / 4 + 1.0 / 3) / 2)
          from public.m_sos_by_region(jan || '{"regions": ["TzR1"]}') where brand = 'Tz Alpha' and place = '900001'),
    'm_sos_by_region: Alpha in PIN 900001 is 5/12';
  assert (select pg_temp.near(sos, 1.0 / 3) and keywords = 1
          from public.m_sos_by_region(jan || '{"regions": ["TzR1"]}') where brand = 'Tz Alpha' and place = '900002'),
    'm_sos_by_region: Alpha in PIN 900002';
  assert (select min(place_kind) = 'region' from public.m_sos_by_region(jan || '{"regions": ["TzR1", "TzR2"]}')),
    'm_sos_by_region: two regions stay regions';
end $$;

-- m_sos_trend (rule 4). R = 7 here (cycle_window_days: the latest completed cycle is 901, 10 to 16 January).
-- Each point takes, per keyword x PIN pair, its latest search in the R days ending on it, then keyword-balanced shares.
do $$
declare
  brands constant text[] := array['Tz Alpha', 'Tz Gamma', 'Tz Nobody'];
  jan constant jsonb := '{"from": "2020-01-02", "to": "2020-02-01"}';
begin
  assert public.latest_cycle() = 902 and public.cycle_days(901) = 7 and public.cycle_days(900) = 1
         and public.cycle_days(999999) is null, 'cycle helpers';
  assert public.cycle_window_days() = 7, 'R is the length of the latest completed cycle (901: 7 days)';

  -- 31 days (2 January to 1 February): points on the 10th, 14th, 16th (days with slots).
  assert (select count(*) = 9 from public.m_sos_trend(jan, brands)), 'm_sos_trend: 3 days x 3 brands';
  -- 10th: S1 (kw1, 4 slots) and S2 (kw2, 3 slots): Alpha (2/4 + 1/3)/2 = 5/12.
  assert (select slots = 3 and period_slots = 7 and keywords_covered = 2 and pg_temp.near(sos, 5.0 / 12)
          from public.m_sos_trend(jan, brands) where period = date '2020-01-10' and brand = 'Tz Alpha'), 'm_sos_trend: Alpha on the 10th';
  -- 14th (India day, not the UTC day): S1, S2 still inside the window, plus S3: kw1 7 slots, kw2 3. Alpha (3/7 + 1/3)/2.
  assert (select slots = 4 and period_slots = 10 and pg_temp.near(sos, (3.0 / 7 + 1.0 / 3) / 2)
          from public.m_sos_trend(jan, brands) where period = date '2020-01-14' and brand = 'Tz Alpha'), 'm_sos_trend: Alpha on the 14th';
  assert (select slots = 1 and pg_temp.near(sos, 1.0 / 14)
          from public.m_sos_trend(jan, brands) where period = date '2020-01-14' and brand = 'Tz Gamma'), 'm_sos_trend: Gamma on the 14th';
  -- 16th: S4 joins: kw1 12 slots, kw2 3. Alpha (4/12 + 1/3)/2 = 1/3; Gamma (1/12)/2 = 1/24.
  assert (select slots = 5 and period_slots = 15 and pg_temp.near(sos, 1.0 / 3)
          from public.m_sos_trend(jan, brands) where period = date '2020-01-16' and brand = 'Tz Alpha'), 'm_sos_trend: Alpha on the 16th';
  assert (select pg_temp.near(sos, 1.0 / 24) from public.m_sos_trend(jan, brands) where period = date '2020-01-16' and brand = 'Tz Gamma'),
    'm_sos_trend: Gamma on the 16th';
  assert (select slots = 0 and sos = 0 and keywords_covered = 2 from public.m_sos_trend(jan, brands)
          where period = date '2020-01-16' and brand = 'Tz Nobody'), 'm_sos_trend: a brand with no slots gets 0';

  -- The window reaches back before "from": 12 to 31 January still sees S1 and S2 (10 January) on the 14th.
  assert (select count(*) = 6 and bool_and(period in (date '2020-01-14', date '2020-01-16'))
          from public.m_sos_trend('{"from": "2020-01-12", "to": "2020-01-31"}', brands)), 'm_sos_trend: points are inside the range';
  assert (select pg_temp.near(sos, (3.0 / 7 + 1.0 / 3) / 2)
          from public.m_sos_trend('{"from": "2020-01-12", "to": "2020-01-31"}', brands)
          where period = date '2020-01-14' and brand = 'Tz Alpha'), 'm_sos_trend: look-back before from';

  -- With a cycle the points are the days of that cycle.
  assert (select count(*) = 9 and pg_temp.near(max(sos) filter (where brand = 'Tz Alpha' and period = date '2020-01-16'), 1.0 / 3)
          from public.m_sos_trend('{"cycle": 901}', brands)), 'm_sos_trend: by cycle';

  -- 32 days (1 January to 1 February): per ISO week, at the week's end. Week of 6 January ends on the 12th (S1, S2:
  -- Alpha 5/12). Week of 13 January ends on the 19th: the window (13 to 19) has lost S1 and S2, so only S3 and S4 are
  -- read: kw1 8 slots, one keyword covered, Alpha 2/8, Gamma 1/8.
  assert (select count(*) = 6 from public.m_sos_trend('{"from": "2020-01-01", "to": "2020-02-01"}', brands)),
    'm_sos_trend: 32 days gives 2 weeks x 3 brands';
  assert (select slots = 3 and keywords_covered = 2 and pg_temp.near(sos, 5.0 / 12)
          from public.m_sos_trend('{"from": "2020-01-01", "to": "2020-02-01"}', brands)
          where period = date '2020-01-12' and brand = 'Tz Alpha'), 'm_sos_trend: week ending the 12th';
  assert (select slots = 2 and period_slots = 8 and keywords_covered = 1 and pg_temp.near(sos, 0.25)
          from public.m_sos_trend('{"from": "2020-01-01", "to": "2020-02-01"}', brands)
          where period = date '2020-01-19' and brand = 'Tz Alpha'), 'm_sos_trend: week ending the 19th, window has lost S1 and S2';
  assert (select pg_temp.near(sos, 0.125) from public.m_sos_trend('{"from": "2020-01-01", "to": "2020-02-01"}', brands)
          where period = date '2020-01-19' and brand = 'Tz Gamma'), 'm_sos_trend: Gamma in the week ending the 19th';
end $$;

-- m_sos_trend, April: the pair kw1/900001 is searched on 1 April (A) and again on 3 April (C); kw2 at 900002 on the
-- 2nd (B); kw2 at 900003 on the 12th (D). Brands Alpha, Beta, Gamma; R = 7.
do $$
declare
  brands constant text[] := array['Tz Alpha', 'Tz Beta', 'Tz Gamma'];
  apr constant jsonb := '{"from": "2020-04-01", "to": "2020-04-30"}';
begin
  assert (select count(*) = 12 from public.m_sos_trend(apr, brands)), 'April: 4 points x 3 brands';
  -- 1 April: A only (kw1): Alpha 1/2, Beta 1/2.
  assert (select keywords_covered = 1 and period_slots = 2 and pg_temp.near(sos, 0.5)
          from public.m_sos_trend(apr, brands) where period = date '2020-04-01' and brand = 'Tz Alpha'), 'April 1: Alpha';
  assert (select sos = 0 from public.m_sos_trend(apr, brands) where period = date '2020-04-01' and brand = 'Tz Gamma'), 'April 1: Gamma';
  -- 2 April: A (kw1) and B (kw2): Alpha (1/2 + 1/2)/2, Beta (1/2 + 0)/2, Gamma (0 + 1/2)/2.
  assert (select keywords_covered = 2 and period_slots = 4 and pg_temp.near(sos, 0.5)
          from public.m_sos_trend(apr, brands) where period = date '2020-04-02' and brand = 'Tz Alpha'), 'April 2: Alpha';
  assert (select pg_temp.near(sos, 0.25) from public.m_sos_trend(apr, brands) where period = date '2020-04-02' and brand = 'Tz Beta'), 'April 2: Beta';
  -- 3 April: C replaces A for the pair (latest reading), B stays: Alpha (0 + 1/2)/2, Beta (1/2 + 0)/2, Gamma (1/2 + 1/2)/2.
  assert (select slots = 1 and period_slots = 4 and pg_temp.near(sos, 0.25)
          from public.m_sos_trend(apr, brands) where period = date '2020-04-03' and brand = 'Tz Alpha'), 'April 3: Alpha (A no longer counts)';
  assert (select pg_temp.near(sos, 0.5) from public.m_sos_trend(apr, brands) where period = date '2020-04-03' and brand = 'Tz Gamma'), 'April 3: Gamma';
  -- 12 April: the window (6 to 12) has lost A, B and C; only D is read: kw2, Alpha 1/2, Beta 1/2.
  assert (select keywords_covered = 1 and period_slots = 2 and pg_temp.near(sos, 0.5)
          from public.m_sos_trend(apr, brands) where period = date '2020-04-12' and brand = 'Tz Beta'), 'April 12: only D is left';
  -- Weekly (1 April to 2 May): points 5 April (reads B and C, same as the 3rd) and 12 April.
  assert (select count(*) = 6 and min(period) = date '2020-04-05' and max(period) = date '2020-04-12'
          from public.m_sos_trend('{"from": "2020-04-01", "to": "2020-05-02"}', brands)), 'April weekly: two points';
  assert (select pg_temp.near(sos, 0.25) from public.m_sos_trend('{"from": "2020-04-01", "to": "2020-05-02"}', brands)
          where period = date '2020-04-05' and brand = 'Tz Alpha'), 'April weekly: the 5th';
end $$;

-- m_filter_options and m_data_as_of.
do $$
declare
  o record;
begin
  select * into o from public.m_filter_options('{"from": "2020-01-01", "to": "2020-01-31", "regions": ["TzR2"]}');
  assert o.regions = array['TzR1', 'TzR2'], 'm_filter_options: regions (other filters ignored)';
  assert o.pins = array['900001', '900002', '900003'], 'm_filter_options: pins';
  assert o.categories = array['Tz C1', 'Tz C2'], 'm_filter_options: categories';
  assert o.keywords = array['tz kw1', 'tz kw2'], 'm_filter_options: keywords';
  assert o.merchant_types = array['express', 'longtail', 'super_longtail'], 'm_filter_options: merchant types (null left out)';
  assert o.keyword_categories = '{"tz kw1": "Tz C1", "tz kw2": "Tz C2"}'::jsonb, 'm_filter_options: keyword to category';
  select * into o from public.m_filter_options('{"cycle": 901}');
  assert o.regions = array['TzR1', 'TzR2'] and o.keywords = array['tz kw1', 'tz kw2'], 'm_filter_options: by cycle';
  select * into o from public.m_filter_options('{"from": "2020-06-01", "to": "2020-06-30"}');
  assert o.regions = '{}' and o.keywords = '{}' and o.keyword_categories = '{}'::jsonb, 'm_filter_options: empty range gives empty lists';

  insert into public.runs (run_id, status, pushed_at) values ('test-dash-asof', 'done', '2099-01-01T00:00:00Z');
  assert (select data_as_of = timestamptz '2099-01-01T00:00:00Z' and latest_cycle = 902 from public.m_data_as_of()),
    'm_data_as_of: latest push and newest cycle';
  delete from public.runs where run_id = 'test-dash-asof';
end $$;
```

- [ ] **Step 2: Run to see it fail**

```bash
T=/Users/shubhamkr/.claude/jobs/0b8f51aa/tmp/plancheck
$T/fresh.sh supabase/migrations/0001_init.sql supabase/migrations/0002_top_n.sql supabase/migrations/0003_dashboard_data.sql \
  && $T/p.sh -f supabase/tests/dashboard_checks.sql 2>&1 | grep ERROR
```
Expected: `ERROR:  function public.cycle_window_days() does not exist`.

- [ ] **Step 3: Implement**

Create `supabase/migrations/0004_dashboard_metrics.sql`:

```sql
-- Part 2 of 4: market dashboard. Spec: docs/superpowers/specs/2026-12-18-market-dashboard-design.md, sections 4.4a
-- and 4.5 (first half). Every function: security invoker (the default), stable, set search_path = ''. Ratios are
-- 0 to 1. Rule 1 of 4.4a ("keyword-balanced"): a share over "all slots" is computed per keyword first, then
-- averaged over the keywords in the filtered slots, each keyword counting once.
-- Applied through the Supabase connector; kept here so the project can be rebuilt.

-- Previous period: the same number of days immediately before "from", or cycle - 1 when f has a cycle.
create function public.f_prev(f jsonb)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select case when public.f_cycle(f) is not null
              then f || jsonb_build_object('cycle', public.f_cycle(f) - 1)
              else f || jsonb_build_object('from', r.d1 - (r.d2 - r.d1 + 1), 'to', r.d1 - 1) end
  from public.f_range(f) r
$$;

-- The newest keyword rotation cycle any run belongs to (null when no run has one).
create function public.latest_cycle()
returns int
language sql
stable
set search_path = ''
as $$
  select max(cycle) from public.runs
$$;

-- Length in days (first run day to last run day, India days, inclusive) of one cycle; null if it has no run.
create function public.cycle_days(c int)
returns int
language sql
stable
set search_path = ''
as $$
  select (max((started_at at time zone 'Asia/Kolkata')::date) - min((started_at at time zone 'Asia/Kolkata')::date) + 1)::int
  from public.runs
  where cycle = c and started_at is not null
$$;

-- R of rule 4: the length of the latest completed cycle (any cycle older than the newest one); 18 until one exists.
create function public.cycle_window_days()
returns int
language sql
stable
set search_path = ''
as $$
  select coalesce(public.cycle_days((select max(cycle) from public.runs where cycle < public.latest_cycle())), 18)
$$;

-- One row. Headline numbers use every slot of the current period; the two shares are keyword-balanced (rule 1).
-- Changes are like for like (rule 2): both sides use only the matched keyword x PIN pairs, those searched in both
-- periods; no matched pair gives null changes. Counts have no change (the rotation drives them). Coverage (rule 3):
-- keywords and pairs, matched against current. N = the top N used (spec 4.1).
create function public.m_kpis(f jsonb)
returns table (
  top_n int, searches bigint, slots bigint, brands bigint, paid_share numeric, express_share numeric,
  lfl_paid_share numeric, lfl_paid_share_prev numeric, paid_share_change numeric,
  lfl_express_share numeric, lfl_express_share_prev numeric, express_share_change numeric,
  current_keywords bigint, current_pairs bigint, matched_keywords bigint, matched_pairs bigint
)
language sql
stable
set search_path = ''
as $$
  with cur as (
    select run_id, pin_code, keyword, brand_display, is_paid as paid, merchant_type is not distinct from 'express' as express
    from public.filtered_slots(f)
  ), prev as (
    select pin_code, keyword, is_paid as paid, merchant_type is not distinct from 'express' as express
    from public.filtered_slots(public.f_prev(f))
  ), matched as (
    select distinct c.keyword, c.pin_code from cur c join prev p on p.keyword = c.keyword and p.pin_code = c.pin_code
  ), hc as (
    select keyword, avg(paid::int) as paid, avg(express::int) as express from cur group by keyword
  ), lc as (
    select c.keyword, avg(c.paid::int) as paid, avg(c.express::int) as express
    from cur c join matched m on m.keyword = c.keyword and m.pin_code = c.pin_code group by c.keyword
  ), lp as (
    select p.keyword, avg(p.paid::int) as paid, avg(p.express::int) as express
    from prev p join matched m on m.keyword = p.keyword and m.pin_code = p.pin_code group by p.keyword
  )
  select public.top_n_cap(f),
         (select count(distinct (run_id, pin_code, keyword)) from cur),
         (select count(*) from cur),
         (select count(distinct brand_display) filter (where brand_display <> '(no brand)') from cur),
         (select avg(paid) from hc), (select avg(express) from hc),
         (select avg(paid) from lc), (select avg(paid) from lp), (select avg(paid) from lc) - (select avg(paid) from lp),
         (select avg(express) from lc), (select avg(express) from lp), (select avg(express) from lc) - (select avg(express) from lp),
         (select count(distinct keyword) from cur),
         (select count(distinct (keyword, pin_code)) from cur),
         (select count(distinct keyword) from matched),
         (select count(*) from matched)
$$;

-- One row per brand, most slots first. The slot counts are plain totals; the four shares are keyword-balanced:
-- SoS = mean over keywords of (brand slots / all slots in the keyword); organic and paid SoS likewise (they add up
-- to SoS); weighted SoS = mean over keywords of (sum of 1/slot over the brand's slots / sum of 1/slot over all slots
-- in the keyword). All brands' SoS add up to 1. keywords = how many keywords were averaged.
create function public.m_sos_by_brand(f jsonb)
returns table (
  brand text, slots bigint, organic_slots bigint, paid_slots bigint, total_slots bigint, keywords bigint,
  sos numeric, organic_sos numeric, paid_sos numeric, weighted_sos numeric
)
language sql
stable
set search_path = ''
as $$
  with s as (select brand_display, keyword, is_paid, slot from public.filtered_slots(f)),
  kd as (select keyword, count(*) as n, sum(1.0 / slot) as w from s group by keyword),
  nk as (select count(*) as n from kd),
  kb as (
    select brand_display, keyword, count(*) as n, count(*) filter (where not is_paid) as o,
           count(*) filter (where is_paid) as p, sum(1.0 / slot) as w
    from s group by brand_display, keyword
  )
  select kb.brand_display, sum(kb.n)::bigint, sum(kb.o)::bigint, sum(kb.p)::bigint, (select sum(n) from kd)::bigint, nk.n,
         sum(kb.n::numeric / kd.n) / nk.n,
         sum(kb.o::numeric / kd.n) / nk.n,
         sum(kb.p::numeric / kd.n) / nk.n,
         sum(kb.w / kd.w) / nk.n
  from kb join kd on kd.keyword = kb.keyword, nk
  group by kb.brand_display, nk.n
  order by sum(kb.n) desc, kb.brand_display
$$;

-- Brand x region; brand x PIN when exactly one region is filtered. SoS within that region or PIN, keyword-balanced
-- within the cell (keywords = how many keywords the cell has).
create function public.m_sos_by_region(f jsonb)
returns table (
  brand text, place text, place_kind text, slots bigint, place_slots bigint, keywords bigint, sos numeric
)
language sql
stable
set search_path = ''
as $$
  with s as (
    select brand_display, keyword,
           case when cardinality(public.f_list(f, 'regions')) = 1 then pin_code else region end as place
    from public.filtered_slots(f)
  ),
  pd as (select place, keyword, count(*) as n from s group by place, keyword),
  pk as (select place, count(*) as nk, sum(n) as n from pd group by place),
  pb as (select brand_display, place, keyword, count(*) as n from s group by brand_display, place, keyword)
  select pb.brand_display, pb.place,
         case when cardinality(public.f_list(f, 'regions')) = 1 then 'pin' else 'region' end,
         sum(pb.n)::bigint, pk.n::bigint, pk.nk, sum(pb.n::numeric / pd.n) / pk.nk
  from pb
  join pd on pd.place is not distinct from pb.place and pd.keyword = pb.keyword
  join pk on pk.place is not distinct from pb.place
  group by pb.brand_display, pb.place, pk.n, pk.nk
  order by pb.place, sum(pb.n) desc, pb.brand_display
$$;

-- Trend (rule 4). Points: each India day with slots in the range, or, when the range is longer than 31 days, each ISO
-- week (Monday start) with slots, at the week's end (clamped to the range end). Each point reads, for every keyword x
-- PIN pair, its latest search inside the R days ending on the point (R = cycle_window_days()), then shares as in
-- rule 1. The window reaches back before "from". With a cycle in f the points are the days of that cycle. Every
-- point has a row for every given brand (0 when it has no slot); keywords_covered = keywords behind the point.
create function public.m_sos_trend(f jsonb, brands text[])
returns table (
  period date, brand text, slots bigint, period_slots bigint, sos numeric, keywords_covered bigint
)
language plpgsql
stable
set search_path = ''
as $$
declare
  r record;
  rdays int := public.cycle_window_days();
  cap int := public.top_n_cap(f);
  weekly boolean;
  src jsonb;
begin
  select * into r from public.f_range(f);
  weekly := r.d2 - r.d1 + 1 > 31;
  src := case when public.f_cycle(f) is not null then f
              else f || jsonb_build_object('from', r.d1 - (rdays - 1), 'to', r.d2) end;
  return query
  with s as (select * from public.base_slots(src) b where b.slot <= cap),
  srch as (
    select run_id, pin_code, keyword, min(observed_at) as at, min(day) as day from s group by run_id, pin_code, keyword
  ),
  pts as (
    select distinct case when weekly then least(date_trunc('week', day)::date + 6, r.d2) else day end as t
    from s where day between r.d1 and r.d2
  ),
  latest as (
    select p.t, l.run_id, l.pin_code, l.keyword
    from pts p
    cross join lateral (
      select distinct on (sr.keyword, sr.pin_code) sr.run_id, sr.pin_code, sr.keyword
      from srch sr
      where sr.day between p.t - (rdays - 1) and p.t
      order by sr.keyword, sr.pin_code, sr.at desc, sr.run_id desc
    ) l
  ),
  ls as (
    select la.t, s.keyword, s.brand_display
    from latest la join s on s.run_id = la.run_id and s.pin_code = la.pin_code and s.keyword = la.keyword
  ),
  kd as (select t, keyword, count(*) as n from ls group by t, keyword),
  kn as (select t, count(*) as nk, sum(n) as n from kd group by t),
  kb as (select t, keyword, brand_display, count(*) as n from ls group by t, keyword, brand_display)
  select p.t, g.brand,
         coalesce((select sum(kb.n) from kb where kb.t = p.t and kb.brand_display = g.brand), 0)::bigint,
         kn.n::bigint,
         coalesce((select sum(kb.n::numeric / kd.n) from kb join kd on kd.t = kb.t and kd.keyword = kb.keyword
                   where kb.t = p.t and kb.brand_display = g.brand), 0) / kn.nk,
         kn.nk
  from pts p cross join unnest(brands) as g(brand) join kn on kn.t = p.t
  order by p.t, g.brand;
end;
$$;

-- One row: the distinct values in the date range (or cycle), for the filter menus. Other filters are ignored on
-- purpose, so a menu never shrinks to what is already picked. keyword_categories maps each keyword to its category,
-- so the page can narrow the keyword menu to one category.
create function public.m_filter_options(f jsonb)
returns table (
  regions text[], pins text[], categories text[], keywords text[], merchant_types text[], keyword_categories jsonb
)
language sql
stable
set search_path = ''
as $$
  with s as (
    select * from public.base_slots(jsonb_strip_nulls(jsonb_build_object('from', f -> 'from', 'to', f -> 'to', 'cycle', f -> 'cycle')))
  ), kc as (
    select keyword, min(category) as category from s where keyword is not null group by keyword
  )
  select coalesce((select array_agg(distinct region) filter (where region is not null) from s), '{}'),
         coalesce((select array_agg(distinct pin_code) filter (where pin_code is not null) from s), '{}'),
         coalesce((select array_agg(distinct category) filter (where category is not null) from s), '{}'),
         coalesce((select array_agg(distinct keyword) filter (where keyword is not null) from s), '{}'),
         coalesce((select array_agg(distinct merchant_type) filter (where merchant_type is not null) from s), '{}'),
         coalesce((select jsonb_object_agg(keyword, category) from kc), '{}'::jsonb)
$$;

-- One row: the latest push, and the newest keyword rotation cycle (for the page's "This cycle vs last cycle").
create function public.m_data_as_of()
returns table (data_as_of timestamptz, latest_cycle int)
language sql
stable
set search_path = ''
as $$
  select max(pushed_at), public.latest_cycle() from public.runs
$$;
```

- [ ] **Step 4: Run to see it pass**

```bash
T=/Users/shubhamkr/.claude/jobs/0b8f51aa/tmp/plancheck
$T/fresh.sh supabase/migrations/0001_init.sql supabase/migrations/0002_top_n.sql supabase/migrations/0003_dashboard_data.sql supabase/migrations/0004_dashboard_metrics.sql \
  && $T/p.sh -f supabase/tests/dashboard_checks.sql | tail -3
```
Expected: `dashboard checks passed | 0 | 0`.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/0004_dashboard_metrics.sql supabase/tests/dashboard_checks.sql
git commit -m "Dashboard metrics: keyword-balanced share of search, like-for-like KPIs, latest-reading trend, filter options

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Metrics: ads, promotions, price, packs, stores, explore

**Files:**
- Create: `supabase/migrations/0005_dashboard_metrics_more.sql`
- Modify: `supabase/tests/dashboard_checks.sql` (insert checks above the marker line)

**Interfaces:**
- Consumes: Task 2 helpers and fixture; `slots` columns.
- Produces (argument `f jsonb`):
  - `m_ad_pressure_by_keyword(f) returns table (keyword text, category text, searches bigint, slots bigint, paid_slots bigint, paid_share numeric, paid_first_searches bigint, paid_first_rate numeric)`, highest paid share first.
  - `m_paid_by_brand(f) returns table (brand text, slots bigint, paid_slots bigint, all_paid_slots bigint, share_of_paid numeric, ad_dependence numeric)`, only brands with paid slots.
  - `m_brand_ad_intensity_by_region(f) returns table (brand text, region text, slots bigint, paid_slots bigint, region_paid_slots bigint, ad_intensity numeric, share_of_paid numeric)`.
  - `m_promotion_mix(f) returns table (brand text, region text, slots bigint, paid_only bigint, offer_only bigint, both_paid_and_offer bigint, neither bigint)`.
  - `m_discount_by_brand(f) returns table (brand text, slots bigint, listings bigint, median numeric, p25 numeric, p75 numeric, min numeric, max numeric)`.
  - `m_price_index(f) returns table (brand text, unit text, price_index numeric, median_unit_price numeric, priced_slots bigint, left_out_slots bigint)`.
  - `m_pack_size(f) returns table (keyword text, place text, place_kind text, pack_size text, pack_qty numeric, pack_unit text, pack_slots bigint, cell_slots bigint, share numeric)`; ties go to the smaller pack.
  - `m_brand_pack_size(f) returns table (brand text, keyword text, pack_size text, pack_qty numeric, pack_unit text, pack_slots bigint, brand_slots bigint, share numeric)`.
  - `m_dark_store_mix(f) returns table (brand text, slots bigint, express_slots bigint, longtail_slots bigint, super_longtail_slots bigint, other_slots bigint, express_share numeric, brand_express_stores bigint, all_express_stores bigint, store_reach numeric)`.
  - `m_stores_by_pin(f) returns table (pin_code text, region text, merchant_store_id text, merchant_type text, searches bigint, slots bigint, first_day date, last_day date)`.
  - `m_explore(f jsonb, page int, page_size int) returns setof slots`; `page` counts from 1; `page_size` 1 to 500.

- [ ] **Step 1: Write the failing test**

In `supabase/tests/dashboard_checks.sql`, insert the following immediately above the marker line (below Task 3's checks; keep the marker):

```sql
-- m_ad_pressure_by_keyword, m_paid_by_brand, m_brand_ad_intensity_by_region, m_promotion_mix.
do $$
declare
  jan constant jsonb := '{"from": "2020-01-01", "to": "2020-01-31"}';
begin
  -- kw1: 3 searches, 12 slots, 3 paid; slot 1 paid in 2 searches (S1, S4). kw2: 1 search, 3 slots, 1 paid, slot 1 paid.
  assert (select searches = 3 and slots = 12 and paid_slots = 3 and pg_temp.near(paid_share, 0.25)
                 and paid_first_searches = 2 and pg_temp.near(paid_first_rate, 2.0 / 3) and category = 'Tz C1'
          from public.m_ad_pressure_by_keyword(jan) where keyword = 'tz kw1'), 'm_ad_pressure_by_keyword: kw1';
  assert (select searches = 1 and slots = 3 and paid_slots = 1 and pg_temp.near(paid_share, 1.0 / 3)
                 and paid_first_searches = 1 and pg_temp.near(paid_first_rate, 1) and category = 'Tz C2'
          from public.m_ad_pressure_by_keyword(jan) where keyword = 'tz kw2'), 'm_ad_pressure_by_keyword: kw2';
  assert array(select keyword from public.m_ad_pressure_by_keyword(jan)) = array['tz kw2', 'tz kw1'],
    'm_ad_pressure_by_keyword: highest paid share first';

  -- Paid slots: Alpha 2 (of 5 slots), Beta 2 (of 4); 4 in all. Brands with no paid slot are left out.
  assert (select count(*) = 2 from public.m_paid_by_brand(jan)), 'm_paid_by_brand: two brands buy ads';
  assert (select slots = 5 and paid_slots = 2 and all_paid_slots = 4 and pg_temp.near(share_of_paid, 0.5)
                 and pg_temp.near(ad_dependence, 0.4) from public.m_paid_by_brand(jan) where brand = 'Tz Alpha'),
    'm_paid_by_brand: Alpha';
  assert (select slots = 4 and pg_temp.near(share_of_paid, 0.5) and pg_temp.near(ad_dependence, 0.5)
          from public.m_paid_by_brand(jan) where brand = 'Tz Beta'), 'm_paid_by_brand: Beta';

  -- TzR1 has 3 paid slots (Alpha S1:1, Beta S2:1, Alpha S3:2); TzR2 has 1 (Beta S4:1).
  assert (select count(*) = 8 from public.m_brand_ad_intensity_by_region(jan)), 'm_brand_ad_intensity_by_region: 8 rows';
  assert (select slots = 4 and paid_slots = 2 and region_paid_slots = 3 and pg_temp.near(ad_intensity, 0.5)
                 and pg_temp.near(share_of_paid, 2.0 / 3)
          from public.m_brand_ad_intensity_by_region(jan) where brand = 'Tz Alpha' and region = 'TzR1'),
    'm_brand_ad_intensity_by_region: Alpha in TzR1';
  assert (select pg_temp.near(ad_intensity, 1.0 / 3) and pg_temp.near(share_of_paid, 1.0 / 3)
          from public.m_brand_ad_intensity_by_region(jan) where brand = 'Tz Beta' and region = 'TzR1'),
    'm_brand_ad_intensity_by_region: Beta in TzR1';
  assert (select ad_intensity = 0 and share_of_paid = 0 and region_paid_slots = 1
          from public.m_brand_ad_intensity_by_region(jan) where brand = 'Tz Alpha' and region = 'TzR2'),
    'm_brand_ad_intensity_by_region: Alpha in TzR2 buys none';
  assert (select pg_temp.near(ad_intensity, 1) and pg_temp.near(share_of_paid, 1)
          from public.m_brand_ad_intensity_by_region(jan) where brand = 'Tz Beta' and region = 'TzR2'),
    'm_brand_ad_intensity_by_region: Beta in TzR2';

  -- Alpha in TzR1: paid only S3:2, offer only S1:3, both S1:1, neither S2:2. Beta in TzR1: both S2:1; S1:2 and S3:3
  -- (offer is an empty string) have neither. Beta in TzR2: both S4:1.
  assert (select slots = 4 and paid_only = 1 and offer_only = 1 and both_paid_and_offer = 1 and neither = 1
          from public.m_promotion_mix(jan) where brand = 'Tz Alpha' and region = 'TzR1'), 'm_promotion_mix: Alpha in TzR1';
  assert (select slots = 3 and paid_only = 0 and offer_only = 0 and both_paid_and_offer = 1 and neither = 2
          from public.m_promotion_mix(jan) where brand = 'Tz Beta' and region = 'TzR1'), 'm_promotion_mix: Beta in TzR1';
  assert (select slots = 1 and both_paid_and_offer = 1
          from public.m_promotion_mix(jan) where brand = 'Tz Beta' and region = 'TzR2'), 'm_promotion_mix: Beta in TzR2';
  assert (select bool_and(slots = paid_only + offer_only + both_paid_and_offer + neither) and sum(slots) = 15
          from public.m_promotion_mix(jan)), 'm_promotion_mix: the four parts add up to all slots';
end $$;

-- m_discount_by_brand (discount = (MRP - price) / MRP): Alpha .2 .1 .1 .12 .05; Beta 0 0 .1 .2; Minimalist 0 .1.
do $$
declare
  jan constant jsonb := '{"from": "2020-01-01", "to": "2020-01-31"}';
begin
  assert (select slots = 5 and listings = 5 and pg_temp.near(median, 0.1) and pg_temp.near(p25, 0.1)
                 and pg_temp.near(p75, 0.12) and pg_temp.near(min, 0.05) and pg_temp.near(max, 0.2)
          from public.m_discount_by_brand(jan) where brand = 'Tz Alpha'), 'm_discount_by_brand: Alpha';
  assert (select listings = 4 and pg_temp.near(median, 0.05) and pg_temp.near(p25, 0) and pg_temp.near(p75, 0.125)
                 and min = 0 and pg_temp.near(max, 0.2)
          from public.m_discount_by_brand(jan) where brand = 'Tz Beta'), 'm_discount_by_brand: Beta';
  assert (select listings = 2 and pg_temp.near(median, 0.05) and min = 0 and pg_temp.near(max, 0.1)
          from public.m_discount_by_brand(jan) where brand = 'Tz Minimalist'), 'm_discount_by_brand: Minimalist';
  assert (select count(*) = 5 from public.m_discount_by_brand(jan)), 'm_discount_by_brand: five brands';
end $$;

-- m_price_index. Unit prices per 100 ml in kw1: 200 160 180 150 140 220 180 170 190 (median 180); in kw2: 200 150 50
-- (median 150). Per 100 g in kw1: 40 36 (median 38). Alpha: (4 x 195/180 + 1 x 150/150) / 5, and so on.
do $$
declare
  jan constant jsonb := '{"from": "2020-01-01", "to": "2020-01-31"}';
begin
  assert (select count(*) = 5 from public.m_price_index(jan)), 'm_price_index: five brand-unit rows';
  assert (select unit = 'ml' and pg_temp.near(price_index, (4 * 195.0 / 180 + 1) / 5) and median_unit_price = 190
                 and priced_slots = 5 and left_out_slots = 0
          from public.m_price_index(jan) where brand = 'Tz Alpha'), 'm_price_index: Alpha';
  assert (select pg_temp.near(price_index, (2 * 170.0 / 180 + 200.0 / 150) / 3) and median_unit_price = 180
                 and priced_slots = 3 and left_out_slots = 1
          from public.m_price_index(jan) where brand = 'Tz Beta'), 'm_price_index: Beta (pack of 3 left out)';
  assert (select pg_temp.near(price_index, (2 * 160.0 / 180 + 50.0 / 150) / 3) and median_unit_price = 150
          from public.m_price_index(jan) where brand = 'Tz Dot & Key'), 'm_price_index: Dot & Key';
  assert (select pg_temp.near(price_index, 140.0 / 180) and priced_slots = 1
          from public.m_price_index(jan) where brand = 'Tz Gamma'), 'm_price_index: Gamma';
  assert (select unit = 'g' and pg_temp.near(price_index, 1) and median_unit_price = 38 and priced_slots = 2
          from public.m_price_index(jan) where brand = 'Tz Minimalist'), 'm_price_index: Minimalist is priced per 100 g';
  assert array(select brand from public.m_price_index(jan))
         = array['Tz Minimalist', 'Tz Dot & Key', 'Tz Gamma', 'Tz Alpha', 'Tz Beta'], 'm_price_index: g first, then cheapest first';
end $$;

-- m_pack_size and m_brand_pack_size (ties go to the smaller pack).
do $$
declare
  jan constant jsonb := '{"from": "2020-01-01", "to": "2020-01-31"}';
begin
  assert (select count(*) = 3 and min(place_kind) = 'region' from public.m_pack_size(jan)), 'm_pack_size: three cells';
  assert (select pack_size = '50 ml' and pack_slots = 4 and cell_slots = 7 and pg_temp.near(share, 4.0 / 7)
          from public.m_pack_size(jan) where keyword = 'tz kw1' and place = 'TzR1'), 'm_pack_size: kw1 in TzR1';
  -- TzR2 kw1: 100 ml twice (100 ml and 100 ml), 1500 g twice (1.5 kg x2): a tie; the smaller pack wins.
  assert (select pack_size = '100 ml' and pack_slots = 2 and cell_slots = 5 and pg_temp.near(share, 0.4)
          from public.m_pack_size(jan) where keyword = 'tz kw1' and place = 'TzR2'), 'm_pack_size: tie goes to 100 ml';
  assert (select pack_size = '30 ml' and pg_temp.near(share, 2.0 / 3)
          from public.m_pack_size(jan) where keyword = 'tz kw2' and place = 'TzR1'), 'm_pack_size: kw2 in TzR1';
  -- One region: PINs. PIN 900001 kw1: 50 ml twice and 100 ml twice (one is 2 x 50 ml): tie, 50 ml.
  assert (select count(*) = 3 and min(place_kind) = 'pin' from public.m_pack_size(jan || '{"regions": ["TzR1"]}')),
    'm_pack_size: one region gives PINs';
  assert (select pack_size = '50 ml' and pg_temp.near(share, 0.5)
          from public.m_pack_size(jan || '{"regions": ["TzR1"]}') where keyword = 'tz kw1' and place = '900001'),
    'm_pack_size: PIN 900001 tie';
  assert (select pack_size = '50 ml' and pg_temp.near(share, 2.0 / 3)
          from public.m_pack_size(jan || '{"regions": ["TzR1"]}') where keyword = 'tz kw1' and place = '900002'),
    'm_pack_size: PIN 900002';
  -- An unparsed size shows as its raw text, with no quantity.
  assert (select pack_size = 'pack of 3' and pack_qty is null and pack_unit is null and share = 1
          from public.m_pack_size(jan || '{"pins": ["900002"], "merchant_types": ["longtail"]}')), 'm_pack_size: raw size text';

  assert (select count(*) = 8 from public.m_brand_pack_size(jan)), 'm_brand_pack_size: eight brand-keyword rows';
  assert (select pack_size = '50 ml' and pack_slots = 2 and brand_slots = 4 and pg_temp.near(share, 0.5)
          from public.m_brand_pack_size(jan) where brand = 'Tz Alpha' and keyword = 'tz kw1'),
    'm_brand_pack_size: Alpha kw1 tie, 50 ml';
  assert (select pack_size = '30 ml' and share = 1
          from public.m_brand_pack_size(jan) where brand = 'Tz Alpha' and keyword = 'tz kw2'), 'm_brand_pack_size: Alpha kw2';
  assert (select pack_size = '50 ml' and pg_temp.near(share, 2.0 / 3)
          from public.m_brand_pack_size(jan) where brand = 'Tz Beta' and keyword = 'tz kw1'), 'm_brand_pack_size: Beta kw1';
  assert (select pack_size = '1500 g' and share = 1 and brand_slots = 2
          from public.m_brand_pack_size(jan) where brand = 'Tz Minimalist' and keyword = 'tz kw1'),
    'm_brand_pack_size: Minimalist (alias joined)';
end $$;

-- m_dark_store_mix, m_stores_by_pin, m_explore.
do $$
declare
  jan constant jsonb := '{"from": "2020-01-01", "to": "2020-01-31"}';
  d record;
begin
  -- Express stores in the filtered slots: tzs1, tzs4, tzs6 (3).
  select * into d from public.m_dark_store_mix(jan) where brand = 'Tz Alpha';
  assert d.slots = 5 and d.express_slots = 4 and d.longtail_slots = 1 and d.super_longtail_slots = 0 and d.other_slots = 0,
    'm_dark_store_mix: Alpha slots by type';
  assert pg_temp.near(d.express_share, 0.8) and d.brand_express_stores = 3 and d.all_express_stores = 3
         and pg_temp.near(d.store_reach, 1), 'm_dark_store_mix: Alpha express share and reach';
  select * into d from public.m_dark_store_mix(jan) where brand = 'Tz Beta';
  assert d.express_slots = 3 and d.longtail_slots = 1 and pg_temp.near(d.express_share, 0.75)
         and d.brand_express_stores = 2 and pg_temp.near(d.store_reach, 2.0 / 3), 'm_dark_store_mix: Beta';
  select * into d from public.m_dark_store_mix(jan) where brand = 'Tz Gamma';
  assert pg_temp.near(d.store_reach, 1.0 / 3) and d.express_share = 1, 'm_dark_store_mix: Gamma';
  select * into d from public.m_dark_store_mix(jan) where brand = 'Tz Dot & Key';
  assert d.express_slots = 0 and d.longtail_slots = 2 and d.super_longtail_slots = 1 and d.store_reach = 0,
    'm_dark_store_mix: Dot & Key';
  select * into d from public.m_dark_store_mix(jan) where brand = 'Tz Minimalist';
  assert d.longtail_slots = 1 and d.other_slots = 1 and d.express_share = 0, 'm_dark_store_mix: a slot with no store type is other';
  assert (select bool_and(slots = express_slots + longtail_slots + super_longtail_slots + other_slots)
          from public.m_dark_store_mix(jan)), 'm_dark_store_mix: the types add up to all slots';

  assert (select count(*) = 7 from public.m_stores_by_pin(jan)), 'm_stores_by_pin: seven PIN-store rows (no-store slot left out)';
  assert (select searches = 2 and slots = 4 and first_day = date '2020-01-10' and last_day = date '2020-01-10'
                 and merchant_type = 'express' and region = 'TzR1'
          from public.m_stores_by_pin(jan) where pin_code = '900001' and merchant_store_id = 'tzs1'), 'm_stores_by_pin: tzs1';
  assert (select slots = 2 and first_day = date '2020-01-14' from public.m_stores_by_pin(jan)
          where pin_code = '900002' and merchant_store_id = 'tzs4'), 'm_stores_by_pin: tzs4 (India day)';
  assert (select slots = 2 and first_day = date '2020-01-16' and merchant_type = 'longtail'
          from public.m_stores_by_pin(jan) where pin_code = '900003' and merchant_store_id = 'tzs7'), 'm_stores_by_pin: tzs7';
  -- January plus February (N = 2): tzs1 at PIN 900001 is seen in S1, S2 and the February search.
  assert (select searches = 3 and slots = 6 and first_day = date '2020-01-10' and last_day = date '2020-02-10'
          from public.m_stores_by_pin('{"from": "2020-01-01", "to": "2020-02-29"}')
          where pin_code = '900001' and merchant_store_id = 'tzs1'), 'm_stores_by_pin: first and last day over two months';

  -- m_explore: newest first. 15 slots: S4 (5), S3 (3), S2 (3), S1 (4).
  assert (select count(*) = 5 and count(*) filter (where pin_code = '900003') = 5 from public.m_explore(jan, 1, 5)),
    'm_explore: page 1 is the newest search (PIN 900003)';
  assert (select pin_code = '900003' and slot = 1 and brand_display = 'Tz Beta' and day = date '2020-01-16'
                 and pg_temp.near(unit_price, 180)
          from (select * from public.m_explore(jan, 1, 5) limit 1) e), 'm_explore: first row, day and unit_price columns';
  assert (select count(*) = 5 from public.m_explore(jan, 2, 5)) and (select count(*) = 5 from public.m_explore(jan, 3, 5)),
    'm_explore: pages 2 and 3 have 5 rows';
  assert (select pin_code = '900001' and keyword = 'tz kw1' and slot = 4 and brand_display = 'Tz Dot & Key'
          from (select * from public.m_explore(jan, 3, 5) offset 4) e), 'm_explore: the oldest slot is last';
  assert (select count(*) = 0 from public.m_explore(jan, 4, 5)), 'm_explore: page 4 is empty';
  assert (select count(*) = 15 from public.m_explore(jan, 1, 500)), 'm_explore: page_size 500 is allowed';
  perform pg_temp.expect_error('select * from public.m_explore(''{"from": "2020-01-01", "to": "2020-01-31"}'', 1, 501)',
    'page_size must be between 1 and 500.');
  perform pg_temp.expect_error('select * from public.m_explore(''{"from": "2020-01-01", "to": "2020-01-31"}'', 1, 0)',
    'page_size must be between 1 and 500.');
  perform pg_temp.expect_error('select * from public.m_explore(''{"from": "2020-01-01", "to": "2020-01-31"}'', 0, 10)',
    'page must be 1 or more.');
end $$;
```

- [ ] **Step 2: Run to see it fail**

```bash
T=/Users/shubhamkr/.claude/jobs/0b8f51aa/tmp/plancheck
$T/fresh.sh supabase/migrations/0001_init.sql supabase/migrations/0002_top_n.sql supabase/migrations/0003_dashboard_data.sql supabase/migrations/0004_dashboard_metrics.sql \
  && $T/p.sh -f supabase/tests/dashboard_checks.sql 2>&1 | grep ERROR
```
Expected: `ERROR:  function public.m_ad_pressure_by_keyword(unknown) does not exist`.

- [ ] **Step 3: Implement**

Create `supabase/migrations/0005_dashboard_metrics_more.sql`:

```sql
-- Part 2 of 4: market dashboard. Spec: docs/superpowers/specs/2026-12-18-market-dashboard-design.md, section 4.5
-- (second half). Every function: security invoker (the default), stable, set search_path = ''. Ratios are 0 to 1.
-- Applied through the Supabase connector; kept here so the project can be rebuilt.

-- Per keyword: paid share of its slots, and the share of searches whose slot 1 is paid.
create function public.m_ad_pressure_by_keyword(f jsonb)
returns table (
  keyword text, category text, searches bigint, slots bigint, paid_slots bigint, paid_share numeric,
  paid_first_searches bigint, paid_first_rate numeric
)
language sql
stable
set search_path = ''
as $$
  select s.keyword, min(s.category), count(distinct (s.run_id, s.pin_code)), count(*),
         count(*) filter (where s.is_paid),
         count(*) filter (where s.is_paid)::numeric / count(*),
         count(*) filter (where s.slot = 1 and s.is_paid),
         count(*) filter (where s.slot = 1 and s.is_paid)::numeric / count(distinct (s.run_id, s.pin_code))
  from public.filtered_slots(f) s
  group by s.keyword
  order by count(*) filter (where s.is_paid)::numeric / count(*) desc, s.keyword
$$;

-- Per brand that has paid slots: its share of all paid slots, and how much of its own visibility is paid.
create function public.m_paid_by_brand(f jsonb)
returns table (
  brand text, slots bigint, paid_slots bigint, all_paid_slots bigint, share_of_paid numeric, ad_dependence numeric
)
language sql
stable
set search_path = ''
as $$
  with s as (select brand_display, is_paid from public.filtered_slots(f)),
  t as (select count(*) filter (where is_paid) as paid from s)
  select s.brand_display, count(*), count(*) filter (where s.is_paid), t.paid,
         count(*) filter (where s.is_paid)::numeric / t.paid,
         count(*) filter (where s.is_paid)::numeric / count(*)
  from s, t
  group by s.brand_display, t.paid
  having count(*) filter (where s.is_paid) > 0
  order by count(*) filter (where s.is_paid) desc, s.brand_display
$$;

-- Brand x region: ad intensity = the brand's paid slots / its slots there; and its share of all paid slots there.
create function public.m_brand_ad_intensity_by_region(f jsonb)
returns table (
  brand text, region text, slots bigint, paid_slots bigint, region_paid_slots bigint,
  ad_intensity numeric, share_of_paid numeric
)
language sql
stable
set search_path = ''
as $$
  with s as (select brand_display, region, is_paid from public.filtered_slots(f)),
  r as (select region, count(*) filter (where is_paid) as paid from s group by region)
  select s.brand_display, s.region, count(*), count(*) filter (where s.is_paid), r.paid,
         count(*) filter (where s.is_paid)::numeric / count(*),
         count(*) filter (where s.is_paid)::numeric / nullif(r.paid, 0)
  from s join r on r.region is not distinct from s.region
  group by s.brand_display, s.region, r.paid
  order by s.region, count(*) desc, s.brand_display
$$;

-- Brand x region: slots split four ways: paid ad only, offer only, both, neither.
create function public.m_promotion_mix(f jsonb)
returns table (
  brand text, region text, slots bigint, paid_only bigint, offer_only bigint, both_paid_and_offer bigint, neither bigint
)
language sql
stable
set search_path = ''
as $$
  select brand_display, region, count(*),
         count(*) filter (where is_paid and not has_offer),
         count(*) filter (where has_offer and not is_paid),
         count(*) filter (where is_paid and has_offer),
         count(*) filter (where not is_paid and not has_offer)
  from public.filtered_slots(f)
  group by brand_display, region
  order by region, count(*) desc, brand_display
$$;

-- Per brand: the spread of the calculated discount over the listings that have one.
create function public.m_discount_by_brand(f jsonb)
returns table (
  brand text, slots bigint, listings bigint, median numeric, p25 numeric, p75 numeric, min numeric, max numeric
)
language sql
stable
set search_path = ''
as $$
  select brand_display, count(*), count(discount_pct_calc),
         percentile_cont(0.5) within group (order by discount_pct_calc)::numeric,
         percentile_cont(0.25) within group (order by discount_pct_calc)::numeric,
         percentile_cont(0.75) within group (order by discount_pct_calc)::numeric,
         min(discount_pct_calc), max(discount_pct_calc)
  from public.filtered_slots(f)
  group by brand_display
  having count(discount_pct_calc) > 0
  order by count(*) desc, brand_display
$$;

-- Brand x unit (ml or g). For each keyword: the brand's median unit price / the median unit price of all slots in
-- that keyword with the same unit. Price index = those ratios averaged, weighted by the brand's priced slots in
-- the keyword. left_out_slots = the brand's slots with no unit price (no parsed size or no price), all units.
create function public.m_price_index(f jsonb)
returns table (
  brand text, unit text, price_index numeric, median_unit_price numeric, priced_slots bigint, left_out_slots bigint
)
language sql
stable
set search_path = ''
as $$
  with s as (select * from public.filtered_slots(f)),
  p as (select * from s where unit_price is not null),
  km as (
    select keyword, pack_unit, percentile_cont(0.5) within group (order by unit_price)::numeric as med
    from p group by keyword, pack_unit
  ),
  bk as (
    select brand_display, keyword, pack_unit, count(*) as n,
           percentile_cont(0.5) within group (order by unit_price)::numeric as med
    from p group by brand_display, keyword, pack_unit
  ),
  idx as (
    select bk.brand_display, bk.pack_unit, sum(bk.n * bk.med / nullif(km.med, 0)) / sum(bk.n) as price_index
    from bk join km on km.keyword = bk.keyword and km.pack_unit = bk.pack_unit
    group by bk.brand_display, bk.pack_unit
  ),
  bm as (
    select brand_display, pack_unit, count(*) as n,
           percentile_cont(0.5) within group (order by unit_price)::numeric as med
    from p group by brand_display, pack_unit
  ),
  lo as (select brand_display, count(*) as n from s where unit_price is null group by brand_display)
  select bm.brand_display, bm.pack_unit, idx.price_index, bm.med, bm.n, coalesce(lo.n, 0)
  from bm
  join idx on idx.brand_display = bm.brand_display and idx.pack_unit = bm.pack_unit
  left join lo on lo.brand_display = bm.brand_display
  order by bm.pack_unit, idx.price_index, bm.brand_display
$$;

-- Keyword x region (keyword x PIN when exactly one region is filtered): the most common pack size and its share of
-- the cell's slots. The label is "<qty> <unit>" when the size parsed, else the raw size text. Ties: the smaller pack
-- (unparsed sizes last, then by label).
create function public.m_pack_size(f jsonb)
returns table (
  keyword text, place text, place_kind text, pack_size text, pack_qty numeric, pack_unit text,
  pack_slots bigint, cell_slots bigint, share numeric
)
language sql
stable
set search_path = ''
as $$
  with s as (
    select keyword,
           case when cardinality(public.f_list(f, 'regions')) = 1 then pin_code else region end as place,
           case when pack_qty is not null then trim_scale(pack_qty)::text || ' ' || pack_unit
                else coalesce(size, '(no size)') end as label,
           pack_qty, pack_unit
    from public.filtered_slots(f)
  ),
  c as (
    select keyword, place, label, pack_qty, pack_unit, count(*) as n,
           sum(count(*)) over (partition by keyword, place) as cell
    from s group by keyword, place, label, pack_qty, pack_unit
  )
  select distinct on (keyword, place)
         keyword, place, case when cardinality(public.f_list(f, 'regions')) = 1 then 'pin' else 'region' end,
         label, pack_qty, pack_unit, n, cell::bigint, n::numeric / cell
  from c
  order by keyword, place, n desc, pack_qty nulls last, pack_unit, label
$$;

-- Brand x keyword: the brand's most common pack size there and its share of the brand's slots there. Same ties.
create function public.m_brand_pack_size(f jsonb)
returns table (
  brand text, keyword text, pack_size text, pack_qty numeric, pack_unit text,
  pack_slots bigint, brand_slots bigint, share numeric
)
language sql
stable
set search_path = ''
as $$
  with s as (
    select brand_display, keyword,
           case when pack_qty is not null then trim_scale(pack_qty)::text || ' ' || pack_unit
                else coalesce(size, '(no size)') end as label,
           pack_qty, pack_unit
    from public.filtered_slots(f)
  ),
  c as (
    select brand_display, keyword, label, pack_qty, pack_unit, count(*) as n,
           sum(count(*)) over (partition by brand_display, keyword) as cell
    from s group by brand_display, keyword, label, pack_qty, pack_unit
  )
  select distinct on (brand_display, keyword)
         brand_display, keyword, label, pack_qty, pack_unit, n, cell::bigint, n::numeric / cell
  from c
  order by brand_display, keyword, n desc, pack_qty nulls last, pack_unit, label
$$;

-- Per brand: slots by store type (express, longtail, super_longtail, other), express share, and store reach =
-- distinct express stores where the brand appears / distinct express stores seen in the filtered slots.
create function public.m_dark_store_mix(f jsonb)
returns table (
  brand text, slots bigint, express_slots bigint, longtail_slots bigint, super_longtail_slots bigint,
  other_slots bigint, express_share numeric, brand_express_stores bigint, all_express_stores bigint,
  store_reach numeric
)
language sql
stable
set search_path = ''
as $$
  with s as (select * from public.filtered_slots(f)),
  t as (select count(distinct merchant_store_id) as stores from s where merchant_type = 'express')
  select s.brand_display, count(*),
         count(*) filter (where s.merchant_type = 'express'),
         count(*) filter (where s.merchant_type = 'longtail'),
         count(*) filter (where s.merchant_type = 'super_longtail'),
         count(*) filter (where s.merchant_type is distinct from 'express'
                            and s.merchant_type is distinct from 'longtail'
                            and s.merchant_type is distinct from 'super_longtail'),
         count(*) filter (where s.merchant_type = 'express')::numeric / count(*),
         count(distinct s.merchant_store_id) filter (where s.merchant_type = 'express'),
         t.stores,
         count(distinct s.merchant_store_id) filter (where s.merchant_type = 'express')::numeric / nullif(t.stores, 0)
  from s, t
  group by s.brand_display, t.stores
  order by count(*) desc, s.brand_display
$$;

-- PIN x store: what was seen where (slots without a store id are left out).
create function public.m_stores_by_pin(f jsonb)
returns table (
  pin_code text, region text, merchant_store_id text, merchant_type text,
  searches bigint, slots bigint, first_day date, last_day date
)
language sql
stable
set search_path = ''
as $$
  select s.pin_code, s.region, s.merchant_store_id, s.merchant_type,
         count(distinct (s.run_id, s.keyword)), count(*), min(s.day), max(s.day)
  from public.filtered_slots(f) s
  where s.merchant_store_id is not null
  group by s.pin_code, s.region, s.merchant_store_id, s.merchant_type
  order by s.pin_code, count(*) desc, s.merchant_store_id
$$;

-- The filtered slots, newest first, one page at a time (page counts from 1; page_size at most 500). Every results
-- column plus brand_display, day, unit_price and the other columns of the slots view.
create function public.m_explore(f jsonb, page int, page_size int)
returns setof public.slots
language plpgsql
stable
set search_path = ''
as $$
begin
  if page is null or page < 1 then
    raise exception 'page must be 1 or more.';
  end if;
  if page_size is null or page_size < 1 or page_size > 500 then
    raise exception 'page_size must be between 1 and 500.';
  end if;
  return query
    select s.* from public.filtered_slots(f) s
    order by s.observed_at desc, s.run_id desc, s.pin_code, s.keyword, s.slot
    limit page_size offset (page - 1) * page_size;
end;
$$;
```

- [ ] **Step 4: Run to see it pass**

```bash
T=/Users/shubhamkr/.claude/jobs/0b8f51aa/tmp/plancheck
$T/fresh.sh supabase/migrations/0001_init.sql supabase/migrations/0002_top_n.sql supabase/migrations/0003_dashboard_data.sql supabase/migrations/0004_dashboard_metrics.sql supabase/migrations/0005_dashboard_metrics_more.sql \
  && $T/p.sh -f supabase/tests/dashboard_checks.sql | tail -3
```
Expected: `dashboard checks passed | 0 | 0`.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/0005_dashboard_metrics_more.sql supabase/tests/dashboard_checks.sql
git commit -m "Dashboard metrics: ad pressure, promotion mix, discount, price index, pack size, dark stores, explore

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Team, access policies, last-admin guard, sign-up hook

**Files:**
- Create: `supabase/migrations/0006_dashboard_access.sql`
- Create: `supabase/tests/local_supabase_stub.sql`
- Create: `supabase/tests/dashboard_access_checks.sql`

**Interfaces:**
- Consumes: `auth.email()` (Supabase; stubbed locally); all tables from part 1 and Task 2; `push_run`.
- Produces:
  - table `team (email text primary key check (email = lower(email)), role text not null check (role in ('admin','viewer')), added_at timestamptz not null default now())`, row level security on; `anon`/`public` revoked; `authenticated` granted `select, insert, update, delete`.
  - `is_member() returns boolean`, `is_admin() returns boolean` (`security definer`, `stable`, `set search_path = ''`; execute for `authenticated` only).
  - Policies (all `to authenticated`): `select` for `is_member()` on `runs`, `results`, `pins`, `keywords`, `brand_aliases`, `team`; `insert`/`update`/`delete` for `is_admin()` on `pins`, `keywords`, `brand_aliases`, `team`.
  - trigger `team_keep_admin` (after update or delete, per row): raises `The team must keep at least one admin.` when an admin row was changed and no admin remains (no lock: the race is the spec's accepted limit).
  - `hook_before_user_created(event jsonb) returns jsonb` (`security definer`): `{}` when `lower(event->'user'->>'email')` is in `team`, else `{"error": {"http_code": 403, "message": "This email is not on the team. Ask an admin to add you."}}`; execute for `supabase_auth_admin` only.
  - `local_supabase_stub.sql`: roles `anon`, `authenticated`, `service_role` (with `BYPASSRLS`), `supabase_auth_admin`; schema `auth` with `auth.email()`; Supabase's default privileges on `public`.
  - `dashboard_access_checks.sql`: part 1 (safe anywhere, ends with `access checks (part 1) passed`) and, below the `LOCAL ONLY` line, part 2 (ends with `access checks (part 2, local only) passed`).

- [ ] **Step 1: Write the stub and the failing checks**

Invoke `andrej-karpathy-skills:karpathy-guidelines` and `ponytail:ponytail`. Create `supabase/tests/local_supabase_stub.sql`:

```sql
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
```

Create `supabase/tests/dashboard_access_checks.sql`:

```sql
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
delete from public.brand_aliases where alias_key in ('tz admin alias');

insert into public.team (email, role) values ('admin@example.test', 'admin'), ('viewer@example.test', 'viewer');
insert into public.pins (pin, search) values ('000000', false);
insert into public.keywords (keyword, category, active) values ('tz access kw', 'Tz C1', false);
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
delete from public.brand_aliases where alias_key = 'tz admin alias';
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
end $$;

select 'access checks (part 2, local only) passed' as result, (select count(*) from public.team) as team_rows;
```

- [ ] **Step 2: Run to see it fail**

```bash
T=/Users/shubhamkr/.claude/jobs/0b8f51aa/tmp/plancheck
$T/fresh.sh supabase/migrations/0001_init.sql supabase/migrations/0002_top_n.sql supabase/migrations/0003_dashboard_data.sql supabase/migrations/0004_dashboard_metrics.sql supabase/migrations/0005_dashboard_metrics_more.sql \
  && $T/p.sh -c "insert into public.team (email, role) values ('seed-admin@example.test', 'admin')" 2>&1 | grep ERROR
```
Expected: `ERROR:  relation "public.team" does not exist`.

- [ ] **Step 3: Implement**

Create `supabase/migrations/0006_dashboard_access.sql`:

```sql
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
revoke all on table public.team from anon, public;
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

-- Read: members. The sweep writes runs and results through push_run (service role), so no write policy exists there.
create policy runs_select on public.runs for select to authenticated using (public.is_member());
create policy results_select on public.results for select to authenticated using (public.is_member());
create policy pins_select on public.pins for select to authenticated using (public.is_member());
create policy keywords_select on public.keywords for select to authenticated using (public.is_member());
create policy brand_aliases_select on public.brand_aliases for select to authenticated using (public.is_member());
create policy team_select on public.team for select to authenticated using (public.is_member());

-- Write: admins, on the four tables the dashboard edits.
create policy pins_insert on public.pins for insert to authenticated with check (public.is_admin());
create policy pins_update on public.pins for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy pins_delete on public.pins for delete to authenticated using (public.is_admin());
create policy keywords_insert on public.keywords for insert to authenticated with check (public.is_admin());
create policy keywords_update on public.keywords for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy keywords_delete on public.keywords for delete to authenticated using (public.is_admin());
create policy brand_aliases_insert on public.brand_aliases for insert to authenticated with check (public.is_admin());
create policy brand_aliases_update on public.brand_aliases for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy brand_aliases_delete on public.brand_aliases for delete to authenticated using (public.is_admin());
create policy team_insert on public.team for insert to authenticated with check (public.is_admin());
create policy team_update on public.team for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy team_delete on public.team for delete to authenticated using (public.is_admin());

-- The team can never lock itself out: a change that leaves no admin is refused. Not locked on purpose (spec 4.6,
-- accepted limit): two admins demoting or removing each other at the same instant can both pass; the way back is
-- to add an admin from the Supabase dashboard.
create function public.team_keep_admin()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.role = 'admin' and not exists (select 1 from public.team where role = 'admin') then
    raise exception 'The team must keep at least one admin.';
  end if;
  return null;
end;
$$;

create trigger team_keep_admin after update or delete on public.team
  for each row execute function public.team_keep_admin();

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
```

- [ ] **Step 4: Run the access checks (local), twice**

```bash
T=/Users/shubhamkr/.claude/jobs/0b8f51aa/tmp/plancheck
$T/fresh.sh supabase/migrations/0001_init.sql supabase/migrations/0002_top_n.sql supabase/migrations/0003_dashboard_data.sql supabase/migrations/0004_dashboard_metrics.sql supabase/migrations/0005_dashboard_metrics_more.sql supabase/migrations/0006_dashboard_access.sql \
  && $T/p.sh -c "insert into public.team (email, role) values ('seed-admin@example.test', 'admin')" \
  && $T/p.sh -f supabase/tests/dashboard_access_checks.sql | grep -E "passed|ERROR" && $T/p.sh -f supabase/tests/dashboard_access_checks.sql | grep -E "passed|ERROR"
```
Expected, both times: `access checks (part 1) passed | 0 | 0` and `access checks (part 2, local only) passed | 1`.

- [ ] **Step 5: Run every check file against the finished schema**

```bash
T=/Users/shubhamkr/.claude/jobs/0b8f51aa/tmp/plancheck
for f in push_run_checks dashboard_checks dashboard_access_checks; do $T/p.sh -f supabase/tests/$f.sql | grep -E "passed|ERROR"; done
```
Expected: `push_run checks passed`, `dashboard checks passed`, both `access checks` lines.

- [ ] **Step 6: Check that no real email is in the repo**

Run: `git grep -nIE "[A-Za-z0-9._-]+@[A-Za-z0-9-]+\.[A-Za-z.]+" -- supabase | grep -v -E "@example\.(test|com)"`
Expected: no output.

- [ ] **Step 7: Stop the local database**

```bash
T=/Users/shubhamkr/.claude/jobs/0b8f51aa/tmp/plancheck
/opt/homebrew/bin/pg_ctl -D $T/pg18 stop -m fast | tail -1
```
Expected: `server stopped`.

- [ ] **Step 8: Commit**

```bash
git add supabase/migrations/0006_dashboard_access.sql supabase/tests/local_supabase_stub.sql supabase/tests/dashboard_access_checks.sql
git commit -m "Dashboard access: team, row level security policies, last-admin guard, sign-up hook

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Dashboard frame

**Files:**
- Create: `dashboard/index.html`, `dashboard/config.js`, `dashboard/metrics.js`, `dashboard/style.css`, `dashboard/app.js`
- Test: `dashboard/test/app.test.js`

**Interfaces:**
- Consumes: the SQL functions above through supabase-js (`client.rpc(name, args)`, `client.from('team')`); `window.supabase` (CDN), `window.echarts` (CDN).
- Produces:
  - `config.js`: `window.DASHBOARD_CONFIG = {SUPABASE_URL, PUBLISHABLE_KEY}`.
  - `metrics.js`: `METRIC_DEFS: {[id: string]: string}` (spec 4.5 wording; ids `kpis`, `sos_by_brand`, `sos_by_region`, `sos_trend`, `ad_pressure_by_keyword`, `paid_by_brand`, `organic_vs_paid`, `ad_intensity_by_region`, `promotion_mix`, `discount_by_brand`, `price_index`, `pack_size`, `brand_pack_size`, `dark_store_mix`, `stores_by_pin`, `explore`), also `window.METRIC_DEFS`.
  - `app.js`, pure and exported (`module.exports`) (new for mixed keyword sets: `scopeFilter`, `fileTag`, `comparisonText`, `coverageText`, `headerComparison`, `lflDelta`, `keywordsForCategory`): `addDays(iso, n) -> iso`, `daysBetween(from, to) -> int` (inclusive), `todayIndia(now?) -> iso`, `previousPeriod(from, to) -> {from, to, days}`, `presetRange(preset, today) -> {from, to}`, `validateRange(from, to) -> string` (`''` = fine), `defaultFilters(today) -> state`, `filtersToQuery(state, tab) -> string`, `queryToFilters(search, today) -> {state, tab}`, `toRpcFilter(state) -> {from, to, regions, pins, categories, keywords, merchant_types}` (or `{cycle, ...}` instead of `from`/`to` for the cycle preset), `scopeFilter(state) -> {from, to} | {cycle}` (the period alone, for the filter menus), `fileTag(state) -> string` (CSV file names), `contextText(state) -> string`, `comparisonText(state) -> string` (`vs previous 7 days`, or `cycle 12 vs cycle 11`), `coverageText(kpisRow) -> string` (`on 9 of 28 keywords (180 of 560 keyword × PIN pairs)`, `no overlap with the previous period`, or `''` when there are no slots), `headerComparison(state, kpisRow) -> string`, `lflDelta(cur, prev) -> {text, dir}` (a like-for-like change in points; `no overlap with the previous period` when either side is null), `keywordsForCategory(map, category) -> string[]` (the keyword menu narrowed to a category; `map` = `m_filter_options.keyword_categories`), `fmtInt/fmtPct/fmtRupee/fmtNum(n) -> string`, `fmtIndiaTime(iso) -> string`, `formatCell(kind, v) -> string`, `fmtDelta(cur, prev, 'share'|'count') -> {text, dir}`, `foldTop(rows, n, sumFields, keep?) -> rows` (top n plus the `keep` brand, rest folded into `Other`), `topBrands(rows, n) -> string[]`, `csvText(columns, rows) -> string`, `classifyError(err) -> 'auth'|'paused'|'plain'`, `errorText(err) -> string`, `TAB_IDS`, `TAB_LABELS`, `PRESETS`. State is `{preset: '7'|'30'|'90'|'all'|'cycle'|'custom', from, to, cycle, region, pin, category, keyword, store, highlight}`; with `preset: 'cycle'` ("This cycle vs last cycle") `from` and `to` are `''`, the URL carries only `p=cycle`, and `cycle` is the latest cycle number, which `Dash.refresh()` fetches from `m_data_as_of().latest_cycle` before any other request (null until then).
  - `app.js`, browser: `window.Dash` with `rpc(name, args) -> Promise<rows>` (all rows, pages of 1000), `rpcCached(name, args)`, `f() -> rpc filter`, `getKpis() -> Promise<row>`, `getSos() -> Promise<rows>`, `card(parent, spec) -> {body, show(promise)}` (spec: `{id, title, columns: [{key, label, fmt?}], option?: rows => echarts option, height?: rows => px, withTable?: bool, half?: bool, empty?: string, csvRows?: rows => rows}`; gives the title with filter context, the info icon with `METRIC_DEFS[id]`, loading, empty and error states, a Table toggle and a CSV button), `grid(panel) -> element`, `el(tag, props, ...kids)`, `download(name, text)`, `tabs: {overview, adpressure, price, darkstores, explore, admin}` (each `(panel) => void`, filled in Tasks 7 to 9), `refresh()`, `rerender()`, `loadRole()`, `sessionLost()`, `state`, `tab`, `role`, `session`, `client`.

- [ ] **Step 1: Write the failing test**

Invoke `andrej-karpathy-skills:karpathy-guidelines` and `ponytail:ponytail`. Create `dashboard/test/app.test.js`:

```js
'use strict';
// Pure helpers of dashboard/app.js. Run: node --test dashboard/test/*.test.js (no npm dependencies).
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../app.js');

const TODAY = '2026-12-18';

test('dates: addDays, daysBetween, previousPeriod, todayIndia', () => {
  assert.equal(A.addDays('2026-12-18', -6), '2026-12-12');
  assert.equal(A.addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(A.addDays('2024-03-01', -1), '2024-02-29');
  assert.equal(A.daysBetween('2026-12-12', '2026-12-18'), 7);
  assert.equal(A.daysBetween('2026-12-18', '2026-12-18'), 1);
  assert.deepEqual(A.previousPeriod('2026-12-12', '2026-12-18'), { from: '2026-12-05', to: '2026-12-11', days: 7 });
  assert.deepEqual(A.previousPeriod('2020-01-01', '2020-01-31'), { from: '2019-12-01', to: '2019-12-31', days: 31 });
  // 23:30 UTC on the 17th is already 05:00 on the 18th in India.
  assert.equal(A.todayIndia(new Date('2026-12-17T23:30:00Z')), '2026-12-18');
  assert.equal(A.todayIndia(new Date('2026-12-17T18:00:00Z')), '2026-12-17');
});

test('validateRange', () => {
  assert.equal(A.validateRange('2026-01-01', '2026-01-31'), '');
  assert.equal(A.validateRange('2026-01-31', '2026-01-01'), 'The from date is after the to date.');
  assert.equal(A.validateRange('2026-01-01', ''), 'Pick a from and a to date.');
  assert.equal(A.validateRange('2026-01-01', '2027-01-02'), 'The range is longer than 366 days.');   // 367 days
  assert.equal(A.validateRange('2026-01-01', '2027-01-01'), '');                                      // 366 days
});

test('URL <-> filter state', () => {
  const d = A.defaultFilters(TODAY);
  assert.deepEqual(d, { preset: '7', from: '2026-12-12', to: '2026-12-18', cycle: null, region: '', pin: '', category: '', keyword: '', store: '', highlight: '' });
  assert.equal(A.filtersToQuery(d, 'overview'), 'p=7');
  assert.equal(A.filtersToQuery({ ...d, region: 'Delhi NCR', highlight: 'Dot & Key' }, 'price'), 'p=7&region=Delhi+NCR&hl=Dot+%26+Key&tab=price');
  const custom = { ...d, preset: 'custom', from: '2026-11-01', to: '2026-11-30', keyword: 'face wash' };
  assert.equal(A.filtersToQuery(custom, 'overview'), 'p=custom&from=2026-11-01&to=2026-11-30&kw=face+wash');
  // round trip
  for (const [state, tab] of [[d, 'overview'], [custom, 'explore'], [{ ...d, preset: '30', from: '2026-11-19', pin: '110017', store: 'express', category: 'Beauty & personal care' }, 'darkstores']]) {
    assert.deepEqual(A.queryToFilters('?' + A.filtersToQuery(state, tab), TODAY), { state, tab });
  }
  // presets follow today; unknown or broken values fall back to the default
  assert.deepEqual(A.queryToFilters('?p=90', TODAY).state, { ...d, preset: '90', from: '2026-09-20' });
  assert.equal(A.queryToFilters('?p=all', TODAY).state.from, '2025-12-18');
  assert.equal(A.daysBetween(A.queryToFilters('?p=all', TODAY).state.from, TODAY), 366);
  assert.deepEqual(A.queryToFilters('?p=custom&from=2026-12-30&to=2026-12-01', TODAY).state, d);
  // the cycle preset: no dates in the URL or the state; the page fills in the latest cycle after asking the database
  const cyc = { ...d, preset: 'cycle', from: '', to: '' };
  assert.equal(A.filtersToQuery(cyc, 'overview'), 'p=cycle');
  assert.equal(A.filtersToQuery({ ...cyc, category: 'Beauty' }, 'price'), 'p=cycle&cat=Beauty&tab=price');
  assert.deepEqual(A.queryToFilters('?p=cycle&cat=Beauty&tab=price', TODAY), { state: { ...cyc, category: 'Beauty' }, tab: 'price' });
  assert.deepEqual(A.queryToFilters('?p=bogus&tab=nope', TODAY), { state: d, tab: 'overview' });
  assert.deepEqual(A.queryToFilters('', TODAY), { state: d, tab: 'overview' });
  assert.equal(A.queryToFilters('?p=__proto__', TODAY).state.preset, '7');
});

test('cycle preset: rpc filter, menus scope, file tag, context', () => {
  const s = { ...A.defaultFilters(TODAY), preset: 'cycle', from: '', to: '', cycle: 12, region: 'Delhi NCR' };
  assert.deepEqual(A.toRpcFilter(s), { cycle: 12, regions: ['Delhi NCR'], pins: [], categories: [], keywords: [], merchant_types: [] });
  assert.deepEqual(A.scopeFilter(s), { cycle: 12 });
  assert.deepEqual(A.scopeFilter(A.defaultFilters(TODAY)), { from: '2026-12-12', to: '2026-12-18' });
  assert.equal(A.fileTag(s), 'cycle12');
  assert.equal(A.fileTag(A.defaultFilters(TODAY)), '2026-12-12_2026-12-18');
  assert.equal(A.contextText(s), 'cycle 12 · region Delhi NCR');
  assert.equal(A.contextText({ ...s, cycle: null }), 'latest cycle · region Delhi NCR');
});

test('comparison wording and coverage (spec 5.1, 4.4a rule 3)', () => {
  const d = A.defaultFilters(TODAY);
  assert.equal(A.comparisonText(d), 'vs previous 7 days');
  assert.equal(A.comparisonText({ ...d, from: TODAY, to: TODAY }), 'vs previous 1 day');
  assert.equal(A.comparisonText({ ...d, preset: 'cycle', cycle: 12 }), 'cycle 12 vs cycle 11');
  assert.equal(A.comparisonText({ ...d, preset: 'cycle', cycle: null }), 'this cycle vs last cycle');
  const k = { slots: 560, current_keywords: 28, matched_keywords: 9, current_pairs: 560, matched_pairs: 180 };
  assert.equal(A.coverageText(k), 'on 9 of 28 keywords (180 of 560 keyword × PIN pairs)');
  assert.equal(A.coverageText({ ...k, matched_pairs: 0, matched_keywords: 0 }), 'no overlap with the previous period');
  assert.equal(A.coverageText({ ...k, slots: 0 }), '');
  assert.equal(A.coverageText(undefined), '');
  assert.equal(A.headerComparison(d, k), 'vs previous 7 days, on 9 of 28 keywords (180 of 560 keyword × PIN pairs)');
  assert.equal(A.headerComparison({ ...d, preset: 'cycle', cycle: 12 }, { ...k, matched_pairs: 0 }), 'cycle 12 vs cycle 11, no overlap with the previous period');
  assert.equal(A.headerComparison(d, { slots: 0 }), 'vs previous 7 days');
});

test('like-for-like change: empty when nothing overlaps', () => {
  assert.deepEqual(A.lflDelta(0.25, 0.5), { text: '−25.0 pts', dir: 'down' });
  assert.deepEqual(A.lflDelta(0.5, 0.25), { text: '+25.0 pts', dir: 'up' });
  assert.deepEqual(A.lflDelta(null, null), { text: 'no overlap with the previous period', dir: 'none' });
  assert.deepEqual(A.lflDelta(0.3, null), { text: 'no overlap with the previous period', dir: 'none' });
});

test('keywordsForCategory narrows the keyword menu', () => {
  const map = { 'face wash': 'Beauty', serum: 'Beauty', 'dog food': 'Pet care' };
  assert.deepEqual(A.keywordsForCategory(map, 'Beauty'), ['face wash', 'serum']);
  assert.deepEqual(A.keywordsForCategory(map, 'Pet care'), ['dog food']);
  assert.deepEqual(A.keywordsForCategory(map, ''), ['dog food', 'face wash', 'serum']);
  assert.deepEqual(A.keywordsForCategory(map, 'Nope'), []);
  assert.deepEqual(A.keywordsForCategory(undefined, ''), []);
});

test('toRpcFilter and contextText', () => {
  const s = { ...A.defaultFilters(TODAY), region: 'Delhi NCR', store: 'express' };
  assert.deepEqual(A.toRpcFilter(s), { from: '2026-12-12', to: '2026-12-18', regions: ['Delhi NCR'], pins: [], categories: [], keywords: [], merchant_types: ['express'] });
  assert.equal(A.contextText(s), '2026-12-12 to 2026-12-18 · region Delhi NCR · express stores');
  assert.equal(A.contextText({ ...A.defaultFilters(TODAY), from: TODAY, to: TODAY, keyword: 'serum' }), '2026-12-18 · keyword serum');
});

test('number formats', () => {
  assert.equal(A.fmtPct(0.1234), '12.3%');
  assert.equal(A.fmtPct(0), '0.0%');
  assert.equal(A.fmtPct('0.5'), '50.0%');
  assert.equal(A.fmtPct(null), '–');
  assert.equal(A.fmtRupee(1234.56), '₹1,235');
  assert.equal(A.fmtRupee(99.4), '₹99');
  assert.equal(A.fmtRupee(null), '–');
  assert.equal(A.fmtInt(1234567), '12,34,567');
  assert.equal(A.fmtInt(950), '950');
  assert.equal(A.fmtInt(undefined), '–');
  assert.equal(A.fmtNum(1.0666667), '1.07');
  assert.equal(A.fmtIndiaTime('2026-12-18T08:35:00Z'), '18 Dec 2026, 14:05 IST');
  assert.equal(A.fmtIndiaTime('2026-12-17T18:30:00Z'), '18 Dec 2026, 00:00 IST');
  assert.equal(A.fmtIndiaTime(null), '–');
  assert.equal(A.formatCell('pct', 0.25), '25.0%');
  assert.equal(A.formatCell('bool', true), 'yes');
  assert.equal(A.formatCell('text', ''), '–');
  assert.equal(A.formatCell('nonsense', 'x'), 'x');
});

test('fmtDelta', () => {
  assert.deepEqual(A.fmtDelta(0.30, 0.25, 'share'), { text: '+5.0 pts', dir: 'up' });
  assert.deepEqual(A.fmtDelta(0.25, 0.30, 'share'), { text: '−5.0 pts', dir: 'down' });
  assert.deepEqual(A.fmtDelta(0.25, 0.25, 'share'), { text: 'no change', dir: 'flat' });
  assert.deepEqual(A.fmtDelta(110, 100, 'count'), { text: '+10%', dir: 'up' });
  assert.deepEqual(A.fmtDelta(50, 100, 'count'), { text: '−50%', dir: 'down' });
  assert.deepEqual(A.fmtDelta(5, 0, 'count'), { text: 'new', dir: 'up' });
  assert.deepEqual(A.fmtDelta(0, 0, 'count'), { text: 'no change', dir: 'flat' });
  assert.deepEqual(A.fmtDelta(5, null, 'count'), { text: 'no previous data', dir: 'none' });
  assert.deepEqual(A.fmtDelta(null, 0.2, 'share'), { text: 'no previous data', dir: 'none' });
});

test('foldTop: top 12 plus Other adds up exactly', () => {
  const rows = Array.from({ length: 15 }, (_, i) => ({ brand: 'B' + (i + 1), slots: 15 - i, sos: (15 - i) / 120, weighted_sos: (15 - i) / 240 }));
  const total = rows.reduce((a, r) => a + r.slots, 0);
  const folded = A.foldTop(rows, 12, ['slots', 'sos', 'weighted_sos']);
  assert.equal(folded.length, 13);
  assert.deepEqual(folded.slice(0, 12).map((r) => r.brand), rows.slice(0, 12).map((r) => r.brand));
  const other = folded[12];
  assert.equal(other.brand, 'Other');
  assert.equal(other.folded, 3);
  assert.equal(other.slots, 3 + 2 + 1);
  assert.equal(folded.reduce((a, r) => a + r.slots, 0), total);
  assert.ok(Math.abs(folded.reduce((a, r) => a + r.sos, 0) - 1) < 1e-9);
  // nothing to fold: rows come back as they are
  assert.deepEqual(A.foldTop(rows.slice(0, 5), 12, ['slots']), rows.slice(0, 5));
  // a highlighted brand further down is kept (13 rows + Other)
  const kept = A.foldTop(rows, 12, ['slots'], 'B14');
  assert.deepEqual(kept.map((r) => r.brand).slice(-2), ['B14', 'Other']);
  assert.equal(kept[kept.length - 1].slots, 3 + 1);
  assert.equal(kept.reduce((a, r) => a + r.slots, 0), total);
  // string numbers (as some drivers return numeric) still sum
  assert.equal(A.foldTop([{ brand: 'a', slots: '3' }, { brand: 'b', slots: '4' }, { brand: 'c', slots: '5' }], 1, ['slots'])[1].slots, 9);
});

test('topBrands', () => {
  const rows = [{ brand: 'B', slots: 2 }, { brand: 'A', slots: 2 }, { brand: 'C', slots: 5 }, { brand: 'B', slots: 1 }];
  assert.deepEqual(A.topBrands(rows, 2), ['C', 'B']);
  assert.deepEqual(A.topBrands(rows, 10), ['C', 'B', 'A']);
});

test('csvText quotes commas, quotes and newlines', () => {
  const cols = [{ key: 'brand', label: 'Brand' }, { key: 'n', label: 'Slots, all' }];
  assert.equal(A.csvText(cols, [{ brand: 'Dot & Key', n: 3 }, { brand: 'Say "hi", ok', n: null }, { brand: 'a\nb', n: 0 }]),
    '﻿Brand,"Slots, all"\r\nDot & Key,3\r\n"Say ""hi"", ok",\r\n"a\nb",0\r\n');
  assert.equal(A.csvText(cols, []), '﻿Brand,"Slots, all"\r\n');
});

test('error classes', () => {
  assert.equal(A.classifyError(new TypeError('Failed to fetch')), 'paused');
  assert.equal(A.classifyError({ message: 'x', status: 503 }), 'paused');
  assert.equal(A.classifyError({ message: 'JWT expired', code: 'PGRST301' }), 'auth');
  assert.equal(A.classifyError({ message: 'x', status: 401 }), 'auth');
  assert.equal(A.classifyError({ message: 'The date range is longer than 366 days.', code: 'P0001' }), 'plain');
  assert.match(A.errorText(new TypeError('Failed to fetch')), /^Database is paused or unreachable/);
  assert.equal(A.errorText({ message: 'The date range is longer than 366 days.' }), 'The date range is longer than 366 days.');
});
```

- [ ] **Step 2: Run to see it fail**

Run: `node --test dashboard/test/*.test.js 2>&1 | grep -E "Cannot find module|^ℹ (pass|fail)"`
Expected: `Cannot find module '../app.js'` and `ℹ fail 1`.

- [ ] **Step 3: Implement the files**

3a. `dashboard/metrics.js`:

```js
'use strict';
// Definitions shown behind each chart's info icon. The text is copied from spec section 4.5
// (docs/superpowers/specs/2026-12-18-market-dashboard-design.md); change the spec first, then this file.
const METRIC_DEFS = {
  kpis:
    'Searches: distinct (run, PIN, keyword) with at least one slot. Slots: product positions 1 to top N. ' +
    'Brands: distinct brands. These three show no change, because the keyword rotation, not the market, drives them. ' +
    'Paid share of top N: paid slots divided by slots. Express share: slots served by an express dark store divided by ' +
    'all slots. Both are computed per keyword first and then averaged over the keywords, each keyword counting once, so a ' +
    'different mix of keywords does not move them. The change is like for like: it uses only the keyword x PIN pairs ' +
    'searched in both periods (this period against the same number of days before it, or cycle against cycle - 1). The ' +
    'line under the tiles says how many keywords and pairs that covers; with none in common there is no change.',
  sos_by_brand:
    'Share of search (SoS) = the brand\'s slots divided by all slots, computed per keyword first and then averaged over ' +
    'the keywords in the filter, each keyword counting once (so brands add up to 100% and a different mix of keywords ' +
    'does not move the shares). Organic SoS and paid SoS use the same denominator, so they add up to SoS. The black tick is the weighted SoS = the sum of 1/slot over the brand\'s ' +
    'slots divided by the sum of 1/slot over all slots: it rewards high positions, so a tick left of the bar means ' +
    'the brand sits low in the top N. The top 12 brands are shown; the rest are folded into Other.',
  sos_by_region:
    'SoS within that region (or within that PIN when exactly one region is filtered): the brand\'s slots in the ' +
    'region divided by all slots in the region, per keyword first and then averaged over the region\'s keywords. ' +
    'Darker = more.',
  sos_trend:
    'SoS per India day when the range is 31 days or less, otherwise per ISO week (a point at the week\'s end). Each point ' +
    'uses, for every keyword x PIN pair, its latest search in the window of days ending on that point (the length of the ' +
    'latest completed rotation cycle, 18 days until one has completed), then the same per-keyword averaging; the window ' +
    'reaches back before the start of the range, and the tooltip says how many keywords a point covers. The highlighted ' +
    'brand is in colour; the top 5 brands are the other lines.',
  ad_pressure_by_keyword:
    'Paid share of top N = paid slots divided by slots, per keyword. Paid #1 rate = searches whose slot 1 is a paid ' +
    'ad divided by searches. Paid = Blinkit\'s sponsored flag.',
  paid_by_brand:
    'Share of paid slots = the brand\'s paid slots divided by all paid slots. Ad dependence = the brand\'s paid ' +
    'slots divided by the brand\'s slots.',
  organic_vs_paid:
    'Each dot is a brand: organic SoS (x) against paid SoS (y), on the same denominator. Dashed lines are the ' +
    'medians. High paid and low organic (top left) = renting visibility it cannot earn.',
  ad_intensity_by_region:
    'Ad intensity = the brand\'s paid slots divided by the brand\'s slots in that region: how much of its ' +
    'visibility there is bought. Darker = more.',
  promotion_mix:
    'The brand\'s slots in the chosen region split four ways: paid ad only, offer only (an offer tag such as ' +
    '"Rs 100 OFF", not paid), both, neither. A price below MRP is not an offer: it is true for almost every listing.',
  discount_by_brand:
    'Discount = (MRP - selling price) / MRP, over the listings that have both. The box is the 25th to 75th ' +
    'percentile with the median inside; the whiskers are the minimum and maximum.',
  price_index:
    'For each keyword: the brand\'s median price per 100 ml (or per 100 g) divided by the median of all slots in that ' +
    'keyword with the same unit. The price index is those ratios averaged, weighted by the brand\'s priced slots in ' +
    'each keyword. 1.00 = market median; below = cheaper, above = premium. Slots with no parsed pack size or no ' +
    'price are left out (counted in the tooltip).',
  pack_size:
    'The most common pack size per keyword and region (or PIN when one region is filtered), and its share of ' +
    'that cell\'s slots. Ties go to the smaller pack. Sizes that do not parse show the raw text.',
  brand_pack_size:
    'The brand\'s most common pack size per keyword, and its share of the brand\'s slots for that keyword. ' +
    'Ties go to the smaller pack.',
  dark_store_mix:
    'The brand\'s slots by store type: express, longtail, super longtail, other. Express share = express slots ' +
    'divided by the brand\'s slots. Store reach = distinct express stores where the brand appears divided by ' +
    'distinct express stores seen in the filtered slots.',
  stores_by_pin:
    'Every store seen at each PIN: its type, how many searches and slots it served, and the first and last India ' +
    'day it was seen.',
  explore:
    'The filtered slots, newest first, exactly as stored (plus brand, day and price per 100 ml or 100 g). ' +
    'Use it to check any number back to the raw slots.',
};

if (typeof module !== 'undefined') module.exports = { METRIC_DEFS };
if (typeof window !== 'undefined') window.METRIC_DEFS = METRIC_DEFS;
```

3b. `dashboard/style.css`:

```css
:root {
  --plane: #f9f9f9; --surface: #ffffff; --ink: #191919; --muted: #666666; --grid: #e7e7e7; --axis: #c2c2c2;
  --blue: #257de0; --blue-dark: #1757ac; --accent: #f47230; --good: #006c10; --bad: #dc3c3d;
  --ring: rgba(11, 11, 11, 0.10);
  color-scheme: light;
}
* { box-sizing: border-box; }
[hidden] { display: none !important; }
body { margin: 0; background: var(--plane); color: var(--ink); font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; }
h1 { font-size: 18px; margin: 0; }
h3 { font-size: 14px; margin: 0; font-weight: 600; }
button, select, input { font: inherit; color: inherit; }
button { background: var(--surface); border: 1px solid var(--axis); border-radius: 6px; padding: 4px 10px; cursor: pointer; }
button:hover { background: #f0f0f0; }
button.active { background: var(--blue-dark); border-color: var(--blue-dark); color: #fff; }
select, input { background: var(--surface); border: 1px solid var(--axis); border-radius: 6px; padding: 4px 8px; max-width: 100%; }

#login { max-width: 420px; margin: 12vh auto; padding: 24px; background: var(--surface); border: 1px solid var(--ring); border-radius: 10px; display: grid; gap: 12px; }
#login label { display: grid; gap: 4px; }
#login-note { color: var(--muted); margin: 0; min-height: 1.4em; }

.top { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 20px; padding: 12px 16px; background: var(--surface); border-bottom: 1px solid var(--ring); }
.top .meta { margin: 0; color: var(--muted); flex: 1 1 280px; }
.top .who { margin: 0; color: var(--muted); }
.banner { margin: 0; padding: 10px 16px; background: #fff4e5; border-bottom: 1px solid #f2c27a; }

.filters { display: flex; flex-wrap: wrap; gap: 8px; padding: 12px 16px; align-items: center; }
.presets { display: flex; gap: 4px; }
.custom { display: flex; gap: 8px; }
.custom label { display: flex; gap: 4px; align-items: center; }
.note { margin: 4px 0; min-height: 1.2em; color: var(--muted); }
h4 { margin: 14px 0 4px; font-size: 13px; }
.state { margin: 0; padding: 24px 12px; text-align: center; color: var(--muted); }
.state.error { color: var(--bad); }
#range-note { padding: 0 16px; text-align: left; }

.tabs { display: flex; gap: 4px; padding: 0 16px; overflow-x: auto; border-bottom: 1px solid var(--grid); }
.tabs button { border: 0; border-bottom: 3px solid transparent; border-radius: 0; background: none; padding: 8px 12px; white-space: nowrap; color: var(--muted); }
.tabs button.active { background: none; color: var(--ink); border-bottom-color: var(--blue-dark); font-weight: 600; }

main { padding: 16px; }
.grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
.card { background: var(--surface); border: 1px solid var(--ring); border-radius: 10px; padding: 12px 14px; min-width: 0; }
.card.wide { grid-column: 1 / -1; }
.card > header { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.card h3 .ctx { font-weight: 400; color: var(--muted); font-size: 12px; }
.card .spacer { flex: 1; }
.card header button { padding: 2px 8px; font-size: 12px; }
.card header button.icon { border: 0; background: none; padding: 0 4px; font-size: 15px; color: var(--muted); }
.def.wide { grid-column: 1 / -1; }
.def { margin: 8px 0; padding: 8px 10px; background: var(--plane); border-radius: 6px; color: var(--muted); font-size: 13px; }
.chart { width: 100%; }
.scroll { overflow-x: auto; max-height: 520px; overflow-y: auto; margin-top: 8px; }
table { border-collapse: collapse; width: 100%; font-size: 13px; }
th, td { padding: 4px 8px; border-bottom: 1px solid var(--grid); text-align: left; white-space: nowrap; }
th { position: sticky; top: 0; background: var(--surface); color: var(--muted); font-weight: 600; }
.num { text-align: right; font-variant-numeric: tabular-nums; }

.kpis { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; grid-column: 1 / -1; }
.tile { background: var(--surface); border: 1px solid var(--ring); border-radius: 10px; padding: 12px 14px; }
.coverage { grid-column: 1 / -1; margin: 0; color: var(--muted); font-size: 12px; }
.tile .label { color: var(--muted); font-size: 12px; }
.tile .value { font-size: 26px; font-weight: 600; margin: 2px 0; }
.tile .delta { font-size: 12px; color: var(--muted); }

.form { display: flex; flex-wrap: wrap; gap: 8px; align-items: end; margin: 8px 0; }
.form label { display: grid; gap: 2px; font-size: 12px; color: var(--muted); }
.pager { display: flex; gap: 8px; align-items: center; margin: 8px 0; }

@media (max-width: 720px) {
  .grid, .kpis { grid-template-columns: 1fr; }
  .tile .value { font-size: 22px; }
  main { padding: 8px; }
  .filters select { flex: 1 1 140px; }
}
```

3c. `dashboard/index.html` (the integrity values are computed in Step 5; they are filled in here already):

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>BlowUp market dashboard</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <section id="login" hidden>
    <h1>BlowUp market dashboard</h1>
    <p>Invite only. Type your email and we send you a sign-in link and a 6-digit code.</p>
    <label>Email <input id="login-email" type="email" autocomplete="email" placeholder="you@example.com"></label>
    <button id="send-link" type="button">Send link</button>
    <div id="login-code-row" hidden>
      <label>6-digit code <input id="login-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6"></label>
      <button id="verify-code" type="button">Sign in</button>
    </div>
    <p id="login-note" role="status"></p>
  </section>

  <div id="app" hidden>
    <header class="top">
      <h1>BlowUp market dashboard</h1>
      <p class="meta"><span id="asof"></span> · <span id="vs"></span> · <span id="topn"></span></p>
      <p class="who"><span id="who"></span> <button id="sign-out" type="button">Sign out</button></p>
    </header>
    <p id="banner" class="banner" hidden></p>
    <section class="filters" aria-label="Filters">
      <div id="presets" class="presets"></div>
      <div id="custom" class="custom" hidden>
        <label>From <input id="f-from" type="date"></label>
        <label>To <input id="f-to" type="date"></label>
      </div>
      <select id="f-region" aria-label="Region"></select>
      <select id="f-pin" aria-label="PIN"></select>
      <select id="f-category" aria-label="Category"></select>
      <select id="f-keyword" aria-label="Keyword"></select>
      <select id="f-store" aria-label="Store type"></select>
      <select id="f-highlight" aria-label="Highlight brand"></select>
    </section>
    <p id="range-note" class="state error" role="alert"></p>
    <nav id="tabs" class="tabs" role="tablist"></nav>
    <main id="panel"></main>
  </div>

  <script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1/dist/umd/supabase.js"
          integrity="sha384-FwcSWLQVADltHPNUvAcFYVAWQOxfo21+ooyn1d4/w2k41CctUzs4Fn9o3nO11RE7" crossorigin="anonymous"></script>
  <script src="https://cdn.jsdelivr.net/npm/echarts@5.6.0/dist/echarts.min.js"
          integrity="sha384-pPi0zxBAoDu6+JXW/C68UZLvBUUtU+7zonhif43rqj7pxsGyqyqzcian2Rj37Rss" crossorigin="anonymous"></script>
  <script src="config.js"></script>
  <script src="metrics.js"></script>
  <script src="app.js"></script>
  <script src="charts.js"></script>
  <script src="tabs.js"></script>
  <script src="admin.js"></script>
</body>
</html>
```

3d. `dashboard/app.js`:

```js
'use strict';
// BlowUp market dashboard: the frame (login, filters, header, tabs, chart cards). The pure helpers come first and
// are tested with node (dashboard/test/app.test.js); the browser wiring is below them. Chart option builders are
// in charts.js, the tabs in tabs.js and admin.js.

const TZ = 'Asia/Kolkata';
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const PRESETS = { '7': 7, '30': 30, '90': 90, all: 366 };   // "All" = the longest range the database allows
const TAB_IDS = ['overview', 'adpressure', 'price', 'darkstores', 'explore', 'admin'];
const TAB_LABELS = { overview: 'Overview', adpressure: 'Ad pressure', price: 'Price', darkstores: 'Dark stores',
  explore: 'Explore', admin: 'Admin' };
const QUERY_KEYS = { region: 'region', pin: 'pin', category: 'cat', keyword: 'kw', store: 'store', highlight: 'hl' };

// ---- dates (India time) -----------------------------------------------------------------------------------------

function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function daysBetween(from, to) {   // inclusive
  return Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000) + 1;
}

function todayIndia(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

function previousPeriod(from, to) {   // the same number of days immediately before "from"
  const days = daysBetween(from, to);
  return { from: addDays(from, -days), to: addDays(from, -1), days };
}

function presetRange(preset, today) {
  return { from: addDays(today, -(PRESETS[preset] - 1)), to: today };
}

function validateRange(from, to) {   // '' when fine, else the message to show under the date fields
  if (!ISO.test(from || '') || !ISO.test(to || '')) return 'Pick a from and a to date.';
  if (from > to) return 'The from date is after the to date.';
  if (daysBetween(from, to) > 366) return 'The range is longer than 366 days.';
  return '';
}

// ---- filter state <-> URL query string --------------------------------------------------------------------------

// preset: '7' | '30' | '90' | 'all' | 'custom' | 'cycle'. With 'cycle' the dates are empty and `cycle` holds the latest
// cycle number (null until the page has asked the database); the filter sent to SQL is then {cycle}, not dates.
function defaultFilters(today) {
  return { preset: '7', ...presetRange('7', today), cycle: null, region: '', pin: '', category: '', keyword: '', store: '', highlight: '' };
}

function filtersToQuery(state, tab) {
  const q = new URLSearchParams();
  q.set('p', state.preset);
  if (state.preset === 'custom') { q.set('from', state.from); q.set('to', state.to); }
  for (const [key, name] of Object.entries(QUERY_KEYS)) if (state[key]) q.set(name, state[key]);
  if (tab && tab !== 'overview') q.set('tab', tab);
  return q.toString();
}

function queryToFilters(search, today) {
  const q = new URLSearchParams(search);
  const state = defaultFilters(today);
  const p = q.get('p');
  if (p === 'custom' && validateRange(q.get('from'), q.get('to')) === '') {
    Object.assign(state, { preset: 'custom', from: q.get('from'), to: q.get('to') });
  } else if (p === 'cycle') {
    Object.assign(state, { preset: 'cycle', from: '', to: '' });
  } else if (Object.hasOwn(PRESETS, p)) {
    Object.assign(state, { preset: p }, presetRange(p, today));
  }
  for (const [key, name] of Object.entries(QUERY_KEYS)) state[key] = q.get(name) || '';
  const tab = q.get('tab');
  return { state, tab: TAB_IDS.includes(tab) ? tab : 'overview' };
}

function toRpcFilter(s) {   // the jsonb the SQL functions take (spec 4.4); the page offers one value per filter
  const list = (v) => (v ? [v] : []);
  const scope = s.preset === 'cycle' ? { cycle: s.cycle } : { from: s.from, to: s.to };
  return { ...scope, regions: list(s.region), pins: list(s.pin), categories: list(s.category),
    keywords: list(s.keyword), merchant_types: list(s.store) };
}

function scopeFilter(s) {   // just the period, for the filter menus (they ignore every other filter)
  return s.preset === 'cycle' ? { cycle: s.cycle } : { from: s.from, to: s.to };
}

function fileTag(s) {   // for CSV file names
  return s.preset === 'cycle' ? `cycle${s.cycle}` : `${s.from}_${s.to}`;
}

function contextText(s) {   // the filter context in every chart title
  const parts = [s.preset === 'cycle' ? (s.cycle == null ? 'latest cycle' : `cycle ${s.cycle}`) : s.from === s.to ? s.from : `${s.from} to ${s.to}`];
  if (s.region) parts.push(`region ${s.region}`);
  if (s.pin) parts.push(`PIN ${s.pin}`);
  if (s.category) parts.push(s.category);
  if (s.keyword) parts.push(`keyword ${s.keyword}`);
  if (s.store) parts.push(`${s.store} stores`);
  return parts.join(' · ');
}

// ---- number formats (spec 5.3) ----------------------------------------------------------------------------------

const NF = new Intl.NumberFormat('en-IN');

function fmtInt(n) { return n == null || Number.isNaN(Number(n)) ? '–' : NF.format(Math.round(Number(n))); }
function fmtPct(r) { return r == null || Number.isNaN(Number(r)) ? '–' : (Number(r) * 100).toFixed(1) + '%'; }
function fmtRupee(n) { return n == null || Number.isNaN(Number(n)) ? '–' : '₹' + NF.format(Math.round(Number(n))); }
function fmtNum(n) { return n == null || Number.isNaN(Number(n)) ? '–' : Number(n).toFixed(2); }

function fmtIndiaTime(iso) {   // "18 Dec 2026, 14:05 IST"
  if (!iso) return '–';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: 'numeric', month: 'short',
    year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso))
    .map((p) => [p.type, p.value]));
  return `${parts.day} ${parts.month} ${parts.year}, ${parts.hour}:${parts.minute} IST`;
}

const FORMATS = { int: fmtInt, pct: fmtPct, rupee: fmtRupee, num: fmtNum, time: fmtIndiaTime,
  bool: (v) => (v == null ? '–' : v ? 'yes' : 'no'), text: (v) => (v == null || v === '' ? '–' : String(v)) };

function formatCell(kind, v) { return (FORMATS[kind] || FORMATS.text)(v); }

function fmtDelta(cur, prev, kind) {   // kind 'share': points; kind 'count': relative percent
  if (cur == null || prev == null) return { text: 'no previous data', dir: 'none' };
  const c = Number(cur), p = Number(prev);
  if (kind === 'share') {
    const d = (c - p) * 100;
    if (Math.abs(d) < 0.05) return { text: 'no change', dir: 'flat' };
    return { text: `${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(1)} pts`, dir: d > 0 ? 'up' : 'down' };
  }
  if (p === 0) return { text: c === 0 ? 'no change' : 'new', dir: c === 0 ? 'flat' : 'up' };
  const d = ((c - p) / p) * 100;
  if (Math.abs(d) < 0.5) return { text: 'no change', dir: 'flat' };
  return { text: `${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(0)}%`, dir: d > 0 ? 'up' : 'down' };
}

// ---- comparison wording (spec 5.1 and 4.4a rule 3) ----

function comparisonText(s) {   // "vs previous 7 days", or "cycle 12 vs cycle 11" for the cycle preset
  if (s.preset === 'cycle') return s.cycle == null ? 'this cycle vs last cycle' : `cycle ${s.cycle} vs cycle ${s.cycle - 1}`;
  const d = daysBetween(s.from, s.to);   // the previous period has the same number of days
  return `vs previous ${d} day${d === 1 ? '' : 's'}`;
}

function coverageText(k) {   // what a like-for-like change rests on, from an m_kpis row
  if (!k || !k.slots) return '';
  if (!k.matched_pairs) return 'no overlap with the previous period';
  return `on ${fmtInt(k.matched_keywords)} of ${fmtInt(k.current_keywords)} keywords ` +
    `(${fmtInt(k.matched_pairs)} of ${fmtInt(k.current_pairs)} keyword × PIN pairs)`;
}

function headerComparison(s, k) {
  const cov = coverageText(k);
  return comparisonText(s) + (cov ? ', ' + cov : '');
}

function lflDelta(cur, prev) {   // a like-for-like change in points; empty when no pair was searched in both periods
  if (cur == null || prev == null) return { text: 'no overlap with the previous period', dir: 'none' };
  return fmtDelta(cur, prev, 'share');
}

function keywordsForCategory(map, category) {   // map: keyword -> category (m_filter_options.keyword_categories)
  const all = Object.keys(map || {}).sort();
  return category ? all.filter((k) => map[k] === category) : all;
}

// ---- rows -------------------------------------------------------------------------------------------------------

// Keep the first n rows (SQL orders them by slots, descending), plus the highlighted brand if it is further down;
// fold the rest into one "Other" row whose numbers are exact sums, so the chart adds up.
function foldTop(rows, n, sumFields, keep) {
  const head = [], rest = [];
  rows.forEach((r, i) => (i < n || r.brand === keep ? head : rest).push(r));
  if (!rest.length) return head;
  const other = { brand: 'Other', folded: rest.length };
  for (const f of sumFields) other[f] = rest.reduce((a, r) => a + Number(r[f] || 0), 0);
  return [...head, other];
}

function topBrands(rows, n) {   // brands with the most slots over rows that carry {brand, slots}
  const total = new Map();
  for (const r of rows) total.set(r.brand, (total.get(r.brand) || 0) + Number(r.slots || 0));
  return [...total].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, n).map(([b]) => b);
}

function csvText(columns, rows) {   // columns: [{key, label}]; a BOM first so Excel reads the rupee sign right
  const cell = (v) => {
    if (v == null) return '';
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return '﻿' + [columns.map((c) => cell(c.label)).join(','),
    ...rows.map((r) => columns.map((c) => cell(r[c.key])).join(','))].join('\r\n') + '\r\n';
}

function classifyError(err) {   // 'auth' = back to login; 'paused' = project asleep or offline; 'plain' = show the text
  const msg = String((err && err.message) || err || '');
  const status = Number(err && (err.status || err.code));
  if (/jwt|not authenticated|invalid api key/i.test(msg) || status === 401 || (err && err.code === 'PGRST301')) return 'auth';
  if (/failed to fetch|networkerror|load failed|fetch failed/i.test(msg) || [502, 503, 504, 520, 521, 522, 523, 540].includes(status)) return 'paused';
  return 'plain';
}

function errorText(err) {
  const kind = classifyError(err);
  if (kind === 'paused') return 'Database is paused or unreachable. The owner can restore it from the Supabase dashboard.';
  if (kind === 'auth') return 'Your session expired. Sign in again.';
  return String((err && err.message) || err || 'Something went wrong.');
}

if (typeof module !== 'undefined') {
  module.exports = { addDays, daysBetween, todayIndia, previousPeriod, presetRange, validateRange, defaultFilters,
    filtersToQuery, queryToFilters, toRpcFilter, scopeFilter, fileTag, contextText, comparisonText, coverageText,
    headerComparison, lflDelta, keywordsForCategory, fmtInt, fmtPct, fmtRupee, fmtNum, fmtIndiaTime,
    formatCell, fmtDelta, foldTop, topBrands, csvText, classifyError, errorText, TAB_IDS, TAB_LABELS, PRESETS };
}

// ---- browser wiring (everything below needs a page) -------------------------------------------------------------

if (typeof window !== 'undefined') {
  const Dash = window.Dash = { tabs: {}, charts: [], cache: new Map(), state: null, tab: 'overview', session: null,
    role: null, member: false, client: null, token: 0 };
  Object.assign(Dash, { addDays, daysBetween, previousPeriod, validateRange, toRpcFilter, scopeFilter, fileTag, contextText,
    comparisonText, coverageText, headerComparison, lflDelta, keywordsForCategory, fmtInt, fmtPct,
    fmtRupee, fmtNum, fmtIndiaTime, formatCell, fmtDelta, foldTop, topBrands, csvText, classifyError, errorText });

  const $ = (sel, root = document) => root.querySelector(sel);
  const el = (tag, props = {}, ...kids) => {
    const node = Object.assign(document.createElement(tag), props);
    for (const k of kids.flat()) if (k != null) node.append(k);
    return node;
  };
  Dash.$ = $;
  Dash.el = el;

  // ---- data access ----

  // One RPC, all its rows: PostgREST returns at most 1000 rows per request, so read on until a short page.
  Dash.rpc = async (name, args = {}) => {
    const out = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await Dash.client.rpc(name, args).range(from, from + 999);
      if (error) throw error;
      out.push(...data);
      if (data.length < 1000) return out;
    }
  };

  Dash.rpcCached = (name, args = {}) => {   // one request per name + arguments until the filters or session change
    const key = name + JSON.stringify(args);
    if (!Dash.cache.has(key)) Dash.cache.set(key, Dash.rpc(name, args).catch((e) => { Dash.cache.delete(key); throw e; }));
    return Dash.cache.get(key);
  };

  Dash.f = () => toRpcFilter(Dash.state);
  Dash.getKpis = () => Dash.rpcCached('m_kpis', { f: Dash.f() }).then((r) => r[0]);
  Dash.getSos = () => Dash.rpcCached('m_sos_by_brand', { f: Dash.f() });

  // ---- chart cards: title with context, info icon, loading / empty / error states, Table toggle, CSV ----

  Dash.disposeCharts = () => { Dash.charts.forEach((c) => c.dispose()); Dash.charts = []; };

  // spec: {id, title, columns: [{key, label, fmt}], option?: (rows) => echarts option, height?: (rows) => px,
  //        withTable?: show the table under the chart, empty?: text, csvRows?: (rows) => rows}
  Dash.card = (parent, spec) => {
    let rows = [], showTable = !spec.option, mine = 0;
    const def = window.METRIC_DEFS[spec.id] || '';
    const body = el('div', { className: 'body' });
    const defBox = el('p', { className: 'def', hidden: true }, def);
    const info = el('button', { className: 'icon', type: 'button', title: 'What is this?', ariaLabel: 'Definition',
      textContent: 'ⓘ', onclick: () => { defBox.hidden = !defBox.hidden; } });
    const toggle = el('button', { type: 'button', textContent: 'Table', hidden: !spec.option || spec.withTable,
      onclick: () => { showTable = !showTable; toggle.textContent = showTable ? 'Chart' : 'Table'; draw(); } });
    const csv = el('button', { type: 'button', textContent: 'CSV', onclick: () => {
      const data = spec.csvRows ? spec.csvRows(rows) : rows;
      Dash.download(`${spec.id}_${fileTag(Dash.state)}.csv`, csvText(spec.columns, data));
    } });
    const card = el('section', { className: 'card' + (spec.half ? '' : ' wide') },
      el('header', {}, el('h3', {}, `${spec.title} `, el('span', { className: 'ctx', textContent: contextText(Dash.state) })),
        info, el('span', { className: 'spacer' }), toggle, csv),
      defBox, body);
    parent.append(card);
    csv.hidden = true;

    const message = (text, cls) => { body.replaceChildren(el('p', { className: 'state ' + cls, textContent: text })); };

    function tableEl(data) {
      const head = el('tr', {}, spec.columns.map((c) => el('th', { textContent: c.label, className: (c.fmt || 'text') === 'text' ? '' : 'num' })));
      const trs = data.map((r) => el('tr', {}, spec.columns.map((c) =>
        el('td', { textContent: formatCell(c.fmt || 'text', r[c.key]), className: (c.fmt || 'text') === 'text' ? '' : 'num' }))));
      return el('div', { className: 'scroll' }, el('table', {}, el('thead', {}, head), el('tbody', {}, trs)));
    }

    function draw() {
      body.replaceChildren();
      if (spec.option && !showTable) {
        const chartBox = el('div', { className: 'chart' });
        chartBox.style.height = (spec.height ? spec.height(rows) : 320) + 'px';
        body.append(chartBox);
        const chart = window.echarts.init(chartBox, null, { renderer: 'canvas' });
        chart.setOption(spec.option(rows));
        Dash.charts.push(chart);
        new ResizeObserver(() => chart.resize()).observe(chartBox);
        if (spec.withTable) body.append(tableEl(rows));
      } else {
        body.append(tableEl(rows));
      }
    }

    return {
      body,
      // Show the rows a promise resolves to. A newer show() makes an older, slower one a no-op.
      async show(promise) {
        const run = ++mine;
        csv.hidden = true;
        message('Loading…', 'loading');
        try {
          const result = await promise;
          if (run !== mine) return;
          rows = result;
          if (!rows.length) { message(spec.empty || 'No searches in this range', 'empty'); return; }
          csv.hidden = false;
          draw();
        } catch (err) {
          if (run !== mine) return;
          if (classifyError(err) === 'auth') { Dash.sessionLost(); return; }
          message(errorText(err), 'error');
        }
      },
    };
  };

  Dash.download = (name, text, type = 'text/csv;charset=utf-8') => {
    const a = el('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  Dash.grid = (panel) => { const g = el('div', { className: 'grid' }); panel.append(g); return g; };

  // ---- login ----

  const show = (id, on) => { $('#' + id).hidden = !on; };

  function showLogin(note) {
    Dash.disposeCharts();
    show('app', false);
    show('login', true);
    $('#login-note').textContent = note || '';
  }

  Dash.sessionLost = () => {   // an expired session returns to the login screen; the URL, with the filters, stays
    Dash.session = null;
    Dash.entered = false;
    Dash.cache.clear();
    showLogin('Your session expired. Sign in again to continue.');
  };

  async function sendLink() {
    const email = $('#login-email').value.trim().toLowerCase();
    if (!email) { $('#login-note').textContent = 'Type your email first.'; return; }
    $('#login-note').textContent = 'Sending…';
    localStorage.setItem('dash.return', location.search);   // the link may open in another tab: keep the filters
    const { error } = await Dash.client.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname } });
    if (error) { $('#login-note').textContent = error.message; return; }
    $('#login-note').textContent = 'Check your email: click the link, or type the 6-digit code below.';
    $('#login-code-row').hidden = false;
  }

  async function verifyCode() {
    const email = $('#login-email').value.trim().toLowerCase();
    const token = $('#login-code').value.trim();
    if (!/^\d{6}$/.test(token)) { $('#login-note').textContent = 'The code is 6 digits.'; return; }
    const { error } = await Dash.client.auth.verifyOtp({ email, token, type: 'email' });
    if (error) $('#login-note').textContent = error.message;
  }

  // ---- header, filters, tabs ----

  async function loadRole() {
    const { data, error } = await Dash.client.from('team').select('email, role');
    if (error) throw error;
    const me = (data || []).find((r) => r.email === Dash.session.user.email.toLowerCase());
    Dash.member = Boolean(me);
    Dash.role = me ? me.role : null;
    $('#banner').hidden = Dash.member;
    $('#banner').textContent = 'Your email is not on the team; ask an admin.';
  }
  Dash.loadRole = loadRole;

  async function renderHeader() {
    const s = Dash.state;
    $('#asof').textContent = 'Data as of …';
    $('#vs').textContent = comparisonText(s);
    $('#topn').textContent = 'top …';
    const token = Dash.token;
    try {
      const [asof, kpis] = await Promise.all([Dash.rpcCached('m_data_as_of'), Dash.getKpis()]);
      if (token !== Dash.token) return;
      $('#asof').textContent = 'Data as of ' + fmtIndiaTime(asof[0] && asof[0].data_as_of);
      $('#vs').textContent = headerComparison(s, kpis);
      $('#topn').textContent = 'top ' + (kpis ? kpis.top_n : '–');
    } catch (err) {
      if (token !== Dash.token) return;
      if (classifyError(err) === 'auth') return Dash.sessionLost();
      $('#asof').textContent = errorText(err);
      $('#topn').textContent = '';
    }
  }

  function fillSelect(sel, values, current, allLabel) {
    const list = [...new Set([...(values || []), ...(current ? [current] : [])])];
    sel.replaceChildren(el('option', { value: '', textContent: allLabel }),
      ...list.map((v) => el('option', { value: v, textContent: v })));
    sel.value = current || '';
  }

  async function renderOptions() {
    const s = Dash.state, token = Dash.token;
    try {
      const [[o], sos] = await Promise.all([Dash.rpcCached('m_filter_options', { f: scopeFilter(s) }), Dash.getSos()]);
      if (token !== Dash.token || !o) return;
      Dash.keywordCategories = o.keyword_categories || {};
      fillSelect($('#f-region'), o.regions, s.region, 'All regions');
      fillSelect($('#f-pin'), o.pins, s.pin, 'All PINs');
      fillSelect($('#f-category'), o.categories, s.category, 'All categories');
      fillSelect($('#f-keyword'), keywordsForCategory(Dash.keywordCategories, s.category), s.keyword, 'All keywords');
      fillSelect($('#f-store'), o.merchant_types, s.store, 'All store types');
      fillSelect($('#f-highlight'), sos.map((r) => r.brand).sort((a, b) => a.localeCompare(b)), s.highlight, 'Highlight a brand');
    } catch (err) {
      if (token === Dash.token && classifyError(err) === 'auth') Dash.sessionLost();
    }
  }

  function syncUrl() {
    history.replaceState(null, '', location.pathname + '?' + filtersToQuery(Dash.state, Dash.tab));
  }

  function renderTabs() {
    const ids = TAB_IDS.filter((id) => id !== 'admin' || Dash.role === 'admin');
    if (!ids.includes(Dash.tab)) Dash.tab = 'overview';
    $('#tabs').replaceChildren(...ids.map((id) => el('button', { type: 'button', textContent: TAB_LABELS[id], role: 'tab',
      className: id === Dash.tab ? 'active' : '', ariaSelected: String(id === Dash.tab),
      onclick: () => { Dash.tab = id; syncUrl(); renderTabs(); renderPanel(); } })));
  }

  function renderPanel() {
    Dash.disposeCharts();
    const panel = $('#panel');
    panel.replaceChildren();
    const err = Dash.state.preset === 'custom' ? validateRange(Dash.state.from, Dash.state.to) : '';
    $('#range-note').textContent = err;
    if (err) return;
    Dash.tabs[Dash.tab](panel);
  }

  Dash.rerender = () => { renderTabs(); renderPanel(); };   // e.g. after a role change

  Dash.refresh = async () => {   // filters changed: new numbers everywhere
    Dash.token += 1;
    const token = Dash.token;
    Dash.cache.clear();
    syncUrl();
    syncControls();
    if (Dash.state.preset === 'cycle' && Dash.state.cycle == null) {   // "This cycle vs last cycle" needs the latest cycle
      try {
        const [row] = await Dash.rpcCached('m_data_as_of');
        if (token !== Dash.token) return;
        Dash.state.cycle = row ? row.latest_cycle : null;
      } catch (err) {
        if (token !== Dash.token) return;
        if (classifyError(err) === 'auth') return Dash.sessionLost();
        $('#asof').textContent = errorText(err);
        return;
      }
      if (Dash.state.cycle == null) {
        Dash.disposeCharts();
        $('#panel').replaceChildren();
        $('#range-note').textContent = 'No run has a cycle number yet.';
        return;
      }
    }
    renderHeader();
    renderOptions();
    renderPanel();
  };

  function syncControls() {
    const s = Dash.state;
    document.querySelectorAll('#presets button').forEach((b) => b.classList.toggle('active', b.dataset.preset === s.preset));
    $('#custom').hidden = s.preset !== 'custom';
    $('#range-note').textContent = '';
    $('#f-from').value = s.from;
    $('#f-to').value = s.to;
  }

  function setPreset(preset) {
    const today = Dash.today();
    if (preset === 'custom') Object.assign(Dash.state, { preset, cycle: null });
    else if (preset === 'cycle') Object.assign(Dash.state, { preset, from: '', to: '', cycle: null });
    else Object.assign(Dash.state, { preset, cycle: null }, presetRange(preset, today));
    Dash.refresh();
  }
  Dash.today = () => todayIndia();

  function wireFilters() {
    $('#presets').replaceChildren(...[['7', '7 days'], ['30', '30 days'], ['90', '90 days'], ['all', 'All'],
      ['cycle', 'This cycle vs last cycle'], ['custom', 'Custom']]
      .map(([p, label]) => {
        const b = el('button', { type: 'button', textContent: label, onclick: () => setPreset(p) });
        b.dataset.preset = p;
        return b;
      }));
    $('#f-from').onchange = $('#f-to').onchange = () => {
      Object.assign(Dash.state, { preset: 'custom', cycle: null, from: $('#f-from').value, to: $('#f-to').value });
      Dash.refresh();
    };
    for (const [id, key] of [['f-region', 'region'], ['f-pin', 'pin'], ['f-category', 'category'], ['f-keyword', 'keyword'],
      ['f-store', 'store'], ['f-highlight', 'highlight']]) {
      $('#' + id).onchange = (e) => {
        Dash.state[key] = e.target.value;
        // With a category picked, the keyword menu lists only its keywords: drop a keyword from another category.
        const map = Dash.keywordCategories || {};
        if (key === 'category' && Dash.state.category && Dash.state.keyword && map[Dash.state.keyword] !== Dash.state.category) Dash.state.keyword = '';
        Dash.refresh();
      };
    }
  }

  // ---- start ----

  async function enter(session) {
    Dash.session = session;
    const restore = localStorage.getItem('dash.return');
    if (restore && !location.search) history.replaceState(null, '', location.pathname + restore);
    localStorage.removeItem('dash.return');
    const parsed = queryToFilters(location.search, todayIndia());
    Dash.state = parsed.state;
    Dash.tab = parsed.tab;
    show('login', false);
    show('app', true);
    $('#who').textContent = session.user.email;
    try {
      await loadRole();
    } catch (err) {
      if (classifyError(err) === 'auth') return Dash.sessionLost();
      $('#banner').hidden = false;
      $('#banner').textContent = errorText(err);
    }
    renderTabs();
    Dash.refresh();
  }

  Dash.init = async () => {
    const cfg = window.DASHBOARD_CONFIG;
    Dash.client = window.supabase.createClient(cfg.SUPABASE_URL, cfg.PUBLISHABLE_KEY,
      { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
    $('#send-link').onclick = sendLink;
    $('#verify-code').onclick = verifyCode;
    $('#sign-out').onclick = () => { Dash.manualSignOut = true; Dash.client.auth.signOut(); };
    wireFilters();
    Dash.entered = false;
    Dash.client.auth.onAuthStateChange((event, session) => {
      if (session && !Dash.entered) { Dash.entered = true; setTimeout(() => enter(session), 0); }   // not inside the auth callback
      else if (!session && event === 'SIGNED_OUT' && !Dash.manualSignOut) Dash.sessionLost();
      else if (!session) { Dash.entered = false; Dash.manualSignOut = false; Dash.cache.clear(); showLogin(''); }
    });
  };

  window.addEventListener('DOMContentLoaded', Dash.init);
}
```

3e. `dashboard/config.js`. The publishable key is public by design and is the one value known only at run time. Call the Supabase connector tool `get_publishable_keys` (project `bhaohsnzebblrfsnibgv`), take the key that starts `sb_publishable_` and write it into the file in place of the angle-bracket text:

```js
// Public by design: the project URL and the publishable key (the key only opens what row level security allows).
// The secret key never goes here; it stays on the Mac (scrape/supabase.env).
window.DASHBOARD_CONFIG = {
  SUPABASE_URL: 'https://bhaohsnzebblrfsnibgv.supabase.co',
  PUBLISHABLE_KEY: '<the sb_publishable_ value returned by get_publishable_keys>',
};
```

Never use the `sb_secret_` key here.

- [ ] **Step 4: Run to see it pass**

Run: `node --test dashboard/test/*.test.js 2>&1 | grep -E "^ℹ (pass|fail)"; for f in dashboard/*.js; do node --check $f || echo BAD $f; done`
Expected: `ℹ pass 14`, `ℹ fail 0`, and no `BAD` line. (Until Tasks 7 to 9, `index.html` names `charts.js`, `tabs.js` and `admin.js`, which do not exist yet; the browser check is Task 10.) Also check the key is in: `grep -c "sb_publishable_" dashboard/config.js` gives `1`, and `grep -c "<the" dashboard/config.js` gives `0`.

- [ ] **Step 5: Compute and check the integrity hashes**

```bash
for u in https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1/dist/umd/supabase.js https://cdn.jsdelivr.net/npm/echarts@5.6.0/dist/echarts.min.js; do
  echo "$u"; curl -sL "$u" | openssl dgst -sha384 -binary | openssl base64 -A; echo
done
grep -c 'sha384-FwcSWLQVADltHPNUvAcFYVAWQOxfo21+ooyn1d4/w2k41CctUzs4Fn9o3nO11RE7' dashboard/index.html
grep -c 'sha384-pPi0zxBAoDu6+JXW/C68UZLvBUUtU+7zonhif43rqj7pxsGyqyqzcian2Rj37Rss' dashboard/index.html
```
Expected: the two hashes printed are `FwcSWLQVADltHPNUvAcFYVAWQOxfo21+ooyn1d4/w2k41CctUzs4Fn9o3nO11RE7` and `pPi0zxBAoDu6+JXW/C68UZLvBUUtU+7zonhif43rqj7pxsGyqyqzcian2Rj37Rss`, and both `grep -c` print `1`. If a hash differs, put the printed one into `index.html` (jsDelivr never changes a pinned version's bytes, so a difference means a bad download: retry once, then stop and report).

- [ ] **Step 6: Commit**

```bash
git add dashboard/index.html dashboard/config.js dashboard/metrics.js dashboard/style.css dashboard/app.js dashboard/test/app.test.js
git commit -m "Dashboard frame: login, filters in the URL, header, tabs, chart cards, definitions

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Overview and Ad pressure tabs

**Files:**
- Create: `dashboard/charts.js`, `dashboard/tabs.js`
- Test: `dashboard/test/charts.test.js`

**Interfaces:**
- Consumes: `Dash.card`, `Dash.grid`, `Dash.el`, `Dash.rpcCached`, `Dash.f`, `Dash.getKpis`, `Dash.getSos`, `Dash.state`, `Dash.tabs`, `foldTop`, `topBrands`, `fmt*` (Task 6); the SQL functions of Tasks 3 and 4.
- Produces (module `charts.js`, exported as `module.exports` and `window.Charts`; each builder is pure, rows in, ECharts option out):
  - `PALETTE`, `HATCH`, `barHeight(n) -> px`, `median(values) -> number`.
  - `sosBarOption(rows, {highlight}) -> option` (rows: `m_sos_by_brand` shape plus `total_slots`, possibly with the folded `Other` row).
  - `sosHeatmapOption(rows, {highlight, top}) -> option` (`m_sos_by_region`), `adIntensityHeatmapOption(rows, {highlight, top}) -> option` (`m_brand_ad_intensity_by_region`).
  - `trendOption(rows, {highlight, weekly}) -> option` (`m_sos_trend`; the tooltip shows the keywords covered by the point and says "Week ending" when `weekly`).
  - `paidByKeywordOption(rows) -> option`, `paidByBrandOption(rows, {highlight}) -> option`, `scatterOption(rows, {highlight, labelled}) -> option` (`m_sos_by_brand`).
  - `promotionMixOption(rows) -> option`, `sumPromoByBrand(rows, region) -> rows` (`''` = all regions).
  - `tabs.js`: `Dash.tabs.overview(panel)` (KPI tiles: counts without any change; paid and express share with the like-for-like change in points, or "no overlap with the previous period"; the comparison and coverage line under the tiles), `Dash.tabs.adpressure(panel)`.
  - Tooltips and tables of the keyword-balanced charts show the keywords averaged; the Overview cards use the `cycle` filter transparently through `Dash.f()`.

- [ ] **Step 1: Write the failing test**

Create `dashboard/test/charts.test.js`:

```js
'use strict';
// The ECharts option builders in dashboard/charts.js are pure: rows in, option out.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../charts.js');
const A = require('../app.js');

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);
const sos = [
  { brand: 'Alpha', slots: 5, organic_slots: 3, paid_slots: 2, total_slots: 15, keywords: 2, sos: 5 / 15, organic_sos: 3 / 15, paid_sos: 2 / 15, weighted_sos: 160 / 482 },
  { brand: 'Beta', slots: 4, organic_slots: 2, paid_slots: 2, total_slots: 15, keywords: 2, sos: 4 / 15, organic_sos: 2 / 15, paid_sos: 2 / 15, weighted_sos: 170 / 482 },
  { brand: 'Gamma', slots: 1, organic_slots: 1, paid_slots: 0, total_slots: 15, keywords: 2, sos: 1 / 15, organic_sos: 1 / 15, paid_sos: 0, weighted_sos: 60 / 482 },
];

// Every option: one value axis pair at most (never two y axes) and no more than 8 distinct series colours.
function checkRules(option) {
  assert.ok(!Array.isArray(option.yAxis), 'a single y axis');
  assert.equal(option.animation, false);
}

test('sosBarOption: organic dark, paid light with hatch, weighted tick on the same axis', () => {
  const o = C.sosBarOption(sos, { highlight: 'Beta' });
  checkRules(o);
  const [organic, paid, tick] = o.series;
  assert.deepEqual([organic.name, paid.name], ['Organic', 'Paid']);
  assert.equal(organic.itemStyle.color, C.PALETTE.organic);
  assert.equal(paid.itemStyle.color, C.PALETTE.paid);
  assert.equal(paid.itemStyle.decal, C.HATCH);                  // hatch on paid only
  assert.equal(organic.itemStyle.decal, undefined);
  assert.equal(organic.stack, paid.stack);
  assert.deepEqual(organic.data, [3 / 15, 2 / 15, 1 / 15]);
  assert.deepEqual(paid.data, [2 / 15, 2 / 15, 0]);
  assert.equal(tick.type, 'scatter');
  assert.deepEqual(tick.data.map((d) => d[1]), ['Alpha', 'Beta', 'Gamma']);   // same category axis
  near(tick.data[0][0], 160 / 482);                                           // same % axis
  assert.equal(o.yAxis.inverse, true);                                        // rank 1 on top
  assert.equal(o.yAxis.axisLabel.formatter('Beta'), '{hl|Beta}');             // highlighted name in the accent
  assert.equal(o.yAxis.axisLabel.formatter('Alpha'), 'Alpha');
  const tip = o.tooltip.formatter([{ dataIndex: 0 }]);
  assert.match(tip, /Share of search 33\.3% \(mean over 2 keywords; 5 of 15 slots\)/);
  assert.match(tip, /Organic 20\.0% \(3 slots\)/);
  assert.match(tip, /Paid 13\.3% \(2 slots\)/);
  assert.match(tip, /Weighted by position 33\.2%/);
});

test('sosBarOption works with the folded Other row', () => {
  const rows = A.foldTop([...sos, { ...sos[2], brand: 'Delta' }], 2, ['slots', 'organic_slots', 'paid_slots', 'sos', 'organic_sos', 'paid_sos', 'weighted_sos'])
    .map((r) => ({ ...r, total_slots: 15 }));
  const o = C.sosBarOption(rows);
  assert.deepEqual(o.yAxis.data, ['Alpha', 'Beta', 'Other']);
  near(o.series[0].data[2] + o.series[1].data[2], 2 / 15);
});

test('heatmaps: one hue, brands by total slots, tooltips with counts', () => {
  const rows = [
    { brand: 'Alpha', place: 'R1', slots: 4, place_slots: 10, keywords: 2, sos: 0.4 }, { brand: 'Alpha', place: 'R2', slots: 1, place_slots: 5, keywords: 1, sos: 0.2 },
    { brand: 'Beta', place: 'R1', slots: 3, place_slots: 10, keywords: 2, sos: 0.3 }, { brand: 'Gamma', place: 'R1', slots: 1, place_slots: 10, keywords: 2, sos: 0.1 },
  ];
  const o = C.sosHeatmapOption(rows, { top: 2 });
  checkRules(o);
  assert.deepEqual(o.yAxis.data, ['Alpha', 'Beta']);
  assert.deepEqual(o.xAxis.data, ['R1', 'R2']);
  assert.deepEqual(o.visualMap.inRange.color, C.PALETTE.seq);
  assert.equal(o.series[0].data.length, 3);                                   // Gamma left out
  assert.deepEqual(o.series[0].data[0].value, [0, 0, 0.4]);
  assert.match(o.series[0].data[0].tip, /Alpha<\/b> in R1<br>40\.0% \(mean over 2 keywords; 4 of 10 slots\)/);
  const a = C.adIntensityHeatmapOption([{ brand: 'Alpha', region: 'R1', slots: 4, paid_slots: 2, ad_intensity: 0.5, share_of_paid: 2 / 3 }]);
  assert.match(a.series[0].data[0].tip, /Ad intensity 50\.0% \(2 paid of 4 slots\)/);
  assert.match(a.series[0].data[0].tip, /Share of paid slots there 66\.7%/);
});

test('trendOption: highlight in colour, the rest grey; categorical colours when none is chosen', () => {
  const rows = [];
  for (const p of ['2026-12-10', '2026-12-11']) for (const b of ['Alpha', 'Beta', 'Gamma']) rows.push({ period: p, brand: b, slots: 1, period_slots: 4, keywords_covered: 3, sos: 0.25 });
  const o = C.trendOption(rows, { highlight: 'Beta' });
  checkRules(o);
  const color = (name) => o.series.find((s) => s.name === name).lineStyle.color;
  assert.equal(color('Beta'), C.PALETTE.accent);
  assert.equal(color('Alpha'), C.PALETTE.grey);
  assert.equal(color('Gamma'), C.PALETTE.grey);
  assert.ok(o.series.find((s) => s.name === 'Beta').lineStyle.width > o.series.find((s) => s.name === 'Alpha').lineStyle.width);
  const none = C.trendOption(rows, {});
  assert.deepEqual(none.series.map((s) => s.lineStyle.color), C.PALETTE.categorical.slice(0, 3));
  const tip = o.tooltip.formatter([{ axisValue: '2026-12-10', seriesName: 'Beta', marker: '' }]);
  assert.match(tip, /Beta: 25\.0% \(1 of 4 slots read\)/);
  assert.match(tip, /Keywords covered: 3/);                                   // the keywords behind the point
  assert.match(C.trendOption(rows, { weekly: true }).tooltip.formatter([{ axisValue: '2026-12-10', seriesName: 'Beta', marker: '' }]), /Week ending 2026-12-10/);
  assert.ok(C.PALETTE.categorical.length <= 8);
});

test('ranked bars: ad pressure by keyword and by brand', () => {
  const kw = [{ keyword: 'serum', category: 'Beauty', paid_share: 0.5, paid_slots: 5, slots: 10, paid_first_rate: 0.25, paid_first_searches: 1, searches: 4 }];
  const o = C.paidByKeywordOption(kw);
  checkRules(o);
  assert.equal(o.series[0].data[0].value, 0.5);
  assert.match(o.tooltip.formatter([{ dataIndex: 0 }]), /Paid #1 rate 25\.0% \(1 of 4 searches\)/);
  const br = [{ brand: 'Alpha', share_of_paid: 0.5, paid_slots: 2, all_paid_slots: 4, ad_dependence: 0.4, slots: 5 }, { brand: 'Beta', share_of_paid: 0.5, paid_slots: 2, all_paid_slots: 4, ad_dependence: 0.5, slots: 4 }];
  const b = C.paidByBrandOption(br, { highlight: 'Beta' });
  assert.deepEqual(b.series[0].data.map((d) => d.itemStyle.color), [C.PALETTE.bar, C.PALETTE.accent]);
  assert.match(b.tooltip.formatter([{ dataIndex: 0 }]), /Ad dependence 40\.0% \(2 of its 5 slots\)/);
});

test('scatterOption: medians, top brands labelled, highlight in colour', () => {
  const o = C.scatterOption(sos, { highlight: 'Gamma', labelled: 1 });
  checkRules(o);
  const pts = o.series[0].data;
  assert.deepEqual(pts[0].value, [3 / 15, 2 / 15]);
  assert.equal(pts[0].label.show, true);                                      // top 1 labelled
  assert.equal(pts[1].label.show, false);                                     // Beta: neither top nor highlighted
  assert.equal(pts[2].label.show, true);                                      // Gamma: highlighted
  assert.equal(pts[2].itemStyle.color, C.PALETTE.accent);
  assert.equal(pts[1].itemStyle.color, C.PALETTE.grey);
  const [x, y] = o.series[0].markLine.data;
  near(x.xAxis, 2 / 15);                                                      // median of 3/15, 2/15, 1/15
  near(y.yAxis, 2 / 15);                                                      // median of 2/15, 2/15, 0
  assert.equal(C.median([4, 1, 3, 2]), 2.5);
});

test('promotion mix: 100% stacks, summed over regions or for one region', () => {
  const rows = [
    { brand: 'Alpha', region: 'R1', slots: 4, paid_only: 1, offer_only: 1, both_paid_and_offer: 1, neither: 1 },
    { brand: 'Alpha', region: 'R2', slots: 2, paid_only: 0, offer_only: 0, both_paid_and_offer: 0, neither: 2 },
    { brand: 'Beta', region: 'R1', slots: 3, paid_only: 0, offer_only: 0, both_paid_and_offer: 1, neither: 2 },
  ];
  const all = C.sumPromoByBrand(rows, '');
  assert.deepEqual(all.map((r) => [r.brand, r.slots, r.neither]), [['Alpha', 6, 3], ['Beta', 3, 2]]);
  assert.deepEqual(C.sumPromoByBrand(rows, 'R2').map((r) => r.brand), ['Alpha']);
  const o = C.promotionMixOption(all);
  checkRules(o);
  assert.equal(o.series.length, 4);
  near(o.series.reduce((a, s) => a + s.data[0], 0), 1);                       // each brand's four parts add to 100%
  assert.deepEqual(o.series.map((s) => s.itemStyle.color), [C.PALETTE.promo.paid_only, C.PALETTE.promo.offer_only, C.PALETTE.promo.both, C.PALETTE.promo.neither]);
  assert.match(o.tooltip.formatter([{ dataIndex: 0 }]), /Alpha<\/b> \(6 slots\)/);
});
```

- [ ] **Step 2: Run to see it fail**

Run: `node --test dashboard/test/*.test.js 2>&1 | grep -E "Cannot find module|^ℹ (pass|fail)"`
Expected: `Cannot find module '../charts.js'`.

- [ ] **Step 3: Implement the builders**

Create `dashboard/charts.js`:

```js
'use strict';
// ECharts option builders: pure functions from rows (as the SQL functions return them) to an option object, so
// node can test them without a browser (dashboard/test/charts.test.js). Colours follow spec 5.3: organic = dark
// blue, paid = light blue of the same hue plus a hatch, a highlighted brand in the accent with all others grey,
// never more than 8 categorical colours, never two y axes.

const F = typeof module !== 'undefined' ? require('./app.js') : window.Dash;

const PALETTE = {
  organic: '#1757ac', paid: '#84b9f3', accent: '#f47230', grey: '#c2c2c2', ink: '#191919', muted: '#666666',
  grid: '#e7e7e7', bar: '#257de0', cheaper: '#257de0', premium: '#ec4647',
  seq: ['#cce3fd', '#84b9f3', '#338ced', '#1b64be', '#0e3d7e'],   // one blue ramp for magnitude
  categorical: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
  store: { express: '#1757ac', longtail: '#338ced', super_longtail: '#84b9f3', other: '#c2c2c2' },
  promo: { paid_only: '#257de0', offer_only: '#f47230', both: '#00b894', neither: '#c2c2c2' },
};
const HATCH = { symbol: 'rect', dashArrayX: [1, 0], dashArrayY: [2, 4], rotation: Math.PI / 4, color: 'rgba(23, 87, 172, 0.6)' };
const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';
const num = (v) => Number(v || 0);
const axisPct = (v) => (v * 100).toFixed(0) + '%';

function base(extra = {}) {
  return { animation: false, textStyle: { fontFamily: FONT, color: PALETTE.ink },
    grid: { left: 8, right: 28, top: 32, bottom: 8, containLabel: true }, ...extra };
}

function brandLabels(highlight) {   // the highlighted brand's name in the accent colour, bold
  return { color: PALETTE.ink, formatter: (n) => (n === highlight ? '{hl|' + n + '}' : n),
    rich: { hl: { color: PALETTE.accent, fontWeight: 'bold' } } };
}

function median(values) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return 0;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

const barHeight = (n) => 70 + 28 * n;   // px for n horizontal bars

// Overview: ranked horizontal stacked bar, organic and paid, plus a tick for the weighted SoS on the same % axis.
function sosBarOption(rows, { highlight = '' } = {}) {
  const part = (name, key, color, decal) => ({ name, type: 'bar', stack: 'sos', barMaxWidth: 22,
    data: rows.map((r) => num(r[key])), itemStyle: { color, ...(decal ? { decal } : {}) } });
  return base({
    legend: { top: 0, textStyle: { color: PALETTE.muted } },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: (ps) => {
      const r = rows[ps[0].dataIndex];
      return `<b>${r.brand}</b><br>Share of search ${F.fmtPct(r.sos)} (mean over ${F.fmtInt(r.keywords)} keywords; ` +
        `${F.fmtInt(r.slots)} of ${F.fmtInt(r.total_slots)} slots)` +
        `<br>Organic ${F.fmtPct(r.organic_sos)} (${F.fmtInt(r.organic_slots)} slots)` +
        `<br>Paid ${F.fmtPct(r.paid_sos)} (${F.fmtInt(r.paid_slots)} slots)` +
        `<br>Weighted by position ${F.fmtPct(r.weighted_sos)}`;
    } },
    xAxis: { type: 'value', axisLabel: { formatter: axisPct, color: PALETTE.muted }, splitLine: { lineStyle: { color: PALETTE.grid } } },
    yAxis: { type: 'category', inverse: true, data: rows.map((r) => r.brand), axisLabel: brandLabels(highlight) },
    series: [part('Organic', 'organic_sos', PALETTE.organic), part('Paid', 'paid_sos', PALETTE.paid, HATCH),
      { name: 'Weighted share (tick)', type: 'scatter', symbol: 'rect', symbolSize: [3, 24], z: 10,
        itemStyle: { color: PALETTE.ink }, data: rows.map((r) => [num(r.weighted_sos), r.brand]) }],
  });
}

// A one-hue grid, darker = more. cells: [{y, x, value, tip}]; ys keep the order given (top first).
function heatmapOption(cells, ys, { highlight = '', label = true } = {}) {
  const xs = [...new Set(cells.map((c) => c.x))].sort();
  const max = Math.max(0.0001, ...cells.map((c) => c.value));
  return base({
    grid: { left: 8, right: 28, top: 8, bottom: 56, containLabel: true },
    tooltip: { formatter: (p) => p.data.tip },
    xAxis: { type: 'category', data: xs, splitArea: { show: true }, axisLabel: { color: PALETTE.muted, interval: 0, rotate: xs.length > 8 ? 45 : 0 } },
    yAxis: { type: 'category', inverse: true, data: ys, axisLabel: brandLabels(highlight) },
    visualMap: { min: 0, max, orient: 'horizontal', left: 'center', bottom: 0, calculable: false,
      text: [axisPct(max), '0%'], inRange: { color: PALETTE.seq }, textStyle: { color: PALETTE.muted } },
    series: [{ type: 'heatmap', label: { show: label && xs.length * ys.length <= 150, formatter: (p) => (p.data.value[2] * 100).toFixed(0),
      fontSize: 11 }, itemStyle: { borderColor: '#fff', borderWidth: 1 },
      data: cells.map((c) => ({ value: [xs.indexOf(c.x), ys.indexOf(c.y), c.value], tip: c.tip,
        label: { color: c.value > max * 0.45 ? '#ffffff' : PALETTE.ink } })) }],
  });
}

// Overview: brand x region (or PIN) share of search. rows = m_sos_by_region.
function sosHeatmapOption(rows, { highlight = '', top = 12 } = {}) {
  const ys = F.topBrands(rows, top);
  const cells = rows.filter((r) => ys.includes(r.brand)).map((r) => ({ y: r.brand, x: r.place, value: num(r.sos),
    tip: `<b>${r.brand}</b> in ${r.place}<br>${F.fmtPct(r.sos)} (mean over ${F.fmtInt(r.keywords)} keywords; ` +
      `${F.fmtInt(r.slots)} of ${F.fmtInt(r.place_slots)} slots)` }));
  return heatmapOption(cells, ys, { highlight });
}

// Ad pressure: brand x region ad intensity. rows = m_brand_ad_intensity_by_region.
function adIntensityHeatmapOption(rows, { highlight = '', top = 12 } = {}) {
  const ys = F.topBrands(rows, top);
  const cells = rows.filter((r) => ys.includes(r.brand)).map((r) => ({ y: r.brand, x: r.region, value: num(r.ad_intensity),
    tip: `<b>${r.brand}</b> in ${r.region}<br>Ad intensity ${F.fmtPct(r.ad_intensity)} (${F.fmtInt(r.paid_slots)} paid of ` +
      `${F.fmtInt(r.slots)} slots)<br>Share of paid slots there ${F.fmtPct(r.share_of_paid)}` }));
  return heatmapOption(cells, ys, { highlight });
}

// Overview: trend lines. The highlighted brand in the accent, the others grey (no highlight: categorical colours,
// at most 8). rows = m_sos_trend.
function trendOption(rows, { highlight = '', weekly = false } = {}) {
  const periods = [...new Set(rows.map((r) => r.period))].sort();
  const brands = [...new Set(rows.map((r) => r.brand))];
  const cell = new Map(rows.map((r) => [r.brand + '|' + r.period, r]));
  const colorOf = (b, i) => (highlight ? (b === highlight ? PALETTE.accent : PALETTE.grey) : PALETTE.categorical[i % 8]);
  return base({
    grid: { left: 8, right: 130, top: 16, bottom: 8, containLabel: true },
    tooltip: { trigger: 'axis', formatter: (ps) => {
      const first = cell.get(ps[0].seriesName + '|' + ps[0].axisValue);
      return `<b>${weekly ? 'Week ending ' : ''}${ps[0].axisValue}</b><br>Keywords covered: ${F.fmtInt(first.keywords_covered)}` + ps.map((p) => {
        const r = cell.get(p.seriesName + '|' + p.axisValue);
        return `<br>${p.marker}${p.seriesName}: ${F.fmtPct(r.sos)} (${F.fmtInt(r.slots)} of ${F.fmtInt(r.period_slots)} slots read)`;
      }).join('');
    } },
    xAxis: { type: 'category', data: periods, axisLabel: { color: PALETTE.muted } },
    yAxis: { type: 'value', axisLabel: { formatter: axisPct, color: PALETTE.muted }, splitLine: { lineStyle: { color: PALETTE.grid } } },
    series: brands.map((b, i) => ({ name: b, type: 'line', symbol: 'circle', symbolSize: b === highlight ? 7 : 4,
      z: b === highlight ? 5 : 2, lineStyle: { width: b === highlight ? 3.5 : 1.5, color: colorOf(b, i) },
      itemStyle: { color: colorOf(b, i) }, endLabel: { show: true, formatter: '{a}', color: b === highlight ? PALETTE.accent : PALETTE.muted },
      labelLayout: { moveOverlap: 'shiftY' },
      data: periods.map((p) => { const r = cell.get(b + '|' + p); return r ? num(r.sos) : null; }) })),
  });
}

// Ranked horizontal bars of one share. rows already ordered; tip(r) builds the tooltip body.
function rankedBarOption(rows, { nameKey, valueKey, tip, highlight = '', color = PALETTE.bar }) {
  return base({
    grid: { left: 8, right: 56, top: 16, bottom: 8, containLabel: true },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: (ps) => tip(rows[ps[0].dataIndex]) },
    xAxis: { type: 'value', axisLabel: { formatter: axisPct, color: PALETTE.muted }, splitLine: { lineStyle: { color: PALETTE.grid } } },
    yAxis: { type: 'category', inverse: true, data: rows.map((r) => r[nameKey]), axisLabel: brandLabels(highlight) },
    series: [{ type: 'bar', barMaxWidth: 20, data: rows.map((r) => ({ value: num(r[valueKey]),
      itemStyle: { color: highlight && r[nameKey] === highlight ? PALETTE.accent : color } })),
      label: { show: true, position: 'right', formatter: (p) => F.fmtPct(p.value), color: PALETTE.muted }}],
  });
}

function paidByKeywordOption(rows) {   // m_ad_pressure_by_keyword
  return rankedBarOption(rows, { nameKey: 'keyword', valueKey: 'paid_share', tip: (r) =>
    `<b>${r.keyword}</b> (${r.category || 'no category'})<br>Paid share of top N ${F.fmtPct(r.paid_share)} ` +
    `(${F.fmtInt(r.paid_slots)} of ${F.fmtInt(r.slots)} slots)<br>Paid #1 rate ${F.fmtPct(r.paid_first_rate)} ` +
    `(${F.fmtInt(r.paid_first_searches)} of ${F.fmtInt(r.searches)} searches)` });
}

function paidByBrandOption(rows, { highlight = '' } = {}) {   // m_paid_by_brand
  return rankedBarOption(rows, { nameKey: 'brand', valueKey: 'share_of_paid', highlight, tip: (r) =>
    `<b>${r.brand}</b><br>Share of paid slots ${F.fmtPct(r.share_of_paid)} (${F.fmtInt(r.paid_slots)} of ${F.fmtInt(r.all_paid_slots)})` +
    `<br>Ad dependence ${F.fmtPct(r.ad_dependence)} (${F.fmtInt(r.paid_slots)} of its ${F.fmtInt(r.slots)} slots)` });
}

// Ad pressure: organic SoS (x) against paid SoS (y), dashed lines at the medians. rows = m_sos_by_brand.
function scatterOption(rows, { highlight = '', labelled = 5 } = {}) {
  const topNames = new Set(rows.slice(0, labelled).map((r) => r.brand));
  const point = (r) => {
    const named = topNames.has(r.brand) || r.brand === highlight;
    return { value: [num(r.organic_sos), num(r.paid_sos)], name: r.brand, row: r,
      itemStyle: { color: r.brand === highlight ? PALETTE.accent : PALETTE.grey },
      symbolSize: r.brand === highlight ? 14 : 9,
      label: { show: named, formatter: r.brand, position: 'right', color: r.brand === highlight ? PALETTE.accent : PALETTE.muted } };
  };
  const mx = median(rows.map((r) => num(r.organic_sos))), my = median(rows.map((r) => num(r.paid_sos)));
  const line = { silent: true, symbol: 'none', lineStyle: { color: PALETTE.muted, type: 'dashed' }, label: { color: PALETTE.muted } };
  return base({
    grid: { left: 8, right: 90, top: 36, bottom: 28, containLabel: true },
    tooltip: { formatter: (p) => `<b>${p.data.name}</b><br>Organic ${F.fmtPct(p.data.row.organic_sos)} (${F.fmtInt(p.data.row.organic_slots)} slots)` +
      `<br>Paid ${F.fmtPct(p.data.row.paid_sos)} (${F.fmtInt(p.data.row.paid_slots)} slots)` },
    xAxis: { type: 'value', name: 'Organic share →', nameLocation: 'middle', nameGap: 28, axisLabel: { formatter: axisPct }, splitLine: { lineStyle: { color: PALETTE.grid } } },
    yAxis: { type: 'value', name: 'Paid share ↑', nameLocation: 'end', nameGap: 14, axisLabel: { formatter: axisPct }, splitLine: { lineStyle: { color: PALETTE.grid } } },
    series: [{ type: 'scatter', data: rows.map(point),
      markLine: { ...line, data: [{ xAxis: mx, label: { formatter: 'median organic', position: 'end' } },
        { yAxis: my, label: { formatter: 'median paid', position: 'insideEndTop' } }] } }],
  });
}

function stackedPercentOption(rows, { parts, colors, labels, tip }) {   // 100% horizontal stack per brand
  const total = (r) => parts.reduce((a, k) => a + num(r[k]), 0) || 1;
  return base({
    legend: { top: 0, textStyle: { color: PALETTE.muted } },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: (ps) => tip(rows[ps[0].dataIndex]) },
    xAxis: { type: 'value', max: 1, axisLabel: { formatter: axisPct, color: PALETTE.muted }, splitLine: { lineStyle: { color: PALETTE.grid } } },
    yAxis: { type: 'category', inverse: true, data: rows.map((r) => r.brand), axisLabel: { color: PALETTE.ink } },
    series: parts.map((k) => ({ name: labels[k], type: 'bar', stack: 'mix', barMaxWidth: 22,
      itemStyle: { color: colors[k] }, data: rows.map((r) => num(r[k]) / total(r)) })),
  });
}

const PROMO_PARTS = ['paid_only', 'offer_only', 'both_paid_and_offer', 'neither'];
function promotionMixOption(rows) {   // m_promotion_mix rows for one region (or summed over all), one row per brand
  return stackedPercentOption(rows, { parts: PROMO_PARTS,
    colors: { paid_only: PALETTE.promo.paid_only, offer_only: PALETTE.promo.offer_only, both_paid_and_offer: PALETTE.promo.both, neither: PALETTE.promo.neither },
    labels: { paid_only: 'Paid ad only', offer_only: 'Offer only', both_paid_and_offer: 'Both', neither: 'Neither' },
    tip: (r) => `<b>${r.brand}</b> (${F.fmtInt(r.slots)} slots)<br>Paid ad only ${F.fmtInt(r.paid_only)}<br>Offer only ${F.fmtInt(r.offer_only)}` +
      `<br>Both ${F.fmtInt(r.both_paid_and_offer)}<br>Neither ${F.fmtInt(r.neither)}` });
}

function sumPromoByBrand(rows, region) {   // one row per brand for the chosen region ('' = all regions together)
  const by = new Map();
  for (const r of rows) {
    if (region && r.region !== region) continue;
    const t = by.get(r.brand) || { brand: r.brand, slots: 0, paid_only: 0, offer_only: 0, both_paid_and_offer: 0, neither: 0 };
    for (const k of ['slots', ...PROMO_PARTS]) t[k] += num(r[k]);
    by.set(r.brand, t);
  }
  return [...by.values()].sort((a, b) => b.slots - a.slots || (a.brand < b.brand ? -1 : 1));
}

const chartsApi = { PALETTE, HATCH, barHeight, median, sosBarOption, sosHeatmapOption, adIntensityHeatmapOption,
  trendOption, paidByKeywordOption, paidByBrandOption, scatterOption, promotionMixOption, sumPromoByBrand };
if (typeof module !== 'undefined') module.exports = chartsApi;
if (typeof window !== 'undefined') window.Charts = chartsApi;
```

- [ ] **Step 4: Implement the two tabs**

Create `dashboard/tabs.js`:

```js
'use strict';
// The five read-only tabs. Each renderer gets the empty panel and fills it with chart cards; every card loads its
// own data, so one failing function shows its message there and the rest keep working.

(() => {
  const { el, card, grid, rpcCached, f, getKpis, getSos, fmtInt, fmtPct, foldTop } = window.Dash;
  const C = window.Charts;
  const hl = () => window.Dash.state.highlight;
  const SOS_SUMS = ['slots', 'organic_slots', 'paid_slots', 'total_slots', 'sos', 'organic_sos', 'paid_sos', 'weighted_sos'];

  const rpcF = (name, extra = {}) => rpcCached(name, { f: f(), ...extra });
  // The trend is per ISO week (points at the week's end) when the range is longer than 31 days; a cycle is about 18 days.
  const isWeekly = () => { const s = window.Dash.state; return s.preset !== 'cycle' && window.Dash.daysBetween(s.from, s.to) > 31; };

  // ---- Overview ----

  // Count tiles show no change (the keyword rotation, not the market, drives them). The two shares are keyword-balanced;
  // their change is like for like, on the keyword x PIN pairs searched in both periods (spec 4.4a).
  function kpiTiles(parent) {
    const defs = [
      { label: 'Searches', cur: 'searches', fmt: fmtInt },
      { label: 'Slots', cur: 'slots', fmt: fmtInt },
      { label: 'Brands', cur: 'brands', fmt: fmtInt },
      { label: 'Paid share of top N', cur: 'paid_share', fmt: fmtPct, lfl: ['lfl_paid_share', 'lfl_paid_share_prev'] },
      { label: 'Express share', cur: 'express_share', fmt: fmtPct, lfl: ['lfl_express_share', 'lfl_express_share_prev'] },
    ];
    const box = el('section', { className: 'kpis' });
    const info = el('p', { className: 'def wide', hidden: true, textContent: window.METRIC_DEFS.kpis });
    const coverage = el('p', { className: 'coverage wide', textContent: window.Dash.comparisonText(window.Dash.state) });
    const tiles = defs.map((d) => {
      const value = el('div', { className: 'value', textContent: '…' });
      const delta = el('div', { className: 'delta' });
      const label = el('div', { className: 'label' }, d.label + ' ',
        el('button', { type: 'button', className: 'icon', textContent: 'ⓘ', title: 'What is this?', ariaLabel: 'Definition',
          onclick: () => { info.hidden = !info.hidden; } }));
      box.append(el('div', { className: 'tile' }, label, value, delta));
      return { d, value, delta };
    });
    parent.append(box, coverage, info);
    getKpis().then((k) => {
      for (const { d, value, delta } of tiles) {
        value.textContent = k.searches === 0 ? '–' : d.fmt(k[d.cur]);
        coverage.textContent = window.Dash.headerComparison(window.Dash.state, k);
        if (k.searches === 0) delta.textContent = 'No searches in this range';
        else if (!d.lfl) delta.textContent = '';
        else {
          const change = window.Dash.lflDelta(k[d.lfl[0]], k[d.lfl[1]]);
          delta.textContent = change.text + (change.dir === 'none' ? '' : ' vs previous, like for like');
        }
      }
    }).catch((err) => {
      if (window.Dash.classifyError(err) === 'auth') return window.Dash.sessionLost();
      tiles.forEach(({ value, delta }) => { value.textContent = '–'; delta.textContent = window.Dash.errorText(err); });
    });
  }

  window.Dash.tabs.overview = (panel) => {
    const g = grid(panel);
    kpiTiles(g);

    card(g, { id: 'sos_by_brand', title: 'Share of search by brand', columns: [
      { key: 'brand', label: 'Brand' }, { key: 'slots', label: 'Slots', fmt: 'int' }, { key: 'organic_slots', label: 'Organic slots', fmt: 'int' },
      { key: 'paid_slots', label: 'Paid slots', fmt: 'int' }, { key: 'total_slots', label: 'All slots', fmt: 'int' },
      { key: 'keywords', label: 'Keywords averaged', fmt: 'int' }, { key: 'sos', label: 'SoS', fmt: 'pct' }, { key: 'organic_sos', label: 'Organic SoS', fmt: 'pct' },
      { key: 'paid_sos', label: 'Paid SoS', fmt: 'pct' }, { key: 'weighted_sos', label: 'Weighted SoS', fmt: 'pct' }],
      option: (rows) => C.sosBarOption(rows, { highlight: hl() }), height: (rows) => C.barHeight(rows.length),
    }).show(getSos().then((rows) => {
      const total = rows.length ? Number(rows[0].total_slots) : 0, keywords = rows.length ? Number(rows[0].keywords) : 0;
      return foldTop(rows, 12, SOS_SUMS, hl()).map((r) => ({ ...r, total_slots: total, keywords }));
    }));

    card(g, { id: 'sos_by_region', title: 'Share of search by brand and region', half: true, columns: [
      { key: 'brand', label: 'Brand' }, { key: 'place', label: 'Region or PIN' }, { key: 'slots', label: 'Slots', fmt: 'int' },
      { key: 'place_slots', label: 'Slots there', fmt: 'int' }, { key: 'keywords', label: 'Keywords averaged', fmt: 'int' },
      { key: 'sos', label: 'SoS', fmt: 'pct' }],
      option: (rows) => C.sosHeatmapOption(rows, { highlight: hl() }), height: () => 420,
    }).show(rpcF('m_sos_by_region'));

    card(g, { id: 'sos_trend', title: 'Share of search over time', half: true, columns: [
      { key: 'period', label: 'Day, or week ending' }, { key: 'brand', label: 'Brand' }, { key: 'slots', label: 'Slots read', fmt: 'int' },
      { key: 'period_slots', label: 'All slots read', fmt: 'int' }, { key: 'keywords_covered', label: 'Keywords covered', fmt: 'int' },
      { key: 'sos', label: 'SoS', fmt: 'pct' }],
      option: (rows) => C.trendOption(rows, { highlight: hl(), weekly: isWeekly() }),
      height: () => 420,
    }).show(getSos().then((sos) => {
      const names = sos.slice(0, 5).map((r) => r.brand);
      if (hl() && !names.includes(hl())) names.push(hl());
      return names.length ? rpcF('m_sos_trend', { brands: names }) : [];
    }));
  };

  // ---- Ad pressure ----

  window.Dash.tabs.adpressure = (panel) => {
    const g = grid(panel);

    card(g, { id: 'ad_pressure_by_keyword', title: 'Paid share of top N by keyword', withTable: true, columns: [
      { key: 'keyword', label: 'Keyword' }, { key: 'category', label: 'Category' }, { key: 'searches', label: 'Searches', fmt: 'int' },
      { key: 'slots', label: 'Slots', fmt: 'int' }, { key: 'paid_slots', label: 'Paid slots', fmt: 'int' },
      { key: 'paid_share', label: 'Paid share', fmt: 'pct' }, { key: 'paid_first_searches', label: 'Paid #1 searches', fmt: 'int' },
      { key: 'paid_first_rate', label: 'Paid #1 rate', fmt: 'pct' }],
      option: (rows) => C.paidByKeywordOption(rows), height: (rows) => C.barHeight(Math.min(rows.length, 30)),
    }).show(rpcF('m_ad_pressure_by_keyword').then((rows) => rows.slice(0, 30)));

    card(g, { id: 'paid_by_brand', title: 'Top ad buyers: share of paid slots', half: true, columns: [
      { key: 'brand', label: 'Brand' }, { key: 'slots', label: 'Slots', fmt: 'int' }, { key: 'paid_slots', label: 'Paid slots', fmt: 'int' },
      { key: 'all_paid_slots', label: 'All paid slots', fmt: 'int' }, { key: 'share_of_paid', label: 'Share of paid slots', fmt: 'pct' },
      { key: 'ad_dependence', label: 'Ad dependence', fmt: 'pct' }],
      option: (rows) => C.paidByBrandOption(rows, { highlight: hl() }), height: (rows) => C.barHeight(rows.length),
    }).show(rpcF('m_paid_by_brand').then((rows) => rows.slice(0, 12)));

    card(g, { id: 'organic_vs_paid', title: 'Organic against paid share by brand', half: true, columns: [
      { key: 'brand', label: 'Brand' }, { key: 'organic_slots', label: 'Organic slots', fmt: 'int' }, { key: 'paid_slots', label: 'Paid slots', fmt: 'int' },
      { key: 'organic_sos', label: 'Organic SoS', fmt: 'pct' }, { key: 'paid_sos', label: 'Paid SoS', fmt: 'pct' }],
      option: (rows) => C.scatterOption(rows, { highlight: hl() }), height: () => 420,
    }).show(getSos());

    card(g, { id: 'ad_intensity_by_region', title: 'Ad intensity by brand and region', half: true, columns: [
      { key: 'brand', label: 'Brand' }, { key: 'region', label: 'Region' }, { key: 'slots', label: 'Slots', fmt: 'int' },
      { key: 'paid_slots', label: 'Paid slots', fmt: 'int' }, { key: 'ad_intensity', label: 'Ad intensity', fmt: 'pct' },
      { key: 'region_paid_slots', label: 'Paid slots in region', fmt: 'int' }, { key: 'share_of_paid', label: 'Share of paid slots there', fmt: 'pct' }],
      option: (rows) => C.adIntensityHeatmapOption(rows, { highlight: hl() }), height: () => 420,
    }).show(rpcF('m_brand_ad_intensity_by_region'));

    // Promotion mix: the region menu picks the rows (all regions together by default).
    const promo = card(g, { id: 'promotion_mix', title: 'Paid ad, offer, both or neither', half: true, columns: [
      { key: 'brand', label: 'Brand' }, { key: 'slots', label: 'Slots', fmt: 'int' }, { key: 'paid_only', label: 'Paid only', fmt: 'int' },
      { key: 'offer_only', label: 'Offer only', fmt: 'int' }, { key: 'both_paid_and_offer', label: 'Both', fmt: 'int' }, { key: 'neither', label: 'Neither', fmt: 'int' }],
      option: (rows) => C.promotionMixOption(rows), height: (rows) => C.barHeight(rows.length),
    });
    const select = el('select', { ariaLabel: 'Region for the promotion mix' });
    promo.body.before(el('div', { className: 'form' }, el('label', {}, 'Region ', select)));
    rpcF('m_promotion_mix').then((all) => {
      const regions = [...new Set(all.map((r) => r.region))].sort();
      select.replaceChildren(el('option', { value: '', textContent: 'All regions' }), ...regions.map((r) => el('option', { value: r, textContent: r })));
      select.onchange = () => promo.show(Promise.resolve(C.sumPromoByBrand(all, select.value).slice(0, 12)));
      select.onchange();
    }).catch((err) => promo.show(Promise.reject(err)));
  };
})();
```

- [ ] **Step 5: Run to see it pass**

Run: `node --test dashboard/test/*.test.js 2>&1 | grep -E "✖|^ℹ (pass|fail)"; node --check dashboard/tabs.js`
Expected: `ℹ pass 21`, `ℹ fail 0`, no syntax error.

- [ ] **Step 6: Commit**

```bash
git add dashboard/charts.js dashboard/tabs.js dashboard/test/charts.test.js
git commit -m "Dashboard Overview and Ad pressure tabs with chart option builders

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Price, Dark stores and Explore tabs

**Files:**
- Modify: `dashboard/charts.js` (new builders, exports), `dashboard/tabs.js` (three tabs)
- Test: `dashboard/test/charts.test.js` (append)

**Interfaces:**
- Consumes: Task 6 and 7 interfaces; `m_discount_by_brand`, `m_price_index`, `m_pack_size`, `m_brand_pack_size`, `m_dark_store_mix`, `m_stores_by_pin`, `m_explore`.
- Produces:
  - `storeMixOption(rows) -> option` (`m_dark_store_mix`), `discountBoxOption(rows, {highlight}) -> option` (`m_discount_by_brand`), `priceIndexOption(rows, {unit, highlight}) -> option` (`m_price_index` rows of one unit).
  - `Dash.tabs.price(panel)`, `Dash.tabs.darkstores(panel)`, `Dash.tabs.explore(panel)` (paged table, 50 rows a page; CSV of up to 50,000 rows through `m_explore` pages of 500).

- [ ] **Step 1: Write the failing tests**

Append to `dashboard/test/charts.test.js`:

```js
test('storeMixOption: ordinal blue ramp, express share and reach in the tooltip', () => {
  const rows = [{ brand: 'Alpha', slots: 5, express_slots: 4, longtail_slots: 1, super_longtail_slots: 0, other_slots: 0, express_share: 0.8, brand_express_stores: 3, all_express_stores: 3, store_reach: 1 }];
  const o = C.storeMixOption(rows);
  assert.deepEqual(o.series.map((s) => s.itemStyle.color), [C.PALETTE.store.express, C.PALETTE.store.longtail, C.PALETTE.store.super_longtail, C.PALETTE.store.other]);
  assert.deepEqual(o.series.map((s) => s.data[0]), [0.8, 0.2, 0, 0]);
  assert.match(o.tooltip.formatter([{ dataIndex: 0 }]), /Express store reach 100\.0% \(3 of 3 stores\)/);
});

test('discountBoxOption: five numbers per brand', () => {
  const rows = [{ brand: 'Alpha', slots: 5, listings: 5, median: 0.1, p25: 0.1, p75: 0.12, min: 0.05, max: 0.2 }];
  const o = C.discountBoxOption(rows);
  checkRules(o);
  assert.deepEqual(o.series[0].data[0].value, [0.05, 0.1, 0.1, 0.12, 0.2]);
  assert.match(o.tooltip.formatter({ dataIndex: 0 }), /Median 10\.0%/);
});

test('priceIndexOption: diverging around 1.00, cheaper left, premium right', () => {
  const rows = [
    { brand: 'Dot', price_index: 0.7037, median_unit_price: 150, priced_slots: 3, left_out_slots: 0 },
    { brand: 'Alpha', price_index: 1.0667, median_unit_price: 190, priced_slots: 5, left_out_slots: 0 },
    { brand: 'Beta', price_index: 1.0741, median_unit_price: 180, priced_slots: 3, left_out_slots: 1 },
  ];
  const o = C.priceIndexOption(rows, { unit: 'ml', highlight: 'Beta' });
  checkRules(o);
  const d = o.series[0].data;
  near(d[0].value, -0.2963);
  assert.equal(d[0].itemStyle.color, C.PALETTE.cheaper);
  assert.equal(d[1].itemStyle.color, C.PALETTE.premium);
  assert.equal(d[2].itemStyle.color, C.PALETTE.accent);                       // highlighted
  assert.equal(d[0].label.position, 'left');
  assert.equal(d[1].label.position, 'right');
  assert.equal(o.xAxis.min, -o.xAxis.max);                                    // symmetric around 1.00
  assert.equal(o.xAxis.axisLabel.formatter(0), '1.00');
  assert.equal(o.xAxis.axisLabel.formatter(-0.2), '0.80');
  assert.match(o.tooltip.formatter([{ dataIndex: 2 }]), /Price index 1\.07.*3 priced slots, 1 left out/);
});
```

- [ ] **Step 2: Run to see it fail**

Run: `node --test dashboard/test/*.test.js 2>&1 | grep -E "C\.\w+ is not a function|^ℹ (pass|fail)"`
Expected: `TypeError: C.storeMixOption is not a function` (and similar for the other two); `ℹ fail 3`.

- [ ] **Step 3: Add the builders**

In `dashboard/charts.js`, insert this block immediately above the line starting `const chartsApi = {`:

```js
const STORE_PARTS = ['express_slots', 'longtail_slots', 'super_longtail_slots', 'other_slots'];
function storeMixOption(rows) {   // m_dark_store_mix
  return stackedPercentOption(rows, { parts: STORE_PARTS,
    colors: { express_slots: PALETTE.store.express, longtail_slots: PALETTE.store.longtail, super_longtail_slots: PALETTE.store.super_longtail, other_slots: PALETTE.store.other },
    labels: { express_slots: 'Express', longtail_slots: 'Longtail', super_longtail_slots: 'Super longtail', other_slots: 'Other' },
    tip: (r) => `<b>${r.brand}</b> (${F.fmtInt(r.slots)} slots)<br>Express ${F.fmtInt(r.express_slots)} (${F.fmtPct(r.express_share)})` +
      `<br>Longtail ${F.fmtInt(r.longtail_slots)}<br>Super longtail ${F.fmtInt(r.super_longtail_slots)}<br>Other ${F.fmtInt(r.other_slots)}` +
      `<br>Express store reach ${F.fmtPct(r.store_reach)} (${F.fmtInt(r.brand_express_stores)} of ${F.fmtInt(r.all_express_stores)} stores)` });
}

// Price: box plot of discount per brand. rows = m_discount_by_brand (brands with at least one discount value).
function discountBoxOption(rows, { highlight = '' } = {}) {
  return base({
    tooltip: { formatter: (p) => { const r = rows[p.dataIndex];
      return `<b>${r.brand}</b> (${F.fmtInt(r.listings)} listings of ${F.fmtInt(r.slots)} slots)<br>Median ${F.fmtPct(r.median)}` +
        `<br>25th to 75th percentile ${F.fmtPct(r.p25)} to ${F.fmtPct(r.p75)}<br>Min ${F.fmtPct(r.min)}, max ${F.fmtPct(r.max)}`; } },
    xAxis: { type: 'value', axisLabel: { formatter: axisPct, color: PALETTE.muted }, splitLine: { lineStyle: { color: PALETTE.grid } } },
    yAxis: { type: 'category', inverse: true, data: rows.map((r) => r.brand), axisLabel: brandLabels(highlight) },
    series: [{ type: 'boxplot', boxWidth: [8, 20], itemStyle: { color: PALETTE.paid, borderColor: PALETTE.organic },
      data: rows.map((r) => ({ value: [num(r.min), num(r.p25), num(r.median), num(r.p75), num(r.max)],
        itemStyle: r.brand === highlight ? { color: '#fcd5c0', borderColor: PALETTE.accent } : undefined })) }],
  });
}

// Price: diverging bars around 1.00 (cheaper left, premium right), one chart per unit. rows = m_price_index for one unit.
function priceIndexOption(rows, { unit, highlight = '' }) {
  const span = Math.max(0.1, Math.ceil(Math.max(...rows.map((r) => Math.abs(num(r.price_index) - 1))) * 10) / 10) + 0.1;
  return base({
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: (ps) => { const r = rows[ps[0].dataIndex];
      return `<b>${r.brand}</b> (per 100 ${unit})<br>Price index ${F.fmtNum(r.price_index)} (1.00 = market median)` +
        `<br>Median price ${F.fmtRupee(r.median_unit_price)} per 100 ${unit}<br>${F.fmtInt(r.priced_slots)} priced slots, ` +
        `${F.fmtInt(r.left_out_slots)} left out (no parsed size or price)`; } },
    xAxis: { type: 'value', min: -span, max: span, axisLabel: { formatter: (v) => (1 + v).toFixed(2), color: PALETTE.muted },
      splitLine: { lineStyle: { color: PALETTE.grid } } },
    yAxis: { type: 'category', inverse: true, data: rows.map((r) => r.brand), axisLine: { onZero: true },
      axisLabel: { ...brandLabels(highlight), align: 'right' }, axisTick: { show: false }, position: 'left' },
    series: [{ type: 'bar', barMaxWidth: 20, data: rows.map((r) => ({ value: num(r.price_index) - 1,
      itemStyle: { color: r.brand === highlight ? PALETTE.accent : num(r.price_index) < 1 ? PALETTE.cheaper : PALETTE.premium },
      label: { position: num(r.price_index) < 1 ? 'left' : 'right' } })),
      label: { show: true, formatter: (p) => F.fmtNum(num(rows[p.dataIndex].price_index)), color: PALETTE.muted },
      markLine: { silent: true, symbol: 'none', lineStyle: { color: PALETTE.ink }, label: { formatter: '1.00', position: 'start' }, data: [{ xAxis: 0 }] } }],
  });
}
```

and replace the statement

```js
const chartsApi = { PALETTE, HATCH, barHeight, median, sosBarOption, sosHeatmapOption, adIntensityHeatmapOption,
  trendOption, paidByKeywordOption, paidByBrandOption, scatterOption, promotionMixOption, sumPromoByBrand };
```

with

```js
const chartsApi = { PALETTE, HATCH, barHeight, median, sosBarOption, sosHeatmapOption, adIntensityHeatmapOption,
  trendOption, paidByKeywordOption, paidByBrandOption, scatterOption, promotionMixOption, sumPromoByBrand,
  storeMixOption, discountBoxOption, priceIndexOption };
```

- [ ] **Step 4: Add the three tabs**

In `dashboard/tabs.js`, insert this block immediately above the last line `})();`:

```js
  // ---- Price ----

  window.Dash.tabs.price = (panel) => {
    const g = grid(panel);

    card(g, { id: 'discount_by_brand', title: 'Discount spread by brand', columns: [
      { key: 'brand', label: 'Brand' }, { key: 'slots', label: 'Slots', fmt: 'int' }, { key: 'listings', label: 'Listings with a discount', fmt: 'int' },
      { key: 'median', label: 'Median', fmt: 'pct' }, { key: 'p25', label: '25th percentile', fmt: 'pct' }, { key: 'p75', label: '75th percentile', fmt: 'pct' },
      { key: 'min', label: 'Min', fmt: 'pct' }, { key: 'max', label: 'Max', fmt: 'pct' }],
      option: (rows) => C.discountBoxOption(rows, { highlight: hl() }), height: (rows) => C.barHeight(rows.length),
    }).show(rpcF('m_discount_by_brand').then((rows) => rows.slice(0, 12)));

    const index = rpcF('m_price_index');
    for (const unit of ['ml', 'g']) {
      card(g, { id: 'price_index', title: `Price index per 100 ${unit}`, half: true, empty: `No brand with a priced pack in ${unit} in this range`, columns: [
        { key: 'brand', label: 'Brand' }, { key: 'price_index', label: 'Price index', fmt: 'num' }, { key: 'median_unit_price', label: `Median ₹ per 100 ${unit}`, fmt: 'rupee' },
        { key: 'priced_slots', label: 'Priced slots', fmt: 'int' }, { key: 'left_out_slots', label: 'Left out', fmt: 'int' }],
        option: (rows) => C.priceIndexOption(rows, { unit, highlight: hl() }), height: (rows) => C.barHeight(rows.length),
      }).show(index.then((rows) => rows.filter((r) => r.unit === unit).slice(0, 20)));
    }

    const place = () => (window.Dash.state.region ? 'PIN' : 'Region');
    card(g, { id: 'pack_size', title: 'Most common pack size by keyword and ' + place().toLowerCase(), columns: [
      { key: 'keyword', label: 'Keyword' }, { key: 'place', label: place() }, { key: 'pack_size', label: 'Most common pack' },
      { key: 'pack_slots', label: 'Slots', fmt: 'int' }, { key: 'cell_slots', label: 'Slots in cell', fmt: 'int' }, { key: 'share', label: 'Share', fmt: 'pct' }],
    }).show(rpcF('m_pack_size'));

    card(g, { id: 'brand_pack_size', title: 'Most common pack size by brand and keyword', columns: [
      { key: 'brand', label: 'Brand' }, { key: 'keyword', label: 'Keyword' }, { key: 'pack_size', label: 'Most common pack' },
      { key: 'pack_slots', label: 'Slots', fmt: 'int' }, { key: 'brand_slots', label: 'Brand slots there', fmt: 'int' }, { key: 'share', label: 'Share', fmt: 'pct' }],
    }).show(rpcF('m_brand_pack_size'));
  };

  // ---- Dark stores ----

  window.Dash.tabs.darkstores = (panel) => {
    const g = grid(panel);

    card(g, { id: 'dark_store_mix', title: 'Store type by brand', withTable: true, columns: [
      { key: 'brand', label: 'Brand' }, { key: 'slots', label: 'Slots', fmt: 'int' }, { key: 'express_slots', label: 'Express', fmt: 'int' },
      { key: 'longtail_slots', label: 'Longtail', fmt: 'int' }, { key: 'super_longtail_slots', label: 'Super longtail', fmt: 'int' },
      { key: 'other_slots', label: 'Other', fmt: 'int' }, { key: 'express_share', label: 'Express share', fmt: 'pct' },
      { key: 'brand_express_stores', label: 'Express stores', fmt: 'int' }, { key: 'store_reach', label: 'Store reach', fmt: 'pct' }],
      option: (rows) => C.storeMixOption(rows), height: (rows) => C.barHeight(rows.length),
    }).show(rpcF('m_dark_store_mix').then((rows) => rows.slice(0, 12)));

    card(g, { id: 'stores_by_pin', title: 'Stores seen at each PIN', columns: [
      { key: 'pin_code', label: 'PIN' }, { key: 'region', label: 'Region' }, { key: 'merchant_store_id', label: 'Store' },
      { key: 'merchant_type', label: 'Type' }, { key: 'searches', label: 'Searches', fmt: 'int' }, { key: 'slots', label: 'Slots', fmt: 'int' },
      { key: 'first_day', label: 'First seen' }, { key: 'last_day', label: 'Last seen' }],
    }).show(rpcF('m_stores_by_pin'));
  };

  // ---- Explore ----

  const EXPLORE_COLUMNS = [
    { key: 'day', label: 'Day' }, { key: 'keyword', label: 'Keyword' }, { key: 'pin_code', label: 'PIN' }, { key: 'region', label: 'Region' },
    { key: 'slot', label: 'Slot', fmt: 'int' }, { key: 'brand_display', label: 'Brand' }, { key: 'product', label: 'Product' },
    { key: 'size', label: 'Size' }, { key: 'selling_price_rs', label: 'Price', fmt: 'rupee' }, { key: 'mrp_rs', label: 'MRP', fmt: 'rupee' },
    { key: 'is_paid', label: 'Paid', fmt: 'bool' }, { key: 'has_offer', label: 'Offer', fmt: 'bool' }, { key: 'merchant_type', label: 'Store type' },
    { key: 'unit_price', label: '₹ per 100 ml/g', fmt: 'num' }, { key: 'discount_pct_calc', label: 'Discount', fmt: 'pct' }];
  const PAGE = 50, CSV_PAGE = 500, CSV_MAX = 50000;

  window.Dash.tabs.explore = (panel) => {
    let page = 1;
    const status = el('span', {});
    const prev = el('button', { type: 'button', textContent: 'Previous', onclick: () => { page -= 1; load(); } });
    const next = el('button', { type: 'button', textContent: 'Next', onclick: () => { page += 1; load(); } });
    const download = el('button', { type: 'button', textContent: 'Download CSV (up to 50,000 rows)', onclick: downloadAll });
    const c = card(panel, { id: 'explore', title: 'Slots', columns: EXPLORE_COLUMNS });
    c.body.before(el('div', { className: 'pager' }, prev, status, next, download));

    function load() {
      prev.disabled = page === 1;
      status.textContent = `Page ${page}`;
      c.show(window.Dash.client.rpc('m_explore', { f: f(), page, page_size: PAGE }).then(({ data, error }) => {
        if (error) throw error;
        next.disabled = data.length < PAGE;
        return data;
      }));
    }

    async function downloadAll() {
      const all = [];
      download.disabled = true;
      try {
        for (let p = 1; all.length < CSV_MAX; p += 1) {
          download.textContent = `Downloading… ${fmtInt(all.length)} rows`;
          const { data, error } = await window.Dash.client.rpc('m_explore', { f: f(), page: p, page_size: CSV_PAGE });
          if (error) throw error;
          all.push(...data);
          if (data.length < CSV_PAGE) break;
        }
        const rows = all.slice(0, CSV_MAX);
        if (!rows.length) { download.textContent = 'Nothing to download'; return; }
        const columns = Object.keys(rows[0]).map((key) => ({ key, label: key }));
        window.Dash.download(`explore_${window.Dash.fileTag(window.Dash.state)}.csv`, window.Dash.csvText(columns, rows));
        download.textContent = `Downloaded ${fmtInt(rows.length)} rows`;
      } catch (err) {
        if (window.Dash.classifyError(err) === 'auth') return window.Dash.sessionLost();
        download.textContent = window.Dash.errorText(err);
      } finally {
        download.disabled = false;
        setTimeout(() => { download.textContent = 'Download CSV (up to 50,000 rows)'; }, 4000);
      }
    }

    load();
  };
```

- [ ] **Step 5: Run to see it pass**

Run: `node --test dashboard/test/*.test.js 2>&1 | grep -E "✖|^ℹ (pass|fail)"; node --check dashboard/tabs.js && node --check dashboard/charts.js`
Expected: `ℹ pass 24`, `ℹ fail 0`, no syntax error.

- [ ] **Step 6: Commit**

```bash
git add dashboard/charts.js dashboard/tabs.js dashboard/test/charts.test.js
git commit -m "Dashboard Price, Dark stores and Explore tabs

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: Admin tab

**Files:**
- Create: `dashboard/admin.js`

**Interfaces:**
- Consumes: `Dash.client` (tables `team`, `pins`, `keywords`, `brand_aliases`, view `slots`, RPC `brand_key`), `Dash.el`, `Dash.tabs`, `Dash.loadRole`, `Dash.rerender`, `Dash.sessionLost`, `Dash.classifyError`, `Dash.fmtIndiaTime`, `Dash.state`, `Dash.session` (Task 6); the policies of Task 5.
- Produces: `Dash.tabs.admin(panel)` with three sections:
  - Team: add (email, role), change role, remove; the database trigger's message `The team must keep at least one admin.` is shown as is.
  - Lists: add a PIN (6 digits, region, city, area), edit region, city, area and search on/off; add a keyword (category rank follows the category, a new category goes last), active on/off; change a category's rank (one update sets `category_rank` on every keyword of the category).
  - Brand aliases: add (the key comes from the `brand_key` RPC) and remove; raw names grouped under each shown brand (current date range, up to 20,000 slots).
  - Any write refused by row level security shows `Only admins can change this.`, reloads the role and redraws the tabs (the Admin tab disappears for a non-admin).

- [ ] **Step 1: Write the failing check**

Run: `node --check dashboard/admin.js`
Expected: FAIL with `Cannot find module '.../dashboard/admin.js'`. (The tab is DOM code against a live database; its behaviour is verified in Task 10 Step 9, and the policies it relies on were verified in Task 5.)

- [ ] **Step 2: Implement**

Create `dashboard/admin.js`:

```js
'use strict';
// The Admin tab (admins only; row level security enforces it regardless): team, lists, brand aliases.
// Spec sections 4.6 and 4.7. Every write goes through write(): a refusal by row level security (a role changed
// meanwhile) shows "Only admins can change this" and reloads the role.

(() => {
  const D = window.Dash;
  const { el } = D;
  const REFUSED = 'Only admins can change this.';

  // Run a write; rows = what the database says it changed. Returns the rows, or null after showing a message.
  async function write(say, query, { expectRows = true } = {}) {
    const { data, error } = await query;
    if (error) {
      if (D.classifyError(error) === 'auth') { D.sessionLost(); return null; }
      if (error.code === '42501') return refused(say);
      say(error.message);
      return null;
    }
    if (expectRows && (!data || !data.length)) return refused(say);   // update or delete that no policy let through
    say('Saved.');
    return data || [];
  }

  async function refused(say) {
    say(REFUSED);
    await D.loadRole();
    D.rerender();
    return null;
  }

  const table = (heads, rows) => el('div', { className: 'scroll' }, el('table', {},
    el('thead', {}, el('tr', {}, heads.map((h) => el('th', { textContent: h })))),
    el('tbody', {}, rows)));
  const input = (value, props = {}) => el('input', { value: value ?? '', ...props });
  const field = (label, control) => el('label', {}, label, control);

  function section(panel, title) {
    const note = el('p', { className: 'note', textContent: '' });
    const body = el('div', {});
    panel.append(el('section', { className: 'card wide' }, el('header', {}, el('h3', { textContent: title })), note, body));
    return { body, say: (t) => { note.textContent = t; } };
  }

  // ---- Team ----

  async function team(s) {
    const { data, error } = await D.client.from('team').select('email, role, added_at').order('email');
    if (error) { s.say(error.message); return; }
    const me = D.session.user.email.toLowerCase();
    const emailBox = input('', { type: 'email', placeholder: 'name@example.com' });
    const roleBox = el('select', {}, el('option', { value: 'viewer', textContent: 'viewer' }), el('option', { value: 'admin', textContent: 'admin' }));
    const add = el('button', { type: 'button', textContent: 'Add', onclick: async () => {
      const email = emailBox.value.trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { s.say('Type a full email address.'); return; }
      if (await write(s.say, D.client.from('team').insert({ email, role: roleBox.value }).select(), { expectRows: false })) team(s);
    } });
    const rows = data.map((r) => {
      const role = el('select', { onchange: async () => {
        await write(s.say, D.client.from('team').update({ role: role.value }).eq('email', r.email).select());
        team(s);
      } }, el('option', { value: 'viewer', textContent: 'viewer' }), el('option', { value: 'admin', textContent: 'admin' }));
      role.value = r.role;
      const remove = el('button', { type: 'button', textContent: 'Remove', onclick: async () => {
        if (!window.confirm(`Remove ${r.email}? They lose access at once.` + (r.email === me ? ' This is you.' : ''))) return;
        await write(s.say, D.client.from('team').delete().eq('email', r.email).select());
        team(s);
      } });
      return el('tr', {}, el('td', { textContent: r.email }), el('td', {}, role), el('td', { textContent: D.fmtIndiaTime(r.added_at) }), el('td', {}, remove));
    });
    s.body.replaceChildren(table(['Email', 'Role', 'Added', ''], rows),
      el('div', { className: 'form' }, field('Email', emailBox), field('Role', roleBox), add));
  }
  // ---- Lists: PINs, keywords, category ranks ----

  async function lists(s) {
    const [pins, kws] = await Promise.all([
      D.client.from('pins').select('pin, region, city, area, search').order('pin'),
      D.client.from('keywords').select('keyword, category, category_rank, active').order('category_rank').order('keyword'),
    ]);
    if (pins.error || kws.error) { s.say((pins.error || kws.error).message); return; }
    const again = () => lists(s);

    // PINs: add (6 digits, region, city, area); edit region, city, area; search on or off.
    const nPin = input('', { placeholder: '560034', maxLength: 6, inputMode: 'numeric' });
    const nRegion = input(''), nCity = input(''), nArea = input('');
    const addPin = el('button', { type: 'button', textContent: 'Add PIN', onclick: async () => {
      if (!/^\d{6}$/.test(nPin.value.trim())) { s.say('A PIN is 6 digits.'); return; }
      const row = { pin: nPin.value.trim(), region: nRegion.value.trim(), city: nCity.value.trim(), area: nArea.value.trim(), search: true };
      if (await write(s.say, D.client.from('pins').insert(row).select(), { expectRows: false })) again();
    } });
    const pinRows = pins.data.map((p) => {
      const region = input(p.region), city = input(p.city), area = input(p.area);
      const search = el('input', { type: 'checkbox', checked: p.search });
      const save = el('button', { type: 'button', textContent: 'Save', onclick: async () => {
        await write(s.say, D.client.from('pins').update({ region: region.value.trim(), city: city.value.trim(), area: area.value.trim(), search: search.checked }).eq('pin', p.pin).select());
      } });
      return el('tr', {}, el('td', { textContent: p.pin }), el('td', {}, region), el('td', {}, city), el('td', {}, area), el('td', {}, search), el('td', {}, save));
    });

    // Keywords: add (keyword, category); active on or off.
    const ranks = new Map();
    kws.data.forEach((k) => { if (k.category && k.category_rank != null) ranks.set(k.category, k.category_rank); });
    const nKw = input(''), nCat = input('');
    nCat.setAttribute('list', 'categories');
    const catList = el('datalist', { id: 'categories' }, [...ranks.keys()].map((c) => el('option', { value: c })));
    const addKw = el('button', { type: 'button', textContent: 'Add keyword', onclick: async () => {
      const keyword = nKw.value.trim(), category = nCat.value.trim();
      if (!keyword) { s.say('Type the keyword.'); return; }
      const rank = ranks.has(category) ? ranks.get(category) : Math.max(0, ...ranks.values()) + 1;   // a new category goes last
      if (await write(s.say, D.client.from('keywords').insert({ keyword, category: category || null, category_rank: rank, active: true }).select(), { expectRows: false })) again();
    } });
    const kwRows = kws.data.map((k) => {
      const active = el('input', { type: 'checkbox', checked: k.active });
      const save = el('button', { type: 'button', textContent: 'Save', onclick: () =>
        write(s.say, D.client.from('keywords').update({ active: active.checked }).eq('keyword', k.keyword).select()) });
      return el('tr', {}, el('td', { textContent: k.keyword }), el('td', { textContent: k.category || '' }), el('td', { textContent: k.category_rank ?? '' }), el('td', {}, active), el('td', {}, save));
    });

    // Category ranks: one update sets category_rank on every keyword of the category.
    const rankRows = [...ranks].sort((a, b) => a[1] - b[1]).map(([category, rank]) => {
      const box = input(rank, { type: 'number', min: 1, step: 1 });
      const save = el('button', { type: 'button', textContent: 'Save rank', onclick: async () => {
        const n = Number(box.value);
        if (!Number.isInteger(n) || n < 1) { s.say('A rank is a whole number from 1.'); return; }
        if (await write(s.say, D.client.from('keywords').update({ category_rank: n }).eq('category', category).select())) again();
      } });
      return el('tr', {}, el('td', { textContent: category }), el('td', {}, box), el('td', {}, save));
    });

    s.body.replaceChildren(
      el('h4', { textContent: 'PINs' }), table(['PIN', 'Region', 'City', 'Area', 'Search', ''], pinRows),
      el('div', { className: 'form' }, field('PIN', nPin), field('Region', nRegion), field('City', nCity), field('Area', nArea), addPin),
      el('h4', { textContent: 'Category order (the sweep rotates in this order)' }), table(['Category', 'Rank', ''], rankRows),
      el('h4', { textContent: 'Keywords' }), table(['Keyword', 'Category', 'Rank', 'Active', ''], kwRows),
      el('div', { className: 'form' }, field('Keyword', nKw), field('Category', nCat), catList, addKw));
  }

  // ---- Brand aliases ----

  async function readRawNames(s) {   // raw brand names in the current date range, up to 20,000 slots
    const names = new Map();
    for (let from = 0; from < 20000; from += 1000) {
      const { data, error } = await D.client.from('slots').select('brand, brand_display')
        .gte('day', D.state.from || D.addDays(D.today(), -90)).lte('day', D.state.to || D.today()).range(from, from + 999);
      if (error) { s.say(error.message); return names; }
      for (const r of data) {
        if (!r.brand) continue;
        if (!names.has(r.brand_display)) names.set(r.brand_display, new Set());
        names.get(r.brand_display).add(r.brand);
      }
      if (data.length < 1000) break;
    }
    return names;
  }

  async function aliases(s) {
    const [list, names] = await Promise.all([D.client.from('brand_aliases').select('alias_key, brand').order('brand'), readRawNames(s)]);
    if (list.error) { s.say(list.error.message); return; }
    const again = () => aliases(s);
    const raw = input('', { placeholder: 'A name as it appears, e.g. Be Minimalist' });
    const brand = input('', { placeholder: 'The brand it belongs to, e.g. Minimalist' });
    const add = el('button', { type: 'button', textContent: 'Add alias', onclick: async () => {
      if (!raw.value.trim() || !brand.value.trim()) { s.say('Fill both names.'); return; }
      const { data: key, error } = await D.client.rpc('brand_key', { t: raw.value });   // the database's own normalisation
      if (error) { s.say(error.message); return; }
      if (!key) { s.say('That name has no letters or digits.'); return; }
      if (await write(s.say, D.client.from('brand_aliases').upsert({ alias_key: key, brand: brand.value.trim() }).select(), { expectRows: false })) again();
    } });
    const aliasRows = list.data.map((a) => el('tr', {}, el('td', { textContent: a.alias_key }), el('td', { textContent: a.brand }),
      el('td', {}, el('button', { type: 'button', textContent: 'Remove', onclick: async () => {
        if (await write(s.say, D.client.from('brand_aliases').delete().eq('alias_key', a.alias_key).select())) again();
      } }))));
    const groups = [...names].sort((a, b) => b[1].size - a[1].size || a[0].localeCompare(b[0]))
      .map(([display, set]) => el('tr', {}, el('td', { textContent: display }), el('td', { textContent: [...set].sort().join(' · ') }),
        el('td', { textContent: set.size > 1 ? 'joined by the rule or an alias' : '' }),
        el('td', {}, el('button', { type: 'button', textContent: 'Use as alias', onclick: () => { raw.value = [...set][0]; brand.focus(); } }))));
    s.body.replaceChildren(
      table(['Alias key', 'Brand', ''], aliasRows),
      el('div', { className: 'form' }, field('Name as it appears', raw), field('Brand', brand), add),
      el('h4', { textContent: 'Raw names grouped under each shown brand (current date range, or the last 90 days with the cycle preset; up to 20,000 slots)' }),
      table(['Shown brand', 'Raw names', '', ''], groups));
  }

  D.tabs.admin = (panel) => {
    team(section(panel, 'Team'));
    lists(section(panel, 'Lists'));
    aliases(section(panel, 'Brand aliases'));
  };
})();
```

- [ ] **Step 3: Run to see it pass**

Run: `node --check dashboard/admin.js && node --test dashboard/test/*.test.js 2>&1 | grep -E "^ℹ (pass|fail)"`
Expected: no syntax error; `ℹ pass 24`, `ℹ fail 0`.

- [ ] **Step 4: Commit**

```bash
git add dashboard/admin.js
git commit -m "Dashboard Admin tab: team, PIN and keyword lists, brand aliases

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: Palette, deploy and live verification

**Files:**
- Create: `.github/workflows/pages.yml`
- Modify (only if a palette check fails): `dashboard/charts.js` (`PALETTE`)
- No other tracked files change; live work uses the Supabase connector and a browser.

**Interfaces:**
- Consumes: everything above; the Supabase connector tools `apply_migration`, `execute_sql`, `get_publishable_keys`, `get_advisors`, `list_tables`; a browser (Chrome tools); the owner for the dashboard settings below.
- Produces: the live dashboard at `https://shubhamkr07.github.io/blowup/`.

- [ ] **Step 1: Validate the palette**

Run each (the validator is a node script; neutrals such as the grey `#c2c2c2` are chrome, not series colours, and are not checked):

```bash
V=/private/tmp/claude-501/bundled-skills/2.1.334/09c43ea6e8c9996f397b6aa16ba5f6c2/dataviz/scripts/validate_palette.js
node $V "#257de0,#f47230,#00b894" --mode light --pairs all      # promotion mix, scatter and trend accents
node $V "#1757ac,#84b9f3" --ordinal --mode light                 # organic and paid
node $V "#1757ac,#338ced,#84b9f3" --ordinal --mode light         # store types
node $V "#257de0,#ec4647" --mode light                           # price index: cheaper and premium
node $V "#1757ac,#f47230" --mode light --pairs all               # brand bars with the highlight accent
```
Expected: each ends with `ALL CHECKS PASS`; a `[WARN] Contrast vs surface` line for `#f47230` and `#00b894` is allowed (the table view, direct labels and the hatch are the relief). On any `[FAIL]`, change the failing colour in `PALETTE` (and `categorical`) in `dashboard/charts.js` to another documented step of `references/palette.md`, rerun, run `node --test dashboard/test/*.test.js`, and commit with message `Dashboard palette passes the validator`.

- [ ] **Step 2: Write the deploy workflow**

Create `.github/workflows/pages.yml`:

```yaml
name: Pages
on:
  push:
    branches: [main]
    paths: ['dashboard/**']
  workflow_dispatch:
permissions:
  contents: read
  pages: write
  id-token: write
concurrency:
  group: pages
  cancel-in-progress: false
jobs:
  deploy:
    runs-on: ubuntu-latest
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}
    steps:
      - uses: actions/checkout@v4
      - run: node --test dashboard/test/*.test.js
      - uses: actions/configure-pages@v5
      - uses: actions/upload-pages-artifact@v3
        with:
          path: dashboard
      - id: deployment
        uses: actions/deploy-pages@v4
```
Commit:
```bash
git add .github/workflows/pages.yml
git commit -m "Deploy dashboard/ to GitHub Pages

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 3: Apply the migrations live, one per file, in order**

For each of `0002_top_n`, `0003_dashboard_data`, `0004_dashboard_metrics`, `0005_dashboard_metrics_more`, `0006_dashboard_access`: call the connector's `apply_migration` with `name` = the file name without `.sql` and `query` = the full text of `supabase/migrations/<name>.sql`. Stop at the first error and report it.
Then `list_tables` (schema `public`): expected `brand_aliases`, `keywords`, `pins`, `results`, `runs`, `team`, each with RLS enabled.
Then `execute_sql`: `select count(*) filter (where top_n = 10 and cycle = 0) as old_runs, count(*) as runs from public.runs;`
Expected: `old_runs` equals `runs` (the runs pushed before `0002` are set to top N 10 and cycle 0).
After the first sweep run that carries the new code is pushed, `select run_id, top_n, cycle from public.runs order by run_id desc limit 3;` must show its `top_n` and `cycle` (the state counter starts at 0, so it is 0 until the cursor first wraps).

- [ ] **Step 4: Live data checks**

`execute_sql` with the full text of `supabase/tests/push_run_checks.sql`. Expected: `push_run checks passed | 0`.
`execute_sql` with the full text of `supabase/tests/dashboard_checks.sql`. Expected: `dashboard checks passed | 0 | 0`. Any assertion error: stop and report.
Then `execute_sql`: `select (select count(*) from public.runs where run_id like 'test-%') as test_runs;` Expected: `0`.

- [ ] **Step 5: Live access checks (the subset that is safe live)**

The owner's email must be a team admin first (Step 6 item 1), because part 1 of the access checks needs a real admin to exist. Do Step 6 item 1, then `execute_sql` with the text of `supabase/tests/dashboard_access_checks.sql` **above the `LOCAL ONLY` line only** (part 1). Expected: `access checks (part 1) passed | 0 | 0`.
Local only, never run live: part 2 (below the `LOCAL ONLY` line: it removes admins on purpose, and refuses to run when `team` holds a real email). Its checks (the last admin cannot be removed or demoted, one row or in bulk) were run locally in Task 5.
Then `get_advisors` type `security`: expected no ERROR item. A WARN on the `public.m_*`/helper functions being callable by `anon` is expected (they return nothing without a login); report anything else.

- [ ] **Step 6: Owner checklist (the controller hands this to the owner, one item at a time)**

1. Controller: the owner gives their email in the chat (it is never written to a file or a commit). Run `execute_sql`: `insert into public.team (email, role) values (lower('<the owner's email>'), 'admin') on conflict (email) do update set role = 'admin';` then `select email, role from public.team;` (show the row to the owner only).
2. Owner, Supabase dashboard, project `blinkit-data`: **Authentication > Hooks > Before User Created > Postgres function** `public.hook_before_user_created`, enable it.
3. Owner: **Authentication > URL Configuration**: Site URL `https://shubhamkr07.github.io/blowup/`, and add the same URL as a redirect URL.
4. Owner: **Authentication > Email Templates > Magic Link**: make the body include the 6-digit code, for example add the line `Or type this code: {{ .Token }}`.
5. Owner, GitHub, repo `ShubhamKr07/blowup`: **Settings > Pages > Build and deployment > Source = GitHub Actions**.
6. Push: `git push origin main` (the workflow runs because `dashboard/**` changed; or run the `Pages` workflow by hand). Check: `gh run list --workflow=pages.yml --limit 1` shows `completed success`.

- [ ] **Step 7: The page loads, and the hook refuses strangers (spec section 8, item 5)**

Run: `curl -sI https://shubhamkr07.github.io/blowup/ | head -1` Expected: `HTTP/2 200`.
Run the sign-up refusal with a placeholder address (no real person's email), using the publishable key from `get_publishable_keys`:
```bash
URL=https://bhaohsnzebblrfsnibgv.supabase.co; KEY='<publishable key>'
curl -s -w ' HTTP %{http_code}\n' -X POST "$URL/auth/v1/otp" -H "apikey: $KEY" -H 'Content-Type: application/json' \
  -d '{"email": "not-on-the-team@example.test", "create_user": true}'
```
Expected: a body containing `This email is not on the team. Ask an admin to add you.` and `HTTP 403`. If it instead returns 200 (a user is created), the hook is off: delete that auth user in the dashboard, turn the hook on (Step 6 item 2) and repeat. The release stops until this passes.
The owner then signs in on the page with the emailed link, and again (after signing out) with the 6-digit code.

- [ ] **Step 8: Live verification of every tab (spec section 8, item 4)**

With the owner signed in, in a browser (load the Chrome tools with ToolSearch first): open `https://shubhamkr07.github.io/blowup/?p=all` and, for each tab (Overview, Ad pressure, Price, Dark stores, Explore, Admin) at a desktop width (about 1280 px) and a phone width (about 390 px):
1. `read_console_messages` shows no errors; `read_network_requests` shows no failed `rpc` calls.
2. Take a screenshot and check it by eye: no label collisions, no clipped bars or axis text, each chart has its title with the date range, the info icon opens the definition, Table and CSV work on one chart, the phone view is one column.
3. Check one number against the database: Overview "Slots" equals `select count(*) from public.slots where day between current_date - 365 and current_date` filtered to the top N cap (`execute_sql`; use `select slots from public.m_kpis('{"from": "<from>", "to": "<to>"}')` with the page's dates).
4. A copied URL (`?p=7&tab=price&hl=<a brand>`) opens in a new tab with the same filters and highlight.
5. Pick "This cycle vs last cycle": the URL becomes `?p=cycle`, the header reads `cycle N vs cycle N-1` with a coverage line (or `no overlap with the previous period`), the KPI shares show a like-for-like change or the no-overlap text, count tiles show no change, and `select latest_cycle from public.m_data_as_of()` equals N (`execute_sql`).
6. Pick one category: the keyword menu lists only that category's keywords, and picking a keyword of another category afterwards is not possible; the Overview trend tooltip shows "Keywords covered".
Fix any defect in the code, rerun the node tests, commit, push and recheck.

- [ ] **Step 9: Verify the Admin tab without leaving anything behind**

As the owner on the Admin tab: add the keyword `zz admin check` in a new category `zz admin check`; untick Active and Save; change that category's rank to 99 and Save rank; add the brand alias `zz alias check` to brand `zz brand check`; then remove the alias. Each action must show `Saved.`. Then clean up with `execute_sql`: `delete from public.keywords where keyword = 'zz admin check'; delete from public.brand_aliases where brand = 'zz brand check';` and confirm `select count(*) from public.keywords where keyword like 'zz %';` is `0`.
Role check: with `execute_sql` add a viewer `viewer-check@example.test`; confirm the table shows it in the Team section; remove it again from the page. Expected: both succeed, and `select count(*) from public.team;` is back to its starting value.

- [ ] **Step 10: Hand over**

Report to the owner: the live URL, the migrations applied, the test results, the screenshots checked, and that part 2 of the access checks is local only. Remind them that login emails reach only HexaOne organization members (spec section 9).

---

## Self-Review

| Spec section | Where it is built and checked |
|---|---|
| 3 Architecture | Plan Architecture line; Tasks 2 to 5 (functions, `security invoker`, policies), Task 6 (static page, pinned CDN with hashes), Task 10 (publishable key only in `config.js`) |
| 4.1 Grains, top N, cycle | Task 1 (`runs.top_n` and `runs.cycle`, sweep cursor-wrap counter, record, `run_row`, `push_run`; selftest `_t_cycle`), Task 2 (`top_n_cap`, `filtered_slots`, day = India date; checks "Top N per run" and the `day` checks), Task 3 (`m_kpis.top_n`, `latest_cycle`, `m_data_as_of.latest_cycle`) |
| 4.2 Brands | Task 2 (`brand_key`, `brand_aliases` with check constraint, `brand_display` rule and `(no brand)`; checks for Dot & Key, alias) |
| 4.3 `slots` view | Task 2 (columns, `is_paid`, `has_offer`, `discount_pct_calc`, size parsing with the 23 listed sizes, `unit_price`, `security_invoker`) |
| 4.4 Filters | Task 2 (`f_list`, `f_cycle`, `f_range`, `base_slots`, the `cycle` key, error messages and their checks), Task 3 (`f_prev`: previous period, or cycle - 1) |
| 4.4a Mixed keyword sets | Task 3 (rule 1 keyword-balanced `m_sos_by_brand`, `m_sos_by_region` and the two KPI shares; rule 2 like-for-like `m_kpis` changes on matched keyword x PIN pairs, counts without change; rule 3 coverage counts; rule 4 `m_sos_trend` with `cycle_window_days()` R, 18 by default; hand-computed checks including a case where the pooled ratio and the keyword-balanced mean differ), Task 6 (`comparisonText`, `coverageText`, `lflDelta`), Task 7 (KPI tiles, coverage line, tooltips with keywords averaged and covered) |
| 4.5 Metric functions | Task 3 (`m_kpis`, `m_sos_by_brand`, `m_sos_by_region`, `m_sos_trend`, `m_filter_options`, `m_data_as_of`; the second and third gain `keywords`, the trend `keywords_covered`), Task 4 (the other eleven), each with hand-computed checks; Task 6 `metrics.js` holds the definitions text |
| 4.6 Team and access | Task 5 (`team`, `is_member`, `is_admin`, policies, last-admin trigger, hook and grants, local stub and checks), Task 6 (login with link and 6-digit code, non-member banner), Task 10 Steps 5 to 7 (hook enabled, 403 release check) |
| 4.7 List administration | Task 9 (PINs, keywords, category rank in one update, aliases with grouped raw names), Task 10 Step 9 |
| 5.1 Frame | Task 6 (login, one filter row synced to the URL with the "This cycle vs last cycle" preset, the category filter narrowing the keyword menu, header with data as of / comparison wording / coverage / top N, tabs, Admin for admins) |
| 5.2 Tabs and charts | Task 7 (Overview, Ad pressure), Task 8 (Price, Dark stores, Explore) |
| 5.3 Standards | Task 6 (`Dash.card`: title with context, info icon, Table, CSV, states, formats), Task 7 and 8 (tooltips with counts, colours by job, hatch), Task 10 Step 1 (validator) |
| 5.4 Owner's additions | Task 4 (`m_pack_size`, `m_brand_pack_size`, `m_brand_ad_intensity_by_region`, `m_promotion_mix`), Tasks 7 and 8 (their charts and tables) |
| 6 Deployment | Task 10 (workflow, migrations through the connector, Pages source and URLs) |
| 7 Failure handling | Task 6 (`classifyError`, `errorText`, paused message, per-card errors, expired session to login keeping the URL, non-member banner), Task 9 ("Only admins can change this") |
| 8 Testing | Items 1, 2a, 2b, 3: Tasks 1 to 4 (`dashboard_checks.sql` with the mixed-keyword fixture, `push_run_checks.sql`, selftests `_t_top_n` and `_t_cycle`); item 2: Task 5 (local) and Task 10 Step 5 (live subset); item 4: Task 10 Steps 1 and 8; item 5: Task 10 Step 7 |

Gaps: none known. Local-only by design: part 2 of the access checks (last-admin refusal) and the whole local role stub. Known limits kept from the spec: the last-admin race (no lock), login emails only to HexaOne members, thin data shown plainly.
