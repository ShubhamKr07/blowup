"""Scheduled Blinkit sweep, set up from the local portal.

Spec: docs/superpowers/specs/2026-12-17-scheduled-sweep-design.md
      docs/superpowers/specs/2026-12-18-supabase-data-design.md (lists from and runs pushed to Supabase)
Run with the project venv (system Python gets 403s from Blinkit):
    .venv/bin/python scrape/scheduled_sweep.py --tick      # launchd, every 15 min
    .venv/bin/python scrape/scheduled_sweep.py --now       # Run now
    .venv/bin/python scrape/scheduled_sweep.py --resume    # clear a tripped breaker and the pause
    .venv/bin/python scrape/scheduled_sweep.py --selftest  # offline checks
    .venv/bin/python scrape/scheduled_sweep.py --push      # push every unpushed run to Supabase
    .venv/bin/python scrape/scheduled_sweep.py --push --run 2026-12-17_211618   # send one run again
"""
import argparse
import fcntl
import json
import os
import random
import re
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx

import blinkit_httpx as bh
from raw_response_model import COLUMNS, DB_COLUMNS, db_row, extract_rows, write_csv

HERE = Path(__file__).resolve().parent
DIR = HERE / "sweeps"
GEOCODE_CACHE = HERE / "pin_geocode_cache.json"
SUPABASE_ENV = HERE / "supabase.env"  # URL and secret key: git-ignored, mode 600, never printed or logged
KEY_MSG = "Supabase key missing or rejected: check scrape/supabase.env"
IST = timezone(timedelta(hours=5, minutes=30))

DEFAULT_CONFIG = {
    "enabled": False,
    "keywords_per_run": 1,
    "top_n": 10,             # products kept per search (was the sheet's Top N)
    "run_times": ["09:00", "12:30", "16:00", "19:30"],
    "max_delay_min": 90,
    "daily_request_cap": 100,
    "exclude_pins": [],
    "exclude_keywords": [],
}
GAP_S = (30, 120)        # random wait between Blinkit requests
GEO_GAP_S = 1.5          # Nominatim allows at most 1 request per second
SKIP_CHANCE = 1 / 7      # share of planned slots skipped
LATE_LIMIT = timedelta(hours=2)
PAUSE = timedelta(hours=24)
TIME_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
RUN_ID_RE = re.compile(r"^\d{4}-\d{2}-\d{2}_\d{6}$")
RETRY_PER_TICK = 5       # unpushed runs a tick sends, oldest first


def now():
    return datetime.now(IST)


def log(msg):
    print(f"[{now():%Y-%m-%d %H:%M:%S}] {msg}", flush=True)


def read_json(path, default):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def write_json(path, data):
    """Write by temporary file and rename, so a crash never leaves half a file."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f"{path.name}.{os.getpid()}-{threading.get_ident()}.tmp")  # unique per writer
    tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, path)


def load_config():
    return {**DEFAULT_CONFIG, **read_json(DIR / "config.json", {})}


def save_config(cfg):
    write_json(DIR / "config.json", cfg)


def validate_config(data):
    """Clean config from portal input. Raises ValueError with a readable message."""
    if not isinstance(data, dict):
        raise ValueError("Settings must be a JSON object.")

    def whole(key, low, high, label):
        try:
            value = int(data.get(key))
        except (TypeError, ValueError, OverflowError):
            raise ValueError(f"{label} must be a whole number.")
        if not low <= value <= high:
            raise ValueError(f"{label} must be between {low} and {high}.")
        return value

    times = data.get("run_times")
    if (not isinstance(times, list) or not 1 <= len(times) <= 12
            or not all(isinstance(t, str) and TIME_RE.match(t) for t in times)):
        raise ValueError("Run times must be 1 to 12 times written as HH:MM (24-hour).")
    lists = {}
    for key in ("exclude_pins", "exclude_keywords"):
        items = data.get(key, [])
        if not isinstance(items, list) or len(items) > 500 or not all(isinstance(x, str) and len(x) <= 100 for x in items):
            raise ValueError(f"{key} must be a list of short texts.")
        lists[key] = sorted(set(items))
    return {
        "enabled": data.get("enabled") is True,
        "keywords_per_run": whole("keywords_per_run", 1, 10, "Keywords per run"),
        "top_n": whole("top_n", 1, 50, "Top N"),
        "run_times": sorted(set(times)),
        "max_delay_min": whole("max_delay_min", 0, 180, "Max random delay"),
        "daily_request_cap": whole("daily_request_cap", 1, 500, "Daily request ceiling"),
        **lists,
    }


def load_state():
    return read_json(DIR / "state.json", {})


def change_state(fn):
    """Run fn(state) and save state in one step under state.lock; return fn's result.
    Every state write goes through here, so the portal and a run never overwrite each other's changes."""
    DIR.mkdir(parents=True, exist_ok=True)
    with open(DIR / "state.lock", "a", encoding="utf-8") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)  # released when the file closes, or by the OS if the process dies
        state = load_state()
        result = fn(state)
        write_json(DIR / "state.json", state)
        return result


def update_state(**changes):
    def apply(state):
        state.update(changes)
        return state
    return change_state(apply)


def reserve_requests(day, cap, n):
    """Count n Blinkit requests for day before they are sent, unless that would take the day's count past cap.
    All or nothing: never a partial reservation. Check and count are one locked step, so the ceiling holds
    even with the portal writing at the same time."""
    def take(state):
        counts = dict(state.get("requests", {}))
        if counts.get(day, 0) + n > cap:
            return False
        counts[day] = counts.get(day, 0) + n
        state["requests"] = dict(sorted(counts.items())[-7:])  # keep a week
        return True
    return change_state(take)


def reserve_request(day, cap):
    """Count one Blinkit request for day before it is sent, unless the day's count has reached cap."""
    return reserve_requests(day, cap, 1)


LOCK_BYTES = 512  # run.lock is rewritten in place at this fixed size, so a reader never sees half of it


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
    os.ftruncate(fh.fileno(), 0)  # a reader must never see the previous run's text before RunLock writes
    clear_stop()
    started = now().isoformat(timespec="seconds")
    return RunLock(fh, {"pid": os.getpid(), "since": started, "run_id": run_id, "started_at": started,
                        "pins_done": 0, "pins_total": 0, "requests_used": 0})


def lock_holder():
    """{"pid", "since", "run_id", "started_at", "pins_done", "pins_total", "requests_used"} of the run holding
    run.lock, or None when no run is going. pins_done and pins_total count searches (one term at one PIN)."""
    try:
        fh = open(DIR / "run.lock", encoding="utf-8")
    except FileNotFoundError:
        return None
    with fh:
        try:
            fcntl.flock(fh, fcntl.LOCK_SH | fcntl.LOCK_NB)
        except BlockingIOError:
            try:
                return json.loads(fh.read() or "{}")
            except ValueError:
                return {}
        return None


def request_stop(run_id):
    """Ask the run with this ID to stop before its next search (the portal's Stop button)."""
    write_json(DIR / "stop.json", {"run_id": run_id, "at": now().isoformat(timespec="seconds")})


def stop_requested(run_id):
    """True only for a request made for this very run; one left for another run is ignored."""
    request = read_json(DIR / "stop.json", None)
    return isinstance(request, dict) and request.get("run_id") == run_id


def clear_stop():
    (DIR / "stop.json").unlink(missing_ok=True)


class SupabaseUnavailable(RuntimeError):
    """Supabase can't be used right now (down, paused, or the key file missing, refused or open to others):
    every later call would fail the same way."""


supabase_http = httpx.request  # the only way out to Supabase; the selftest swaps in a fake


def supabase_env():
    """SUPABASE_URL and SUPABASE_SECRET_KEY from scrape/supabase.env, refused unless only the owner can read it.
    Errors name the file, never its contents."""
    try:
        if SUPABASE_ENV.stat().st_mode & 0o077:
            raise SupabaseUnavailable(
                "scrape/supabase.env is open to other accounts: run chmod 600 scrape/supabase.env")
        lines = SUPABASE_ENV.read_text(encoding="utf-8").splitlines()
    except (OSError, UnicodeError):  # a UnicodeError's text can hold the file's bytes: say nothing of it
        raise SupabaseUnavailable(KEY_MSG) from None
    env = {}
    for line in lines:
        key, sep, value = line.partition("=")
        if sep and not key.strip().startswith("#"):
            env[key.strip()] = value.strip().strip("'\"")
    if not env.get("SUPABASE_URL", "").startswith("https://") or not env.get("SUPABASE_SECRET_KEY"):
        raise SupabaseUnavailable(KEY_MSG)
    return env


def supabase(method, path, body=None, headers=None):
    """One call to Supabase's REST API (/rest/v1/<path>) with the secret key; returns the reply's JSON, None if empty.
    Raises SupabaseUnavailable when Supabase can't be used at all, RuntimeError for any other refused call."""
    env = supabase_env()
    key = env["SUPABASE_SECRET_KEY"]
    try:
        r = supabase_http(method, f"{env['SUPABASE_URL'].rstrip('/')}/rest/v1/{path}", json=body, timeout=60,
                          headers={"apikey": key, "Authorization": f"Bearer {key}", **(headers or {})})
    except (httpx.HTTPError, httpx.InvalidURL, UnicodeError) as exc:  # type name only: their text can hold the key
        raise SupabaseUnavailable(f"Supabase unreachable ({type(exc).__name__})") from None
    if r.status_code in (401, 403):
        raise SupabaseUnavailable(KEY_MSG)
    if r.status_code >= 500:  # also a paused project
        raise SupabaseUnavailable(f"Supabase HTTP {r.status_code}")
    if r.status_code >= 300:
        raise RuntimeError(f"Supabase HTTP {r.status_code}: {r.text[:200]}")
    return r.json() if r.content else None


def load_lists():
    """PINs with search = true and keywords with active = true, from Supabase. Keywords come in rotation order:
    by category rank (the portal's category order), then A to Z."""
    pins = supabase("GET", "pins?select=pin,region,city,area&search=eq.true&order=pin")
    keywords = supabase("GET", "keywords?select=keyword,category&active=eq.true&order=category_rank,keyword")
    return {
        "pins": [{k: p[k] or "" for k in ("pin", "region", "city", "area")} for p in pins],
        "keywords": [{"keyword": k["keyword"], "category": k["category"] or ""} for k in keywords],
        "loaded": now().isoformat(timespec="seconds"),
    }


def get_lists(fresh=True):
    """Fresh from Supabase (saved as lists.json), or the saved copy if Supabase fails or fresh is False.
    top_n comes from the schedule settings (config.json), never from Supabase."""
    lists = None
    if fresh:
        try:
            lists = load_lists()
            write_json(DIR / "lists.json", lists)
        except Exception as exc:  # network, paused project, bad reply: the saved copy
            log(f"Lists reload failed, using the last copy: {exc}")
    if lists is None:
        lists = read_json(DIR / "lists.json", None)
    if lists is None:
        raise RuntimeError("No saved lists yet and Supabase could not be read (check scrape/supabase.env).")
    return {**lists, "top_n": load_config()["top_n"]}


class Throttled(Exception):
    pass


def nominatim(pin, city):
    """(lat, lon) for a PIN, by City only (sheet Regions such as "Delhi NCR" are not states). None if not found."""
    r = httpx.get(bh.GEOCODE_URL, params={"postalcode": pin, "country": "India", "countrycodes": "in",
                                          "format": "jsonv2", "limit": 1, "city": city},
                  headers={"User-Agent": "blinkit-httpx-search/1.0 (PIN geocoding)"}, timeout=20, follow_redirects=True)
    if r.status_code in (403, 429):
        raise Throttled(f"Nominatim HTTP {r.status_code}")
    r.raise_for_status()
    matches = r.json()
    return (float(matches[0]["lat"]), float(matches[0]["lon"])) if matches else None


def geocode_pins(pins, lookup=nominatim, sleep=time.sleep):
    """Coordinates for each PIN: cache first, then Nominatim at least GEO_GAP_S apart.
    A 403/429 stops lookups for this run; PINs without coordinates are left out (never a Blinkit block)."""
    cache = read_json(GEOCODE_CACHE, {})
    found, left_out, asked, throttled = {}, [], 0, False
    for p in pins:
        key = f"{p['pin']}|{p['city'].strip().lower()}|"
        if key in cache:
            found[p["pin"]] = (float(cache[key]["lat"]), float(cache[key]["lon"]))
            continue
        if throttled:
            left_out.append(f"{p['pin']} (geocoding stopped)")
            continue
        if asked:
            sleep(GEO_GAP_S)
        asked += 1
        try:
            loc = lookup(p["pin"], p["city"])
        except Throttled as exc:
            throttled = True
            left_out.append(f"{p['pin']} ({exc})")
            continue
        except (httpx.HTTPError, ValueError, KeyError, IndexError) as exc:
            left_out.append(f"{p['pin']} (geocoding error: {exc!r})")
            continue
        if loc is None:
            left_out.append(f"{p['pin']} (not found)")
            continue
        cache[key] = {"lat": loc[0], "lon": loc[1]}
        write_json(GEOCODE_CACHE, cache)  # saved per result, by rename: a crash keeps every earlier lookup
        found[p["pin"]] = loc
    return found, asked, left_out


def blinkit_search(keyword, location):
    """(HTTP status, parsed JSON or None) for one Blinkit search."""
    r = bh.search(keyword, location, save=False)  # run files hold the rows; no per-search dump
    try:
        return r.status_code, r.json()
    except ValueError:
        return r.status_code, None


def pick_keywords(keywords, cursor, n):
    """n keywords in rotation from cursor, wrapping, never the same one twice in a run."""
    if not keywords:
        return []
    return [keywords[(cursor + i) % len(keywords)] for i in range(min(n, len(keywords)))]


def append_record(record):
    DIR.mkdir(parents=True, exist_ok=True)
    with open(DIR / "runs.jsonl", "a", encoding="utf-8") as fh:
        fh.write(json.dumps(record, ensure_ascii=False) + "\n")


def run_records():
    """runs.jsonl as {run_id: record}, oldest first. A repeated ID keeps its last record; a half-written line is skipped."""
    try:
        lines = (DIR / "runs.jsonl").read_text(encoding="utf-8").splitlines()
    except FileNotFoundError:
        return {}
    records = {}
    for line in lines:
        try:
            rec = json.loads(line)
            records[rec["run_id"]] = rec
        except (ValueError, KeyError, TypeError):
            continue
    return records


def find_run(run_id):
    """The runs.jsonl record for a well-formed run ID, or None."""
    if not isinstance(run_id, str) or not RUN_ID_RE.fullmatch(run_id):
        return None
    return run_records().get(run_id)


def unpushed():
    """IDs in runs.jsonl that are not in state's pushed list, oldest first. runs.jsonl is the source of truth,
    so a crash between saving a run and pushing it leaves the run findable."""
    pushed = set(load_state().get("pushed", []))
    return [run_id for run_id in run_records() if run_id not in pushed]


def run_row(rec, files_missing):
    """A runs.jsonl record as a row of the runs table (push_run sets pushed_at)."""
    return {"run_id": rec["run_id"], "started_at": rec["start"], "ended_at": rec["end"],
            "keywords": rec["keywords"], "pins": rec["pins"], "rows": rec["rows"], "status": rec["status"],
            "blinkit_requests": rec["blinkit_requests"], "nominatim_requests": rec["nominatim_requests"],
            "errors": rec["errors"], "left_out": rec["left_out"], "error": rec["error"],
            "duplicates_dropped": rec.get("duplicates_dropped", 0),  # older runs.jsonl lines have none
            "top_n": rec.get("top_n", 10),  # lines from before the top N was recorded used 10
            "cycle": rec.get("cycle", 0),   # and belong to cycle 0
            "files_missing": files_missing}


def push(run_id, manual=False):
    """Send one run's record and all its rows in one push_run call, then mark it pushed. Returns a one-line result.
    A rows file that is gone or unreadable: pushed once with no rows as files_missing; when manual (--push --run,
    the portal's Retry push), nothing changes instead. Raises ValueError for an unknown run, and on a failed push."""
    rec = find_run(run_id)
    if rec is None:
        raise ValueError("Unknown run ID.")
    rows = [] if rec["status"] == "error" else read_json(DIR / "runs" / f"{run_id}.json", None)  # error: no file
    missing = not isinstance(rows, list)
    if missing and manual:
        return "Rows file still missing; nothing changed"
    db_rows, bad = [], set()
    for r in [] if missing else rows:
        row, cells = db_row(r)
        db_rows.append({**row, "run_id": run_id})
        bad.update(cells)
    if bad:
        log(f"Run {run_id}: cells that are not a valid number or time sent as null in {', '.join(sorted(bad))}")
    n = supabase("POST", "rpc/push_run", {"run": run_row(rec, missing), "rows": db_rows})

    def mark(state):  # only after push_run succeeded
        state["pushed"] = sorted(set(state.get("pushed", [])) | {run_id})
        flagged = set(state.get("files_missing", [])) - {run_id}
        if missing:
            flagged.add(run_id)
        state["files_missing"] = sorted(flagged)

    change_state(mark)
    return "rows file missing; pushed as files_missing" if missing else f"Pushed: {n} rows"


def push_runs(run_ids, out=log):
    """Push each run in order, one line each. Never raises: a run that fails stays unpushed for the next tick.
    When Supabase can't be used at all, stop: the rest would fail the same way."""
    for i, run_id in enumerate(run_ids):
        try:
            out(f"Run {run_id}: {push(run_id)}")
        except SupabaseUnavailable as exc:
            out(f"Run {run_id}: push failed ({exc}); {len(run_ids) - i} run(s) wait for the next try")
            return
        except Exception as exc:
            out(f"Run {run_id}: push failed ({exc}); will retry")


def run(sheet, cfg, run_id, *, search_fn=blinkit_search, lookup=None, sleep=time.sleep, clock=now, lock=None):
    """One sweep run. Saves its rows, a runs.jsonl record and state; returns the record.
    With lock (the run's RunLock) it keeps the lock's progress fields current. It stops before the next search
    when the portal has asked this run to (status "stopped")."""
    start = clock()
    note = lock.update if lock is not None else (lambda **fields: None)
    pins = [p for p in sheet["pins"] if p["pin"] not in cfg["exclude_pins"]]
    keywords = [k for k in sheet["keywords"] if k["keyword"] not in cfg["exclude_keywords"]]

    def advance(state):
        # The cursor moves at the start: a run cut short does not retry its keywords; they come round next pass.
        cursor, cycle = state.get("cursor", 0), state.get("cycle", 0)
        step = min(cfg["keywords_per_run"], len(keywords))
        state["cursor"] = (cursor + step) % max(len(keywords), 1)
        if keywords and cursor + step >= len(keywords):   # the cursor wrapped: the next run starts a new pass (cycle)
            state["cycle"] = cycle + 1
        return cursor, cycle                              # this run belongs to the cycle it starts in

    cursor, cycle = change_state(advance)
    chosen = pick_keywords(keywords, cursor, cfg["keywords_per_run"])
    found, geo_requests, left_out = geocode_pins(pins, lookup=lookup or nominatim, sleep=sleep)
    pairs = [(p, k) for p in pins if p["pin"] in found for k in chosen]
    random.shuffle(pairs)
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
        where = f"{k['keyword']} @ {p['pin']}"
        try:
            code, data = search_fn(k["keyword"], found[p["pin"]])
        except httpx.HTTPError as exc:
            errors += 1
            log(f"{where}: {exc!r}")
            continue
        if code in (403, 429):
            status, error = "blocked", f"HTTP {code} for {where}"
            break
        if data is None:
            errors += 1
            log(f"{where}: HTTP {code}, not JSON")
            continue
        got = [r for r in extract_rows(data, k["keyword"], region=p["region"], city=p["city"], pin_code=p["pin"],
                                       area=p["area"], source="API",
                                       timestamp=clock().strftime("%Y-%m-%d %H:%M:%S"))
               if str(r["Slot"]).isdigit() and 1 <= int(r["Slot"]) <= sheet["top_n"]]
        if code != 200 or not got:
            errors += 1
            log(f"{where}: HTTP {code}, {len(got)} product rows")
            continue
        for r in got:
            r["Category"], r["Run ID"] = k["category"], run_id
        rows.extend(got)
    else:
        note(pins_done=len(pairs))  # the loop ran to its end
    if status is None:
        status = "partial" if errors or left_out else "done"

    failed = status == "blocked" or errors * 2 > requests > 0

    def settle(state):  # one locked step: count, pause and trip can't be lost to a concurrent write
        if failed:
            state["consecutive_failures"] = state.get("consecutive_failures", 0) + 1
        elif status in ("done", "capped") and requests:  # a run that sent nothing says nothing about Blinkit
            state["consecutive_failures"] = 0
        if status == "blocked":
            state["pause_until"] = (clock() + PAUSE).isoformat(timespec="seconds")
        if failed and state["consecutive_failures"] >= 2:
            state["tripped"] = {"at": clock().isoformat(timespec="seconds"),
                                "error": error or f"{errors} of {requests} searches failed"}
            return True
        return False

    if change_state(settle):
        save_config({**load_config(), "enabled": False})

    # One row per PIN, keyword and slot: keep the first, drop the rest before any file is written,
    # so the CSV, the JSON and Supabase (primary key run_id, pin_code, keyword, slot) agree.
    seen, kept = set(), []
    for r in rows:
        key = (r["PIN code"], r["Keyword"], str(r["Slot"]))
        if key not in seen:
            seen.add(key)
            kept.append(r)
    dropped, rows = len(rows) - len(kept), kept
    if dropped:
        log(f"Run {run_id}: dropped {dropped} duplicate rows")

    runs_dir = DIR / "runs"
    runs_dir.mkdir(parents=True, exist_ok=True)
    write_csv(rows, runs_dir / f"{run_id}.csv")
    write_json(runs_dir / f"{run_id}.json", rows)
    record = {
        "run_id": run_id, "start": start.isoformat(timespec="seconds"), "end": clock().isoformat(timespec="seconds"),
        "keywords": [k["keyword"] for k in chosen], "pins": len({r["PIN code"] for r in rows}), "rows": len(rows),
        "status": status, "blinkit_requests": requests, "nominatim_requests": geo_requests,
        "left_out": left_out, "errors": errors, "error": error, "duplicates_dropped": dropped,
        "top_n": sheet["top_n"], "cycle": cycle, "pins_planned": len(found),
    }
    append_record(record)
    log(f"Run {run_id}: {status}, {len(rows)} rows, {requests} Blinkit + {geo_requests} Nominatim requests"
        + (f"; {error}" if error else ""))
    return record


def resume():
    update_state(tripped=None, pause_until=None, consecutive_failures=0)


def plan_day(cfg, day, rng=random):
    """Today's slots: each base time gets a random 0..max_delay_min delay; about 1 in 7 is skipped."""
    slots = {}
    for t in cfg["run_times"]:
        if rng.random() < SKIP_CHANCE:
            slots[t] = {"status": "skipped"}
            continue
        h, m = map(int, t.split(":"))
        start = datetime(day.year, day.month, day.day, h, m, tzinfo=IST) + timedelta(
            minutes=rng.randint(0, cfg["max_delay_min"]))
        slots[t] = {"start": start.isoformat(timespec="seconds"), "status": "planned"}
    return {"date": day.isoformat(), "slots": slots}


def due_slot(plan, t):
    """Mark slots more than LATE_LIMIT late as missed; return the earliest slot due at t, or None."""
    due = None
    for key in sorted(plan["slots"]):
        s = plan["slots"][key]
        if s["status"] != "planned":
            continue
        start = datetime.fromisoformat(s["start"])
        if t < start:
            continue
        if t - start > LATE_LIMIT:
            s["status"] = "missed"
        elif due is None:
            due = key
    return due


def replan_today(cfg, clock=now, rng=random):
    """Re-plan today after a settings change. Times that already ran, are running, failed, were
    missed or were skipped keep their status; only new or still-planned times get fresh random delays."""
    t = clock()

    def apply(state):
        old = state.get("plan") or {}
        fresh = plan_day(cfg, t.date(), rng=rng)
        if old.get("date") == fresh["date"]:
            for key, slot in old.get("slots", {}).items():
                if key in fresh["slots"] and slot.get("status") in ("ran", "running", "failed", "missed", "skipped"):
                    fresh["slots"][key] = slot
        state["plan"] = fresh

    change_state(apply)


def new_run_id(t):
    return t.strftime("%Y-%m-%d_%H%M%S")


def start_run(run_id, lock):
    started = now().isoformat(timespec="seconds")
    cfg = load_config()
    cycle = load_state().get("cycle", 0)
    try:
        return run(get_lists(fresh=True), cfg, run_id, lock=lock)
    except Exception as exc:
        # A crash or a failed start shows in the runs table instead of vanishing. Counts are unknown here,
        # and an error never counts toward the breaker (it is not a Blinkit failure).
        append_record({"run_id": run_id, "start": started, "end": now().isoformat(timespec="seconds"),
                       "keywords": [], "pins": 0, "rows": 0, "status": "error", "blinkit_requests": 0,
                       "nominatim_requests": 0, "left_out": [], "errors": 0, "error": repr(exc),
                       "top_n": cfg["top_n"], "cycle": cycle})
        raise
    finally:
        try:
            clear_stop()  # a stop request never outlives its run, whichever way the run ended
        finally:
            lock.close()  # released even if clear_stop raises
        push_runs([run_id])  # right after the run's files and runs.jsonl line; a failed push waits for a tick


def set_slot(date, key, status):
    """Set one slot's status, if today's plan still has it (the portal may have replanned meanwhile)."""
    def apply(state):
        plan = state.get("plan") or {}
        if plan.get("date") == date and key in plan.get("slots", {}):
            plan["slots"][key]["status"] = status
    change_state(apply)


def tick(clock=now, runner=None, rng=random):
    """launchd entry: run a due slot (run_due_slot), then push up to RETRY_PER_TICK unpushed runs, oldest first."""
    try:
        return run_due_slot(clock, runner, rng)
    finally:
        push_runs(unpushed()[:RETRY_PER_TICK])


def run_due_slot(clock=now, runner=None, rng=random):
    """Run a due slot if the schedule is on, not paused or tripped, and no run is going."""
    cfg, t = load_config(), clock()

    def decide(state):  # one locked step: a concurrent portal write can't be overwritten by a stale plan
        if not cfg["enabled"] or state.get("tripped"):
            return "off", None
        if state.get("pause_until") and t < datetime.fromisoformat(state["pause_until"]):
            return "paused", None
        plan = state.get("plan")
        if not plan or plan.get("date") != t.date().isoformat():
            plan = state["plan"] = plan_day(cfg, t.date(), rng=rng)
        key = due_slot(plan, t)
        return ("nothing due" if key is None else ""), key

    verdict, key = change_state(decide)
    if verdict:
        return verdict
    date = t.date().isoformat()
    run_id = new_run_id(t)
    lock = take_lock(run_id)
    if lock is None:
        return "run already in progress"
    set_slot(date, key, "running")
    try:
        (runner or start_run)(run_id, lock)
    except Exception:
        set_slot(date, key, "failed")
        raise
    set_slot(date, key, "ran")
    return f"ran slot {key}"


def run_now(runner=None):
    """Run now: ignores on/off and the 24 h pause; obeys the lock, the ceiling (inside run) and a tripped breaker."""
    if load_state().get("tripped"):
        return "breaker tripped: press Resume in the portal first"
    run_id = new_run_id(now())
    lock = take_lock(run_id)
    if lock is None:
        return "run already in progress"
    (runner or start_run)(run_id, lock)
    return "ran"


def _t_config_and_lock():
    assert load_config() == DEFAULT_CONFIG
    good = {**DEFAULT_CONFIG, "enabled": True, "run_times": ["16:00", "09:00", "09:00"], "keywords_per_run": "2"}
    c = validate_config(good)
    assert c["run_times"] == ["09:00", "16:00"] and c["keywords_per_run"] == 2 and c["enabled"] is True
    assert c["top_n"] == 10 and validate_config({**good, "top_n": "25"})["top_n"] == 25
    for bad in ({"keywords_per_run": 0}, {"keywords_per_run": "x"}, {"run_times": ["25:00"]}, {"run_times": []},
                {"max_delay_min": 181}, {"daily_request_cap": 0}, {"exclude_pins": "110017"},
                {"keywords_per_run": float("inf")}, {"daily_request_cap": float("inf")},
                {"top_n": 0}, {"top_n": 51}, {"top_n": "x"}):
        try:
            validate_config({**DEFAULT_CONFIG, **bad})
        except ValueError:
            continue
        raise AssertionError(f"accepted {bad}")
    save_config(c)
    assert load_config() == c
    update_state(a=1)
    update_state(b=2)
    assert load_state() == {"a": 1, "b": 2}

    def hammer():  # portal and run writing at once must never lose a count
        for _ in range(50):
            reserve_request("2026-01-01", 10_000)
            update_state(other=threading.get_ident())

    workers = [threading.Thread(target=hammer) for _ in range(4)]
    for w in workers:
        w.start()
    for w in workers:
        w.join()
    assert load_state()["requests"]["2026-01-01"] == 200
    assert reserve_request("2026-01-01", 201) is True and reserve_request("2026-01-01", 201) is False
    assert load_state()["requests"]["2026-01-01"] == 201
    # reserve_requests: exact fit allowed, over refused with nothing changed, n=1 same as reserve_request
    assert reserve_requests("2026-01-02", 10, 4) is True and load_state()["requests"]["2026-01-02"] == 4
    assert reserve_requests("2026-01-02", 10, 6) is True and load_state()["requests"]["2026-01-02"] == 10   # exact fit
    before = load_state()
    assert reserve_requests("2026-01-02", 10, 1) is False and load_state() == before
    assert reserve_requests("2026-01-03", 10, 11) is False and "2026-01-03" not in load_state()["requests"]   # no partial
    assert reserve_requests("2026-01-03", 5, 5) is True and load_state()["requests"]["2026-01-03"] == 5
    assert reserve_requests("2026-01-03", 5, 1) is False and reserve_request("2026-01-03", 5) is False
    assert reserve_requests("2026-01-03", 6, 1) is True and load_state()["requests"]["2026-01-03"] == 6
    assert reserve_request("2026-01-03", 7) is True and load_state()["requests"]["2026-01-03"] == 7
    assert lock_holder() is None
    held = take_lock("r1")
    assert held is not None and take_lock("r2") is None
    assert lock_holder()["run_id"] == "r1"
    held.close()
    assert lock_holder() is None
    again = take_lock("r3")
    assert again is not None
    again.close()


def _t_db_row():
    row = {h: "" for h in COLUMNS}
    row.update({"Timestamp": "2026-12-17 21:26:47", "Slot": "3", "Sponsored? (Y/N)": "Y", "In stock? (Y/N)": "N",
                "Selling price (Rs)": 464, "MRP (Rs)": "abc", "Rating": 4.7, "Discount (%)": 14.86,
                "Inventory units": 2, "Product ID": 643311, "Brand": "Foxtale", "Run ID": "2026-12-17_212641"})
    db, bad = db_row(row)
    assert db["observed_at"] == "2026-12-17T21:26:47+05:30" and db["slot"] == 3
    assert db["sponsored"] is True and db["in_stock"] is False
    assert db["selling_price_rs"] == 464 and db["mrp_rs"] is None and bad == ["MRP (Rs)"]  # bad number -> null
    assert db["rating"] == 4.7 and db["discount_pct"] == 14.86 and db["inventory_units"] == 2
    assert db["product_id"] == "643311" and db["brand"] == "Foxtale" and db["run_id"] == "2026-12-17_212641"
    assert db["notes"] is None and db["category_l0"] is None and db["discount_rs"] is None  # empty -> null
    assert len(COLUMNS) == 51 and set(db) == {name for name, _ in DB_COLUMNS.values()} and len(db) == 51
    assert all(re.fullmatch(r"[a-z][a-z0-9_]*", name) for name in db)                       # snake_case
    for header, value in (("Rating", float("nan")), ("Inventory units", "2.5"), ("Sponsored? (Y/N)", "maybe"),
                          ("Timestamp", "17/12/2026 21:26")):
        db, bad = db_row({**row, header: value})
        assert db[DB_COLUMNS[header][0]] is None and set(bad) == {"MRP (Rs)", header}
    assert db_row({})[0]["observed_at"] is None and db_row({})[1] == []                      # missing -> null


def _supabase_env(mode=0o600):
    SUPABASE_ENV.write_text("SUPABASE_URL=https://fake.supabase.co\nSUPABASE_SECRET_KEY=sb_secret_fake\n",
                            encoding="utf-8")
    SUPABASE_ENV.chmod(mode)


class _FakeSupabase:
    """Stands in for httpx.request: records every call and answers like Supabase's REST API."""
    def __init__(self):
        self.calls, self.status = [], 200
        self.tables = {"pins": [{"pin": "110017", "region": "Delhi NCR", "city": "Delhi", "area": None}],
                       "keywords": [{"keyword": "sunscreen", "category": "Beauty"}]}

    def __call__(self, method, url, json=None, headers=None, timeout=None):
        path = url.split("/rest/v1/", 1)[1]
        self.calls.append({"method": method, "path": path, "body": json, "headers": headers, "status": self.status})
        if self.status != 200:
            return httpx.Response(self.status, json={"message": "fake failure"})
        if path == "rpc/push_run":
            return httpx.Response(200, json=len(json["rows"]))
        return httpx.Response(200, json=self.tables[path.split("?")[0]])

    def pushes(self):
        """Bodies of the push_run calls that succeeded."""
        return [c["body"] for c in self.calls if c["path"] == "rpc/push_run" and c["status"] == 200]


def _offline(*args, **kwargs):
    raise httpx.ConnectError("selftest is offline")


def _t_lists():
    global supabase_http
    fake = supabase_http = _FakeSupabase()
    try:
        get_lists(fresh=True)               # no supabase.env and no saved copy: the run fails to start
    except RuntimeError as exc:
        assert "lists" in str(exc)
    else:
        raise AssertionError("expected RuntimeError")
    assert fake.calls == []                 # no key file: nothing sent
    _supabase_env()
    lists = get_lists(fresh=True)
    assert lists["pins"] == [{"pin": "110017", "region": "Delhi NCR", "city": "Delhi", "area": ""}]
    assert lists["keywords"] == [{"keyword": "sunscreen", "category": "Beauty"}] and lists["top_n"] == 10
    assert read_json(DIR / "lists.json", None) == {k: v for k, v in lists.items() if k != "top_n"}  # Top N: config
    paths = [c["path"] for c in fake.calls]
    assert len(paths) == 2 and paths[0].startswith("pins?") and "search=eq.true" in paths[0]
    assert paths[1].startswith("keywords?") and "active=eq.true" in paths[1]
    assert "order=category_rank,keyword" in paths[1]          # rotation order: category rank, then A to Z
    assert fake.calls[0]["headers"] == {"apikey": "sb_secret_fake", "Authorization": "Bearer sb_secret_fake"}
    fake.status = 503                       # down or paused: the saved copy
    assert get_lists(fresh=True) == lists
    fake.status, fake.tables["pins"] = 200, [{"oops": 1}]   # bad reply: the saved copy
    assert get_lists(fresh=True) == lists
    _supabase_env(mode=0o644)               # readable by others: refused before any request
    n = len(fake.calls)
    assert get_lists(fresh=True) == lists and len(fake.calls) == n
    SUPABASE_ENV.write_text("SUPABASE_URL=http://example.supabase.co\nSUPABASE_SECRET_KEY=sb_secret_fake\n", encoding="utf-8")
    SUPABASE_ENV.chmod(0o600)               # plain http: refused, the key is never sent unencrypted
    n = len(fake.calls)
    try:
        supabase("GET", "pins")
    except SupabaseUnavailable as err:
        assert str(err) == KEY_MSG
    else:
        raise AssertionError("expected SupabaseUnavailable")
    assert len(fake.calls) == n
    _supabase_env()
    save_config({**load_config(), "top_n": 5})   # Top N follows the schedule settings, fresh or saved copy
    assert get_lists(fresh=False)["top_n"] == 5 and get_lists(fresh=False)["pins"] == lists["pins"]
    # A bad key file or key never leaks: not in the error, its repr, or the log. 401/403 give the plain key message.
    import contextlib, io

    def real_encoding(method, url, json=None, headers=None, timeout=None):
        httpx.Request(method, url, headers=headers)  # encodes headers like httpx.request, before any network
        raise AssertionError("expected an encoding error")

    for content in ("SUPABASE_URL=https://fake.supabase.co\nSUPABASE_SECRET_KEY=sb_secret_fake\u2019x\n".encode(),
                    b"SUPABASE_URL=https://fake.supabase.co\nSUPABASE_SECRET_KEY=sb_secret_fake\xff\xfe\n"):
        supabase_http = real_encoding
        SUPABASE_ENV.write_bytes(content)
        SUPABASE_ENV.chmod(0o600)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            try:
                supabase("GET", "pins")
            except SupabaseUnavailable as err:
                seen = f"{err} {err!r}"
            else:
                raise AssertionError("expected SupabaseUnavailable")
            assert get_lists(fresh=True)["pins"] == lists["pins"]    # and the saved copy is used
        assert "sb_secret" not in seen + out.getvalue(), seen + out.getvalue()
    supabase_http = fake
    _supabase_env()
    for code in (401, 403):
        fake.status = code
        try:
            supabase("GET", "pins")
        except SupabaseUnavailable as err:
            assert str(err) == KEY_MSG
        else:
            raise AssertionError("expected SupabaseUnavailable")


def _t_geocode():
    pins = [{"pin": p, "city": "C", "region": "R", "area": "A"} for p in ("100001", "100002", "100003")]
    sleeps, asked = [], []

    def lookup(pin, city):
        asked.append(pin)
        return (1.0, 2.0)

    found, n, left = geocode_pins(pins, lookup=lookup, sleep=sleeps.append)
    assert len(found) == 3 and n == 3 and left == [] and sleeps == [GEO_GAP_S, GEO_GAP_S]
    found, n, left = geocode_pins(pins, lookup=lookup, sleep=sleeps.append)  # warm cache: no lookups
    assert n == 0 and len(asked) == 3 and len(found) == 3
    write_json(GEOCODE_CACHE, {})

    def throttled(pin, city):
        if pin == "100002":
            raise Throttled("Nominatim HTTP 429")
        return (1.0, 2.0)

    found, n, left = geocode_pins(pins, lookup=throttled, sleep=lambda s: None)
    assert list(found) == ["100001"] and n == 2 and len(left) == 2
    assert list(read_json(GEOCODE_CACHE, {})) == ["100001|c|"]

    def missing(pin, city):
        return None

    write_json(GEOCODE_CACHE, {})
    found, n, left = geocode_pins(pins[:1], lookup=missing, sleep=lambda s: None)
    assert found == {} and n == 1 and left == ["100001 (not found)"]


def _fake_page(n=15):
    return {"response": {"snippets": [{"widget_meta": {
        "product_id": i, "product_position": i, "name": f"P{i}", "price": 10, "mrp": 12, "state": "available",
        "product_state": "AD_PRODUCT" if i == 1 else "", "brand": "B"}} for i in range(1, n + 1)]}}


_SHEET = {"pins": [{"pin": f"10000{i}", "region": "R", "city": "C", "area": f"A{i}"} for i in (1, 2, 3)],
          "keywords": [{"keyword": w, "category": "Cat"} for w in ("k1", "k2", "k3")], "top_n": 10}


def _warm_cache():
    write_json(GEOCODE_CACHE, {f"10000{i}|c|": {"lat": 1, "lon": 2} for i in (1, 2, 3)})


def _t_run():
    _warm_cache()
    cfg = dict(DEFAULT_CONFIG)
    calls, sleeps = [], []

    def ok(kw, loc):
        calls.append(kw)
        return 200, _fake_page()

    rec = run(_SHEET, cfg, "r1", search_fn=ok, sleep=sleeps.append)
    assert rec["status"] == "done" and rec["rows"] == 30 and rec["pins"] == 3 and rec["blinkit_requests"] == 3
    assert calls == ["k1"] * 3 and len(sleeps) == 2 and all(GAP_S[0] <= s <= GAP_S[1] for s in sleeps)
    saved = read_json(DIR / "runs" / "r1.json", [])
    assert len(saved) == 30 and {r["Slot"] for r in saved} == set(range(1, 11))
    assert saved[0]["Category"] == "Cat" and saved[0]["Source"] == "API" and saved[0]["Run ID"] == "r1"
    assert (DIR / "runs" / "r1.csv").exists() and len((DIR / "runs.jsonl").read_text().splitlines()) == 1
    nosleep = lambda s: None  # noqa: E731
    calls.clear()
    run(_SHEET, {**cfg, "keywords_per_run": 2}, "r2", search_fn=ok, sleep=nosleep)
    assert sorted(set(calls)) == ["k2", "k3"]           # rotation continues
    calls.clear()
    run(_SHEET, cfg, "r3", search_fn=ok, sleep=nosleep)
    assert set(calls) == {"k1"}                          # and wraps
    calls.clear()
    run(_SHEET, {**cfg, "exclude_pins": ["100001", "100002"]}, "r4", search_fn=ok, sleep=nosleep)
    assert calls == ["k2"]                               # exclusions respected
    today = now().date().isoformat()
    assert load_state()["requests"][today] == 13         # 3 + 6 + 3 + 1
    rec = run(_SHEET, {**cfg, "daily_request_cap": 14}, "r5", search_fn=ok, sleep=nosleep)
    assert rec["status"] == "capped" and rec["blinkit_requests"] == 1 and load_state()["requests"][today] == 14
    rec = run(_SHEET, {**cfg, "daily_request_cap": 14}, "r6", search_fn=ok, sleep=nosleep)
    assert rec["status"] == "capped" and rec["blinkit_requests"] == 0


def _t_breaker():
    _warm_cache()
    save_config({**DEFAULT_CONFIG, "enabled": True})
    nosleep = lambda s: None  # noqa: E731
    blocked = lambda kw, loc: (403, None)  # noqa: E731
    ok = lambda kw, loc: (200, _fake_page())  # noqa: E731
    empty = lambda kw, loc: (200, {"response": {}})  # noqa: E731
    rec = run(_SHEET, load_config(), "b1", search_fn=blocked, sleep=nosleep)
    st = load_state()
    assert rec["status"] == "blocked" and rec["blinkit_requests"] == 1 and rec["rows"] == 0
    assert st["consecutive_failures"] == 1 and st["pause_until"] and not st.get("tripped")
    assert run(_SHEET, load_config(), "b2", search_fn=ok, sleep=nosleep)["status"] == "done"
    assert load_state()["consecutive_failures"] == 0     # a clean run resets the count
    rec = run(_SHEET, load_config(), "b3", search_fn=empty, sleep=nosleep)
    assert rec["status"] == "partial" and rec["errors"] == 3 and load_state()["consecutive_failures"] == 1
    run(_SHEET, load_config(), "b4", search_fn=blocked, sleep=nosleep)
    st = load_state()
    assert st["consecutive_failures"] == 2 and st["tripped"]["error"] and load_config()["enabled"] is False
    resume()
    st = load_state()
    assert not st["tripped"] and not st["pause_until"] and st["consecutive_failures"] == 0
    # A reply that is not JSON is a failed search, not a block: no pause, but the run counts as failed.
    rec = run(_SHEET, load_config(), "b6", search_fn=lambda kw, loc: (503, None), sleep=nosleep)
    st = load_state()
    assert rec["status"] == "partial" and rec["errors"] == 3 and rec["blinkit_requests"] == 3
    assert st["consecutive_failures"] == 1 and not st.get("pause_until")
    # A run that sent no Blinkit request (capped at 0) leaves the count alone.
    today = now().date().isoformat()
    rec = run(_SHEET, {**load_config(), "daily_request_cap": st["requests"][today]}, "b7", search_fn=ok, sleep=nosleep)
    assert rec["status"] == "capped" and rec["blinkit_requests"] == 0 and load_state()["consecutive_failures"] == 1
    resume()
    # Nominatim throttling leaves PINs out but never counts as a Blinkit block
    write_json(GEOCODE_CACHE, {})

    def throttled(pin, city):
        raise Throttled("Nominatim HTTP 429")

    rec = run(_SHEET, load_config(), "b5", search_fn=ok, lookup=throttled, sleep=nosleep)
    assert rec["status"] == "partial" and len(rec["left_out"]) == 3 and rec["blinkit_requests"] == 0
    assert load_state()["consecutive_failures"] == 0 and not load_state().get("pause_until")


class _Fixed:
    """Stand-in for the random module: fixed draws."""
    def __init__(self, r):
        self.r = r

    def random(self):
        return self.r

    def randint(self, a, b):
        return b


def _t_tick():
    day = datetime(2026, 1, 5, tzinfo=IST).date()
    at = lambda hm: datetime.fromisoformat(f"2026-01-05T{hm}:00+05:30")  # noqa: E731
    plan = plan_day({**DEFAULT_CONFIG, "max_delay_min": 30}, day, rng=_Fixed(0.5))
    assert plan["slots"]["09:00"] == {"start": "2026-01-05T09:30:00+05:30", "status": "planned"}
    assert all(s["status"] == "skipped" for s in plan_day(DEFAULT_CONFIG, day, rng=_Fixed(0.0))["slots"].values())
    assert due_slot(plan, at("09:00")) is None
    assert due_slot(plan, at("09:45")) == "09:00"
    assert due_slot(plan, at("12:00")) is None and plan["slots"]["09:00"]["status"] == "missed"  # 2.5 h late

    ran = []

    def runner(run_id, lock):
        ran.append(run_id)
        lock.close()

    fixed = _Fixed(0.5)
    assert tick(clock=lambda: at("09:45"), runner=runner, rng=fixed) == "off"
    save_config({**DEFAULT_CONFIG, "enabled": True, "run_times": ["09:44"], "max_delay_min": 0})
    assert tick(clock=lambda: at("09:45"), runner=runner, rng=fixed) == "ran slot 09:44"
    assert ran == ["2026-01-05_094500"] and load_state()["plan"]["slots"]["09:44"]["status"] == "ran"
    assert tick(clock=lambda: at("09:50"), runner=runner, rng=fixed) == "nothing due"
    update_state(plan=None)
    held = take_lock("other")
    assert tick(clock=lambda: at("09:46"), runner=runner, rng=fixed) == "run already in progress"
    assert run_now(runner=runner) == "run already in progress"
    held.close()
    assert load_state()["plan"]["slots"]["09:44"]["status"] == "planned"  # retried on the next tick
    update_state(pause_until=at("23:00").isoformat())
    assert tick(clock=lambda: at("09:47"), runner=runner, rng=fixed) == "paused"
    assert run_now(runner=runner) == "ran"                                # Run now ignores the pause
    update_state(pause_until=None, tripped={"at": "x", "error": "y"})
    assert tick(clock=lambda: at("09:48"), runner=runner, rng=fixed) == "off"
    assert run_now(runner=runner).startswith("breaker tripped")
    resume()
    assert tick(clock=lambda: at("09:49"), runner=runner, rng=fixed) == "ran slot 09:44"

    # A run that fails to start is recorded as an error and its slot marked failed, not retried.
    # The real start_run is used: selftest points SUPABASE_ENV at a missing file and there is no lists copy.
    save_config({**DEFAULT_CONFIG, "enabled": True, "top_n": 7, "run_times": ["10:00"], "max_delay_min": 0})
    update_state(plan=None, cycle=4)
    try:
        tick(clock=lambda: at("10:01"), rng=fixed)
    except RuntimeError:
        pass
    else:
        raise AssertionError("expected RuntimeError from start_run")
    assert load_state()["plan"]["slots"]["10:00"]["status"] == "failed"
    last = json.loads((DIR / "runs.jsonl").read_text(encoding="utf-8").splitlines()[-1])
    assert (last["run_id"] == "2026-01-05_100100" and last["status"] == "error" and "lists" in last["error"]
            and last["top_n"] == 7 and last["cycle"] == 4)
    assert lock_holder() is None                                          # the lock was released
    assert tick(clock=lambda: at("10:16"), rng=fixed) == "nothing due"

    # A settings change re-plans today but keeps times that already ran; a newly added time gets planned.
    save_config({**DEFAULT_CONFIG, "enabled": True, "run_times": ["11:00"], "max_delay_min": 0})
    update_state(plan=None)
    assert tick(clock=lambda: at("11:05"), runner=runner, rng=fixed) == "ran slot 11:00"
    cfg2 = {**DEFAULT_CONFIG, "enabled": True, "run_times": ["11:00", "11:20"], "max_delay_min": 0}
    save_config(cfg2)
    replan_today(cfg2, clock=lambda: at("11:10"), rng=fixed)
    slots = load_state()["plan"]["slots"]
    assert slots["11:00"]["status"] == "ran" and slots["11:20"]["status"] == "planned"
    assert tick(clock=lambda: at("11:15"), runner=runner, rng=fixed) == "nothing due"   # 11:00 does not run again
    assert tick(clock=lambda: at("11:21"), runner=runner, rng=fixed) == "ran slot 11:20"

    # A time the plan skipped stays skipped when settings are saved again.
    update_state(plan={"date": "2026-01-05", "slots": {"12:00": {"status": "skipped"}}})
    cfg3 = {**DEFAULT_CONFIG, "enabled": True, "run_times": ["12:00"], "max_delay_min": 0}
    replan_today(cfg3, clock=lambda: at("11:30"), rng=fixed)
    assert load_state()["plan"]["slots"]["12:00"] == {"status": "skipped"}


def _error_record(run_id):
    return {"run_id": run_id, "start": "2026-01-05T11:00:00+05:30", "end": "2026-01-05T11:00:01+05:30",
            "keywords": [], "pins": 0, "rows": 0, "status": "error", "blinkit_requests": 0,
            "nominatim_requests": 0, "left_out": [], "errors": 0, "error": "RuntimeError('x')"}


def _t_duplicates():
    import contextlib
    import io
    _warm_cache()
    page = _fake_page()
    page["response"]["snippets"].append({"widget_meta": {  # a second product at slot 2 in the same search
        "product_id": 99, "product_position": 2, "name": "Dup", "price": 1, "mrp": 1, "state": "available",
        "product_state": "", "brand": "D"}})
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        rec = run(_SHEET, DEFAULT_CONFIG, "2026-01-05_090000", search_fn=lambda kw, loc: (200, page),
                  sleep=lambda s: None)
        clean = run(_SHEET, DEFAULT_CONFIG, "2026-01-05_100000", search_fn=lambda kw, loc: (200, _fake_page()),
                    sleep=lambda s: None)
    saved = read_json(DIR / "runs" / "2026-01-05_090000.json", [])
    csv_lines = (DIR / "runs" / "2026-01-05_090000.csv").read_text(encoding="utf-8-sig").splitlines()
    assert rec["duplicates_dropped"] == 3 and rec["rows"] == 30 and rec["status"] == "done"
    assert len(saved) == 30 and len(csv_lines) == 31                       # CSV, JSON and record agree
    assert "Dup" not in {r["Product"] for r in saved}                       # the first row for a slot is kept
    assert len({(r["PIN code"], r["Keyword"], r["Slot"]) for r in saved}) == 30
    assert clean["duplicates_dropped"] == 0
    logged = out.getvalue()
    assert logged.count("Run 2026-01-05_090000: dropped 3 duplicate rows") == 1 and "2026-01-05_100000: dropped" not in logged
    assert find_run("2026-01-05_090000")["duplicates_dropped"] == 3
    old = {k: v for k, v in clean.items() if k != "duplicates_dropped"}      # a runs.jsonl line from before
    assert run_row(old, False)["duplicates_dropped"] == 0 and run_row(rec, False)["duplicates_dropped"] == 3


def _t_push():
    import contextlib
    import io
    global supabase_http
    _warm_cache()
    _supabase_env()
    fake = supabase_http = _FakeSupabase()
    nosleep = lambda s: None  # noqa: E731
    ok = lambda kw, loc: (200, _fake_page())  # noqa: E731
    at = lambda hm: datetime.fromisoformat(f"2026-01-05T{hm}:00+05:30")  # noqa: E731
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        # A run saved to runs.jsonl but never pushed (as after a crash) is found and sent by the next tick.
        run(_SHEET, DEFAULT_CONFIG, "2026-01-05_090000", search_fn=ok, sleep=nosleep)
        assert unpushed() == ["2026-01-05_090000"]
        assert tick(clock=lambda: at("09:30")) == "off"
        assert len(fake.pushes()) == 1 and unpushed() == [] and load_state()["pushed"] == ["2026-01-05_090000"]
        first = fake.pushes()[0]
        assert first["run"]["run_id"] == "2026-01-05_090000" and first["run"]["status"] == "done"
        assert first["run"]["files_missing"] is False and first["run"]["started_at"].endswith("+05:30")
        assert first["run"]["duplicates_dropped"] == 0 and first["run"]["top_n"] == 10 and first["run"]["cycle"] == 0
        assert len(first["rows"]) == 30 and {r["run_id"] for r in first["rows"]} == {"2026-01-05_090000"}
        assert all(r["observed_at"].endswith("+05:30") and isinstance(r["slot"], int) for r in first["rows"])
        assert sum(r["sponsored"] is True for r in first["rows"]) == 3   # one ad per search, booleans not "Y"
        call = fake.calls[-1]
        assert call["method"] == "POST" and call["path"] == "rpc/push_run"
        assert call["headers"] == {"apikey": "sb_secret_fake", "Authorization": "Bearer sb_secret_fake"}
        # Pushing the same run again sends the same payload.
        assert push("2026-01-05_090000") == "Pushed: 30 rows" and fake.pushes()[1] == first
        # A failed push leaves the run unpushed and never touches its status, the breaker or the ceiling.
        run(_SHEET, DEFAULT_CONFIG, "2026-01-05_100000", search_fn=ok, sleep=nosleep)
        before = {k: load_state().get(k) for k in ("consecutive_failures", "requests", "tripped", "pause_until")}
        fake.status = 503
        push_runs(["2026-01-05_100000"])
        assert unpushed() == ["2026-01-05_100000"] and find_run("2026-01-05_100000")["status"] == "done"
        assert {k: load_state().get(k) for k in before} == before
        fake.status = 401
        try:
            push("2026-01-05_100000")
        except SupabaseUnavailable as exc:
            assert str(exc) == KEY_MSG
        else:
            raise AssertionError("expected SupabaseUnavailable")
        fake.status = 200
        tick(clock=lambda: at("10:30"))                       # the next tick retries it
        assert unpushed() == [] and fake.pushes()[-1]["run"]["run_id"] == "2026-01-05_100000"
        # A run that failed to start has no rows file by design: pushed with no rows, never flagged.
        append_record(_error_record("2026-01-05_110000"))
        tick(clock=lambda: at("11:30"))
        last = fake.pushes()[-1]
        assert last["run"]["run_id"] == "2026-01-05_110000" and last["rows"] == []
        assert last["run"]["files_missing"] is False and load_state()["files_missing"] == []
        # Rows file gone: pushed once with files_missing and no rows, logged once, never sent again by ticks.
        run(_SHEET, DEFAULT_CONFIG, "2026-01-05_120000", search_fn=ok, sleep=nosleep)
        rows_file = DIR / "runs" / "2026-01-05_120000.json"
        saved = read_json(rows_file, None)
        rows_file.unlink()
        tick(clock=lambda: at("12:30"))
        tick(clock=lambda: at("12:45"))
        sent = [p for p in fake.pushes() if p["run"]["run_id"] == "2026-01-05_120000"]
        assert len(sent) == 1 and sent[0]["rows"] == [] and sent[0]["run"]["files_missing"] is True
        assert load_state()["files_missing"] == ["2026-01-05_120000"] and unpushed() == []
        # --push --run while the file is still missing changes nothing and sends nothing.
        n = len(fake.calls)
        assert push("2026-01-05_120000", manual=True) == "Rows file still missing; nothing changed"
        assert len(fake.calls) == n and load_state()["files_missing"] == ["2026-01-05_120000"]
        # Once the file is back, --push --run sends the run in full and clears the mark.
        write_json(rows_file, saved)
        assert push("2026-01-05_120000", manual=True) == "Pushed: 30 rows"
        assert fake.pushes()[-1]["run"]["files_missing"] is False and len(fake.pushes()[-1]["rows"]) == 30
        assert load_state()["files_missing"] == []
        # Unknown or malformed run IDs are refused before anything is sent.
        n = len(fake.calls)
        for bad in ("2099-01-01_000000", "../runs", "", None, 5):
            try:
                push(bad, manual=True)
            except ValueError:
                continue
            raise AssertionError(f"accepted {bad!r}")
        assert len(fake.calls) == n and find_run("../runs") is None
        # Right after a run (here one that fails to start: a bad lists reply and no saved copy),
        # start_run pushes it without waiting for a tick.
        fake.tables["pins"] = [{"oops": 1}]
        try:
            start_run("2026-01-05_140000", take_lock("2026-01-05_140000"))
        except RuntimeError:
            pass
        else:
            raise AssertionError("expected RuntimeError from start_run")
        assert fake.pushes()[-1]["run"]["run_id"] == "2026-01-05_140000" and unpushed() == []
        # The retry sends at most 5 per tick, oldest first.
        ids = [f"2026-01-06_0{i}0000" for i in range(7)]
        for run_id in ids:
            append_record(_error_record(run_id))
        n = len(fake.pushes())
        tick(clock=lambda: at("13:00"))
        assert [p["run"]["run_id"] for p in fake.pushes()[n:]] == ids[:5] and unpushed() == ids[5:]
        # A supabase.env readable by others is refused before any request.
        _supabase_env(mode=0o644)
        n = len(fake.calls)
        try:
            push(ids[5])
        except SupabaseUnavailable as exc:
            assert "chmod 600" in str(exc)
        else:
            raise AssertionError("expected SupabaseUnavailable")
        assert len(fake.calls) == n and unpushed() == ids[5:]
    logged = out.getvalue()
    assert logged.count("rows file missing; pushed as files_missing") == 1
    assert "sb_secret_fake" not in logged                     # the key never reaches the log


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
    # take_lock empties the file before writing, so a reader never sees the previous run's text
    (DIR / "run.lock").write_text('{"run_id": "old"}' + " " * 2000, encoding="utf-8")
    lock = take_lock("p7")
    assert len((DIR / "run.lock").read_bytes()) == LOCK_BYTES and lock_holder()["run_id"] == "p7"
    lock.close()
    # the lock is released even when clearing the stop request raises
    lock = take_lock("p8")
    real_clear = globals()["clear_stop"]

    def boom():
        raise OSError("clear failed")

    globals()["clear_stop"] = boom
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            start_run("p8", lock)
    except OSError:
        pass
    else:
        raise AssertionError("expected OSError from clear_stop")
    finally:
        globals()["clear_stop"] = real_clear
    assert lock_holder() is None


def _t_migration():
    sql = (HERE.parent / "supabase" / "migrations" / "0001_init.sql").read_text(encoding="utf-8")

    def columns(table):
        body = re.search(rf"create table public\.{table} \((.*?)\n\);", sql, re.S).group(1)
        return {line.split()[0]: line.split()[1].rstrip(",") for line in body.strip().splitlines()
                if not line.strip().startswith("primary key")}

    assert columns("results") == {name: "boolean" if kind == "bool" else kind for name, kind in DB_COLUMNS.values()}
    assert set(columns("runs")) | {"top_n", "cycle"} == set(run_row(_error_record("2026-01-05_110000"), False)) | {"pushed_at"}
    assert columns("runs")["duplicates_dropped"] == "int"
    assert columns("keywords") == {"keyword": "text", "category": "text", "category_rank": "int", "active": "boolean"}
    assert "settings" not in sql                                  # four tables: Top N lives in config.json
    for table in ("pins", "keywords", "runs", "results"):
        assert f"alter table public.{table} enable row level security;" in sql
    assert "create policy" not in sql
    assert "grant select, insert, update, delete on public.pins, public.keywords, public.runs, public.results to service_role;" in sql
    assert "revoke execute on function public.push_run(jsonb, jsonb) from public, anon, authenticated;" in sql
    assert "every row must belong to run" in sql                  # the run-ID guard
    top_n_sql = (HERE.parent / "supabase" / "migrations" / "0002_top_n.sql").read_text(encoding="utf-8")
    assert "top_n" not in sql and "cycle" not in sql              # 0001 stays as it was applied
    assert "alter table public.runs add column top_n int;" in top_n_sql and "alter table public.runs add column cycle int;" in top_n_sql
    assert "update public.runs set top_n = 10, cycle = 0;" in top_n_sql
    assert "    top_n = excluded.top_n,\n    cycle = excluded.cycle,\n" in top_n_sql and "every row must belong to run" in top_n_sql
    assert "revoke execute on function public.push_run(jsonb, jsonb) from public, anon, authenticated;" in top_n_sql
    assert "grant execute on function public.push_run(jsonb, jsonb) to service_role;" in top_n_sql
    checks = (HERE.parent / "supabase" / "tests" / "push_run_checks.sql").read_text(encoding="utf-8")
    assert "public.push_run(" in checks and checks.count("delete from public.runs where run_id = 'test-push_run-checks'") == 2
    assert '"top_n": 7' in checks and '"top_n": 5' in checks       # top_n stored, then updated on a re-push
    assert '"cycle": 3' in checks and '"cycle": 4' in checks       # cycle too
    stopped_sql = (HERE.parent / "supabase" / "migrations" / "0007_run_status_stopped.sql").read_text(encoding="utf-8")
    assert "drop constraint if exists runs_status_check" in stopped_sql      # a stopped run must be pushable
    assert "check (status in ('done', 'capped', 'blocked', 'partial', 'error', 'stopped'))" in stopped_sql


def selftest():
    import tempfile
    global DIR, GEOCODE_CACHE, SUPABASE_ENV, supabase_http
    tests = [f for name, f in list(globals().items()) if name.startswith("_t_")]
    for fn in tests:
        with tempfile.TemporaryDirectory() as d:
            DIR, GEOCODE_CACHE, SUPABASE_ENV = Path(d) / "sweeps", Path(d) / "geocode.json", Path(d) / "supabase.env"
            supabase_http = _offline  # no test reaches the network
            fn()
            print("ok", fn.__name__)
    print("selftest passed")


def main():
    ap = argparse.ArgumentParser(description="Scheduled Blinkit sweep (see the module docstring).")
    group = ap.add_mutually_exclusive_group(required=True)
    for flag in ("--tick", "--now", "--resume", "--selftest", "--push"):
        group.add_argument(flag, action="store_true")
    ap.add_argument("--run", metavar="RUN_ID", help="with --push: send this one run again")
    args = ap.parse_args()
    if args.run is not None and not args.push:
        ap.error("--run works only with --push")
    if args.selftest:
        return selftest()
    if args.resume:
        resume()
        return log("Resumed: breaker and pause cleared.")
    if args.push:
        if args.run is not None:
            try:
                return print(push(args.run, manual=True))
            except Exception as exc:  # the message names scrape/supabase.env at most, never the key
                raise SystemExit(f"Push failed: {exc}")
        ids = unpushed()
        return push_runs(ids, out=print) if ids else print("Nothing to push.")
    try:
        log(tick() if args.tick else run_now())
    except Exception as exc:  # launchd has no one watching: leave a readable line before the traceback
        log(f"Run failed: {exc!r}")
        raise


if __name__ == "__main__":
    main()
