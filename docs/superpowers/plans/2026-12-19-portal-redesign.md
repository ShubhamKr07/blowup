# Blinkit Portal Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the portal's developer page with the approved redesign: a status strip (on/off, requests meter, progress, Stop), runs grouped by India day with plain status badges, settings with a live cost estimate, and a quick check that runs in the background with Cancel. The sweep reports progress and can be stopped from the page, and a stopped run still reaches the dashboard.

**Architecture:** Four layers, smallest first. (1) `scrape/scheduled_sweep.py`: `run.lock` becomes a `RunLock` whose fixed-size JSON carries `pins_done`, `pins_total`, `requests_used`, `started_at` (rewritten in one `os.pwrite`, so a reader never sees half of it); a stop-request file bound to one `run_id`; a stopped run records status `stopped` and pushes what it collected; migration `0007` lets Supabase accept that status. (2) `blinkit_portal/portal.py`: `GET /schedule` gains `running` (with progress), `pace_min_per_request`, `estimate`, `quick`; pure `estimate()` and `pace_min_per_request()`; `POST /schedule/stop`. (3) A background quick check: `POST /quick`, `GET /quick/<id>`, `POST /quick/<id>/cancel` over a durable `scrape/sweeps/quick_job.json`, its own process group, SIGTERM then SIGKILL; `POST /run` unchanged. (4) The page: `blinkit_portal/static/index.html` (the approved prototype's markup and CSS, built from `.lavish/portal-prototype.html` by one script) plus `helpers.js` (pure, tested with `node --test`) and `app.js` (DOM wiring, no `innerHTML`), served safely by `portal.py` at `/` and `/static/<name>`.

**Tech Stack:** Python 3 stdlib plus the project venv's `httpx` (already used), vanilla JS with no build step and no npm packages, `node --test` (Node 26 here), the Supabase connector (MCP) for the one migration, the Chrome tools for the browser pass, the `impeccable` design detector.

**Spec:** `docs/superpowers/specs/2026-12-19-portal-redesign-design.md` (approved; source of truth). Design source: `.lavish/portal-prototype.html` (git-ignored; Task 4 turns it into `blinkit_portal/static/index.html`).

## Global Constraints

- The spec is the source of truth. A plan step that contradicts it is a plan bug: stop and ask the owner before changing the spec (an approved rule changes only with the owner's OK).
- Unchanged except as the spec says: the daily request cap (`reserve_request`), the breaker and Resume, the run lock (`take_lock` still makes a stale lock impossible), and push behaviour (`push`, `push_runs`, Retry push). `POST /run` keeps its blocking behaviour and reply shape; Task 3 adds a test that pins it.
- Mac only: no phone layout. The portal binds `127.0.0.1` only (`HOST`), as today; `PORTAL_PASSWORD` keeps working.
- No new dependencies: stdlib Python plus what the venv already has; no npm, no CDN scripts. Tests use only `node:test` and `node:assert`.
- No `innerHTML` (or `insertAdjacentHTML`, `document.write`) with data from the server or from files: build nodes with `textContent` and the `h()` helper. A Python test scans the three static files for these.
- Never open `scrape/supabase.env`, `bridge/.env` or any `.env` file. Never print a process environment (the portal's may hold `PORTAL_PASSWORD`); `ps -o command= -p <pid>` is allowed, `ps eww` and `/proc`-style dumps are not.
- Tests never call Blinkit or Supabase. Python tests point `sweep.DIR` at a temporary folder, replace `sweep.supabase_http` with the offline stub, and run stand-in scripts instead of `blinkit_httpx.py` and `scheduled_sweep.py`. The only live Supabase call in this plan is Task 5's migration `0007` and read-only checks.
- All commands run from `/Users/shubhamkr/blowup`. Python is `.venv/bin/python`. The launchd job ticks the working copy of `scrape/scheduled_sweep.py` every 15 minutes, so every Task 1 edit leaves the file importable and compatible with the lock format the old portal reads.
- Existing selftests keep passing: `.venv/bin/python scrape/scheduled_sweep.py --selftest` ends with `selftest passed` after every task that touches `scrape/`.
- Project rule (CLAUDE.md): invoke `andrej-karpathy-skills:karpathy-guidelines` and `ponytail:ponytail` before writing code (test code is exempt from minimising), and `ponytail:ponytail-review` on the review pass.
- Commit messages end with a blank line, then `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Decisions this plan makes where the spec is silent (flag to owner)

- **A stopped run needs a database change.** `runs.status` has a check constraint that lists `done, capped, blocked, partial, error`; pushing `stopped` would be refused and the run would stay "not sent". The plan adds migration `0007_run_status_stopped.sql` (drop and re-add the constraint with `stopped`), applied live in Task 5 before the real run.
- **Progress counts searches.** `pins_done` and `pins_total` count searches (one term at one PIN). With one term per run, the default, that is exactly PINs. The page says "searches".
- **Stop acts between searches.** The sweep waits 30 to 120 s between searches, then checks for a stop request just before it would send the next search. So Stop takes effect within about 2 minutes, never after a further search. The page says so.
- **`estimate` is part of two replies.** `GET /schedule` returns `estimate` for the saved settings, and `POST /schedule/run` returns the same `estimate` when it starts a run. The page's Start confirmation uses the JS twin (`helpers.js`) before it posts, so what the owner confirms is what the server would compute. Python and JS read one shared fixture, `blinkit_portal/test/estimate_cases.json`.
- **Run record gains `pins_planned`** (PINs with coordinates, so "PINs skipped" can be shown); old records lack it and the page shows "not recorded".
- **Quick check results pages are the owner's choice, 1 to 5, default 1** (owner decision): `POST /quick` takes `max_pages` as a whole number 1 to 5 (default 1, 400 with a plain message otherwise), and the form has a "Results pages (1-5)" number field. Each page is one Blinkit request; quick checks do not count toward the daily limit (they never did). The prototype's "uses 1 of today's requests" text is changed to say so.
- **`partial` runs** (some searches failed) get a warning badge "Sent – some searches failed"; the spec's list has no badge for them.
- **Portal start clears a stale stop file unconditionally**, as the spec says.
- **No "Download all"** (the old page's all-runs CSV/JSON): the approved prototype and the spec's row actions leave it out, so the new page has per-run CSV download only.

Overkill check: no framework, no build step, no dependency, no new Python module. `portal.py` grows by about 600 lines (most of it the selftest and the quick-check job), and the page moves out of the Python string into three static files. The simpler alternative that comes to mind (keep the inline page and only add endpoints) cannot be tested with `node --test` and keeps the long checkbox page the critique rated 13/40, so it would not close the gap between the spec and today's page.

## File map

| File | Change | Responsibility |
|---|---|---|
| `scrape/scheduled_sweep.py` | modify | `RunLock`, progress fields, stop request, `stopped` status, `pins_planned`, selftests |
| `supabase/migrations/0007_run_status_stopped.sql` | create | `runs.status` accepts `stopped` |
| `blinkit_portal/portal.py` | modify | `estimate`, `pace_min_per_request`, progress in `/schedule`, `/schedule/stop`, quick-check job, static serving, `--selftest` |
| `blinkit_portal/test/estimate_cases.json` | create | shared cases for the Python and JS `estimate` |
| `blinkit_portal/test/helpers.test.js` | create | `node --test` for the page's pure helpers |
| `blinkit_portal/static/index.html` | create | the prototype's markup and CSS, wired to real endpoints |
| `blinkit_portal/static/helpers.js` | create | pure helpers: estimate, plan text, day grouping, badges, time left, state |
| `blinkit_portal/static/app.js` | create | DOM wiring, polling, quick check |

---

### Task 1: Sweep side: progress, stop request, `stopped` status

**Files:**
- Modify: `scrape/scheduled_sweep.py` (`take_lock`, `lock_holder`, new `RunLock`, `request_stop`, `stop_requested`, `clear_stop`, `run`, `start_run`; selftest: new `_t_progress_and_stop`, extra lines in `_t_migration`)
- Create: `supabase/migrations/0007_run_status_stopped.sql`

**Interfaces:**
- Consumes (existing): `take_lock`, `lock_holder`, `run`, `start_run`, `push`, `write_json`, `read_json`, `reserve_request`, `_SHEET`, `_fake_page`, `_warm_cache`, `_FakeSupabase`, `_supabase_env`, `_offline`, `_t_migration`.
- Produces:
  - `LOCK_BYTES = 512`; `class RunLock(fh, info)` with `.info: dict`, `.update(**fields)` (merges into `info`, rewrites `run.lock` as exactly 512 bytes with one `os.pwrite`), `.close()`.
  - `take_lock(run_id) -> RunLock | None`. `None` when another run holds the lock. On success it first calls `clear_stop()`, then writes `{"pid", "since", "run_id", "started_at", "pins_done": 0, "pins_total": 0, "requests_used": 0}`.
  - `lock_holder() -> dict | None`: that JSON (`{}` if unreadable), `None` when no run holds the lock. `pins_done` and `pins_total` count searches (one term at one PIN).
  - `request_stop(run_id) -> None` writes `scrape/sweeps/stop.json` = `{"run_id": str, "at": iso}`; `stop_requested(run_id) -> bool` is true only when the file's `run_id` equals `run_id`; `clear_stop() -> None`.
  - `run(sheet, cfg, run_id, *, search_fn, lookup, sleep, clock, lock=None)`: with `lock` it sets `pins_total` once the searches are known, `pins_done` at the top of each iteration (and the total at normal end), `requests_used` after each reserved request. Before each `reserve_request` (after the gap sleep) it ends the loop with status `"stopped"`, error `"stopped by you"` if `stop_requested(run_id)`. Rows collected so far are saved, recorded and pushed as for any run. Record gains `"pins_planned": int` (PINs with coordinates).
  - `start_run` calls `clear_stop()` in its `finally`, so a stop request never outlives its run.
  - SQL: `runs.status` check accepts `'stopped'`.

- [ ] **Step 1: Skills and failing test**

Invoke `andrej-karpathy-skills:karpathy-guidelines` and `ponytail:ponytail` first (project rule).

In `scrape/scheduled_sweep.py`, use Edit to replace `def _t_migration():` (exactly one occurrence) with the block below, which ends with that same line:

```python
def _t_progress_and_stop():
    import contextlib
    import io
    global supabase_http
    _warm_cache()
    nosleep = lambda s: None  # noqa: E731
    # run.lock carries the run's progress, rewritten whole each time
    lock = take_lock("p1")
    assert lock_holder() == {"pid": os.getpid(), "since": lock.info["since"], "run_id": "p1", "started_at": lock.info["since"],
                             "pins_done": 0, "pins_total": 0, "requests_used": 0}
    lock.update(pins_done=3, pins_total=20, requests_used=3)
    assert lock_holder()["pins_done"] == 3 and lock_holder()["pins_total"] == 20 and lock_holder()["requests_used"] == 3
    assert len((DIR / "run.lock").read_bytes()) == LOCK_BYTES
    lock.close()
    assert lock_holder() is None
    # a stop request counts only for its own run, and a new run removes an old one
    request_stop("p1")
    assert stop_requested("p1") and not stop_requested("p2") and not stop_requested("")
    clear_stop()
    assert not stop_requested("p1")
    request_stop("old")
    take_lock("p2").close()
    assert not (DIR / "stop.json").exists()
    # progress during a run: the lock shows searches done and requests used after each one
    seen, ok_calls = [], []

    def watch(kw, loc):
        seen.append({k: lock_holder()[k] for k in ("pins_done", "pins_total", "requests_used")})
        return 200, _fake_page()

    lock = take_lock("p3")
    with contextlib.redirect_stdout(io.StringIO()):
        rec = run(_SHEET, DEFAULT_CONFIG, "p3", search_fn=watch, sleep=nosleep, lock=lock)
    assert seen == [{"pins_done": 0, "pins_total": 3, "requests_used": 1}, {"pins_done": 1, "pins_total": 3, "requests_used": 2},
                    {"pins_done": 2, "pins_total": 3, "requests_used": 3}]
    assert lock_holder()["pins_done"] == 3 and rec["status"] == "done" and rec["pins_planned"] == 3
    lock.close()
    # a request for another run is ignored
    request_stop("someone-else")
    lock = take_lock("p4")
    request_stop("someone-else")
    with contextlib.redirect_stdout(io.StringIO()):
        rec = run(_SHEET, DEFAULT_CONFIG, "p4", search_fn=lambda kw, loc: (200, _fake_page()), sleep=nosleep, lock=lock)
    assert rec["status"] == "done" and rec["blinkit_requests"] == 3
    lock.close()
    # Stop pressed during the first search: no second search, status stopped, rows so far kept
    fake = supabase_http = _FakeSupabase()
    _supabase_env()
    lock = take_lock("2026-01-05_050000")
    before = load_state()["requests"][now().date().isoformat()]
    calls = []

    def stop_after_first(kw, loc):
        calls.append(kw)
        request_stop("2026-01-05_050000")
        return 200, _fake_page()

    with contextlib.redirect_stdout(io.StringIO()):
        rec = run(_SHEET, DEFAULT_CONFIG, "2026-01-05_050000", search_fn=stop_after_first, sleep=nosleep, lock=lock)
    assert len(calls) == 1 and rec["status"] == "stopped" and rec["error"] == "stopped by you"
    assert rec["blinkit_requests"] == 1 and rec["rows"] == 10 and rec["pins"] == 1 and rec["pins_planned"] == 3
    assert load_state()["requests"][now().date().isoformat()] == before + 1       # only the search that was sent counts
    assert lock_holder()["pins_done"] == 1 and not load_state().get("consecutive_failures")
    assert len(read_json(DIR / "runs" / "2026-01-05_050000.json", [])) == 10
    lock.close()
    # and it pushes what it collected, with status stopped
    assert push("2026-01-05_050000") == "Pushed: 10 rows"
    pushed = fake.pushes()[-1]
    assert pushed["run"]["status"] == "stopped" and len(pushed["rows"]) == 10 and load_state()["pushed"] == ["2026-01-05_050000"]
    # a stop request never outlives its run: not after a crash on the way in either
    supabase_http = _offline             # Supabase unreachable and no saved lists: start_run fails
    request_stop("p6")
    lock = take_lock("p6")
    request_stop("p6")
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            start_run("p6", lock)            # no lists to read: the run fails to start
    except RuntimeError:
        pass
    else:
        raise AssertionError("expected RuntimeError from start_run")
    assert not (DIR / "stop.json").exists() and lock_holder() is None


def _t_migration():
```

Then Edit the end of `_t_migration`: replace this line

```python
    assert '"cycle": 3' in checks and '"cycle": 4' in checks       # cycle too
```

with these three lines (the original line first):

```python
    assert '"cycle": 3' in checks and '"cycle": 4' in checks       # cycle too
    stopped_sql = (HERE.parent / "supabase" / "migrations" / "0007_run_status_stopped.sql").read_text(encoding="utf-8")
    assert "drop constraint if exists runs_status_check" in stopped_sql      # a stopped run must be pushable
    assert "check (status in ('done', 'capped', 'blocked', 'partial', 'error', 'stopped'))" in stopped_sql
```

- [ ] **Step 2: Run it and see it fail**

Run: `.venv/bin/python scrape/scheduled_sweep.py --selftest 2>&1 | tail -4`
Expected: the earlier tests print `ok ...`, then a traceback ending `AttributeError: '_io.TextIOWrapper' object has no attribute 'info'` in `_t_progress_and_stop` (the lock is still a plain file).

- [ ] **Step 3: Create the migration**

Create `supabase/migrations/0007_run_status_stopped.sql`:

```sql
-- A sweep the owner stops from the portal is recorded with status 'stopped' and pushed like any other run.
alter table public.runs drop constraint if exists runs_status_check;
alter table public.runs add constraint runs_status_check
  check (status in ('done', 'capped', 'blocked', 'partial', 'error', 'stopped'));
```

(It is applied to the live project in Task 5, not here.)

- [ ] **Step 4: Implement**

Run this one script from the repo root. It edits `scrape/scheduled_sweep.py` in place and stops with an assertion if any anchor is not found exactly once:

```bash
.venv/bin/python - scrape/scheduled_sweep.py <<'PYEOF'
import sys
p = sys.argv[1]
s = open(p, encoding="utf-8").read()

def rep(old, new):
    global s
    assert s.count(old) == 1, (old[:60], s.count(old))
    s = s.replace(old, new)

# 1. take_lock returns a RunLock; stop-request helpers
rep('''def take_lock(run_id):
    """Hold run.lock for this process: returns the open file (keep it open), or None if a run holds it.
    The OS drops the lock when the process ends, even on a crash or kill -9, so a stale lock is impossible."""
    DIR.mkdir(parents=True, exist_ok=True)
    fh = open(DIR / "run.lock", "a+", encoding="utf-8")
    try:
        fcntl.flock(fh, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        fh.close()
        return None
    fh.seek(0)
    fh.truncate()
    fh.write(json.dumps({"pid": os.getpid(), "since": now().isoformat(timespec="seconds"), "run_id": run_id}))
    fh.flush()
    return fh
''', '''LOCK_BYTES = 512  # run.lock is rewritten in place at this fixed size, so a reader never sees half of it


class RunLock:
    """The held run.lock: keep it until the run ends, then close() it.
    update() rewrites the lock's JSON in one write (progress for the portal); lock_holder() reads it."""

    def __init__(self, fh, info):
        self.fh, self.info = fh, info
        self.update()

    def update(self, **fields):
        self.info.update(fields)
        os.pwrite(self.fh.fileno(), json.dumps(self.info).ljust(LOCK_BYTES).encode(), 0)

    def close(self):
        self.fh.close()


def take_lock(run_id):
    """Hold run.lock for this process: returns a RunLock (keep it open), or None if a run holds it.
    The OS drops the lock when the process ends, even on a crash or kill -9, so a stale lock is impossible.
    A stop request left over from an earlier run is removed here."""
    DIR.mkdir(parents=True, exist_ok=True)
    fh = os.fdopen(os.open(DIR / "run.lock", os.O_RDWR | os.O_CREAT, 0o644), "r+", encoding="utf-8")
    try:
        fcntl.flock(fh, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        fh.close()
        return None
    clear_stop()
    started = now().isoformat(timespec="seconds")
    return RunLock(fh, {"pid": os.getpid(), "since": started, "run_id": run_id, "started_at": started,
                        "pins_done": 0, "pins_total": 0, "requests_used": 0})
''')
rep('''def lock_holder():
    """{"pid", "since", "run_id"} of the run holding run.lock, or None when no run is going."""''',
'''def lock_holder():
    """{"pid", "since", "run_id", "started_at", "pins_done", "pins_total", "requests_used"} of the run holding
    run.lock, or None when no run is going. pins_done and pins_total count searches (one term at one PIN)."""''')
rep('''class SupabaseUnavailable(RuntimeError):''', '''def request_stop(run_id):
    """Ask the run with this ID to stop before its next search (the portal's Stop button)."""
    write_json(DIR / "stop.json", {"run_id": run_id, "at": now().isoformat(timespec="seconds")})


def stop_requested(run_id):
    """True only for a request made for this very run; one left for another run is ignored."""
    request = read_json(DIR / "stop.json", None)
    return isinstance(request, dict) and request.get("run_id") == run_id


def clear_stop():
    (DIR / "stop.json").unlink(missing_ok=True)


class SupabaseUnavailable(RuntimeError):''')

# 2. run(): progress, stop
rep('''def run(sheet, cfg, run_id, *, search_fn=blinkit_search, lookup=None, sleep=time.sleep, clock=now):
    """One sweep run. Saves its rows, a runs.jsonl record and state; returns the record."""
    start = clock()''', '''def run(sheet, cfg, run_id, *, search_fn=blinkit_search, lookup=None, sleep=time.sleep, clock=now, lock=None):
    """One sweep run. Saves its rows, a runs.jsonl record and state; returns the record.
    With lock (the run's RunLock) it keeps the lock's progress fields current. It stops before the next search
    when the portal has asked this run to (status "stopped")."""
    start = clock()
    note = lock.update if lock is not None else (lambda **fields: None)''')
rep('''    random.shuffle(pairs)

    rows, errors, requests, status, error = [], 0, 0, None, ""
    for i, (p, k) in enumerate(pairs):
        if i:
            sleep(random.uniform(*GAP_S))
        if not reserve_request(clock().date().isoformat(), cfg["daily_request_cap"]):
            status, error = "capped", f"daily ceiling of {cfg['daily_request_cap']} Blinkit requests reached"
            break
        requests += 1
''', '''    random.shuffle(pairs)
    note(pins_done=0, pins_total=len(pairs), requests_used=0)

    rows, errors, requests, status, error = [], 0, 0, None, ""
    for i, (p, k) in enumerate(pairs):
        note(pins_done=i)
        if i:
            sleep(random.uniform(*GAP_S))
        if stop_requested(run_id):
            status, error = "stopped", "stopped by you"
            break
        if not reserve_request(clock().date().isoformat(), cfg["daily_request_cap"]):
            status, error = "capped", f"daily ceiling of {cfg['daily_request_cap']} Blinkit requests reached"
            break
        requests += 1
        note(requests_used=requests)
''')
rep('''        rows.extend(got)
    if status is None:
        status = "partial" if errors or left_out else "done"
''', '''        rows.extend(got)
    else:
        note(pins_done=len(pairs))  # the loop ran to its end
    if status is None:
        status = "partial" if errors or left_out else "done"
''')
rep('''"nominatim_requests": geo_requests,
        "left_out": left_out, "errors": errors, "error": error, "duplicates_dropped": dropped,
        "top_n": sheet["top_n"], "cycle": cycle,
    }''', '''"nominatim_requests": geo_requests,
        "left_out": left_out, "errors": errors, "error": error, "duplicates_dropped": dropped,
        "top_n": sheet["top_n"], "cycle": cycle, "pins_planned": len(found),
    }''')
rep('''        return run(get_lists(fresh=True), cfg, run_id)''', '''        return run(get_lists(fresh=True), cfg, run_id, lock=lock)''')
rep('''    finally:
        lock.close()
        push_runs([run_id])''', '''    finally:
        clear_stop()  # a stop request never outlives its run, whichever way the run ended
        lock.close()
        push_runs([run_id])''')
open(p, "w", encoding="utf-8").write(s)
PYEOF
```

- [ ] **Step 5: Run it and see it pass**

Run: `.venv/bin/python scrape/scheduled_sweep.py --selftest 2>&1 | tail -6`
Expected: `ok _t_cycle`, `ok _t_progress_and_stop`, `ok _t_migration`, `selftest passed` (every earlier `ok _t_...` line too). If `_t_tick` or `_t_push` fail, a caller still treats the lock as a file: grep for `take_lock(` and fix the caller (only `run_due_slot`, `run_now` and tests call it, and they only pass the lock to `runner`/`start_run`).

Run: `git diff --stat` Expected: only `scrape/scheduled_sweep.py` modified and the new migration untracked.

- [ ] **Step 6: Commit**

```bash
git add scrape/scheduled_sweep.py supabase/migrations/0007_run_status_stopped.sql
git commit -m "Sweep reports progress in run.lock and can be stopped between searches

A stop request names the run it is for; a stopped run is recorded as stopped
and pushed with what it collected. Migration 0007 lets Supabase accept it.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Portal backend: progress, pace, estimate, Stop

**Files:**
- Modify: `blinkit_portal/portal.py` (imports, `DEFAULT_PACE`, new `pace_min_per_request`, `estimate`, `schedule_payload`, `Handler.post_stop`, `Handler.post_schedule_run`, `startup`, `--selftest`)
- Create: `blinkit_portal/test/estimate_cases.json`

`portal.py` has no selftest today. This task adds the smallest one in the style of `scheduled_sweep.py`'s: `_t_*` functions run one by one, each in its own temporary folder, offline, with stand-in scripts; start it with `.venv/bin/python blinkit_portal/portal.py --selftest`.

**Interfaces:**
- Consumes (Task 1): `sweep.take_lock`, `sweep.lock_holder`, `sweep.request_stop`, `sweep.stop_requested`, `sweep.clear_stop`; existing `sweep.run_records`, `sweep.load_config`, `sweep.get_lists`, `schedule_payload`.
- Produces:
  - `DEFAULT_PACE = 1.25`.
  - `pace_min_per_request(records: list[dict]) -> float`: `records` oldest first; keeps records with `status == "done"`, `blinkit_requests >= 5`, and a positive `(end - start)` in minutes; takes the last 20 of those; returns `round(median(minutes / requests), 2)` when there are at least 3, else `1.25`. Records that are missing fields or unparsable are ignored.
  - `estimate(config: dict, lists: dict, pace: float) -> dict` with keys `requests, minutes, runs, terms, pins, terms_per_run, per_day, cap, over, want, fit, searches_per_day, per_keyword, days, overlap, gap, empty, delay_max` (definitions in the code below; `helpers.js` computes the same).
  - `GET /schedule` adds: `running` (the lock JSON plus `"stop_requested": bool`, or `null`), `pace_min_per_request: float`, `estimate: dict | null` (null when the lists are not loaded).
  - `POST /schedule/stop` (JSON body, any): 409 `{"error": "No sweep is running."}` when no run holds the lock; otherwise writes the stop request for the lock's `run_id` and replies 200 with `schedule_payload()` plus `"stopping": true`.
  - `POST /schedule/run` reply becomes `{"started": true, "estimate": {...}}` (was `{"started": true}`).
  - `startup()` clears a stale stop request (Task 3 extends it). `portal.py --selftest` runs the tests.
  - Test fixture `blinkit_portal/test/estimate_cases.json`: a list of `{name, config (overrides of the defaults), pins (count), keywords (count), excluded_pins?, excluded_keywords?, pace, expect (subset of estimate keys)}`.

- [ ] **Step 1: Create the shared estimate cases**

Create `blinkit_portal/test/estimate_cases.json`:

```json
[
  {"name": "1 term x 20 PINs",
   "config": {}, "pins": 20, "keywords": 72, "pace": 1.25,
   "expect": {"requests": 20, "minutes": 25, "runs": 4, "terms": 72, "pins": 20, "terms_per_run": 1, "per_day": 80, "cap": 100,
              "over": false, "want": 4, "fit": 5, "searches_per_day": 4, "days": 18, "overlap": false, "gap": 210,
              "empty": false, "delay_max": 90}},
  {"name": "36 terms x 20 PINs is over the daily limit",
   "config": {"keywords_per_run": 36}, "pins": 20, "keywords": 72, "pace": 1.25,
   "expect": {"requests": 720, "minutes": 900, "per_day": 2880, "over": true, "want": 144, "fit": 5,
              "searches_per_day": 5, "days": 15, "overlap": true}},
  {"name": "runs overlap",
   "config": {"keywords_per_run": 2, "max_delay_min": 170, "daily_request_cap": 500}, "pins": 20, "keywords": 72, "pace": 1.25,
   "expect": {"requests": 40, "minutes": 50, "per_day": 160, "over": false, "want": 8, "fit": 25,
              "searches_per_day": 8, "days": 9, "overlap": true, "gap": 210}},
  {"name": "0 PINs",
   "config": {}, "pins": 0, "keywords": 72, "pace": 1.25,
   "expect": {"requests": 0, "minutes": 0, "per_day": 0, "over": false, "fit": 0, "searches_per_day": 0,
              "days": 0, "overlap": false, "empty": true, "pins": 0}},
  {"name": "no run times",
   "config": {"run_times": []}, "pins": 20, "keywords": 72, "pace": 1.25,
   "expect": {"requests": 20, "minutes": 25, "runs": 0, "per_day": 0, "want": 0, "fit": 5, "searches_per_day": 0,
              "days": 0, "over": false, "overlap": false, "gap": 1440, "empty": false}},
  {"name": "each keyword several times a day",
   "config": {}, "pins": 20, "keywords": 2, "pace": 1.25,
   "expect": {"terms": 2, "want": 4, "fit": 5, "searches_per_day": 4, "per_keyword": 2, "days": 1}},
  {"name": "excluded PINs and a half minute rounds up",
   "config": {"keywords_per_run": 2}, "pins": 20, "excluded_pins": 5, "keywords": 72, "pace": 1.25,
   "expect": {"pins": 15, "requests": 30, "minutes": 38, "per_day": 120, "over": true, "want": 8, "fit": 6,
              "searches_per_day": 6, "days": 12, "overlap": false}},
  {"name": "excluded keywords limit the terms per run",
   "config": {"keywords_per_run": 5}, "pins": 4, "keywords": 10, "excluded_keywords": 8, "pace": 2,
   "expect": {"terms": 2, "terms_per_run": 2, "requests": 8, "minutes": 16, "per_day": 32, "want": 8, "fit": 25,
              "searches_per_day": 8, "per_keyword": 4, "days": 1}}
]
```

- [ ] **Step 2: Write the failing tests**

Invoke `andrej-karpathy-skills:karpathy-guidelines` and `ponytail:ponytail` first (project rule; test code is exempt from minimising).

In `blinkit_portal/portal.py`, use Edit to replace the last block

```python
if __name__ == "__main__":
    print(f"Portal: http://{HOST}:{PORT}/")
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
```

with the following (the test scaffolding, the first tests, and a main block that understands `--selftest`):

```python
# ---- selftest: offline, in a temporary folder, with stand-in scripts instead of Blinkit ----------------------------
# Run: .venv/bin/python blinkit_portal/portal.py --selftest
HERE = Path(__file__).resolve().parent
STAND_IN = '''import subprocess, sys, time
q = sys.argv[1]
print("stand-in", q, sys.argv[sys.argv.index("--max-pages") + 1] if "--max-pages" in sys.argv else "5", flush=True)
if q == "fast":
    open("response_fast_all_pages.csv", "w", encoding="utf-8-sig").write(
        "Slot,Product,Brand,Selling price (Rs)\\n1,Thing,Acme,10\\n2,Other,Zed,20\\n")
elif q == "slow":
    time.sleep(60)
elif q == "tree":  # a child of its own, to prove Cancel ends the whole process group
    child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
    open("grandchild.pid", "w").write(str(child.pid))
    time.sleep(60)
elif q == "bad":
    sys.exit(3)
'''
SWEEP_STAND_IN = "import sys\nprint('sweep stand-in', sys.argv[1:])\n"
FAKE_LISTS = {"pins": [{"pin": f"10000{i}", "region": "R", "city": "C", "area": f"A{i}"} for i in range(5)],
              "keywords": [{"keyword": f"kw{i}", "category": "Cat"} for i in range(8)], "loaded": "2026-01-05T09:00:00+05:30"}


class _Server:
    """The real Handler on a free port; call(method, path, body) -> (status, parsed JSON or bytes)."""
    def __enter__(self):
        self.srv = ThreadingHTTPServer((HOST, 0), Handler)
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        return self

    def __exit__(self, *exc):
        self.srv.shutdown()
        self.srv.server_close()

    def call(self, method, path, body=None, ctype="application/json"):
        conn = http.client.HTTPConnection(HOST, self.srv.server_address[1], timeout=30)
        data = None if body is None else json.dumps(body)
        conn.request(method, path, data, {"Content-Type": ctype} if data is not None else {})
        r = conn.getresponse()
        raw = r.read()
        conn.close()
        try:
            return r.status, json.loads(raw)
        except ValueError:
            return r.status, raw


def _wait(cond, seconds=10):
    end = time.time() + seconds
    while time.time() < end:
        if cond():
            return True
        time.sleep(0.05)
    return False


def _t_estimate(root):
    cases = json.loads((HERE / "test" / "estimate_cases.json").read_text(encoding="utf-8"))
    defaults = {**sweep.DEFAULT_CONFIG, "enabled": True}
    for c in cases:
        pins = [{"pin": f"p{i}"} for i in range(c["pins"])]
        words = [{"keyword": f"k{i}"} for i in range(c["keywords"])]
        cfg = {**defaults, **c["config"], "exclude_pins": [p["pin"] for p in pins[:c.get("excluded_pins", 0)]],
               "exclude_keywords": [k["keyword"] for k in words[:c.get("excluded_keywords", 0)]]}
        got = estimate(cfg, {"pins": pins, "keywords": words}, c["pace"])
        for key, want in c["expect"].items():
            assert got[key] == want, (c["name"], key, got[key], want)


def _t_pace(root):
    def rec(minutes, requests, status="done", start="2026-01-05T09:00:00+05:30"):
        end = datetime.fromisoformat(start) + timedelta(minutes=minutes)
        return {"run_id": "x", "start": start, "end": end.isoformat(), "status": status, "blinkit_requests": requests}

    assert pace_min_per_request([]) == DEFAULT_PACE == 1.25
    two = [rec(20, 10), rec(30, 10)]
    assert pace_min_per_request(two) == 1.25                                 # fewer than 3 usable runs
    assert pace_min_per_request(two + [rec(40, 10)]) == 3.0                  # median of 2, 3, 4
    noise = [rec(5, 4), rec(50, 10, "capped"), rec(50, 10, "partial"), rec(50, 10, "stopped"), {"status": "done"},
             {"status": "done", "blinkit_requests": 9, "start": "bad", "end": "bad"}, rec(0, 10)]
    assert pace_min_per_request(two + [rec(40, 10)] + noise) == 3.0           # under 5 requests, not done, broken: ignored
    twenty_one = [rec(100, 10)] + [rec(10, 10) for _ in range(20)]            # only the newest 20 count
    assert pace_min_per_request(twenty_one) == 1.0
    assert pace_min_per_request([rec(12.5, 10), rec(12.5, 10), rec(12.5, 10)]) == 1.25


def _t_schedule_progress_stop(root):
    sweep.write_json(sweep.DIR / "lists.json", FAKE_LISTS)
    with _Server() as srv:
        code, d = srv.call("GET", "/schedule")
        assert code == 200 and d["running"] is None and d["pace_min_per_request"] == 1.25 and d["lists"]["pins"]
        assert d["estimate"] == estimate(d["config"], d["lists"], 1.25) and d["estimate"]["requests"] == 5
        code, d = srv.call("POST", "/schedule/stop", {})
        assert code == 409 and d == {"error": "No sweep is running."}
        assert not (sweep.DIR / "stop.json").exists()
        lock = sweep.take_lock("2026-01-05_090000")
        lock.update(pins_done=4, pins_total=20, requests_used=4)
        code, d = srv.call("GET", "/schedule")
        run = d["running"]
        assert run["run_id"] == "2026-01-05_090000" and (run["pins_done"], run["pins_total"], run["requests_used"]) == (4, 20, 4)
        assert run["started_at"] and run["stop_requested"] is False
        code, d = srv.call("POST", "/schedule/stop", {})
        assert code == 200 and d["stopping"] is True and d["running"]["stop_requested"] is True
        assert sweep.stop_requested("2026-01-05_090000") and not sweep.stop_requested("2026-01-05_100000")
        lock.close()
        code, d = srv.call("POST", "/schedule/stop", {})
        assert code == 409
        startup()                                                              # a restarted portal forgets old requests
        assert not (sweep.DIR / "stop.json").exists()
        code, d = srv.call("POST", "/schedule/stop", None)
        assert code == 415                                                      # still needs a JSON POST


def _t_schedule_run(root):
    sweep.write_json(sweep.DIR / "lists.json", FAKE_LISTS)
    with _Server() as srv:
        code, d = srv.call("POST", "/schedule/run", {})
        assert code == 200 and d["started"] is True and d["estimate"]["requests"] == 5
        assert _wait(lambda: "sweep stand-in ['--now']" in (sweep.DIR / "sweep.log").read_text(encoding="utf-8"))
        lock = sweep.take_lock("2026-01-05_090000")
        assert srv.call("POST", "/schedule/run", {})[0] == 409                  # a run is going
        lock.close()
        sweep.update_state(tripped={"at": "2026-01-05T09:00:00+05:30", "error": "x"})
        assert srv.call("POST", "/schedule/run", {})[0] == 409                  # the breaker has tripped


def selftest():
    import tempfile
    global PASSWORD, SCRIPT, OUT_DIR, SWEEP_SCRIPT
    PASSWORD = ""
    Handler.log_message = lambda self, *args: None  # keep the test output readable
    tests = [f for name, f in list(globals().items()) if name.startswith("_t_")]
    for fn in tests:
        with tempfile.TemporaryDirectory() as d:
            root = Path(d).resolve()
            sweep.DIR, sweep.GEOCODE_CACHE, sweep.SUPABASE_ENV = root / "sweeps", root / "geocode.json", root / "supabase.env"
            sweep.supabase_http = sweep._offline  # no test reaches Supabase or Blinkit
            SCRIPT, OUT_DIR, SWEEP_SCRIPT = root / "stand_in.py", root, root / "sweep_stand_in.py"
            SCRIPT.write_text(STAND_IN, encoding="utf-8")
            SWEEP_SCRIPT.write_text(SWEEP_STAND_IN, encoding="utf-8")
            fn(root)
            print("ok", fn.__name__)
    print("selftest passed")


if __name__ == "__main__":
    if "--selftest" in sys.argv[1:]:
        selftest()
    else:
        startup()
        print(f"Portal: http://{HOST}:{PORT}/")
        ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
```

- [ ] **Step 3: Run it and see it fail**

Run: `.venv/bin/python blinkit_portal/portal.py --selftest 2>&1 | tail -4`
Expected: a traceback ending `NameError: name 'estimate' is not defined` (from `_t_estimate`).

- [ ] **Step 4: Implement**

Run this one script from the repo root; it edits `blinkit_portal/portal.py` in place and stops with an assertion if an anchor is not found exactly once:

```bash
.venv/bin/python - blinkit_portal/portal.py <<'PYEOF'
import sys
p = sys.argv[1]
s = open(p, encoding="utf-8").read()

def rep(old, new):
    global s
    assert s.count(old) == 1, (old[:60], s.count(old))
    s = s.replace(old, new)

rep('''import hmac
import io
import json
import os
import re
import shlex
import subprocess
import sys
import threading
import time
''', '''import hmac
import http.client
import io
import json
import math
import os
import re
import shlex
import statistics
import subprocess
import sys
import threading
import time
''')
rep('''from datetime import datetime
''', '''from datetime import datetime, timedelta
''')
rep('''PUSH_LOCK = threading.Lock()  # one portal push at a time
''', '''PUSH_LOCK = threading.Lock()  # one portal push at a time
DEFAULT_PACE = 1.25  # minutes per Blinkit request until 3 runs have shown the real pace
''')
rep('''def schedule_payload(lists_error=""):''', '''def pace_min_per_request(records):
    """Median of (run minutes / Blinkit requests) over the last 20 runs that are done and sent at least 5 requests
    (records oldest first, as runs.jsonl keeps them). DEFAULT_PACE until there are 3 such runs."""
    paces = []
    for r in records:
        try:
            requests = r["blinkit_requests"]
            minutes = (datetime.fromisoformat(r["end"]) - datetime.fromisoformat(r["start"])).total_seconds() / 60
            if r["status"] == "done" and requests >= 5 and minutes > 0:
                paces.append(minutes / requests)
        except (KeyError, TypeError, ValueError):
            continue  # an old or odd line is no evidence of the pace
    paces = paces[-20:]
    return round(statistics.median(paces), 2) if len(paces) >= 3 else DEFAULT_PACE


def estimate(config, lists, pace):
    """What a run and a day cost with these settings. The page computes the same numbers in
    static/helpers.js; both are tested on blinkit_portal/test/estimate_cases.json."""
    out_pins, out_terms = set(config["exclude_pins"]), set(config["exclude_keywords"])
    pins = sum(1 for p in lists["pins"] if p["pin"] not in out_pins)
    terms = sum(1 for k in lists["keywords"] if k["keyword"] not in out_terms)
    per_run = min(config["keywords_per_run"], terms)
    requests = per_run * pins
    minutes = max(1, math.floor(requests * pace + 0.5)) if requests else 0
    times = sorted(set(config["run_times"]))
    n = len(times)
    mins = [int(t[:2]) * 60 + int(t[3:]) for t in times]
    gaps = [((mins[(i + 1) % n] - m) % 1440) or 1440 for i, m in enumerate(mins)]
    gap = min(gaps) if n > 1 else 1440                      # the closest two run times, round the clock
    delay, cap = config["max_delay_min"], config["daily_request_cap"]
    per_day, want = requests * n, per_run * n
    fit = cap // pins if pins else 0                         # term searches a day that fit under the limit
    searches = min(want, fit)
    return {"requests": requests, "minutes": minutes, "runs": n, "terms": terms, "pins": pins, "terms_per_run": per_run,
            "per_day": per_day, "cap": cap, "over": per_day > cap, "want": want, "fit": fit, "searches_per_day": searches,
            "per_keyword": searches / terms if terms else 0, "days": -(-terms // searches) if searches else 0,
            "overlap": requests > 0 and n > 0 and minutes + delay > gap, "gap": gap,
            "empty": terms == 0 or pins == 0, "delay_max": delay}


def schedule_payload(lists_error=""):''')
rep('''    plan = state.get("plan")
    if plan and plan.get("date") != t.date().isoformat():
        plan = None
    return {
        "config": sweep.load_config(), "lists": lists, "lists_error": lists_error,
        "running": sweep.lock_holder(), "tripped": state.get("tripped"), "pause_until": pause,
        "requests_today": state.get("requests", {}).get(t.date().isoformat(), 0),
        "plan": plan,''', '''    plan = state.get("plan")
    if plan and plan.get("date") != t.date().isoformat():
        plan = None
    cfg = sweep.load_config()
    pace = pace_min_per_request(list(sweep.run_records().values()))
    running = sweep.lock_holder()  # with the sweep's progress: pins_done, pins_total, requests_used, started_at
    if running is not None:
        running = {**running, "stop_requested": sweep.stop_requested(running.get("run_id"))}
    return {
        "config": cfg, "lists": lists, "lists_error": lists_error,
        "running": running, "tripped": state.get("tripped"), "pause_until": pause,
        "requests_today": state.get("requests", {}).get(t.date().isoformat(), 0),
        "plan": plan, "pace_min_per_request": pace, "estimate": estimate(cfg, lists, pace) if lists else None,''')
rep('''                  "/schedule/resume": self.post_resume, "/schedule/reload": self.post_reload,
                  "/schedule/push": self.post_push}''', '''                  "/schedule/resume": self.post_resume, "/schedule/reload": self.post_reload,
                  "/schedule/push": self.post_push, "/schedule/stop": self.post_stop}''')
rep('''        threading.Thread(target=proc.wait, daemon=True).start()  # reap it when it ends
        self.send(200, json.dumps({"started": True}))
''', '''        threading.Thread(target=proc.wait, daemon=True).start()  # reap it when it ends
        self.send(200, json.dumps({"started": True, "estimate": schedule_payload()["estimate"]}))

    def post_stop(self, data):
        """Ask the running sweep to stop before its next search. The request names the run that holds run.lock."""
        holder = sweep.lock_holder()
        if not holder or not holder.get("run_id"):
            return self.send(409, json.dumps({"error": "No sweep is running."}))
        sweep.request_stop(holder["run_id"])
        self.send(200, json.dumps({**schedule_payload(), "stopping": True}))
''')
rep('''if __name__ == "__main__":
    if "--selftest" in sys.argv[1:]:''', '''def startup():
    """Before serving: forget a stop request left from before the portal restarted."""
    sweep.clear_stop()


if __name__ == "__main__":
    if "--selftest" in sys.argv[1:]:''')
open(p, "w", encoding="utf-8").write(s)
PYEOF
```

- [ ] **Step 5: Run it and see it pass**

Run: `.venv/bin/python blinkit_portal/portal.py --selftest 2>&1 | tail -6`
Expected:
```
ok _t_estimate
ok _t_pace
ok _t_schedule_progress_stop
ok _t_schedule_run
selftest passed
```
Run: `.venv/bin/python scrape/scheduled_sweep.py --selftest 2>&1 | tail -1` Expected: `selftest passed`.

- [ ] **Step 6: Commit**

```bash
git add blinkit_portal/portal.py blinkit_portal/test/estimate_cases.json
git commit -m "Portal reports sweep progress, pace and estimate, and can stop a run

GET /schedule gains running progress, the learned pace and the plan estimate;
POST /schedule/stop asks the running sweep to stop; portal.py gets a selftest.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Quick check in the background

**Files:**
- Modify: `blinkit_portal/portal.py` (imports, constants, `run_result`/`output_files` split out of `post_run`, the quick-job functions, `Handler.post_quick`, `Handler.post_quick_cancel`, GET `/quick/<id>`, `schedule_payload`, `startup`, tests)

**Interfaces:**
- Consumes (Task 2): `_Server`, `_wait`, `STAND_IN`, `FAKE_LISTS`, `selftest()` scaffolding, `startup()`; existing `build_argv`, `FILE_RE`, `OUT_DIR`, `SCRIPT`, `PYTHON`.
- Produces:
  - `output_files(query, started) -> list[str]` and `run_result(argv, query, started, code, output, elapsed) -> dict` (keys `rows, returncode, elapsed, output, command, files`, exactly what `POST /run` replies); `post_run` calls them, so its reply is unchanged.
  - Durable record `scrape/sweeps/quick_job.json`: `{id (12 hex), pid, pgid, script, query, argv, started (epoch s), ended (epoch s | null), state ("running" | "done" | "failed" | "cancelled"), returncode (int | null), log}`; the child's combined output goes to `scrape/sweeps/quick_<id>.log` (only the latest job's log is kept).
  - `POST /quick` (same body and checks as `/run`, except `max_pages`: a whole number 1 to 5, default 1, else 400 `{"error": "Results pages must be a whole number from 1 to 5."}`; passed to the child as `--max-pages`): 400 on bad input, 409 `{"error": "A quick check is already running."}` while one runs, else 200 `{id, state: "running", query, elapsed}`. The child runs with `start_new_session=True` (own process group).
  - `GET /quick/<id>` -> 200 `{id, state, query, elapsed}` plus `result` (the `/run` shape; `returncode` null when unknown) once the state is not `running`; 404 for an unknown id.
  - `POST /quick/<id>/cancel` -> marks the job `cancelled`, SIGTERM to the whole group, SIGKILL after `QUICK_GRACE` s, reaps the child, replies like GET; 404 unknown, 409 when not running.
  - `GET /schedule` adds `quick`: the latest job as in GET without `result` (or `null`).
  - `quick_resume()` (called from `startup()`): a recorded `running` job whose process is gone is closed (`done` if its output file exists, else `failed`); one still alive is watched again and can be cancelled. "Alive" means `ps -o command= -p <pid>` shows the job's script, so a reused PID is not mistaken for it.
  - A job running longer than `QUICK_TIMEOUT` (300 s, as `/run`) is killed and recorded `failed` with `[Timed out after 300s]` in its output.

- [ ] **Step 1: Write the failing tests**

Invoke `andrej-karpathy-skills:karpathy-guidelines` and `ponytail:ponytail` first (project rule).

In `blinkit_portal/portal.py`, use Edit to replace

```python
def selftest():
    import tempfile
```

with the block below, which ends with those same two lines. `_t_run_unchanged` describes today's `POST /run` and passes before and after the change; the others describe the new endpoints.

```python
def _t_run_unchanged(root):
    """POST /run keeps its blocking behaviour and reply shape."""
    with _Server() as srv:
        code, d = srv.call("POST", "/run", {"query": "fast", "max_pages": "1"})
        assert code == 200 and list(d) == ["rows", "returncode", "elapsed", "output", "command", "files"]
        assert d["returncode"] == 0 and d["files"] == ["response_fast_all_pages.csv"] and "stand-in fast 1" in d["output"]
        assert [r["Product"] for r in d["rows"]] == ["Thing", "Other"] and d["command"].endswith("fast --max-pages 1")
        code, d = srv.call("POST", "/run", {"query": "bad"})
        assert code == 200 and d["returncode"] == 3 and d["files"] == [] and d["rows"] == []
        assert srv.call("POST", "/run", {"query": ""})[0] == 400
        assert srv.call("POST", "/run", {"query": "x", "pin_code": "12"})[0] == 400
        assert srv.call("POST", "/run", {"query": "x"}, ctype="text/plain")[0] == 415


def _t_quick(root):
    sweep.write_json(sweep.DIR / "lists.json", FAKE_LISTS)
    with _Server() as srv:
        assert srv.call("GET", "/quick/0123456789ab")[0] == 404 and srv.call("GET", "/quick/nope")[0] == 404
        assert srv.call("POST", "/quick", {"query": ""})[0] == 400                      # same checks as /run
        assert srv.call("POST", "/quick", {"query": "fast", "pin_code": "12"})[0] == 400
        # a finished check: started at once, polled, result in the /run shape
        code, job = srv.call("POST", "/quick", {"query": "fast", "max_pages": 1, "pin_code": "110001"})
        assert code == 200 and job["state"] == "running" and re.fullmatch(r"[0-9a-f]{12}", job["id"])
        record = json.loads((sweep.DIR / "quick_job.json").read_text(encoding="utf-8"))
        assert record["id"] == job["id"] and record["pgid"] == record["pid"] and record["log"] == f"quick_{job['id']}.log"
        assert "--pin-code" in record["argv"] and record["state"] in ("running", "done")
        assert _wait(lambda: srv.call("GET", f"/quick/{job['id']}")[1]["state"] != "running")
        code, d = srv.call("GET", f"/quick/{job['id']}")
        assert d["state"] == "done" and d["result"]["returncode"] == 0 and len(d["result"]["rows"]) == 2
        assert "stand-in fast 1" in d["result"]["output"] and d["result"]["files"] == ["response_fast_all_pages.csv"]
        assert json.loads((sweep.DIR / "quick_job.json").read_text(encoding="utf-8"))["state"] == "done"
        assert srv.call("GET", "/schedule")[1]["quick"]["state"] == "done"
        assert srv.call("POST", f"/quick/{job['id']}/cancel", {})[0] == 409            # not running any more
        # results pages: default 1, 1 to 5 accepted, anything else refused with a plain message
        assert d["result"]["command"].endswith("--max-pages 1 --pin-code 110001")
        for bad_pages in (0, 6, "x", "2.5", -1, True):
            code, err = srv.call("POST", "/quick", {"query": "fast", "max_pages": bad_pages})
            assert code == 400 and err == {"error": "Results pages must be a whole number from 1 to 5."}, bad_pages
        code, five = srv.call("POST", "/quick", {"query": "fast", "max_pages": "5"})
        assert code == 200 and _wait(lambda: srv.call("GET", f"/quick/{five['id']}")[1]["state"] != "running")
        assert "stand-in fast 5" in srv.call("GET", f"/quick/{five['id']}")[1]["result"]["output"]
        code, dflt = srv.call("POST", "/quick", {"query": "fast"})                   # no max_pages: 1, not /run's 5
        assert code == 200 and _wait(lambda: srv.call("GET", f"/quick/{dflt['id']}")[1]["state"] != "running")
        assert "stand-in fast 1" in srv.call("GET", f"/quick/{dflt['id']}")[1]["result"]["output"]
        # a script that fails: failed, with its output
        code, bad = srv.call("POST", "/quick", {"query": "bad"})
        assert _wait(lambda: srv.call("GET", f"/quick/{bad['id']}")[1]["state"] != "running")
        d = srv.call("GET", f"/quick/{bad['id']}")[1]
        assert d["state"] == "failed" and d["result"]["returncode"] == 3 and "stand-in bad" in d["result"]["output"]
        assert not (sweep.DIR / f"quick_{job['id']}.log").exists()                      # only the latest output is kept
        # one at a time; Cancel ends the whole process group, children included
        code, tree = srv.call("POST", "/quick", {"query": "tree"})
        assert code == 200
        assert srv.call("POST", "/quick", {"query": "fast"}) == (409, {"error": "A quick check is already running."})
        assert srv.call("GET", "/schedule")[1]["quick"]["state"] == "running"
        assert _wait(lambda: (root / "grandchild.pid").exists())
        time.sleep(0.2)
        grandchild = int((root / "grandchild.pid").read_text(encoding="utf-8"))
        pgid = json.loads((sweep.DIR / "quick_job.json").read_text(encoding="utf-8"))["pgid"]
        os.kill(grandchild, 0)                                                          # alive, in the job's group
        assert os.getpgid(grandchild) == pgid and pgid != os.getpgid(0)
        code, d = srv.call("POST", f"/quick/{tree['id']}/cancel", {})
        assert code == 200 and d["state"] == "cancelled" and "stand-in tree" in d["result"]["output"]
        assert _wait(lambda: not group_alive(pgid), 5)                                  # leader and grandchild are gone
        try:
            os.kill(grandchild, 0)
        except ProcessLookupError:
            pass
        else:
            raise AssertionError("the grandchild survived Cancel")
        assert srv.call("GET", f"/quick/{tree['id']}")[1]["state"] == "cancelled"       # the monitor did not overwrite it
        assert srv.call("POST", "/quick", {"query": "fast"})[0] == 200                  # free again
        assert _wait(lambda: srv.call("GET", "/schedule")[1]["quick"]["state"] == "done")


def _t_quick_timeout(root):
    global QUICK_TIMEOUT, QUICK_POLL
    old = QUICK_TIMEOUT, QUICK_POLL
    QUICK_TIMEOUT, QUICK_POLL = 1, 0.1
    try:
        with _Server() as srv:
            code, job = srv.call("POST", "/quick", {"query": "slow"})
            assert _wait(lambda: srv.call("GET", f"/quick/{job['id']}")[1]["state"] != "running", 15)
            d = srv.call("GET", f"/quick/{job['id']}")[1]
            assert d["state"] == "failed" and "Timed out after 1s" in d["result"]["output"]
    finally:
        QUICK_TIMEOUT, QUICK_POLL = old


def _t_quick_restart(root):
    """A portal that starts while a record says running: a live process is picked up, a gone one is closed from its files."""
    sweep.DIR.mkdir(parents=True, exist_ok=True)
    def record(job_id, proc, query):
        job = {"id": job_id, "pid": proc.pid, "pgid": proc.pid, "script": str(SCRIPT), "query": query,
               "argv": [PYTHON, str(SCRIPT), query, "--max-pages", "1"], "started": time.time(), "ended": None,
               "state": "running", "returncode": None, "log": f"quick_{job_id}.log"}
        sweep.write_json(sweep.DIR / "quick_job.json", job)
        return job

    # alive: started by "the old portal" (not in QUICK_PROCS); shown as running and cancellable
    log = open(sweep.DIR / "quick_aaaaaaaaaaaa.log", "wb")
    proc = subprocess.Popen([PYTHON, str(SCRIPT), "slow"], cwd=OUT_DIR, stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
    record("aaaaaaaaaaaa", proc, "slow")
    assert _wait(lambda: job_alive(quick_load()))
    quick_resume()
    with _Server() as srv:
        assert srv.call("GET", "/quick/aaaaaaaaaaaa")[1]["state"] == "running"
        assert srv.call("POST", "/quick", {"query": "fast"})[0] == 409
        code, d = srv.call("POST", "/quick/aaaaaaaaaaaa/cancel", {})
        assert code == 200 and d["state"] == "cancelled"
        assert _wait(lambda: proc.poll() is not None, 5)                                # (this test is its parent: reaping it)
        assert not group_alive(proc.pid)
        # gone, with an output file: done
        done = subprocess.Popen([PYTHON, str(SCRIPT), "fast", "--max-pages", "1"], cwd=OUT_DIR, start_new_session=True,
                                stdout=subprocess.DEVNULL)
        done.wait()
        record("bbbbbbbbbbbb", done, "fast")
        quick_resume()
        d = srv.call("GET", "/quick/bbbbbbbbbbbb")[1]
        assert d["state"] == "done" and d["result"]["returncode"] is None and len(d["result"]["rows"]) == 2
        # gone, no output file: failed
        (root / "response_fast_all_pages.csv").unlink()
        gone = subprocess.Popen([PYTHON, str(SCRIPT), "bad"], cwd=OUT_DIR, start_new_session=True, stdout=subprocess.DEVNULL)
        gone.wait()
        record("cccccccccccc", gone, "bad")
        quick_resume()
        assert srv.call("GET", "/quick/cccccccccccc")[1]["state"] == "failed"
        # a recorded PID that now belongs to some other program is not the job
        record("dddddddddddd", subprocess.Popen(["sleep", "5"]), "slow")
        assert quick_refresh()["state"] == "failed"


def selftest():
    import tempfile
```

- [ ] **Step 2: Run it and see it fail**

Run: `.venv/bin/python blinkit_portal/portal.py --selftest 2>&1 | tail -5`
Expected: `ok _t_run_unchanged`, then a traceback in `_t_quick` at `assert srv.call("POST", "/quick", {"query": ""})[0] == 400` (`AssertionError`: the route does not exist yet, so the reply is 404).

- [ ] **Step 3: Implement**

Run from the repo root (edits `blinkit_portal/portal.py` in place; every anchor is asserted to occur exactly once):

```bash
.venv/bin/python - blinkit_portal/portal.py <<'PYEOF'
import sys
p = sys.argv[1]
s = open(p, encoding="utf-8").read()

def rep(old, new):
    global s
    assert s.count(old) == 1, (old[:60], s.count(old))
    s = s.replace(old, new)

rep('''import re
import shlex
import statistics
''', '''import re
import secrets
import shlex
import signal
import statistics
''')
rep('''DEFAULT_PACE = 1.25  # minutes per Blinkit request until 3 runs have shown the real pace
''', '''DEFAULT_PACE = 1.25  # minutes per Blinkit request until 3 runs have shown the real pace
QUICK_TIMEOUT = 300  # seconds a quick check may run (the same limit as POST /run)
QUICK_POLL = 0.5     # seconds between looks at a running quick check
QUICK_GRACE = 3.0    # seconds a cancelled quick check gets after SIGTERM before SIGKILL
QUICK_LOCK = threading.RLock()  # the job record is changed under this lock
QUICK_ID_RE = re.compile(r"^[0-9a-f]{12}$")
QUICK_PROCS = {}  # job id -> Popen, for the job this portal process started (a picked-up job has none)
''')

# /run: its tail becomes two helpers shared with the quick check; the reply is the same
rep('''        safe = query.replace(" ", "_")
        candidates = [f"response_{safe}.json", f"response_{safe}.txt",
                      f"response_{safe}_all_pages.json", f"response_{safe}_all_pages.csv"]
        files = [n for n in candidates
                 if FILE_RE.match(n) and (OUT_DIR / n).is_file() and (OUT_DIR / n).stat().st_mtime >= started - 1]
        rows = []
        if f"response_{safe}_all_pages.csv" in files:
            with open(OUT_DIR / f"response_{safe}_all_pages.csv", encoding="utf-8-sig", newline="") as fh:
                rows = list(csv.DictReader(fh))
        self.send(200, json.dumps({
            "rows": rows,
            "returncode": code,
            "elapsed": round(time.time() - started, 1),
            "output": output,
            "command": shlex.join(argv[1:]),
            "files": files,
        }))
''', '''        self.send(200, json.dumps(run_result(argv, query, started, code, output, round(time.time() - started, 1))))
''')
rep('''def build_argv(data):''', '''def output_files(query, started):
    """The files the script wrote for this query since `started`."""
    safe = query.replace(" ", "_")
    candidates = [f"response_{safe}.json", f"response_{safe}.txt",
                  f"response_{safe}_all_pages.json", f"response_{safe}_all_pages.csv"]
    return [n for n in candidates
            if FILE_RE.match(n) and (OUT_DIR / n).is_file() and (OUT_DIR / n).stat().st_mtime >= started - 1]


def run_result(argv, query, started, code, output, elapsed):
    """The reply of POST /run, and the `result` of a finished quick check."""
    files = output_files(query, started)
    rows = []
    csv_name = f"response_{query.replace(' ', '_')}_all_pages.csv"
    if csv_name in files:
        with open(OUT_DIR / csv_name, encoding="utf-8-sig", newline="") as fh:
            rows = list(csv.DictReader(fh))
    return {"rows": rows, "returncode": code, "elapsed": elapsed, "output": output,
            "command": shlex.join(argv[1:]), "files": files}


def build_argv(data):''')

rep('''def schedule_payload(lists_error=""):''', '''# ---- quick check: one search in the background, one at a time ----------------------------------------------------
# The job lives in scrape/sweeps/quick_job.json (and its output in quick_<id>.log), so a portal restart can pick it up.

def quick_path():
    return sweep.DIR / "quick_job.json"


def quick_load():
    return sweep.read_json(quick_path(), None)


def job_alive(job):
    """True while the job's leader process runs our script (the script's name guards against a reused PID)."""
    try:
        out = subprocess.run(["ps", "-o", "command=", "-p", str(job["pid"])], capture_output=True, text=True, timeout=5).stdout
    except (OSError, subprocess.TimeoutExpired, KeyError):
        return False
    return job.get("script", "\\0") in out


def group_alive(pgid):
    try:
        os.killpg(pgid, 0)
    except (ProcessLookupError, PermissionError):  # macOS answers "not permitted" for a group of only zombies
        return False
    return True


def kill_group(pgid, proc=None):
    """SIGTERM the whole process group, SIGKILL what is left after QUICK_GRACE seconds, and reap the leader."""
    try:
        os.killpg(pgid, signal.SIGTERM)
    except (ProcessLookupError, PermissionError):
        return
    end = time.time() + QUICK_GRACE
    while time.time() < end:
        if proc is not None:
            proc.poll()  # a finished leader is a zombie, and a zombie keeps its group alive, until it is reaped
        if not group_alive(pgid):
            return
        time.sleep(0.05)
    try:
        os.killpg(pgid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError):
        pass
    if proc is not None:
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            pass


def quick_finish(job_id, state=None, returncode=None):
    """Record how a running job ended, once. Without a state: done when the exit code is 0 (or, when the code is
    unknown after a restart, when the script left an output file), else failed. Returns the job record."""
    with QUICK_LOCK:
        job = quick_load()
        if not job or job["id"] != job_id or job["state"] != "running":
            return job
        if state is None:
            ok = returncode == 0 if returncode is not None else bool(output_files(job["query"], job["started"]))
            state = "done" if ok else "failed"
        job.update(state=state, ended=time.time(), returncode=returncode)
        sweep.write_json(quick_path(), job)
        QUICK_PROCS.pop(job_id, None)
        return job


def quick_refresh():
    """The job record, after noticing a running job whose process has ended."""
    with QUICK_LOCK:
        job = quick_load()
        if job and job["state"] == "running":
            proc = QUICK_PROCS.get(job["id"])
            code = proc.poll() if proc is not None else None
            if code is not None or (proc is None and not job_alive(job)):
                job = quick_finish(job["id"], returncode=code)
        return job


def quick_monitor(job_id):
    """Watch one job until it ends or runs past QUICK_TIMEOUT."""
    proc = QUICK_PROCS.get(job_id)
    while True:
        job = quick_load()
        if not job or job["id"] != job_id or job["state"] != "running":
            return
        if time.time() - job["started"] > QUICK_TIMEOUT:
            with open(sweep.DIR / job["log"], "ab") as fh:  # the note first: a reader of "failed" must find it
                fh.write(f"\\n[Timed out after {QUICK_TIMEOUT}s]\\n".encode())
            quick_finish(job_id, state="failed")
            kill_group(job["pgid"], proc)
            return
        quick_refresh()
        time.sleep(QUICK_POLL)


def quick_start(argv, query):
    """Start the search and return the job record, or None while another quick check is running."""
    with QUICK_LOCK:
        job = quick_refresh()
        if job and job["state"] == "running":
            return None
        if job:
            (sweep.DIR / job["log"]).unlink(missing_ok=True)  # only the latest check's output is kept
        job_id = secrets.token_hex(6)
        sweep.DIR.mkdir(parents=True, exist_ok=True)
        with open(sweep.DIR / f"quick_{job_id}.log", "wb") as out:
            proc = subprocess.Popen(argv, cwd=OUT_DIR, stdout=out, stderr=subprocess.STDOUT, start_new_session=True)
        job = {"id": job_id, "pid": proc.pid, "pgid": os.getpgid(proc.pid), "script": str(SCRIPT), "query": query,
               "argv": argv, "started": time.time(), "ended": None, "state": "running", "returncode": None,
               "log": f"quick_{job_id}.log"}
        sweep.write_json(quick_path(), job)
        QUICK_PROCS[job_id] = proc
    threading.Thread(target=quick_monitor, args=(job_id,), daemon=True).start()
    return job


def quick_public(job, with_result=False):
    """What the page may see of a job; a finished one carries `result`, the same shape /run replies with."""
    if not job:
        return None
    out = {"id": job["id"], "state": job["state"], "query": job["query"],
           "elapsed": round((job["ended"] or time.time()) - job["started"], 1)}
    if with_result and job["state"] != "running":
        try:
            output = (sweep.DIR / job["log"]).read_text(encoding="utf-8", errors="replace")[-200_000:]
        except OSError:
            output = ""
        out["result"] = run_result(job["argv"], job["query"], job["started"], job["returncode"], output, out["elapsed"])
    return out


def quick_resume():
    """On portal start: a job still running is watched again (and can be cancelled); one that ended is recorded."""
    job = quick_refresh()
    if job and job["state"] == "running":
        threading.Thread(target=quick_monitor, args=(job["id"],), daemon=True).start()


def schedule_payload(lists_error=""):''')
rep('''"estimate": estimate(cfg, lists, pace) if lists else None,''', '''"estimate": estimate(cfg, lists, pace) if lists else None,
        "quick": quick_public(quick_refresh()),''')

# routes
rep('''        if self.path.startswith("/sweeps/"):
            return self.send_sweep(unquote(self.path[len("/sweeps/"):]))
        self.send(404, json.dumps({"error": "Not found"}))
''', '''        if self.path.startswith("/sweeps/"):
            return self.send_sweep(unquote(self.path[len("/sweeps/"):]))
        m = re.fullmatch(r"/quick/([0-9a-f]{12})", self.path)
        if m:
            job = quick_refresh()
            if job and job["id"] == m.group(1):
                return self.send(200, json.dumps(quick_public(job, with_result=True)))
        self.send(404, json.dumps({"error": "Not found"}))
''')
rep('''        if self.path not in routes:
            return self.send(404, json.dumps({"error": "Not found"}))
''', '''        cancel = re.fullmatch(r"/quick/([0-9a-f]{12})/cancel", self.path)
        if cancel:
            return self.post_quick_cancel(cancel.group(1))
        if self.path not in routes:
            return self.send(404, json.dumps({"error": "Not found"}))
''')
rep('''"/schedule/push": self.post_push, "/schedule/stop": self.post_stop}''', '''"/schedule/push": self.post_push, "/schedule/stop": self.post_stop,
                  "/quick": self.post_quick}''')
rep('''    def post_schedule(self, data):''', '''    def post_quick(self, data):
        """Start a one-off search in the background (same inputs and checks as /run); poll GET /quick/<id>."""
        data = data if isinstance(data, dict) else {}
        raw = data.get("max_pages")
        try:
            pages = 1 if raw is None or raw == "" else int(str(raw).strip())
            if not 1 <= pages <= 5:
                raise ValueError
        except ValueError:
            return self.send(400, json.dumps({"error": "Results pages must be a whole number from 1 to 5."}))
        try:
            argv, query = build_argv({**data, "max_pages": pages})
        except ValueError as exc:
            return self.send(400, json.dumps({"error": str(exc)}))
        job = quick_start(argv, query)
        if job is None:
            return self.send(409, json.dumps({"error": "A quick check is already running."}))
        self.send(200, json.dumps(quick_public(job)))

    def post_quick_cancel(self, job_id):
        job = quick_refresh()
        if not job or job["id"] != job_id:
            return self.send(404, json.dumps({"error": "Not found"}))
        if job["state"] != "running":
            return self.send(409, json.dumps({"error": "That quick check is not running."}))
        proc = QUICK_PROCS.get(job_id)
        quick_finish(job_id, state="cancelled")
        kill_group(job["pgid"], proc)
        self.send(200, json.dumps(quick_public(quick_load(), with_result=True)))

    def post_schedule(self, data):''')
rep('''    sweep.clear_stop()
''', '''    sweep.clear_stop()
    quick_resume()
''')
rep('''    """Before serving: forget a stop request left from before the portal restarted."""''', '''    """Before serving: forget a stop request left from before the portal restarted, and pick up a quick check
    that was running."""''')
open(p, "w", encoding="utf-8").write(s)
PYEOF
```

- [ ] **Step 4: Run it and see it pass, three times (the tests use real processes)**

Run: `for i in 1 2 3; do .venv/bin/python blinkit_portal/portal.py --selftest 2>&1 | tail -5; done`
Expected, each time (about 10 s per round):
```
ok _t_run_unchanged
ok _t_quick
ok _t_quick_timeout
ok _t_quick_restart
selftest passed
```
Run: `ps -o pid,command | grep -E "stand_in|sleep 60" | grep -v grep` Expected: no output (no stand-in child outlives the tests; a lone `sleep 5` from the PID-reuse case may remain for a few seconds).

- [ ] **Step 5: Commit**

```bash
git add blinkit_portal/portal.py
git commit -m "Portal runs the quick check in the background, with Cancel

POST /quick starts the search in its own process group and returns at once;
the job is kept in scrape/sweeps/quick_job.json so a portal restart can pick it
up. POST /run is unchanged.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: The page

**Files:**
- Create: `blinkit_portal/test/helpers.test.js`
- Create: `blinkit_portal/static/helpers.js`
- Create: `blinkit_portal/static/index.html` (built from `.lavish/portal-prototype.html` by the script in Step 5)
- Create: `blinkit_portal/static/app.js`
- Modify: `blinkit_portal/portal.py` (remove the inline `PAGE`; serve `static/` at `/` and `/static/<name>`; test `_t_static`)

**Interfaces:**
- Quick-check form: `#qPages`, a number field "Results pages (1-5)", default 1, hint "More pages take longer."; `app.js` refuses anything but a whole number 1 to 5 and sends it as `max_pages`.
- Consumes: `GET /schedule` (config, lists, lists_error, running, tripped, pause_until, requests_today, plan, pace_min_per_request, estimate, quick, runs) and the POST endpoints `/schedule`, `/schedule/run`, `/schedule/resume`, `/schedule/reload`, `/schedule/push`, `/schedule/stop`, `/quick`, `GET /quick/<id>`, `POST /quick/<id>/cancel`, `GET /sweeps/<run_id>.csv`; `blinkit_portal/test/estimate_cases.json` (Task 2).
- Produces:
  - `helpers.js`, loaded in the page as `window.PortalHelpers` and in node as `module.exports` (same pattern as `dashboard/app.js`): `DEFAULT_PACE`, `istParts(isoOrMs) -> {day, hm}`, `clockAdd(hm, minutes) -> hm`, `dayLabel(day, nowMs)`, `groupRunsByDay(runs, nowMs) -> [{day, label, runs}]` (India days, newest first, `Today`/`Yesterday`/`Wed 16 Dec`), `badgeFor(run) -> {tone, icon, text}`, `finishMessage(run) -> {text, ok}`, `timeRemaining(done, total, pace, nowMs) -> {minutes, text}` (`About 18 min left · finishes around 13:05 IST`), `estimate(config, lists, pace)` (same keys and numbers as Python `estimate`), `planText(est, config, nextBase) -> {tone, lines: [{label, text, warn}]}`, `startText(est, usedToday) -> {strong, rest, canStart}`, `whenLabel`, `nextRun(S, nowMs)`, `sweepState(S, nowMs, {starting}) -> {kind, icon, title, sub, startReason}` with kind in `running|tripped|paused|capped|off|on`, `diffSettings(saved, draft) -> string[]`, `plural`, `duration`.
  - `GET /` serves `static/index.html`; `GET /static/<name>` serves one file directly under `static/` whose name matches `^[A-Za-z0-9_\-][A-Za-z0-9_.\-]*\.(html|js|css)$`, with `Cache-Control: no-store`; everything else is 404.

- [ ] **Step 1: Write the failing JS tests**

Invoke `andrej-karpathy-skills:karpathy-guidelines` and `ponytail:ponytail` first (project rule). Create `blinkit_portal/test/helpers.test.js`:

```js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('../static/helpers.js');
const CASES = require('./estimate_cases.json');

const DEFAULTS = { enabled: true, keywords_per_run: 1, top_n: 10, run_times: ['09:00', '12:30', '16:00', '19:30'],
  max_delay_min: 90, daily_request_cap: 100, exclude_pins: [], exclude_keywords: [] };
const ist = (s) => Date.parse(`${s}+05:30`);

function build(c) {
  const lists = { pins: Array.from({ length: c.pins }, (_, i) => ({ pin: `p${i}` })),
    keywords: Array.from({ length: c.keywords }, (_, i) => ({ keyword: `k${i}` })) };
  const config = { ...DEFAULTS, ...c.config,
    exclude_pins: lists.pins.slice(0, c.excluded_pins || 0).map((p) => p.pin),
    exclude_keywords: lists.keywords.slice(0, c.excluded_keywords || 0).map((k) => k.keyword) };
  return { config, lists };
}

for (const c of CASES) {
  test(`estimate: ${c.name}`, () => {
    const { config, lists } = build(c);
    const got = H.estimate(config, lists, c.pace);
    for (const [key, value] of Object.entries(c.expect)) assert.equal(got[key], value, key);
  });
}

test('istParts and clockAdd use India time', () => {
  assert.deepEqual(H.istParts('2026-12-18T23:30:00Z'), { day: '2026-12-19', hm: '05:00' });
  assert.deepEqual(H.istParts('2026-12-19T09:30:00+05:30'), { day: '2026-12-19', hm: '09:30' });
  assert.equal(H.clockAdd('23:50', 20), '00:10');
  assert.equal(H.clockAdd('12:45', 20), '13:05');
});

test('groupRunsByDay groups by India day, newest first, with Today and Yesterday', () => {
  const now = ist('2026-12-19T11:05:00');
  const runs = [
    { run_id: 'a', start: '2026-12-17T21:26:41+05:30' },
    { run_id: 'b', start: '2026-12-19T09:00:04+05:30' },
    { run_id: 'c', start: '2026-12-18T23:50:00+05:30' },
    { run_id: 'd', start: '2026-12-19T05:21:15+05:30' },
    { run_id: 'e', start: '2026-12-16T19:30:02+05:30' },
    // 18:40 UTC on the 18th is 00:10 on the 19th in India
    { run_id: 'f', start: '2026-12-18T18:40:00+00:00' },
  ];
  const g = H.groupRunsByDay(runs, now);
  assert.deepEqual(g.map((x) => [x.label, x.runs.map((r) => r.run_id)]),
    [['Today', ['b', 'd', 'f']], ['Yesterday', ['c']], ['Thu 17 Dec', ['a']], ['Wed 16 Dec', ['e']]]);
  assert.deepEqual(g.map((x) => x.day), ['2026-12-19', '2026-12-18', '2026-12-17', '2026-12-16']);
  assert.deepEqual(H.groupRunsByDay([], now), []);
});

test('badgeFor', () => {
  const ok = { status: 'done', pushed: true, files_missing: false };
  assert.deepEqual(H.badgeFor(ok), { tone: 'ok', icon: 'check', text: 'Sent to dashboard' });
  assert.equal(H.badgeFor({ ...ok, pushed: false }).text, 'Not sent – Retry');
  assert.equal(H.badgeFor({ ...ok, status: 'capped' }).text, 'Stopped early: daily limit');
  assert.equal(H.badgeFor({ ...ok, status: 'capped' }).tone, 'warn');
  assert.equal(H.badgeFor({ ...ok, status: 'stopped' }).text, 'Stopped by you');
  assert.equal(H.badgeFor({ ...ok, status: 'error' }).text, 'Failed');
  assert.equal(H.badgeFor({ ...ok, status: 'blocked' }).tone, 'bad');
  assert.equal(H.badgeFor({ ...ok, status: 'partial' }).tone, 'warn');
  assert.equal(H.badgeFor({ ...ok, files_missing: true }).text, 'Files missing');
  // the worse problem wins: a stopped run that never reached the dashboard says so
  assert.equal(H.badgeFor({ ...ok, status: 'stopped', pushed: false }).text, 'Not sent – Retry');
});

test('finishMessage', () => {
  const ok = { status: 'done', pushed: true };
  assert.deepEqual(H.finishMessage(ok), { text: 'Run finished and sent to the dashboard.', ok: true });
  assert.match(H.finishMessage({ ...ok, status: 'stopped' }).text, /^Stopped by you\. Results were sent/);
  assert.equal(H.finishMessage({ ...ok, status: 'capped' }).ok, false);
  assert.match(H.finishMessage({ status: 'error', error: 'boom' }).text, /boom/);
  assert.equal(H.finishMessage(undefined).ok, false);
});

test('timeRemaining', () => {
  const now = ist('2026-12-19T12:45:00');
  assert.deepEqual(H.timeRemaining(4, 20, 1.25, now), { minutes: 20, text: 'About 20 min left · finishes around 13:05 IST' });
  assert.equal(H.timeRemaining(20, 20, 1.25, now).text, 'Less than a minute left');
  assert.equal(H.timeRemaining(0, 0, 1.25, now).text, 'Getting ready…');
  assert.equal(H.timeRemaining(2, 20, 1.25, now).text, 'About 23 min left · finishes around 13:08 IST');
});

test('sweepState', () => {
  const now = ist('2026-12-19T11:05:00');
  const S = { config: { ...DEFAULTS }, requests_today: 15, running: null, tripped: null, pause_until: null,
    plan: { date: '2026-12-19', slots: { '12:30': { start: '2026-12-19T12:42:00+05:30', status: 'planned' },
      '09:00': { start: '2026-12-19T09:10:00+05:30', status: 'ran' } } } };
  assert.equal(H.sweepState(S, now).title, 'On – next run 12:42 IST');
  assert.equal(H.sweepState({ ...S, config: { ...DEFAULTS, enabled: false } }, now).title, 'Off');
  assert.equal(H.sweepState({ ...S, requests_today: 100 }, now).kind, 'capped');
  assert.match(H.sweepState({ ...S, requests_today: 100 }, now).startReason, /Daily limit reached \(100 of 100\)/);
  assert.equal(H.sweepState({ ...S, tripped: { at: '2026-12-19T10:30:00+05:30', error: 'HTTP 403' } }, now).kind, 'tripped');
  assert.equal(H.sweepState({ ...S, pause_until: '2026-12-20T10:30:00+05:30' }, now).title, 'Paused until tomorrow 10:30 IST');
  const run = { run_id: 'r', pins_done: 6, pins_total: 20, stop_requested: false };
  assert.equal(H.sweepState({ ...S, running: run }, now).title, 'Running – 6 of 20 searches done');
  assert.match(H.sweepState({ ...S, running: { ...run, stop_requested: true } }, now).title, /^Stopping/);
  assert.equal(H.sweepState(S, now, { starting: true }).kind, 'running');
  // all of today's slots are done: the next run is tomorrow's first
  const done = { ...S, plan: { date: '2026-12-19', slots: { '09:00': { status: 'ran' } } } };
  assert.equal(H.sweepState(done, now).title, 'On – next run tomorrow 09:00 IST');
});

test('planText and startText', () => {
  const { config, lists } = build(CASES[0]);
  const x = H.estimate(config, lists, 1.25);
  const p = H.planText(x, config, '12:30');
  assert.equal(p.tone, '');
  assert.match(p.lines[0].text, /^~20 requests \(1 term × 20 PINs\), about 25 min\. The 12:30 run starts up to 90 min late, so it finishes around 12:55–14:25\./);
  assert.match(p.lines[1].text, /4 runs at 09:00, 12:30, 16:00, 19:30 .* ≈ 80 of 100 requests\./);
  assert.match(p.lines[2].text, /72 keywords on, 4 keyword searches a day, so each keyword is searched about every 18 days\./);
  const big = build(CASES[1]);
  const q = H.planText(H.estimate(big.config, big.lists, 1.25), big.config, '');
  assert.equal(q.tone, 'bad');
  assert.match(q.lines[1].warn, /Over the daily limit: only about 5 of the 144/);
  assert.match(q.lines[0].warn, /runs would overlap/);
  const few = build(CASES[5]);
  assert.match(H.planText(H.estimate(few.config, few.lists, 1.25), few.config, '').lines[2].text, /searched about 2 times a day at every PIN/);
  const none = build(CASES[3]);
  assert.match(H.planText(H.estimate(none.config, none.lists, 1.25), none.config, '').lines[2].warn, /No PINs switched on/);
  const s = H.startText(x, 15);
  assert.equal(s.strong, 'About 25 min, ~20 requests, 85 left today.');
  assert.equal(s.canStart, true);
  assert.match(H.startText(x, 90).rest, /Only 10 are left, so this run will stop early/);
  assert.equal(H.startText(H.estimate(none.config, none.lists, 1.25), 0).canStart, false);
});

test('diffSettings', () => {
  const a = { ...DEFAULTS };
  assert.deepEqual(H.diffSettings(a, { ...a, run_times: [...a.run_times] }), []);
  assert.deepEqual(H.diffSettings(a, { ...a, keywords_per_run: 2, run_times: ['09:00'], exclude_pins: ['1', '2'], exclude_keywords: [] }),
    ['Search terms per run: 1 → 2', 'Run times changed', 'PINs: 2 switched off']);
  assert.deepEqual(H.diffSettings({ ...a, exclude_pins: ['1', '2'] }, { ...a, exclude_pins: ['2', '3'] }),
    ['PINs: 1 switched on, 1 switched off']);
});
```

- [ ] **Step 2: Write the failing Python tests**

In `blinkit_portal/portal.py`, use Edit to replace

```python
def selftest():
    import tempfile
```

with the block below, which ends with those same two lines:

```python
def _t_static(root):
    with _Server() as srv:
        code, page = srv.call("GET", "/")
        assert code == 200 and b"<title>Blinkit sweep</title>" in page and b'src="/static/app.js"' in page
        assert srv.call("GET", "/?x=1")[1] == page
        for name, needle in (("helpers.js", b"PortalHelpers"), ("app.js", b"PortalHelpers")):
            code, body = srv.call("GET", f"/static/{name}")
            assert code == 200 and needle in body
        conn = http.client.HTTPConnection(HOST, srv.srv.server_address[1], timeout=10)
        conn.request("GET", "/static/helpers.js")
        r = conn.getresponse()
        r.read()
        assert r.getheader("Content-Type") == "text/javascript; charset=utf-8" and r.getheader("Cache-Control") == "no-store"
        conn.close()
        for bad in ("/static/../portal.py", "/static/..%2fportal.py", "/static/%2e%2e/portal.py", "/static/..%2f..%2fscheduled_sweep.py",
                    "/static/test/helpers.test.js", "/static/%2e%2e%2fstatic%2fapp.js", "/static/nope.js", "/static/.hidden.js",
                    "/static/", "/static/index.html/", "/static/portal.py", "/static/app.js%00.css"):
            assert srv.call("GET", bad)[0] == 404, bad
        assert srv.call("GET", "/static/index.html")[0] == 200
    for name in ("index.html", "app.js", "helpers.js"):          # nothing from the server or a file is turned into HTML
        text = (STATIC_DIR / name).read_text(encoding="utf-8")
        assert "innerHTML" not in text and "insertAdjacentHTML" not in text and "document.write" not in text, name


def selftest():
    import tempfile
```

- [ ] **Step 3: Run both and see them fail**

Run: `node --test blinkit_portal/test/*.test.js 2>&1 | grep -E "Cannot find module|^ℹ (pass|fail)"`
Expected: a `Cannot find module '../static/helpers.js'` line and `ℹ fail 1`.
Run: `.venv/bin/python blinkit_portal/portal.py --selftest 2>&1 | tail -4`
Expected: the Task 2 and 3 tests print `ok`, then a traceback in `_t_static` at `assert code == 200 and b"<title>Blinkit sweep</title>" in page ...` (`AssertionError`: the old inline page is still served).

- [ ] **Step 4: Create `helpers.js`**

Create `blinkit_portal/static/helpers.js`:

```js
'use strict';
// Pure helpers of the portal page (blinkit_portal/static/index.html). No DOM here, so node can test them:
//   node --test blinkit_portal/test/*.test.js        (no npm packages)
(function () {
  const IST_MS = 5.5 * 3600 * 1000;
  const DEFAULT_PACE = 1.25;
  const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pad2 = (n) => String(n).padStart(2, '0');
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const toMs = (x) => (typeof x === 'number' ? x : Date.parse(x));

  // {day: 'YYYY-MM-DD', hm: 'HH:MM'} of an instant (ISO text or milliseconds) in India time.
  function istParts(x) {
    const d = new Date(toMs(x) + IST_MS);
    return { day: d.toISOString().slice(0, 10), hm: `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}` };
  }

  // 'HH:MM' plus a number of minutes, wrapping past midnight.
  function clockAdd(hm, add) {
    const [h, m] = hm.split(':').map(Number);
    const t = (((h * 60 + m + Math.round(add)) % 1440) + 1440) % 1440;
    return `${pad2(Math.floor(t / 60))}:${pad2(t % 60)}`;
  }

  // 'Today', 'Yesterday' or 'Wed 16 Dec' for an India day.
  function dayLabel(day, nowMs) {
    const today = istParts(nowMs).day;
    if (day === today) return 'Today';
    if (day === istParts(toMs(nowMs) - 86400000).day) return 'Yesterday';
    const d = new Date(`${day}T00:00:00Z`);
    return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  }

  // Runs (any order, each with an ISO `start`) as [{day, label, runs}], newest day first, newest run first.
  function groupRunsByDay(runs, nowMs) {
    const sorted = [...runs].sort((a, b) => Date.parse(b.start) - Date.parse(a.start));
    const groups = [];
    for (const r of sorted) {
      const day = istParts(r.start).day;
      let g = groups[groups.length - 1];
      if (!g || g.day !== day) {
        g = { day, label: dayLabel(day, nowMs), runs: [] };
        groups.push(g);
      }
      g.runs.push(r);
    }
    return groups;
  }

  // The badge of a run: {tone: 'ok'|'warn'|'bad', icon, text}. Never colour alone: icon and words.
  function badgeFor(r) {
    if (r.files_missing) return { tone: 'bad', icon: 'doc', text: 'Files missing' };
    if (r.status === 'error') return { tone: 'bad', icon: 'alert', text: 'Failed' };
    if (r.status === 'blocked') return { tone: 'bad', icon: 'alert', text: 'Failed – Blinkit refused' };
    if (!r.pushed) return { tone: 'bad', icon: 'alert', text: 'Not sent – Retry' };
    if (r.status === 'capped') return { tone: 'warn', icon: 'stop', text: 'Stopped early: daily limit' };
    if (r.status === 'stopped') return { tone: 'warn', icon: 'pause', text: 'Stopped by you' };
    if (r.status === 'partial') return { tone: 'warn', icon: 'alert', text: 'Sent – some searches failed' };
    return { tone: 'ok', icon: 'check', text: 'Sent to dashboard' };
  }

  // One sentence under the status strip when a run has just ended: {text, ok}.
  function finishMessage(r) {
    if (!r) return { text: 'The run ended without leaving a record. Check the run list.', ok: false };
    if (r.status === 'error') return { text: `The run failed: ${r.error}`, ok: false };
    if (r.status === 'blocked') return { text: 'Stopped: Blinkit turned down a request. Nothing sent after that.', ok: false };
    const sent = r.pushed ? 'Results were sent to the dashboard.' : 'Results are not on the dashboard yet: use Retry.';
    if (r.status === 'stopped') return { text: `Stopped by you. ${sent}`, ok: r.pushed };
    if (r.status === 'capped') return { text: `Stopped early: daily limit reached. ${sent}`, ok: false };
    if (r.status === 'partial') return { text: `Finished, but some searches failed. ${sent}`, ok: false };
    return { text: r.pushed ? 'Run finished and sent to the dashboard.' : `Run finished. ${sent}`, ok: r.pushed };
  }

  // Time left in a running sweep: {minutes, text}. total 0 means the lists are still being prepared.
  function timeRemaining(done, total, pace, nowMs) {
    if (!total) return { minutes: null, text: 'Getting ready…' };
    const minutes = Math.max(0, total - done) * pace;
    if (minutes < 1) return { minutes, text: 'Less than a minute left' };
    const left = Math.round(minutes);
    return { minutes, text: `About ${left} min left · finishes around ${clockAdd(istParts(nowMs).hm, left)} IST` };
  }

  // The same numbers as portal.py estimate(config, lists, pace); both are tested on blinkit_portal/test/estimate_cases.json.
  function estimate(config, lists, pace) {
    const outPins = new Set(config.exclude_pins || []);
    const outTerms = new Set(config.exclude_keywords || []);
    const pins = lists.pins.filter((p) => !outPins.has(p.pin)).length;
    const terms = lists.keywords.filter((k) => !outTerms.has(k.keyword)).length;
    const termsPerRun = Math.min(config.keywords_per_run, terms);
    const requests = termsPerRun * pins;
    const minutes = requests ? Math.max(1, Math.floor(requests * pace + 0.5)) : 0;
    const times = [...new Set(config.run_times)].sort();
    const n = times.length;
    const mins = times.map((t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3)));
    const gaps = mins.map((m, i) => (((mins[(i + 1) % n] - m) % 1440 + 1440) % 1440) || 1440);
    const gap = n > 1 ? Math.min(...gaps) : 1440;
    const delay = config.max_delay_min;
    const cap = config.daily_request_cap;
    const perDay = requests * n;
    const want = termsPerRun * n;
    const fit = pins ? Math.floor(cap / pins) : 0;
    const searches = Math.min(want, fit);
    return {
      requests, minutes, runs: n, terms, pins, terms_per_run: termsPerRun, per_day: perDay, cap,
      over: perDay > cap, want, fit, searches_per_day: searches,
      per_keyword: terms ? searches / terms : 0, days: searches ? Math.ceil(terms / searches) : 0,
      overlap: requests > 0 && n > 0 && minutes + delay > gap, gap, empty: terms === 0 || pins === 0, delay_max: delay,
    };
  }

  const duration = (m) => (m < 90 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`);

  // The three lines under Settings: {tone: ''|'warn'|'bad', lines: [{label, text, warn}]}.
  // nextBase is the next base run time ('HH:MM') or '' when there is none.
  function planText(x, c, nextBase) {
    const each = [`~${x.requests} requests (${plural(x.terms_per_run, 'term')} × ${plural(x.pins, 'PIN')}), about ${x.requests ? duration(x.minutes) : '0 min'}.`];
    if (nextBase && x.requests) {
      const a = clockAdd(nextBase, x.minutes);
      each.push(`The ${nextBase} run starts up to ${c.max_delay_min} min late, so it finishes around ${a}${c.max_delay_min ? `–${clockAdd(nextBase, x.minutes + c.max_delay_min)}` : ''}.`);
    } else if (!x.runs) each.push('No run times set.');
    each.push(`Records the top ${c.top_n} products per search; that does not change requests.`);
    const lines = [{ label: 'Each run', text: each.join(' '),
      warn: x.overlap ? `A run can take longer than the ${duration(x.gap)} gap between run times, so runs would overlap.` : '' }];
    lines.push({ label: 'Per day',
      text: `${plural(x.runs, 'run')}${x.runs ? ` at ${[...new Set(c.run_times)].sort().join(', ')} (about 1 in 7 skipped at random)` : ''} ≈ ${x.per_day} of ${x.cap} requests.`,
      warn: x.over ? `Over the daily limit: only about ${x.fit} of the ${x.want} term searches (each at every PIN) fit each day; the rest stop early.` : '' });
    if (x.empty) {
      const what = [x.terms === 0 ? 'keywords' : '', x.pins === 0 ? 'PINs' : ''].filter(Boolean).join('/');
      lines.push({ label: 'Rotation', text: '', warn: `No ${what} switched on: runs would search nothing.` });
    } else {
      let t = `${plural(x.terms, 'keyword')} on`;
      if (!x.runs) t += '. No run times set, so nothing rotates';
      else if (x.per_keyword >= 1) {
        const k = Number.isInteger(x.per_keyword) ? x.per_keyword : x.per_keyword.toFixed(1);
        t += `, ${x.searches_per_day} keyword searches a day, so each keyword is searched about ${k} times a day at every PIN`;
      } else t += `, ${x.searches_per_day} keyword search${x.searches_per_day === 1 ? '' : 'es'} a day, so each keyword is searched about every ${plural(x.days, 'day')}`;
      lines.push({ label: 'Rotation', text: `${t}${x.over && x.runs ? ' (held back by the daily limit)' : ''}.`, warn: '' });
    }
    const warn = x.over || x.empty || !x.runs || x.overlap;
    return { tone: x.requests > x.cap ? 'bad' : warn ? 'warn' : '', lines };
  }

  // The words in the Start sweep now confirmation: {strong, rest, canStart}.
  function startText(x, usedToday) {
    const left = Math.max(0, x.cap - usedToday);
    if (!x.requests) return { strong: 'Nothing to search.', rest: ' No PINs or keywords are switched on.', canStart: false };
    return {
      strong: `About ${duration(x.minutes)}, ~${x.requests} requests, ${left} left today.`,
      rest: ` ${plural(x.terms_per_run, 'search term')} × ${plural(x.pins, 'PIN')}.`
        + (x.requests > left ? ` Only ${left} are left, so this run will stop early at the daily limit.` : '')
        + ' Results go to the dashboard when it finishes.',
      canStart: true,
    };
  }

  // 'HH:MM IST' for today, 'tomorrow HH:MM IST' for another day.
  function whenLabel(iso, nowMs) {
    const p = istParts(iso);
    return `${p.day === istParts(nowMs).day ? '' : p.day > istParts(nowMs).day ? 'tomorrow ' : p.day + ' '}${p.hm} IST`;
  }

  // The next run: today's earliest planned start, else the next base time today (no plan yet), else tomorrow's first.
  function nextRun(S, nowMs) {
    const today = istParts(nowMs);
    const base = [...S.config.run_times].sort();
    const plan = S.plan && S.plan.date === today.day ? S.plan : null;
    if (plan) {
      const starts = Object.values(plan.slots).filter((s) => s.status === 'planned').map((s) => s.start).sort();
      if (starts.length) return { hm: istParts(starts[0]).hm, tomorrow: false };
    } else {
      const later = base.find((t) => t > today.hm);
      if (later) return { hm: later, tomorrow: false };
    }
    return base.length ? { hm: base[0], tomorrow: true } : null;
  }

  // The state of the sweep for the status strip. opts.starting: Start was pressed and the run has not shown up yet.
  function sweepState(S, nowMs, opts) {
    const c = S.config;
    const times = [...c.run_times].sort();
    const used = S.requests_today;
    const first = times.length ? times[0] : '';
    if ((S.running && S.running.run_id) || (opts && opts.starting)) {
      const r = S.running || {};
      const stopping = !!r.stop_requested;
      return {
        kind: 'running', icon: 'run',
        title: stopping ? 'Stopping – finishing the current search' : r.pins_total ? `Running – ${r.pins_done} of ${r.pins_total} searches done` : 'Running – getting ready',
        sub: stopping ? 'The sweep stops before its next search, which can take up to 2 minutes. Results so far are still sent.'
          : 'You can leave this page open or come back later.',
        startReason: '',
      };
    }
    if (S.tripped) {
      return { kind: 'tripped', icon: 'pause', title: 'Paused after repeated failures',
        sub: `Blinkit turned down requests at ${istParts(S.tripped.at).hm} IST: ${S.tripped.error}. Nothing runs until you resume.`,
        startReason: 'Paused after repeated failures. Resume the sweep first.' };
    }
    if (S.pause_until) {
      return { kind: 'paused', icon: 'pause', title: `Paused until ${whenLabel(S.pause_until, nowMs)}`,
        sub: 'Blinkit turned down a request, so the sweep waits 24 hours. Resume to run sooner.',
        startReason: 'Paused after Blinkit turned down a request. Resume the sweep first.' };
    }
    if (used >= c.daily_request_cap) {
      return { kind: 'capped', icon: 'stop', title: 'Stopped for today – daily limit reached',
        sub: `Used all ${c.daily_request_cap} Blinkit requests. Runs resume tomorrow${first ? ` at ${first} IST` : ''}.`,
        startReason: `Daily limit reached (${used} of ${c.daily_request_cap}). Resumes tomorrow${first ? ` at ${first} IST` : ''}.` };
    }
    if (!c.enabled) {
      return { kind: 'off', icon: 'off', title: 'Off',
        sub: `No automatic runs.${times.length ? ` Turn on to run at ${times.join(', ')} IST.` : ''}`, startReason: '' };
    }
    const next = nextRun(S, nowMs);
    return { kind: 'on', icon: 'clock', title: `On – ${next ? `next run ${next.tomorrow ? 'tomorrow ' : ''}${next.hm} IST` : 'no run times set'}`,
      sub: `${plural(times.length, 'run')} a day: ${times.join(', ')} IST`, startReason: '' };
  }

  // What Save will change, one short phrase each.
  const FIELD_LABELS = [['keywords_per_run', 'Search terms per run'], ['top_n', 'Products recorded per search'],
    ['max_delay_min', 'Random start delay'], ['daily_request_cap', 'Daily request limit']];
  function diffSettings(saved, draft) {
    const out = [];
    for (const [key, label] of FIELD_LABELS) if (saved[key] !== draft[key]) out.push(`${label}: ${saved[key]} → ${draft[key]}`);
    if ([...saved.run_times].sort().join() !== [...draft.run_times].sort().join()) out.push('Run times changed');
    for (const [key, label] of [['exclude_keywords', 'Keywords'], ['exclude_pins', 'PINs']]) {
      const on = saved[key].filter((i) => !draft[key].includes(i)).length;
      const off = draft[key].filter((i) => !saved[key].includes(i)).length;
      if (on || off) out.push(`${label}: ${[on ? `${on} switched on` : '', off ? `${off} switched off` : ''].filter(Boolean).join(', ')}`);
    }
    return out;
  }

  const api = { DEFAULT_PACE, istParts, clockAdd, dayLabel, groupRunsByDay, badgeFor, finishMessage, timeRemaining,
    estimate, planText, startText, whenLabel, nextRun, sweepState, diffSettings, plural, duration };
  if (typeof module !== 'undefined') module.exports = api;
  else window.PortalHelpers = api;
})();
```

Run: `node --test blinkit_portal/test/*.test.js 2>&1 | grep -E "✖|^ℹ (pass|fail)"`
Expected: `ℹ pass 16` and `ℹ fail 0` (8 estimate cases plus 8 helper tests).

- [ ] **Step 5: Build `index.html` from the prototype**

The prototype is git-ignored, so this script copies it into the repo: it keeps the approved markup and CSS, removes the "Prototype: preview state" bar (its CSS and markup), the fake data and the script, and makes small edits (the server's limits on two inputs, the quick-check Cancel button and "Results pages (1-5)" field, honest quick-check wording, the clock text, the title). Each edit asserts it matched exactly once. Run from the repo root:

```bash
.venv/bin/python - <<'PYEOF'
from pathlib import Path

src = Path(".lavish/portal-prototype.html").read_text(encoding="utf-8")


def once(text, old, new):
    assert text.count(old) == 1, f"expected exactly one {old[:60]!r}, found {text.count(old)}"
    return text.replace(old, new)


def cut(text, start, end):
    """Remove everything from `start` up to (not including) `end`."""
    a, b = text.index(start), text.index(end)
    assert a < b
    return text[:a] + text[b:]


html = once(src, "<title>Blinkit sweep – portal prototype</title>", "<title>Blinkit sweep</title>")
html = cut(html, "/* prototype bar */", "/* header */")                  # the preview bar's CSS
html = cut(html, '<div class="proto"', '<header class="top">')            # the preview bar itself
html = once(html, '<div class="clock">All times are IST. Prototype clock: Today 11:05</div>',
            '<div class="clock">All times are IST.</div>')
html = once(html, 'id="s-kw" min="1" max="20"', 'id="s-kw" min="1" max="10"')       # the server accepts 1 to 10
html = once(html, 'id="s-cap" min="1" max="1000"', 'id="s-cap" min="1" max="500"')   # and 1 to 500
html = once(html, ' value="moisturiser"', "")
html = once(html, "It uses 1 of today's Blinkit requests.",
            "It sends one request to Blinkit per results page and does not count toward today's limit.")
html = once(html, '<div class="full"><details class="adv">',
            '<div class="field"><label for="qPages">Results pages (1-5)</label><input type="number" id="qPages" min="1" max="5" value="1" style="max-width:120px">'
            '<p class="help">More pages take longer.</p></div>\n        <div class="full"><details class="adv">')
html = once(html, 'Run quick check</button><span class="fb" id="qFb"></span>',
            'Run quick check</button><button class="btn" id="qCancel" hidden>Cancel check</button><span class="fb" id="qFb"></span>')
a, b = html.index("<script>"), html.index("</script>") + len("</script>")   # the fake data and the preview logic
html = html[:a] + '<script src="/static/helpers.js"></script>\n<script src="/static/app.js"></script>' + html[b:]
assert "rototype" not in html and 'class="proto' not in html and "innerHTML" not in html
Path("blinkit_portal/static").mkdir(parents=True, exist_ok=True)
Path("blinkit_portal/static/index.html").write_text(html, encoding="utf-8")
print("wrote blinkit_portal/static/index.html:", len(html.splitlines()), "lines")
PYEOF
```

Expected: `wrote blinkit_portal/static/index.html: 381 lines`.
Run: `grep -c "innerHTML" blinkit_portal/static/index.html; grep -ci "prototype" blinkit_portal/static/index.html` Expected: `0` and `0`.
Run: `'/Users/shubhamkr/.claude/skills/impeccable/scripts/impeccable' detect blinkit_portal/static/index.html; echo "exit $?"` Expected: no findings printed and `exit 0` (the same file the prototype came from also scans clean). A finding means a prototype edit slipped: fix `index.html`, rerun.

- [ ] **Step 6: Create `app.js`**

Create `blinkit_portal/static/app.js`:

```js
'use strict';
// Wires blinkit_portal/static/index.html to the portal's endpoints. Pure logic lives in helpers.js (tested with node).
// Nothing from the server or from files is turned into HTML: text goes through textContent and nodes are built with h().
(() => {
  const H = window.PortalHelpers;
  const $ = (s) => document.querySelector(s);
  const POLL_RUNNING_MS = 5000, POLL_IDLE_MS = 30000, QUICK_POLL_MS = 2000;

  let S = null;              // the last GET /schedule reply
  let draft = null;          // unsaved settings
  let starting = false, startedAt = 0;   // Start pressed, run not yet seen holding the lock
  let lastRunId = null;      // the run seen last time, to notice when it ends
  let pollTimer = null, flashTimer = null, saveTimer = null, holdBanner = false;   // holdBanner: Send now is working or its result is showing
  const openRuns = new Set(), dayOpen = new Set(), rowNote = new Map();
  let dayInit = false;

  // ---- small DOM helpers ----------------------------------------------------------------------------------------
  const SVG = 'http://www.w3.org/2000/svg';
  const PROPS = new Set(['value', 'checked', 'disabled', 'hidden', 'indeterminate', 'open']);
  function h(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (PROPS.has(k)) e[k] = v;
      else if (k.startsWith('on')) e[k] = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat()) if (c !== undefined && c !== null && c !== false) e.append(c.nodeType ? c : String(c));
    return e;
  }
  function ic(name) {
    const s = document.createElementNS(SVG, 'svg'), u = document.createElementNS(SVG, 'use');
    s.setAttribute('class', 'i');
    u.setAttribute('href', `#i-${name}`);
    s.append(u);
    return s;
  }
  const clear = (e) => e.replaceChildren();
  function say(msg) {            // the one aria-live region
    const l = $('#live');
    l.textContent = '';
    setTimeout(() => { l.textContent = msg; }, 30);
  }
  function fb(el, msg, kind, quiet) {   // a message beside its action, also announced unless quiet
    el.className = `fb ${kind || ''}`;
    el.replaceChildren(kind === 'ok' ? ic('check') : kind === 'bad' ? ic('alert') : '', msg);
    if (msg && !quiet) say(msg);
  }
  async function api(path, body) {
    const opt = body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
    const r = await fetch(path, opt);
    let d = {};
    try { d = await r.json(); } catch (e) { /* not JSON */ }
    if (!r.ok || d.error) throw new Error(d.error || `HTTP ${r.status}`);
    return d;
  }
  const saved = () => ({ keywords_per_run: S.config.keywords_per_run, top_n: S.config.top_n, max_delay_min: S.config.max_delay_min,
    daily_request_cap: S.config.daily_request_cap, run_times: [...S.config.run_times],
    exclude_pins: [...S.config.exclude_pins], exclude_keywords: [...S.config.exclude_keywords] });
  const pace = () => S.pace_min_per_request || H.DEFAULT_PACE;
  const now = () => Date.now();

  // ---- loading and polling --------------------------------------------------------------------------------------
  async function load(first) {
    try {
      S = await api('/schedule');
    } catch (e) {
      $('#stateT').textContent = 'The portal could not be reached';
      $('#stateS').textContent = e.message;
      schedulePoll();
      return;
    }
    if (S.running && S.running.run_id) starting = false;
    else if (starting && now() - startedAt > 30000) starting = false;
    const runId = S.running && S.running.run_id ? S.running.run_id : null;
    if (lastRunId && !runId) {
      const m = H.finishMessage(S.runs.find((r) => r.run_id === lastRunId));
      fb($('#actFb'), m.text, m.ok ? 'ok' : 'bad');
    }
    lastRunId = runId;
    if (first || !draft) {
      draft = saved();
      syncInputs();
      renderTimes();
      renderPickers();
      fillQuickLists();
    }
    renderAll();
    if (S.quick && S.quick.state === 'running' && !quick.id) quickAttach(S.quick);
    schedulePoll();
  }
  function schedulePoll() {
    clearTimeout(pollTimer);
    pollTimer = setTimeout(() => load(false), (S && S.running) || starting ? POLL_RUNNING_MS : POLL_IDLE_MS);
  }
  function renderAll() { renderStatus(); renderRuns(); renderPlan(); }

  // ---- status strip ---------------------------------------------------------------------------------------------
  function renderStatus() {
    const t = now(), st = H.sweepState(S, t, { starting }), c = S.config, run = S.running && S.running.run_id ? S.running : null;
    $('#stateT').replaceChildren(h('span', { class: 'state-ic' }, ic(st.icon)), st.title);
    $('#stateS').textContent = st.sub;
    $('#sw').setAttribute('aria-checked', String(c.enabled));
    const unsent = S.runs.filter((r) => !r.pushed && !r.files_missing);
    const banner = $('#banner');
    if (!holdBanner) {
      banner.classList.remove('done');
      if (st.kind === 'tripped' || st.kind === 'paused') showBanner(`Sweep ${st.kind === 'tripped' ? 'paused after repeated failures' : 'paused'}`, st.sub, 'Resume sweep', resume);
      else if (unsent.length) showBanner(`${unsent.length} run${unsent.length > 1 ? 's' : ''} not sent to dashboard`,
        'Their results are saved on this Mac. The dashboard is missing them until they are sent.', 'Send now', sendAll);
      else banner.hidden = true;
    }
    const running = st.kind === 'running';
    $('#stopBtn').hidden = !running;
    $('#startBtn').hidden = running;
    $('#resumeBtn').hidden = !(st.kind === 'tripped' || st.kind === 'paused');
    $('#startBtn').disabled = !!st.startReason;
    $('#startBtn').setAttribute('aria-describedby', st.startReason ? 'startWhy' : '');
    const why = $('#startWhy');
    why.hidden = !st.startReason;
    why.replaceChildren(...(st.startReason ? [ic('info'), st.startReason] : []));
    if (!running) $('#stopConf').hidden = true;
    else $('#startConf').hidden = true;
    $('#stopBtn').disabled = !!(run && run.stop_requested);
    // progress
    const prog = $('#prog');
    prog.hidden = !running;
    if (running) {
      const done = run ? run.pins_done : 0, total = run ? run.pins_total : 0, pc = total ? Math.round((done / total) * 100) : 0;
      $('#progT').textContent = total ? `${done} of ${total} searches done` : 'Getting the PIN and keyword lists ready…';
      $('#progLeft').textContent = H.timeRemaining(done, total, pace(), t).text;
      $('#progFill').style.width = `${pc}%`;
      $('#progBar').setAttribute('aria-valuenow', String(pc));
    }
    // meter
    const used = S.requests_today, cap = c.daily_request_cap, pct = Math.min(100, (used / cap) * 100);
    $('#mUsed').textContent = String(used);
    $('#mOf').textContent = `of ${cap} used today`;
    $('#mFill').style.width = `${pct}%`;
    $('#mFill').className = used >= cap ? 'full' : '';
    const bar = $('#mBar');
    bar.setAttribute('aria-valuemax', String(cap));
    bar.setAttribute('aria-valuenow', String(used));
    bar.setAttribute('aria-valuetext', `${used} of ${cap} requests used`);
    const nxt = S.lists ? H.estimate(S.config, S.lists, pace()).requests : 0, plan = $('#mPlan');
    plan.hidden = used >= cap || running || !nxt;
    if (!plan.hidden) { plan.style.left = `${pct}%`; plan.style.width = `${Math.min(100 - pct, (nxt / cap) * 100)}%`; }
    $('#mNote').replaceChildren(...(used >= cap ? [ic('alert'), ' Limit reached. Resets tomorrow.']
      : [`${cap - used} left today.${nxt ? ` Light part is what one more run would use (about ${nxt}).` : ''}`]));
  }
  function bannerIcon(name) {
    const u = document.createElementNS(SVG, 'use');
    u.setAttribute('href', `#i-${name}`);
    $('#banIcon').replaceChildren(u);
  }
  function showBanner(title, sub, label, fn) {
    const b = $('#banner');
    b.hidden = false;
    bannerIcon('alert');
    $('#banT').textContent = title;
    $('#banS').textContent = sub;
    const btn = $('#banBtn');
    btn.hidden = false;
    btn.classList.remove('busy');
    btn.textContent = label;
    btn.onclick = fn;
  }
  async function resume() {
    try {
      S = await api('/schedule/resume', {});
      fb($('#actFb'), 'Resumed.', 'ok');
      renderAll();
    } catch (e) { fb($('#actFb'), e.message, 'bad'); }
  }
  async function sendAll() {
    const btn = $('#banBtn'), todo = S.runs.filter((r) => !r.pushed && !r.files_missing);
    holdBanner = true;
    btn.classList.add('busy');
    btn.textContent = 'Sending…';
    let sent = 0, problem = '';
    for (const r of todo) {
      try {
        const d = await api('/schedule/push', { run_id: r.run_id });
        S = d;
        if (d.message.startsWith('Pushed') || d.message.startsWith('rows file missing')) sent++;
        else { problem = d.message; break; }
      } catch (e) { problem = e.message; break; }
    }
    const b = $('#banner');
    if (problem) { holdBanner = false; renderAll(); fb($('#actFb'), `Sent ${sent} of ${todo.length}. ${problem}`, 'bad'); return; }
    b.hidden = false;
    b.classList.add('done');
    bannerIcon('check');
    $('#banT').textContent = `Sent ${sent} run${sent === 1 ? '' : 's'} to the dashboard`;
    $('#banS').textContent = 'The dashboard now has them.';
    btn.hidden = true;
    say(`Sent ${sent} runs to the dashboard`);
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { holdBanner = false; btn.hidden = false; renderAll(); }, 3500);
    renderRuns();
  }

  // ---- start, stop, switch --------------------------------------------------------------------------------------
  $('#startBtn').onclick = () => {
    const x = S.lists ? H.estimate(S.config, S.lists, pace()) : null;
    if (!x) { fb($('#actFb'), 'The PIN and keyword lists are not loaded yet.', 'bad'); return; }
    const t = H.startText(x, S.requests_today);
    $('#startConfT').replaceChildren(h('strong', {}, t.strong), t.rest);
    $('#startGo').disabled = !t.canStart;
    $('#startConf').hidden = false;
    $('#startGo').focus();
    say('Confirm start');
  };
  $('#startNo').onclick = () => { $('#startConf').hidden = true; $('#startBtn').focus(); };
  $('#startGo').onclick = async () => {
    $('#startGo').classList.add('busy');
    try {
      await api('/schedule/run', {});
      starting = true;
      startedAt = now();
      $('#startConf').hidden = true;
      fb($('#actFb'), 'Started.', 'ok');
      renderStatus();
      clearTimeout(pollTimer);
      pollTimer = setTimeout(() => load(false), 2000);
    } catch (e) {
      $('#startConf').hidden = true;
      fb($('#actFb'), e.message, 'bad');
    }
    $('#startGo').classList.remove('busy');
  };
  $('#stopBtn').onclick = () => {
    const r = S.running || {};
    $('#stopConfT').replaceChildren(h('strong', {}, 'Stop this sweep?'),
      ` ${r.pins_done || 0} of ${r.pins_total || 0} searches are done. Those results are still sent to the dashboard; the rest are skipped. It stops before its next search, which can take up to 2 minutes.`);
    $('#stopConf').hidden = false;
    $('#stopGo').focus();
  };
  $('#stopNo').onclick = () => { $('#stopConf').hidden = true; };
  $('#stopGo').onclick = async () => {
    try {
      S = await api('/schedule/stop', {});
      $('#stopConf').hidden = true;
      fb($('#actFb'), 'Stopping after the current search.', 'ok');
      renderAll();
    } catch (e) {
      $('#stopConf').hidden = true;
      fb($('#actFb'), e.message, 'bad');
      load(false);
    }
  };
  $('#resumeBtn').onclick = resume;
  $('#sw').onclick = async () => {
    if (S.running && S.running.run_id) { $('#stopBtn').click(); return; }
    const on = !S.config.enabled;
    try {
      S = await api('/schedule', { ...S.config, enabled: on });
      fb($('#actFb'), on ? 'Automatic sweep is on.' : 'Automatic sweep is off. Runs already finished stay in the list.', 'ok');
      renderAll();
    } catch (e) { fb($('#actFb'), `Not changed: ${e.message}`, 'bad'); }
  };

  // ---- runs -----------------------------------------------------------------------------------------------------
  function noteFor(r) {
    const planned = r.pins_planned === undefined ? null : r.pins_planned, skipped = planned === null ? 0 : Math.max(0, planned - r.pins);
    if (r.files_missing) return 'The saved result files for this run are no longer on this Mac, so they cannot be sent again. Run this search again to recover the data.';
    if (r.status === 'error') return `The run could not start or crashed: ${r.error}. Nothing was recorded.`;
    if (r.status === 'blocked') return `Blinkit turned down a request (${r.error}), so the run stopped and the sweep paused itself for 24 hours.`;
    if (!r.pushed) return 'Results are saved on this Mac but have not reached the dashboard. Retry sends them again; nothing is searched again.';
    if (r.status === 'capped') return `The daily limit was reached part-way${planned === null ? '' : `: ${skipped} PIN${skipped === 1 ? ' was' : 's were'} skipped`}. What was found is on the dashboard.`;
    if (r.status === 'stopped') return 'You stopped this run. Results up to that point were sent to the dashboard.';
    if (r.status === 'partial') return `${r.errors} search${r.errors === 1 ? '' : 'es'} failed${r.left_out.length ? ` and ${r.left_out.length} PIN${r.left_out.length === 1 ? ' was' : 's were'} left out (${r.left_out.join('; ')})` : ''}. What was found is on the dashboard.`;
    return 'Completed normally.';
  }
  function daySummary(g, live) {
    const bad = g.runs.filter((r) => !r.pushed || r.files_missing || r.status === 'error' || r.status === 'blocked').length;
    const early = g.runs.filter((r) => r.pushed && (r.status === 'capped' || r.status === 'stopped')).length;
    const req = g.runs.reduce((a, r) => a + r.blinkit_requests, 0) + (live ? live.requests_used : 0);
    const n = g.runs.length + (live ? 1 : 0);
    const parts = [live ? '1 running' : '', bad ? `${bad} not sent or failed` : '', early ? `${early} stopped early` : ''].filter(Boolean);
    return `${H.plural(n, 'run')} · ${H.plural(req, 'request')} · ${parts.length ? parts.join(', ') : 'all sent'}`;
  }
  function liveRow(run) {
    const t = now(), left = H.timeRemaining(run.pins_done, run.pins_total, pace(), t).text;
    return h('div', { class: 'run' }, h('div', { class: 'line' },
      h('div', { class: 'tm' }, H.istParts(run.started_at || run.since).hm),
      h('div', { class: 'what' }, 'Running now', h('small', {}, `${run.pins_done} of ${run.pins_total} searches · ${left}`)),
      h('div', {}, h('span', { class: 'badge b-info' }, ic('run'), 'Running')), h('div'), h('div')));
  }
  function runRow(r) {
    const b = H.badgeFor(r), t = H.istParts(r.start), noteEl = h('div', { class: 'runfb fb', role: 'status', style: 'grid-column:2/-1;min-height:0' });
    const saved_ = rowNote.get(r.run_id);
    if (saved_) fb(noteEl, saved_.msg, saved_.kind);
    const setNote = (msg, kind) => { rowNote.set(r.run_id, { msg, kind }); fb(noteEl, msg, kind); };
    const acts = h('div', { class: 'acts' });
    if (!r.pushed && !r.files_missing) {
      const retry = h('button', { class: 'btn sm primary' }, ic('retry'), 'Retry');
      retry.onclick = async () => {
        retry.classList.add('busy');
        retry.replaceChildren(ic('retry'), 'Sending…');
        try {
          const d = await api('/schedule/push', { run_id: r.run_id });
          S = d;
          rowNote.set(r.run_id, { msg: d.message, kind: d.message.startsWith('Pushed') ? 'ok' : 'bad' });
          renderAll();
        } catch (e) {
          retry.classList.remove('busy');
          retry.replaceChildren(ic('retry'), 'Retry');
          setNote(e.message, 'bad');
        }
      };
      acts.append(retry);
    }
    if (!r.files_missing && r.rows > 0) {
      const dl = h('button', { class: 'btn sm' }, ic('down'), 'Download');
      dl.onclick = () => {
        const a = h('a', { href: `/sweeps/${encodeURIComponent(r.run_id)}.csv`, download: '' });
        document.body.append(a);
        a.click();
        a.remove();
        setNote(`Download started: ${r.rows} rows.`, 'ok');
      };
      acts.append(dl);
    }
    const open = openRuns.has(r.run_id);
    const xp = h('button', { class: 'xp', 'aria-expanded': String(open), 'aria-label': `Details for ${t.hm} run` }, ic('chev'));
    const planned = r.pins_planned === undefined ? null : r.pins_planned;
    const dl_ = (k, v) => h('div', {}, h('dt', {}, k), h('dd', {}, String(v)));
    const detail = h('div', { class: 'detail', hidden: !open },
      h('dl', {}, dl_('PINs searched', planned === null ? r.pins : `${r.pins} of ${planned}`),
        dl_('PINs skipped', planned === null ? 'not recorded' : Math.max(0, planned - r.pins)),
        dl_('Blinkit requests used', r.blinkit_requests), dl_('Products recorded', r.rows),
        dl_('Duplicates dropped', r.duplicates_dropped || 0), dl_('Address lookups', r.nominatim_requests)),
      h('p', { class: 'note' }, noteFor(r)), h('p', { class: 'rid' }, `Run ID ${r.run_id}`));
    xp.onclick = () => {
      const x = xp.getAttribute('aria-expanded') !== 'true';
      xp.setAttribute('aria-expanded', String(x));
      detail.hidden = !x;
      if (x) openRuns.add(r.run_id); else openRuns.delete(r.run_id);
    };
    return h('div', { class: 'run' }, h('div', { class: 'line' },
      h('div', { class: 'tm' }, t.hm),
      h('div', { class: 'what' }, r.keywords.join(', ') || 'No keyword', h('small', {}, `${planned === null ? r.pins : `${r.pins} of ${planned}`} PINs · ${r.rows} products`)),
      h('div', {}, h('span', { class: `badge b-${b.tone}` }, ic(b.icon), b.text)), acts, xp, noteEl), detail);
  }
  function renderRuns() {
    const t = now(), live = S.running && S.running.run_id ? S.running : null, groups = H.groupRunsByDay(S.runs, t);
    const today = H.istParts(t).day;
    if (!dayInit) { dayOpen.add(today); dayInit = true; }
    if (live && !groups.some((g) => g.day === today)) groups.unshift({ day: today, label: 'Today', runs: [] });
    const box = $('#runs');
    if (!groups.length) { box.replaceChildren(h('p', { style: 'padding:16px 20px;color:var(--muted)' }, 'No runs yet.')); return; }
    box.replaceChildren(...groups.map((g) => {
      const isToday = g.day === today, d = h('details', { class: 'dayg', open: dayOpen.has(g.day) },
        h('summary', { class: 'day' }, ic('chev'), h('strong', {}, g.label), h('span', {}, daySummary(g, isToday ? live : null))),
        isToday && live ? liveRow(live) : null, g.runs.map(runRow));
      d.addEventListener('toggle', () => { if (d.open) dayOpen.add(g.day); else dayOpen.delete(g.day); });
      return d;
    }));
  }

  // ---- settings -------------------------------------------------------------------------------------------------
  const FIELDS = [['keywords_per_run', 's-kw'], ['top_n', 's-top'], ['max_delay_min', 's-spread'], ['daily_request_cap', 's-cap']];
  function syncInputs() { for (const [k, id] of FIELDS) $(`#${id}`).value = draft[k]; }
  for (const [k, id] of FIELDS) $(`#${id}`).addEventListener('input', (e) => { draft[k] = Number(e.target.value) || 0; dirty(); });
  function renderTimes() {
    const box = $('#times');
    const chips = [...draft.run_times].sort().map((tm) => {
      const input = h('input', { type: 'time', class: 'ct', value: tm, 'aria-label': `Edit run time ${tm}` });
      input.dataset.o = tm;
      const x = h('button', { 'aria-label': `Remove run time ${tm}` }, ic('x'));
      x.onclick = () => { draft.run_times = draft.run_times.filter((v) => v !== tm); renderTimes(); dirty(); };
      input.onchange = () => {
        if (input.value && !draft.run_times.includes(input.value)) draft.run_times = draft.run_times.map((v) => (v === input.dataset.o ? input.value : v));
        renderTimes();
        dirty();
      };
      return h('span', { class: 'chip', role: 'listitem' }, input, x);
    });
    box.replaceChildren(...(chips.length ? chips : [h('span', { style: 'color:var(--bad)' }, 'No run times. The automatic sweep will never start.')]));
  }
  $('#addTime').onclick = () => {
    const v = $('#newTime').value;
    if (v && !draft.run_times.includes(v)) { draft.run_times.push(v); renderTimes(); dirty(); }
  };
  function renderPlan() {
    const box = $('#plan');
    if (!S.lists) { box.className = 'plan warn'; box.replaceChildren(ic('alert'), h('div', {}, h('p', {}, S.lists_error || 'The PIN and keyword lists are not loaded, so there is no estimate.'))); return; }
    const x = H.estimate({ ...S.config, ...draft }, S.lists, pace());
    const times = [...draft.run_times].sort(), t = H.istParts(now()).hm;
    const p = H.planText(x, { ...S.config, ...draft }, times.find((v) => v > t) || times[0] || '');
    box.className = `plan ${p.tone}`;
    box.replaceChildren(ic(p.tone ? 'alert' : 'info'), h('div', {}, p.lines.map((l) =>
      h('p', {}, h('strong', {}, `${l.label}: `), l.text, l.warn ? [' ', h('strong', {}, l.warn)] : null))));
  }
  function renderPickers() {
    if (!S.lists) { $('#kwSum').textContent = 'Keywords: not loaded'; $('#pinSum').textContent = 'PINs: not loaded'; return; }
    picker('kw', S.lists.keywords.map((k) => ({ id: k.keyword, label: k.keyword, g: k.category || 'Other' })), 'exclude_keywords', 'Keywords', '#kwBody', '#kwSum');
    picker('pin', S.lists.pins.map((p) => ({ id: p.pin, label: p.pin, sub: `${p.area}, ${p.city}`, g: p.region || 'Other' })), 'exclude_pins', 'PINs', '#pinBody', '#pinSum');
  }
  function picker(kind, items, key, noun, bodySel, sumSel) {
    const body = $(bodySel), q = h('input', { type: 'search', id: `${kind}Q`, placeholder: `Search ${noun.toLowerCase()}` }), list = h('div');
    const note = h('span', { class: 'fb', id: `${kind}Fb` });
    const all = h('button', { class: 'btn sm', type: 'button' }, 'Select all shown'), none = h('button', { class: 'btn sm', type: 'button' }, 'Select none shown');
    body.replaceChildren(h('div', { class: 'picktools' }, h('label', { class: 'sr', for: `${kind}Q` }, `Search ${noun}`), q, all, none, note), list);
    const shown = () => { const s = q.value.trim().toLowerCase(); return items.filter((i) => `${i.label} ${i.sub || ''} ${i.g}`.toLowerCase().includes(s)); };
    const isOn = (i) => !draft[key].includes(i.id);
    const set = (ids, on) => {
      const s = new Set(draft[key]);
      for (const id of ids) { if (on) s.delete(id); else s.add(id); }
      draft[key] = [...s];
      draw();
      dirty();
    };
    function draw() {
      const v = shown(), groups = [...new Set(v.map((i) => i.g))];
      list.replaceChildren(...(groups.length ? groups.map((g, gi) => {
        const every = items.filter((i) => i.g === g), on = every.filter(isOn).length;
        const gc = h('input', { type: 'checkbox', checked: on === every.length, indeterminate: on > 0 && on < every.length });
        gc.onchange = () => set(v.filter((i) => i.g === g).map((i) => i.id), gc.checked);
        return h('div', { class: 'grp', role: 'group', 'aria-labelledby': `${kind}g${gi}` },
          h('div', { class: 'grp-h' }, h('label', {}, gc, h('span', { id: `${kind}g${gi}` }, g)), h('span', { class: 'c' }, `${on} of ${every.length} on`)),
          h('div', { class: 'grp-items' }, v.filter((i) => i.g === g).map((i) => {
            const c = h('input', { type: 'checkbox', checked: isOn(i) });
            c.onchange = () => set([i.id], c.checked);
            return h('label', {}, c, i.label, i.sub ? [' ', h('small', {}, i.sub)] : null);
          })));
      }) : [h('p', { style: 'color:var(--muted);padding:12px 0' }, 'Nothing matches that search.')]));
      $(sumSel).textContent = `${noun}: ${items.length - draft[key].length} of ${items.length} on`;
    }
    all.onclick = () => { const v = shown(); set(v.map((i) => i.id), true); fb(note, `${v.length} switched on.`, 'ok'); };
    none.onclick = () => { const v = shown(); set(v.map((i) => i.id), false); fb(note, `${v.length} switched off.`, 'ok'); };
    q.oninput = draw;
    draw();
  }
  function dirty() {
    renderPlan();
    const changes = H.diffSettings(saved(), draft), bar = $('#savebar');
    clearTimeout(saveTimer);
    $('#save').disabled = false;
    if (!changes.length) { bar.hidden = true; return; }
    bar.hidden = false;
    $('#save').hidden = $('#discard').hidden = false;
    $('#sbT').textContent = `${changes.length} unsaved change${changes.length > 1 ? 's' : ''}`;
    $('#sbS').textContent = `${changes.join(' · ')}. Saving re-plans today's remaining runs if the times or the delay changed.`;
  }
  $('#discard').onclick = () => { draft = saved(); syncInputs(); renderTimes(); renderPickers(); dirty(); say('Changes discarded'); };
  $('#save').onclick = async () => {
    const changes = H.diffSettings(saved(), draft), replan = changes.some((c) => c.startsWith('Run times') || c.startsWith('Random start delay'));
    $('#save').disabled = true;
    try {
      S = await api('/schedule', { ...draft, enabled: S.config.enabled });
      draft = saved();
      const bar = $('#savebar');
      bar.hidden = false;
      $('#save').hidden = $('#discard').hidden = true;
      $('#sbT').replaceChildren(ic('check'), ' Saved');
      $('#sbS').textContent = `${changes.join(' · ')}${replan ? '. Today\'s remaining runs re-planned.' : ''}`;
      say(`Saved. ${changes.join('. ')}${replan ? ". Today's remaining runs re-planned." : ''}`);
      renderAll();
      saveTimer = setTimeout(() => { bar.hidden = true; $('#save').hidden = $('#discard').hidden = false; }, 5000);
    } catch (e) {
      $('#save').disabled = false;
      $('#sbT').textContent = 'Not saved';
      $('#sbS').textContent = e.message;
      say(`Not saved: ${e.message}`);
    }
  };

  // ---- quick check ----------------------------------------------------------------------------------------------
  const quick = { id: null, timer: null, rows: [], asc: true };
  function fillQuickLists() {
    if (!S.lists) return;
    $('#kwList').replaceChildren(...S.lists.keywords.map((k) => h('option', { value: k.keyword }, k.category || '')));
    const regions = [...new Set(S.lists.pins.map((p) => p.region || 'Other'))];
    $('#qPin').replaceChildren(...regions.map((r) => h('optgroup', { label: r },
      S.lists.pins.filter((p) => (p.region || 'Other') === r).map((p) => h('option', { value: p.pin }, `${p.pin} – ${p.area}, ${p.city}`)))),
    h('option', { value: 'other' }, 'Other PIN (type it)…'));
    $('#qPinHelp').textContent = 'From your PIN list. Choose "Other PIN" to type one.';
  }
  $('#qPin').onchange = () => { $('#qOther').hidden = $('#qPin').value !== 'other'; };
  function quickBusy(on) {
    $('#qGo').classList.toggle('busy', on);
    $('#qGo').disabled = on;
    $('#qCancel').hidden = !on;
  }
  $('#qGo').onclick = async () => {
    const kw = $('#qKw').value.trim(), pv = $('#qPin').value, pin = pv === 'other' ? $('#qPinFree').value.trim() : pv, f = $('#qFb');
    $('#qFreeErr').textContent = '';
    if (!kw) { fb(f, 'Enter a search term first.', 'bad'); $('#qKw').focus(); return; }
    if (!/^\d{6}$/.test(pin)) { $('#qFreeErr').textContent = 'A PIN is 6 digits.'; fb(f, 'Check the PIN.', 'bad'); $('#qPinFree').focus(); return; }
    const lat = $('#qLat').value.trim(), lon = $('#qLon').value.trim();
    if (!!lat !== !!lon) { fb(f, 'Fill in both latitude and longitude, or leave both empty.', 'bad'); return; }
    const pages = Number($('#qPages').value);
    if (!Number.isInteger(pages) || pages < 1 || pages > 5) { fb(f, 'Results pages must be a whole number from 1 to 5.', 'bad'); $('#qPages').focus(); return; }
    const known = S.lists && S.lists.pins.find((p) => p.pin === pin);
    const body = { query: kw, max_pages: pages, pin_code: pin, city: known ? known.city : '', region: known ? known.region : '', area: known ? known.area : '' };
    if (lat) { body.lat = lat; body.lon = lon; }
    quickBusy(true);
    fb(f, 'Starting…');
    try {
      const job = await api('/quick', body);
      quick.where = known ? `${known.area}, ${known.city}` : `PIN ${pin}`;
      quick.pin = pin;
      quick.loc = lat ? `manual ${lat}, ${lon}` : 'centre of PIN';
      quickAttach(job);
    } catch (e) { quickBusy(false); fb(f, e.message, 'bad'); }
  };
  function quickAttach(job) {
    quick.id = job.id;
    quick.query = job.query;
    quickBusy(true);
    clearTimeout(quick.timer);
    quickPoll();
  }
  async function quickPoll() {
    const f = $('#qFb');
    try {
      const j = await api(`/quick/${quick.id}`);
      if (j.state === 'running') {
        fb(f, `Checking Blinkit… ${Math.round(j.elapsed)} s. You can use the rest of the page meanwhile.`, '', true);
        quick.timer = setTimeout(quickPoll, QUICK_POLL_MS);
        return;
      }
      quickBusy(false);
      quick.id = null;
      if (j.state === 'cancelled') { fb(f, 'Cancelled.', ''); return; }
      showQuick(j);
    } catch (e) {
      quickBusy(false);
      quick.id = null;
      fb(f, e.message, 'bad');
    }
  }
  $('#qCancel').onclick = async () => {
    if (!quick.id) return;
    $('#qCancel').disabled = true;
    try { await api(`/quick/${quick.id}/cancel`, {}); } catch (e) { fb($('#qFb'), e.message, 'bad'); }
    $('#qCancel').disabled = false;
    clearTimeout(quick.timer);
    quickPoll();
  };
  const price = (r) => Number(r['Selling price (Rs)']);
  function showQuick(j) {
    const res = j.result, rows = res.rows, f = $('#qFb'), ok = j.state === 'done' && rows.length > 0;
    quick.rows = rows;
    quick.asc = true;
    $('#qRes').hidden = false;
    $('#qResT').textContent = ok ? `${rows.length} products found for "${j.query}" at ${quick.where || 'that PIN'}`
      : j.state === 'done' ? `No products came back for "${j.query}"` : 'The quick check failed';
    const ps = rows.map(price).filter((n) => !Number.isNaN(n));
    $('#qResS').textContent = ok && ps.length ? `Prices from ₹${Math.min(...ps)} to ₹${Math.max(...ps)}. Shown here only; nothing was sent to the dashboard.`
      : 'Nothing was sent to the dashboard. The technical details below show what the script printed.';
    $('#qTech').textContent = `location: ${quick.pin || ''} (${quick.loc || ''})\nelapsed: ${res.elapsed} s\nexit code: ${res.returncode === null ? 'unknown' : res.returncode}\ncommand: ${res.command}\n\n${res.output || '(no output)'}`;
    drawQuick();
    fb(f, ok ? 'Done.' : 'No results.', ok ? 'ok' : 'bad');
    $('#qRes').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  function drawQuick() {
    $('#qRows').replaceChildren(...quick.rows.map((r) => h('tr', {}, h('td', {}, r.Slot), h('td', {}, r.Product), h('td', {}, r.Brand),
      h('td', { class: 'n' }, Number.isNaN(price(r)) ? '' : `₹${price(r)}`))));
  }
  $('#sortPrice').onclick = () => {
    quick.rows.sort((a, b) => (quick.asc ? price(a) - price(b) : price(b) - price(a)));
    $('#thPrice').setAttribute('aria-sort', quick.asc ? 'ascending' : 'descending');
    quick.asc = !quick.asc;
    drawQuick();
    say('Sorted by price');
  };

  // ---- tabs -----------------------------------------------------------------------------------------------------
  function tab(w) {
    const s = w === 'sweep';
    $('#tab-sweep').setAttribute('aria-selected', String(s));
    $('#tab-qc').setAttribute('aria-selected', String(!s));
    $('#tab-sweep').tabIndex = s ? 0 : -1;
    $('#tab-qc').tabIndex = s ? -1 : 0;
    $('#pg-sweep').hidden = !s;
    $('#pg-qc').hidden = s;
    $('#savebar').style.visibility = s ? 'visible' : 'hidden';
  }
  $('#tab-sweep').onclick = () => tab('sweep');
  $('#tab-qc').onclick = () => tab('qc');
  $('nav[role=tablist]').onkeydown = (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const s = $('#tab-sweep').getAttribute('aria-selected') === 'true';
    tab(s ? 'qc' : 'sweep');
    $(s ? '#tab-qc' : '#tab-sweep').focus();
  };

  load(true);
})();
```

Run: `node --check blinkit_portal/static/app.js && node --check blinkit_portal/static/helpers.js && echo syntax-ok` Expected: `syntax-ok`.

- [ ] **Step 7: Serve the page from `portal.py`**

Run from the repo root (edits `blinkit_portal/portal.py` in place; it deletes the inline `PAGE` string and adds the safe static route):

```bash
.venv/bin/python - blinkit_portal/portal.py <<'PYEOF'
import re, sys
p = sys.argv[1]
s = open(p, encoding="utf-8").read()

def rep(old, new):
    global s
    assert s.count(old) == 1, (old[:60], s.count(old))
    s = s.replace(old, new)

# the old inline page goes
a, b = s.index('PAGE = """<!DOCTYPE html>'), s.index('def output_files(query, started):')
s = s[:a] + s[b:]
rep('''SWEEP_FILE_RE = re.compile(r"^(\\d{4}-\\d{2}-\\d{2}_\\d{6}|all)\\.(csv|json)$")
''', '''SWEEP_FILE_RE = re.compile(r"^(\\d{4}-\\d{2}-\\d{2}_\\d{6}|all)\\.(csv|json)$")
STATIC_DIR = (Path(__file__).resolve().parent / "static").resolve()
STATIC_RE = re.compile(r"^[A-Za-z0-9_\\-][A-Za-z0-9_.\\-]*\\.(html|js|css)$")  # one plain file name, no folders
STATIC_TYPES = {"html": "text/html", "js": "text/javascript", "css": "text/css"}
''')
rep('''        if self.path == "/":
            return self.send(200, PAGE, "text/html")
''', '''        if self.path.split("?", 1)[0] == "/":
            return self.send_static("index.html")
        if self.path.startswith("/static/"):
            return self.send_static(unquote(self.path[len("/static/"):].split("?", 1)[0]))
''')
rep('''    def send_sweep(self, name):''', '''    def send_static(self, name):
        if STATIC_RE.fullmatch(name):  # checked before any path is built: no folders, no dots first, no odd bytes
            path = (STATIC_DIR / name).resolve()
            if path.parent == STATIC_DIR and path.is_file():
                return self.send(200, path.read_bytes(), STATIC_TYPES[path.suffix[1:]], {"Cache-Control": "no-store"})
        self.send(404, json.dumps({"error": "Not found"}))

    def send_sweep(self, name):''')
open(p, "w", encoding="utf-8").write(s)
PYEOF
```

Run: `.venv/bin/python blinkit_portal/portal.py --selftest 2>&1 | tail -3`
Expected: `ok _t_quick_restart`, `ok _t_static`, `selftest passed`.
Run: `grep -c "PAGE" blinkit_portal/portal.py` Expected: `0`. Run: `wc -l blinkit_portal/portal.py` Expected: roughly 830 lines (the old inline page was about 240).

- [ ] **Step 8: Smoke test on a second port (GET requests only; do not touch 8787. Its start-up clears a stale stop file and settles any recorded quick job, as the real portal's restart will.)**

```bash
PORT=8791 .venv/bin/python blinkit_portal/portal.py > /tmp/portal-8791.log 2>&1 &
echo $! > /tmp/portal-8791.pid; sleep 1
curl -s -o /dev/null -w '/ %{http_code} %{content_type}\n' http://127.0.0.1:8791/
curl -s -o /dev/null -w '/static/app.js %{http_code} %{content_type}\n' http://127.0.0.1:8791/static/app.js
curl -s -o /dev/null -w 'traversal %{http_code}\n' --path-as-is 'http://127.0.0.1:8791/static/../portal.py'
curl -s http://127.0.0.1:8791/schedule | .venv/bin/python -c "import json,sys; d=json.load(sys.stdin); print(sorted(k for k in d if k in ('running','pace_min_per_request','estimate','quick')), d['pace_min_per_request'])"
kill $(cat /tmp/portal-8791.pid); rm /tmp/portal-8791.pid
```
Expected: `/ 200 text/html; charset=utf-8`, `/static/app.js 200 text/javascript; charset=utf-8`, `traversal 404`, then `['estimate', 'pace_min_per_request', 'quick', 'running'] <a number>`. (Real pace appears once 3 qualifying runs exist; until then `1.25`.)

- [ ] **Step 9: Commit**

```bash
git add blinkit_portal/portal.py blinkit_portal/static blinkit_portal/test/helpers.test.js
git commit -m "Portal page rebuilt from the approved prototype

Status strip with progress and Stop, runs grouped by India day, settings with a
live estimate, and a background quick check. Pure helpers are tested with node;
the page builds DOM nodes and never sets innerHTML from server data.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Verification and handover

**Files:** none tracked (a defect found here is fixed in the file it belongs to, with its own commit).

**Interfaces:**
- Consumes: everything above; the Supabase connector (`apply_migration`, `execute_sql`); the Chrome tools (load them with ToolSearch first: `select:mcp__claude-in-chrome__tabs_context_mcp,mcp__claude-in-chrome__navigate,mcp__claude-in-chrome__computer,mcp__claude-in-chrome__read_page,mcp__claude-in-chrome__tabs_create_mcp,mcp__claude-in-chrome__read_console_messages,mcp__claude-in-chrome__read_network_requests,mcp__claude-in-chrome__form_input,mcp__claude-in-chrome__find`).
- Produces: the owner's portal on port 8787 running the new code; a browser-checked page; a handed-over checklist for one real run.

**Steps 1 to 5 an agent can do alone. Step 6 starts a real sweep against Blinkit and needs the owner present and watching. An agent must not run it alone, and must not start any sweep on its own.**

- [ ] **Step 1: Everything green before touching the owner's portal**

Run: `.venv/bin/python scrape/scheduled_sweep.py --selftest 2>&1 | tail -1` Expected: `selftest passed`.
Run: `.venv/bin/python blinkit_portal/portal.py --selftest 2>&1 | tail -1` Expected: `selftest passed`.
Run: `node --test blinkit_portal/test/*.test.js dashboard/test/*.test.js 2>&1 | grep -E "^ℹ (pass|fail)"` Expected: `ℹ fail 0`.
Run: `git status --porcelain` Expected: only `?? scripts/api-probe/` (the pre-existing untracked folder) or nothing.

- [ ] **Step 2: Restart the owner's portal on 8787 the way part 1 did**

Part 1 (`docs/superpowers/plans/2026-12-18-supabase-data.md`, Task 6 Step 11 item 5) restarted it by killing the listener and starting the same command again in the same environment, detached, logging to `scrape/sweeps/portal.log`. Never print the environment.

1. `P=$(lsof -tiTCP:8787 -sTCP:LISTEN); echo "pid=$P"; ps -o command= -p $P` (command line only). Expected command: `.../Python blinkit_portal/portal.py` run from `/Users/shubhamkr/blowup`.
2. `curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8787/schedule`. `200` means no password. `401` means `PORTAL_PASSWORD` is set in the old process's environment, which you must not read: ask the owner to restart it themselves with their password, or to give you the password to use in `-u x:<password>`; do not guess.
3. Do not restart while a sweep or quick check is running: `curl -s http://127.0.0.1:8787/schedule | .venv/bin/python -c "import json,sys; d=json.load(sys.stdin); print('running:', d['running'])"` must print `running: None`. (A run in progress belongs to its own process and survives a portal restart, but wait anyway.)
4. `kill $P`, then from `/Users/shubhamkr/blowup` in the same environment: `nohup .venv/bin/python blinkit_portal/portal.py >> scrape/sweeps/portal.log 2>&1 &` then `disown`.
5. Check: `curl -s http://127.0.0.1:8787/schedule | .venv/bin/python -c "import json,sys; d=json.load(sys.stdin); print(sorted(k for k in d if k in ('running','pace_min_per_request','estimate','quick')))"` Expected: `['estimate', 'pace_min_per_request', 'quick', 'running']`. And `curl -s http://127.0.0.1:8787/ | grep -c "<title>Blinkit sweep</title>"` Expected: `1`. `tail -3 scrape/sweeps/portal.log` shows the start line `Portal: http://127.0.0.1:8787/`.

- [ ] **Step 3: Browser pass with the sweep off and nothing started**

First read the state: `curl -s http://127.0.0.1:8787/schedule | .venv/bin/python -c "import json,sys; d=json.load(sys.stdin); print(d['config']['enabled'], d['requests_today'])"`. If `enabled` is `True`, the launchd job may start a run while you look: ask the owner (AskUserQuestion) whether the sweep may be switched off for the pass and back on at the end; if they say no, do the pass with it on and skip item 2's "Off" state. Never press **Start sweep now**, **Run quick check**, **Retry**, **Send now** or **Resume sweep** in this step, and never save.

Open `http://127.0.0.1:8787/` at about 1280 px wide and check each item (screenshot at the end of each):
1. Status strip: the state in words with an icon (`Off`, or `On – next run HH:MM IST`), the on/off switch, the meter ("N of 100 used today", with the lighter part for one more run), a **Start sweep now** button; no banner unless a run really is unsent (if one is, the banner offers **Send now**: leave it).
2. Click **Start sweep now**: the inline confirmation shows requests, minutes and requests left today and matches the Settings estimate; press **Cancel** in it (nothing is sent). While the sweep is off, **Start sweep now** is still enabled (the reason text appears only for capped, running or paused).
3. Runs: grouped by India day, today open and older days collapsed, each with a summary line; each run row has a badge with an icon and words; expand one row's details (PINs searched, PINs skipped, Blinkit requests, Products, Duplicates dropped, Address lookups, Run ID); Download is present on rows with rows and Retry only on unsent ones (do not press them).
4. Settings: the number inputs, the run-time chips, the live estimate with three lines (**Each run**, **Per day**, **Rotation**). Drive it without saving: set **Search terms per run** to `10` (expect `~200 requests`, the over-the-limit warning, and the overlap warning), put it back to `1`; add a run time `21:00` with **Add run time** (the Per day line shows 5 runs), remove it; set **Stop for the day after** to `20` (expect the over-the-limit warning), set it back. The Save bar appears only while something differs, lists what Save would change, and **Discard** restores the saved values and hides the bar. Open **Keywords** and **PINs**: counts, group toggles with an indeterminate state, search, Select all/none shown.
5. Quick check tab: renders (search term box with the keyword list, **Results pages (1-5)** field showing 1, PIN menu with regions, **Advanced** with latitude and longitude, the "Not sent to the dashboard" label, **Run quick check** with no **Cancel check** button showing). Keyboard: Tab reaches every control with a visible focus ring; Left/Right arrow switches tabs.
6. `read_console_messages`: no errors or warnings from the page. `read_network_requests`: every request answered 200 (`/`, `/static/helpers.js`, `/static/app.js`, `/schedule`), no failed requests, and only `GET /schedule` repeats (every 30 s while idle).
7. Design detector against the running page: `'/Users/shubhamkr/.claude/skills/impeccable/scripts/impeccable' detect http://127.0.0.1:8787/; echo "exit $?"` Expected: no findings, `exit 0`. If URL scanning cannot run here, the Task 4 file scan stands as the gate; say so.

Fix any defect in the file it belongs to, rerun `node --test blinkit_portal/test/*.test.js` and both selftests, commit (`Fix <what> on the portal page`, with the trailer), restart the portal (Step 2) and repeat the item. If the owner switched the sweep off for this pass, switch it back on only when they say so.

- [ ] **Step 4: Apply migration `0007` to the live project (ask the owner first)**

The real run's Stop ends in status `stopped`, which the live `runs` check constraint refuses until this is applied. It is a small, reversible change (drop and re-add one check constraint), but it is a change to the owner's live database: ask the owner (AskUserQuestion) and wait for yes.

1. Connector `apply_migration` with `name` = `0007_run_status_stopped` and `query` = the full text of `supabase/migrations/0007_run_status_stopped.sql`.
2. `execute_sql`: `select pg_get_constraintdef(oid) from pg_constraint where conname = 'runs_status_check' and conrelid = 'public.runs'::regclass;` Expected: a definition that lists `'stopped'` along with `'done'`, `'capped'`, `'blocked'`, `'partial'`, `'error'`.
3. `execute_sql`: `select count(*) from public.runs;` Expected: unchanged from before (no row touched).

- [ ] **Step 5: Hand the owner the checklist for the real run**

Tell the owner the portal is restarted on the new code, what was checked, and that one real run is left, which only they can approve. Give them Step 6 as written. Stop here until the owner says they are ready and watching.

- [ ] **Step 6: ONE short real end-to-end run, done with the owner watching (the owner must be present; not run by an agent alone)**

The run is kept SHORT on purpose: the owner narrows it to about 2 Blinkit requests, Stop is pressed after the first search, and the owner restores their settings afterwards. Cost: 1 to 2 real Blinkit requests.

Before: `curl -s http://127.0.0.1:8787/schedule | .venv/bin/python -c "import json,sys; d=json.load(sys.stdin); print(d['requests_today'], d['config']['daily_request_cap'], d['config']['keywords_per_run'], d['running'], d['tripped'], d['pause_until'])"` Expected: requests today comfortably under the cap, `running` `None`, no tripped breaker or pause. Write down `requests_today` as R0 and the owner's current settings: `curl -s http://127.0.0.1:8787/schedule | .venv/bin/python -c "import json,sys; c=json.load(sys.stdin)['config']; print(c['enabled'], c['keywords_per_run'], len(c['exclude_pins']), c['exclude_pins'])"` (keep this output: it is what step 7 restores). Migration `0007` must be applied (Step 4).

1. **Narrow the run (owner, on the page).** Settings: set **Search terms per run** to 1. Open **PINs** and switch on exactly 2 PINs (**Select none shown**, then tick 2). The estimate now reads `~2 requests (1 term × 2 PINs)`. If the sweep is on, note that the narrowed settings also apply to any scheduled run until restored: ask the owner to switch the sweep off first (Step 3 rules). Press **Save changes**. Expected: "Saved." and the estimate unchanged.
2. **Start.** Owner clicks **Start sweep now**. The confirmation shows about 2 requests and the minutes; owner clicks **Start sweep**. Expected within 30 s: `Running – 0 of 2 searches done` (or "getting ready" while PINs are looked up), the progress bar and "About X min left · finishes around HH:MM IST", **Stop sweep** in place of **Start sweep now**, and a "Running now" row for today.
3. **Progress.** Wait for the first search to finish (`1 of 2 searches done`, within a poll of 5 s). Check on the Mac: `curl -s http://127.0.0.1:8787/schedule | .venv/bin/python -c "import json,sys; print(json.load(sys.stdin)['running'])"` shows the same `pins_done`, `pins_total` 2, `requests_used`, `run_id`, `stop_requested: False`; the meter shows R0 + 1.
4. **Stop.** Right after the first search, owner clicks **Stop sweep**, then **Stop sweep** in the confirmation. Expected at once: "Stopping after the current search."; the strip reads `Stopping – finishing the current search`; `ls scrape/sweeps/stop.json` shows the file and `cat scrape/sweeps/stop.json` names the same `run_id` as the lock.
5. **It ends.** Within about 2 minutes (the sweep is in the gap before its second search) the run ends. Expected: a message "Stopped by you. Results were sent to the dashboard.", the run row shows **Stopped by you** with 1 PIN and about 10 products, `ls scrape/sweeps/stop.json` says no such file, and `requests_today` is R0 + 1 (the details say "Blinkit requests used 1").
6. **It reached the dashboard.** `execute_sql`: `select run_id, status, rows, blinkit_requests from public.runs order by started_at desc limit 1;` Expected: `status` `stopped`, `rows` equal to the page's products count, `blinkit_requests` 1. `select count(*) from public.results where run_id = '<that run_id>';` Expected: the same number. The owner opens the dashboard and sees the run's data in "Data as of".
7. **Restore (owner).** Put back the PIN selection and **Search terms per run** noted before step 1 (open **PINs**, use **Select all shown** or re-tick the previous set), press **Save changes**, and confirm the estimate matches the earlier one. Re-check with the same `curl` as in the "Before" note: `keywords_per_run` and `exclude_pins` equal what you wrote down. Switch the sweep back on only on the owner's word.
8. **Quick check (optional, owner's choice, 1 real request at Results pages 1).** Quick check tab: pick a keyword and PIN, leave **Results pages** at 1, **Run quick check**, see "Checking Blinkit… N s" and the results summary with technical details collapsed; run a second one and press **Cancel check** to see "Cancelled."; confirm `ps -o pid,command | grep blinkit_httpx | grep -v grep` shows nothing left.
9. **If Stop does not take effect within 5 minutes:** do not press anything else; read `tail -20 scrape/sweeps/sweep.log`; stop the sweep from the shell with `kill <pid>` (the `pid` in the lock JSON; SIGTERM; the lock frees itself, the run is not recorded and its requests stay counted), restore the settings (step 7), and report what happened. Do not restart or retry on your own.

No file to commit.

---

## Self-Review

Spec sections mapped to tasks:

| Spec section | Where it is built and checked |
|---|---|
| 1 What and why | Task 4 (status first, runs, settings; the one-off search moves to its own tab), Task 5 Step 3 (every section renders) |
| 2 Decisions: look and layout | Task 4 Step 5 (the prototype's markup and CSS, built by script, preview bar removed); Task 5 Step 3 item 7 (design detector) |
| 2 Decisions: phone | Global Constraints (Mac only); no phone CSS added |
| 2 Decisions: status strip | Task 4 (`sweepState` with its tests, `renderStatus`, `showBanner`, meter), Task 5 Step 3 item 1 |
| 2 Decisions: runs grouped by India day, badges, details | Task 4 (`groupRunsByDay`, `badgeFor`, `runRow` with details; tests `groupRunsByDay`, `badgeFor`) |
| 2 Decisions: active run, time left | Task 1 (progress in `run.lock`), Task 2 (`running` in `/schedule`), Task 4 (`timeRemaining` and its test, `renderStatus` polling every 5 s), Task 5 Step 6 items 2 to 3 |
| 2 Decisions: settings estimate live, three lines, searches per keyword, limit and overlap warnings, how many fit | Task 2 (`estimate`), Task 4 (`estimate`, `planText`; shared cases), Task 5 Step 3 item 4 |
| 2 Decisions: delay label "Start each run up to N minutes late" | Task 4 (in the prototype markup that Step 5 copies; `planText` repeats it) |
| 3 Architecture: page in `static/index.html`, served at `/` | Task 4 Steps 5 to 7 (safe static route, `_t_static` including traversal cases) |
| 3 Architecture: reads `GET /schedule`, writes the existing POSTs plus `/schedule/stop` and `/quick`; `POST /run` unchanged; shapes only added | Tasks 2, 3 (additive fields; `_t_run_unchanged`), Task 4 (`app.js` calls) |
| 3 Architecture: safety model unchanged | Global Constraints; Task 1 leaves `reserve_request`, `settle`, `push` as they are |
| 4.1 Progress | Task 1 (`RunLock`, `run`, `_t_progress_and_stop`), Task 2 (`running` in the payload, `_t_schedule_progress_stop`) |
| 4.2 Pace | Task 2 (`pace_min_per_request`, `_t_pace`: median, 20 newest, fewer than 3 gives 1.25, under 5 requests and non-done ignored) |
| 4.3 Stop (bound to one run, 409, cleared at start, end and portal start; `stopped` recorded and pushed) | Task 1 (`request_stop`, `stop_requested`, `clear_stop`, `take_lock`, `start_run`, test: other run ignored, cleared at run start and in `finally`, stopped run pushes its rows) and migration `0007`; Task 2 (`POST /schedule/stop`, `startup`, test 409 and binding); Task 5 Steps 4 and 6 |
| 4.4 `estimate` mirrors the JS, used by `POST /schedule/run` | Task 2 (Python `estimate`, `/schedule/run` reply), Task 4 (JS twin), shared `estimate_cases.json` (1 term x 20 PINs; 36 terms x 20 PINs over the limit; overlap; 0 PINs; no run times; plus several-times-a-day, exclusions and rounding) |
| 4.5 Quick check: `/quick`, status, cancel, process group, durable record, one at a time, restart pickup, `/run` unchanged | Task 3 (all of it; `_t_quick`, `_t_quick_timeout`, `_t_quick_restart`, `_t_run_unchanged`) |
| 5 Page behaviour: status strip states and banner | Task 4 (`sweepState`, `renderStatus`, `sendAll`, `resume`) |
| 5 Page behaviour: Start sweep now confirmation, disabled with reason, polling, Finished or Stopped early | Task 4 (`startText`, `startBtn` handlers, `load` with `finishMessage`) |
| 5 Page behaviour: runs, Download and Retry on the row with feedback on the row | Task 4 (`runRow`, `rowNote`) |
| 5 Page behaviour: settings, collapsed lists with toggles and search, editable times, sticky Save bar with Discard and summary, re-plan message | Task 4 (`picker`, `renderTimes`, `dirty`, `diffSettings`, save handler) |
| 5 Page behaviour: quick check tab | Task 4 (`qGo`, `quickPoll`, `showQuick`, Cancel), Task 3 (backend) |
| 5 Accessibility | Task 4 (one `aria-live` region and `fb()`, icon plus words in `badgeFor`, buttons for sorting, `<details>` for days and lists, focus styles from the prototype CSS), Task 5 Step 3 item 5 (keyboard) |
| 6 Testing: Python | Tasks 1 to 3 (progress, pace, stop, quick job, `/run` unchanged, estimate cases) |
| 6 Testing: JS | Task 4 (`node --test`: estimate, day grouping in IST, badges, time left, plus state and settings diff) |
| 6 Testing: browser, detector, one real run | Task 5 Steps 3 and 6 |
| 7 Decisions (Stop, learned pace, background quick check) | Tasks 1 and 2, Task 2, Task 3 |

Gaps and limits kept on purpose: the stop takes effect between searches, not mid-search (up to about 2 minutes); Cancel of a quick check ends the process group at once; quick-check output is kept only for the latest job; the live Supabase constraint change (`0007`) is outside the spec and is flagged above for the owner.
