# Scheduled Blinkit Sweep Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Search Blinkit for the sheet's sweep keywords at the sheet's PINs on an irregular local schedule, with a hard daily ceiling, a circuit breaker and crash-proof locking, all set up from the local portal.

**Architecture:** One new script, `scrape/scheduled_sweep.py`, holds everything: config and state files, the OS file lock, PIN geocoding, the run loop, day planning and the CLI (`--tick`, `--now`, `--resume`, `--selftest`). The portal imports it for its Schedule section and starts Run now as a detached `--now` process. launchd calls `--tick` every 15 minutes.

**Tech Stack:** Python 3.14 (`.venv`), stdlib plus `httpx` (already in `blinkit_portal/requirements.txt`), the existing stdlib HTTP portal, launchd.

**Spec:** `docs/superpowers/specs/2026-12-17-scheduled-sweep-design.md`

## Global Constraints

- Run all Python with `/Users/shubhamkr/blowup/.venv/bin/python` (system Python gets HTTP 403 from Blinkit).
- No new dependencies: stdlib and `httpx` only.
- Nothing is written to the sheet. The bridge is called only with `{"op": "setup"}` (read only).
- All schedule times are India time, `UTC+05:30`.
- Fixed values: gap between Blinkit requests random 30–120 s; Nominatim lookups at least 1.5 s apart; about 1 in 7 slots skipped; a slot more than 2 h late is `missed`; a block pauses scheduled runs 24 h; breaker trips at 2 consecutive failed runs.
- Settings ranges: `keywords_per_run` 1–10 (default 1), `max_delay_min` 0–180 (default 90), `daily_request_cap` 1–500 (default 100), `run_times` 1–12 `HH:MM` values (default 09:00, 12:30, 16:00, 19:30), schedule starts **off**.
- Rows keep the existing CSV columns (`raw_response_model.COLUMNS`), Source = `API`, Category and Run ID overwritten from the sheet and the run.
- Run statuses: `done`, `capped`, `blocked`, `partial`, and `error` (the run failed to start or crashed; never counts toward the breaker).
- Run IDs and run file names: `YYYY-MM-DD_HHMMSS` (India time).
- Every write to `state.json` goes through `change_state()` under `scrape/sweeps/state.lock`.
- All run files live under `scrape/sweeps/` (git-ignored).
- Project rule (CLAUDE.md): invoke `andrej-karpathy-skills:karpathy-guidelines` and `ponytail:ponytail` before writing code; `ponytail:ponytail-review` on the review pass.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Decisions this plan makes where the spec is silent (flag to owner)

- The keyword cursor moves forward when a run **starts**. A run cut short (capped, blocked) does not retry its keywords; they come round on the next pass.
- The last sheet read is saved as `scrape/sweeps/sheet.json`. The portal shows it without calling the bridge each time; a run reloads the sheet and falls back to this copy if the bridge fails.

## File map

| File | Change | Responsibility |
|---|---|---|
| `scrape/blinkit_httpx.py` | modify `search()` | stop sending the "atta" session context |
| `scrape/scheduled_sweep.py` | create | config, state, lock, sheet, geocoding, run, planning, CLI, selftest |
| `blinkit_portal/portal.py` | modify | Schedule section UI and endpoints, sweep downloads |
| `scrape/com.blowup.blinkit-sweep.plist` | create | launchd job, every 900 s |
| `.gitignore` | modify | ignore `scrape/sweeps/` |

---

### Task 1: Drop the "atta" session context

**Files:**
- Modify: `scrape/blinkit_httpx.py` (`search()`, lines 1–5 imports and 110–132 body)

**Interfaces:**
- Produces: `search(query, location=None) -> httpx.Response`, unchanged signature; the request no longer carries `session_context` and sends `should_send_session_context=false`.

- [ ] **Step 1: Replace the params and body in `search()`**

Replace:

```python
    params = {
        "q": query,
        "search_type": "type_to_search",
        "should_send_session_context": "true",
    }

    body = {
        "search_string": query,
        "search_type": "type_to_search",
        "session_context": json.dumps({
            "searched_entities": [{
                "search_query": query,
                "entity": {
                    "id": 242,
                    "type": "keyterm",
                    "name": "atta",
                },
                "last_searched_at": int(time.time()),
            }]
        }, separators=(",", ":")),
    }
```

with:

```python
    # No session context: the old one claimed a prior "atta" search for every keyword (spec 2026-12-17 section 6).
    params = {
        "q": query,
        "search_type": "type_to_search",
        "should_send_session_context": "false",
    }

    body = {
        "search_string": query,
        "search_type": "type_to_search",
    }
```

- [ ] **Step 2: Remove the now-unused import**

`time` was only used for `last_searched_at`. Delete the line `import time` at the top of `scrape/blinkit_httpx.py`.

Run: `grep -nE "import time|time\.time" scrape/blinkit_httpx.py`
Expected: no output.

- [ ] **Step 3: Live check (one Blinkit request)**

Run: `cd scrape && /Users/shubhamkr/blowup/.venv/bin/python blinkit_httpx.py sunscreen --max-pages 1 | tail -3`
Expected: `Fetched 1 page(s); combined 15 product rows.` (any count from 10 to 15 passes; `Status: 200` earlier in the output).

- [ ] **Step 4: Commit**

```bash
git add scrape/blinkit_httpx.py
git commit -m "fix: stop sending a fake atta session context with every Blinkit search

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Sweep skeleton — config, state, OS lock, selftest runner

**Files:**
- Create: `scrape/scheduled_sweep.py`
- Modify: `.gitignore`

**Interfaces:**
- Produces (module `scheduled_sweep`, imported by later tasks and the portal):
  - Globals `DIR: Path` (`scrape/sweeps`), `GEOCODE_CACHE: Path`, `IST`, `DEFAULT_CONFIG: dict`, `GAP_S`, `GEO_GAP_S`, `SKIP_CHANCE`, `LATE_LIMIT`, `PAUSE`
  - `now() -> datetime` (IST), `log(msg: str) -> None`
  - `read_json(path, default)`, `write_json(path, data) -> None` (temp file + `os.replace`)
  - `load_config() -> dict`, `save_config(cfg: dict) -> None`, `validate_config(data) -> dict` (raises `ValueError`)
  - `load_state() -> dict`
  - `change_state(fn) -> fn's return value`: runs `fn(state)` and saves, all under `DIR/state.lock` (the only way state is written)
  - `update_state(**changes) -> dict`
  - `reserve_request(day: str, cap: int) -> bool`: counts one Blinkit request for `day` unless the count has reached `cap`, in one locked step
  - `take_lock(run_id: str) -> file | None`, `lock_holder() -> dict | None`
  - `selftest() -> None` runs every function named `_t_*` in a fresh temp `DIR`, with `GEOCODE_CACHE` in the temp folder and `BRIDGE_ENV` pointing at a missing file (so no test can reach the bridge).

- [ ] **Step 1: Ignore the run folder**

Append to `.gitignore` under `# blinkit scraper outputs and caches`:

```
scrape/sweeps/
```

- [ ] **Step 2: Write the file with the test first and stubs that fail**

Create `scrape/scheduled_sweep.py`:

```python
"""Scheduled Blinkit sweep, set up from the local portal.

Spec: docs/superpowers/specs/2026-12-17-scheduled-sweep-design.md
Run with the project venv (system Python gets 403s from Blinkit):
    .venv/bin/python scrape/scheduled_sweep.py --tick      # launchd, every 15 min
    .venv/bin/python scrape/scheduled_sweep.py --now       # Run now
    .venv/bin/python scrape/scheduled_sweep.py --resume    # clear a tripped breaker and the pause
    .venv/bin/python scrape/scheduled_sweep.py --selftest  # offline checks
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

HERE = Path(__file__).resolve().parent
DIR = HERE / "sweeps"
GEOCODE_CACHE = HERE / "pin_geocode_cache.json"
BRIDGE_ENV = HERE.parent / "bridge" / ".env"
IST = timezone(timedelta(hours=5, minutes=30))

DEFAULT_CONFIG = {
    "enabled": False,
    "keywords_per_run": 1,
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


def now():
    return datetime.now(IST)


def log(msg):
    print(f"[{now():%Y-%m-%d %H:%M:%S}] {msg}", flush=True)


def _t_config_and_lock():
    assert load_config() == DEFAULT_CONFIG
    good = {**DEFAULT_CONFIG, "enabled": True, "run_times": ["16:00", "09:00", "09:00"], "keywords_per_run": "2"}
    c = validate_config(good)
    assert c["run_times"] == ["09:00", "16:00"] and c["keywords_per_run"] == 2 and c["enabled"] is True
    for bad in ({"keywords_per_run": 0}, {"keywords_per_run": "x"}, {"run_times": ["25:00"]}, {"run_times": []},
                {"max_delay_min": 181}, {"daily_request_cap": 0}, {"exclude_pins": "110017"}):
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
    assert lock_holder() is None
    held = take_lock("r1")
    assert held is not None and take_lock("r2") is None
    assert lock_holder()["run_id"] == "r1"
    held.close()
    assert lock_holder() is None
    again = take_lock("r3")
    assert again is not None
    again.close()


def selftest():
    import tempfile
    global DIR, GEOCODE_CACHE, BRIDGE_ENV
    tests = [f for name, f in list(globals().items()) if name.startswith("_t_")]
    for fn in tests:
        with tempfile.TemporaryDirectory() as d:
            DIR, GEOCODE_CACHE, BRIDGE_ENV = Path(d) / "sweeps", Path(d) / "geocode.json", Path(d) / "no.env"
            fn()
            print("ok", fn.__name__)
    print("selftest passed")


def main():
    ap = argparse.ArgumentParser(description="Scheduled Blinkit sweep (see the module docstring).")
    group = ap.add_mutually_exclusive_group(required=True)
    for flag in ("--tick", "--now", "--resume", "--selftest"):
        group.add_argument(flag, action="store_true")
    args = ap.parse_args()
    if args.selftest:
        selftest()


if __name__ == "__main__":
    main()
```

- [ ] **Step 3: Run the selftest to see it fail**

Run: `/Users/shubhamkr/blowup/.venv/bin/python scrape/scheduled_sweep.py --selftest`
Expected: FAIL with `NameError: name 'load_config' is not defined`.

- [ ] **Step 4: Add storage, validation and the lock**

Insert after `log()`:

```python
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
        except (TypeError, ValueError):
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


def reserve_request(day, cap):
    """Count one Blinkit request for day before it is sent, unless the day's count has reached cap.
    Check and count are one locked step, so the ceiling holds even with the portal writing at the same time."""
    def take(state):
        counts = dict(state.get("requests", {}))
        if counts.get(day, 0) >= cap:
            return False
        counts[day] = counts.get(day, 0) + 1
        state["requests"] = dict(sorted(counts.items())[-7:])  # keep a week
        return True
    return change_state(take)


def take_lock(run_id):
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


def lock_holder():
    """{"pid", "since", "run_id"} of the run holding run.lock, or None when no run is going."""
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
```

- [ ] **Step 5: Run the selftest to see it pass**

Run: `/Users/shubhamkr/blowup/.venv/bin/python scrape/scheduled_sweep.py --selftest`
Expected:
```
ok _t_config_and_lock
selftest passed
```

- [ ] **Step 6: Commit**

```bash
git add .gitignore scrape/scheduled_sweep.py
git commit -m "feat: scheduled sweep skeleton with locked state, config and crash-proof run lock

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Sheet read and PIN geocoding

**Files:**
- Modify: `scrape/scheduled_sweep.py`

**Interfaces:**
- Consumes: `read_json`, `write_json`, `now`, `log`, `DIR`, `GEOCODE_CACHE`, `GEO_GAP_S` (Task 2); `blinkit_httpx.GEOCODE_URL`.
- Produces:
  - `load_sheet() -> {"pins": [{"pin", "region", "city", "area"}], "keywords": [{"keyword", "category"}], "top_n": int, "loaded": str}` (raises on bridge failure)
  - `get_sheet(fresh=True) -> dict` (same shape; falls back to `DIR/sheet.json`; raises `RuntimeError` if neither works)
  - `class Throttled(Exception)`
  - `nominatim(pin: str, city: str) -> (lat, lon) | None` (raises `Throttled` on 403/429)
  - `geocode_pins(pins, lookup=nominatim, sleep=time.sleep) -> (found: {pin: (lat, lon)}, requests: int, left_out: [str])`
  - Cache key format `f"{pin}|{city.strip().lower()}|"` (same file and format as `blinkit_httpx.coordinates_for_pin`, region always blank).

- [ ] **Step 1: Write the failing test**

Add above `selftest()`:

```python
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
```

- [ ] **Step 2: Run to see it fail**

Run: `/Users/shubhamkr/blowup/.venv/bin/python scrape/scheduled_sweep.py --selftest`
Expected: `ok _t_config_and_lock`, then FAIL with `NameError: name 'geocode_pins' is not defined`.

- [ ] **Step 3: Implement**

Add `import blinkit_httpx as bh` under `import httpx` (the script's folder is on `sys.path` when run as a script, and the portal adds it before importing).

Insert after `lock_holder()`:

```python
def bridge_env():
    env = {}
    for line in BRIDGE_ENV.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            key, value = line.split("=", 1)
            env[key.strip()] = value.strip().strip("'\"")
    return env


def load_sheet():
    """PINs (Search checks = Y) and sweep keywords, through the bridge setup op (read only)."""
    env = bridge_env()
    r = httpx.post(env["BRIDGE_URL"], json={"op": "setup", "secret": env["BRIDGE_SECRET"]},
                   follow_redirects=True, timeout=90)
    d = r.json()
    if not d.get("ok"):
        raise RuntimeError(f"bridge setup failed: {d.get('error')} {d.get('details', '')}")

    def yes(v):
        return str(v).strip().upper() == "Y"

    return {
        "pins": [{"pin": str(x["PIN code"]).strip(), "region": x["Region"], "city": x["City"], "area": x["Area"]}
                 for x in d["regions"] if yes(x["Search checks? (Y/N)"])],
        "keywords": [{"keyword": x["Keyword"].strip(), "category": x["Category"]}
                     for x in d["keywords"]
                     if yes(x["Active? (Y/N)"]) and x["Search type"].strip().lower() == "generic"
                     and not x["Prospect (blank = all in category)"].strip()],
        "top_n": int(d["settings"]["topN"]),
        "loaded": now().isoformat(timespec="seconds"),
    }


def get_sheet(fresh=True):
    """Fresh from the bridge (saved as sheet.json), or the last saved copy if the bridge fails or fresh is False."""
    if fresh:
        try:
            sheet = load_sheet()
            write_json(DIR / "sheet.json", sheet)
            return sheet
        except (OSError, KeyError, ValueError, RuntimeError, httpx.HTTPError) as exc:
            log(f"Sheet reload failed, using the last copy: {exc!r}")
    sheet = read_json(DIR / "sheet.json", None)
    if sheet is None:
        raise RuntimeError("No copy of the sheet yet and the bridge could not be read (is bridge/.env present?).")
    return sheet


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
```

- [ ] **Step 4: Run to see it pass**

Run: `/Users/shubhamkr/blowup/.venv/bin/python scrape/scheduled_sweep.py --selftest`
Expected: `ok _t_config_and_lock`, `ok _t_geocode`, `selftest passed`.

- [ ] **Step 5: Live check of the sheet read (read only)**

Run: `cd scrape && /Users/shubhamkr/blowup/.venv/bin/python -c "import scheduled_sweep as s; d=s.load_sheet(); print(len(d['pins']), len(d['keywords']), d['top_n'])"`
Expected: `19 72 10` (or the sheet's current counts if the owner changed it since 2026-12-17).

- [ ] **Step 6: Commit**

```bash
git add scrape/scheduled_sweep.py
git commit -m "feat: sweep reads PINs and keywords via the bridge and geocodes PINs politely

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: The run — rotation, ceiling, block stop, breaker, files

**Files:**
- Modify: `scrape/scheduled_sweep.py`

**Interfaces:**
- Consumes: Tasks 2–3 (`change_state`, `reserve_request`, `update_state`); `bh.search`; `raw_response_model.extract_rows(raw, keyword, *, region, city, pin_code, area, timestamp=None, source="App", platform="Blinkit") -> list[dict]`, `write_csv(rows, path)`.
- Produces:
  - `blinkit_search(keyword, location) -> (status_code: int, data: dict | None)`
  - `pick_keywords(keywords: list, cursor: int, n: int) -> list`
  - `run(sheet, cfg, run_id, *, search_fn=blinkit_search, lookup=None, sleep=time.sleep, clock=now) -> dict` — the `runs.jsonl` record: `run_id, start, end, keywords, pins, rows, status, blinkit_requests, nominatim_requests, left_out, errors, error`
  - `append_record(record: dict) -> None` (one line to `DIR/runs.jsonl`)
  - `resume() -> None`
  - Files: `DIR/runs/<run_id>.csv`, `DIR/runs/<run_id>.json`, one line appended to `DIR/runs.jsonl`
  - State keys: `cursor`, `requests` (`{"YYYY-MM-DD": n}`, last 7 days), `consecutive_failures`, `pause_until`, `tripped` (`{"at", "error"}` or None)

- [ ] **Step 1: Write the failing tests**

Add above `selftest()`:

```python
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
    # Nominatim throttling leaves PINs out but never counts as a Blinkit block
    write_json(GEOCODE_CACHE, {})

    def throttled(pin, city):
        raise Throttled("Nominatim HTTP 429")

    rec = run(_SHEET, load_config(), "b5", search_fn=ok, lookup=throttled, sleep=nosleep)
    assert rec["status"] == "partial" and len(rec["left_out"]) == 3 and rec["blinkit_requests"] == 0
    assert load_state()["consecutive_failures"] == 0 and not load_state().get("pause_until")
```

- [ ] **Step 2: Run to see it fail**

Run: `/Users/shubhamkr/blowup/.venv/bin/python scrape/scheduled_sweep.py --selftest`
Expected: `ok _t_config_and_lock`, `ok _t_geocode`, then FAIL with `NameError: name 'run' is not defined`.

- [ ] **Step 3: Implement**

Add `from raw_response_model import extract_rows, write_csv` under `import blinkit_httpx as bh`.

Insert after `geocode_pins()`:

```python
def blinkit_search(keyword, location):
    """(HTTP status, parsed JSON or None) for one Blinkit search."""
    r = bh.search(keyword, location)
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


def run(sheet, cfg, run_id, *, search_fn=blinkit_search, lookup=None, sleep=time.sleep, clock=now):
    """One sweep run. Saves its rows, a runs.jsonl record and state; returns the record."""
    start = clock()
    pins = [p for p in sheet["pins"] if p["pin"] not in cfg["exclude_pins"]]
    keywords = [k for k in sheet["keywords"] if k["keyword"] not in cfg["exclude_keywords"]]

    def advance(state):
        # The cursor moves at the start: a run cut short does not retry its keywords; they come round next pass.
        cursor = state.get("cursor", 0)
        state["cursor"] = (cursor + min(cfg["keywords_per_run"], len(keywords))) % max(len(keywords), 1)
        return cursor

    chosen = pick_keywords(keywords, change_state(advance), cfg["keywords_per_run"])
    found, geo_requests, left_out = geocode_pins(pins, lookup=lookup or nominatim, sleep=sleep)
    pairs = [(p, k) for p in pins if p["pin"] in found for k in chosen]
    random.shuffle(pairs)

    rows, errors, requests, status, error = [], 0, 0, None, ""
    for i, (p, k) in enumerate(pairs):
        if i:
            sleep(random.uniform(*GAP_S))
        if not reserve_request(clock().date().isoformat(), cfg["daily_request_cap"]):
            status, error = "capped", f"daily ceiling of {cfg['daily_request_cap']} Blinkit requests reached"
            break
        requests += 1
        where = f"{k['keyword']} @ {p['pin']}"
        try:
            code, data = search_fn(k["keyword"], found[p["pin"]])
        except httpx.HTTPError as exc:
            errors += 1
            log(f"{where}: {exc!r}")
            continue
        if code in (403, 429) or data is None:
            status, error = "blocked", f"HTTP {code}{'' if data is not None else ', not JSON'} for {where}"
            break
        got = [r for r in extract_rows(data, k["keyword"], region=p["region"], city=p["city"], pin_code=p["pin"],
                                       area=p["area"], source="API")
               if str(r["Slot"]).isdigit() and 1 <= int(r["Slot"]) <= sheet["top_n"]]
        if code != 200 or not got:
            errors += 1
            log(f"{where}: HTTP {code}, {len(got)} product rows")
            continue
        for r in got:
            r["Category"], r["Run ID"] = k["category"], run_id
        rows.extend(got)
    if status is None:
        status = "partial" if errors or left_out else "done"

    failed = status == "blocked" or errors * 2 > requests > 0

    def settle(state):  # one locked step: count, pause and trip can't be lost to a concurrent write
        if failed:
            state["consecutive_failures"] = state.get("consecutive_failures", 0) + 1
        elif status in ("done", "capped"):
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

    runs_dir = DIR / "runs"
    runs_dir.mkdir(parents=True, exist_ok=True)
    write_csv(rows, runs_dir / f"{run_id}.csv")
    write_json(runs_dir / f"{run_id}.json", rows)
    record = {
        "run_id": run_id, "start": start.isoformat(timespec="seconds"), "end": clock().isoformat(timespec="seconds"),
        "keywords": [k["keyword"] for k in chosen], "pins": len({r["PIN code"] for r in rows}), "rows": len(rows),
        "status": status, "blinkit_requests": requests, "nominatim_requests": geo_requests,
        "left_out": left_out, "errors": errors, "error": error,
    }
    append_record(record)
    log(f"Run {run_id}: {status}, {len(rows)} rows, {requests} Blinkit + {geo_requests} Nominatim requests"
        + (f"; {error}" if error else ""))
    return record


def resume():
    update_state(tripped=None, pause_until=None, consecutive_failures=0)
```

- [ ] **Step 4: Run to see it pass**

Run: `/Users/shubhamkr/blowup/.venv/bin/python scrape/scheduled_sweep.py --selftest`
Expected: `ok` for `_t_config_and_lock`, `_t_geocode`, `_t_run`, `_t_breaker`, then `selftest passed`.

- [ ] **Step 5: Commit**

```bash
git add scrape/scheduled_sweep.py
git commit -m "feat: sweep run with keyword rotation, daily ceiling, block stop and circuit breaker

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Day planning, tick, Run now and the CLI

**Files:**
- Modify: `scrape/scheduled_sweep.py`

**Interfaces:**
- Consumes: Tasks 2–4.
- Produces:
  - `plan_day(cfg, day: date, rng=random) -> {"date": "YYYY-MM-DD", "slots": {"HH:MM": {"start": iso, "status": "planned"} | {"status": "skipped"}}}`
  - `due_slot(plan, t: datetime) -> str | None` (marks slots over 2 h late `missed`)
  - `new_run_id(t: datetime) -> str` (`YYYY-MM-DD_HHMMSS`)
  - `start_run(run_id, lock) -> dict` (reloads the sheet, runs, always closes the lock; on any exception appends a `status: "error"` record with the reason, then re-raises)
  - `tick(clock=now, runner=None, rng=random) -> str` (one of `"off"`, `"paused"`, `"nothing due"`, `"run already in progress"`, `"ran slot HH:MM"`)
  - `replan_today(cfg, clock=now, rng=random) -> None` (re-plans today; `ran`/`running`/`failed`/`missed` slots keep their status) — added by the owner-approved Task 5 fix, `.superpowers/sdd/task-5-fix.md`; `tick` decides in one `change_state` step
  - `run_now(runner=None) -> str` (`"breaker tripped: …"`, `"run already in progress"`, `"ran"`)
  - Slot statuses: `planned`, `skipped`, `missed`, `running` (lock taken, run going), `ran`, `failed` (the run raised; not retried)
  - CLI: `--tick`, `--now`, `--resume`, `--selftest`

- [ ] **Step 1: Write the failing test**

Add above `selftest()`:

```python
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
    # The real start_run is used: selftest points BRIDGE_ENV at a missing file and there is no sheet copy.
    save_config({**DEFAULT_CONFIG, "enabled": True, "run_times": ["10:00"], "max_delay_min": 0})
    update_state(plan=None)
    try:
        tick(clock=lambda: at("10:01"), rng=fixed)
    except RuntimeError:
        pass
    else:
        raise AssertionError("expected RuntimeError from start_run")
    assert load_state()["plan"]["slots"]["10:00"]["status"] == "failed"
    last = json.loads((DIR / "runs.jsonl").read_text(encoding="utf-8").splitlines()[-1])
    assert last["run_id"] == "2026-01-05_100100" and last["status"] == "error" and "sheet" in last["error"]
    assert lock_holder() is None                                          # the lock was released
    assert tick(clock=lambda: at("10:16"), rng=fixed) == "nothing due"
```

- [ ] **Step 2: Run to see it fail**

Run: `/Users/shubhamkr/blowup/.venv/bin/python scrape/scheduled_sweep.py --selftest`
Expected: earlier tests `ok`, then FAIL with `NameError: name 'plan_day' is not defined`.

- [ ] **Step 3: Implement planning, tick and Run now**

Insert after `resume()`:

```python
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


def new_run_id(t):
    return t.strftime("%Y-%m-%d_%H%M%S")


def start_run(run_id, lock):
    started = now().isoformat(timespec="seconds")
    try:
        return run(get_sheet(fresh=True), load_config(), run_id)
    except Exception as exc:
        # A crash or a failed start shows in the runs table instead of vanishing. Counts are unknown here,
        # and an error never counts toward the breaker (it is not a Blinkit failure).
        append_record({"run_id": run_id, "start": started, "end": now().isoformat(timespec="seconds"),
                       "keywords": [], "pins": 0, "rows": 0, "status": "error", "blinkit_requests": 0,
                       "nominatim_requests": 0, "left_out": [], "errors": 0, "error": repr(exc)})
        raise
    finally:
        lock.close()


def set_slot(date, key, status):
    """Set one slot's status, if today's plan still has it (the portal may have replanned meanwhile)."""
    def apply(state):
        plan = state.get("plan") or {}
        if plan.get("date") == date and key in plan.get("slots", {}):
            plan["slots"][key]["status"] = status
    change_state(apply)


def tick(clock=now, runner=None, rng=random):
    """launchd entry: run a due slot if the schedule is on, not paused or tripped, and no run is going."""
    cfg, state, t = load_config(), load_state(), clock()
    if not cfg["enabled"] or state.get("tripped"):
        return "off"
    if state.get("pause_until") and t < datetime.fromisoformat(state["pause_until"]):
        return "paused"
    plan = state.get("plan")
    if not plan or plan.get("date") != t.date().isoformat():
        plan = plan_day(cfg, t.date(), rng=rng)
    key = due_slot(plan, t)
    update_state(plan=plan)
    if key is None:
        return "nothing due"
    run_id = new_run_id(t)
    lock = take_lock(run_id)
    if lock is None:
        return "run already in progress"
    set_slot(plan["date"], key, "running")
    try:
        (runner or start_run)(run_id, lock)
    except Exception:
        set_slot(plan["date"], key, "failed")
        raise
    set_slot(plan["date"], key, "ran")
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
```

- [ ] **Step 4: Finish `main()`**

Replace the body of `main()` after `args = ap.parse_args()` with:

```python
    if args.selftest:
        return selftest()
    if args.resume:
        resume()
        return log("Resumed: breaker and pause cleared.")
    try:
        log(tick() if args.tick else run_now())
    except Exception as exc:  # launchd has no one watching: leave a readable line before the traceback
        log(f"Run failed: {exc!r}")
        raise
```

- [ ] **Step 5: Run to see it pass**

Run: `/Users/shubhamkr/blowup/.venv/bin/python scrape/scheduled_sweep.py --selftest`
Expected: `ok` for `_t_config_and_lock`, `_t_geocode`, `_t_run`, `_t_breaker`, `_t_tick`, then `selftest passed`.

- [ ] **Step 6: CLI smoke (no Blinkit requests: schedule is off)**

Run: `/Users/shubhamkr/blowup/.venv/bin/python scrape/scheduled_sweep.py --tick`
Expected: one line ending `off`.

- [ ] **Step 7: Commit**

```bash
git add scrape/scheduled_sweep.py
git commit -m "feat: irregular day planning, tick and Run now for the scheduled sweep

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Portal Schedule section

**Files:**
- Modify: `blinkit_portal/portal.py`

**Interfaces:**
- Consumes: `scheduled_sweep` (`DIR`, `load_config`, `save_config`, `validate_config`, `load_state`, `update_state`, `lock_holder`, `get_sheet`, `load_sheet`, `write_json`, `read_json`, `resume`, `now`); `raw_response_model.COLUMNS`.
- Produces endpoints (all behind the existing Basic auth):
  - `GET /schedule` → `{"config", "sheet" | null, "sheet_error", "running" | null, "tripped" | null, "pause_until" | null, "requests_today", "plan" | null, "runs": [record, newest first, max 100]}`
  - `POST /schedule` (body = config) → same payload, or 400 `{"error"}`
  - `POST /schedule/run` → `{"started": true}` or 409 `{"error"}`
  - `POST /schedule/resume` → payload
  - `POST /schedule/reload` → payload (with `sheet_error` set if the bridge failed)
  - `GET /sweeps/<YYYY-MM-DD_HHMMSS>.<csv|json>` and `GET /sweeps/all.<csv|json>` → attachment

- [ ] **Step 1: Imports and constants**

Add `import io` after `import hmac` and `import threading` after `import sys` in the import block, and add after `TYPES = {...}`:

```python
sys.path.insert(0, str(SCRIPT.parent))
import httpx  # noqa: E402
import scheduled_sweep as sweep  # noqa: E402
from raw_response_model import COLUMNS  # noqa: E402

SWEEP_SCRIPT = SCRIPT.parent / "scheduled_sweep.py"
SWEEP_FILE_RE = re.compile(r"^(\d{4}-\d{2}-\d{2}_\d{6}|all)\.(csv|json)$")
```

- [ ] **Step 2: Payload helpers**

Add after `build_argv()`:

```python
def recent_runs(limit=100):
    """Newest first. A line that does not parse (half-written by a crash) is skipped, so the page always loads."""
    try:
        lines = (sweep.DIR / "runs.jsonl").read_text(encoding="utf-8").splitlines()[-limit:]
    except FileNotFoundError:
        return []
    runs = []
    for line in reversed(lines):
        try:
            runs.append(json.loads(line))
        except ValueError:
            continue
    return runs


def schedule_payload(sheet_error=""):
    sheet = None
    try:
        sheet = sweep.get_sheet(fresh=not (sweep.DIR / "sheet.json").exists())
    except RuntimeError as exc:
        sheet_error = sheet_error or str(exc)
    state = sweep.load_state()
    return {
        "config": sweep.load_config(), "sheet": sheet, "sheet_error": sheet_error,
        "running": sweep.lock_holder(), "tripped": state.get("tripped"), "pause_until": state.get("pause_until"),
        "requests_today": state.get("requests", {}).get(sweep.now().date().isoformat(), 0),
        "plan": state.get("plan"), "runs": recent_runs(),
    }
```

- [ ] **Step 3: GET routes**

In `do_GET`, before the final `self.send(404, ...)`, add:

```python
        if self.path == "/schedule":
            return self.send(200, json.dumps(schedule_payload()))
        if self.path.startswith("/sweeps/"):
            return self.send_sweep(unquote(self.path[len("/sweeps/"):]))
```

Add this method to `Handler`:

```python
    def send_sweep(self, name):
        m = SWEEP_FILE_RE.match(name)
        if not m:
            return self.send(404, json.dumps({"error": "Not found"}))
        run_id, kind = m.groups()
        runs_dir = sweep.DIR / "runs"
        disposition = {"Content-Disposition": f'attachment; filename="sweep_{name}"'}
        if run_id != "all":
            path = runs_dir / name
            if not path.is_file():
                return self.send(404, json.dumps({"error": "Not found"}))
            return self.send(200, path.read_bytes(), TYPES[kind], disposition)
        rows = []
        for f in sorted(runs_dir.glob("*.json")):
            rows.extend(sweep.read_json(f, []))
        if kind == "json":
            return self.send(200, json.dumps(rows, ensure_ascii=False, indent=1), TYPES[kind], disposition)
        buf = io.StringIO()
        writer = csv.DictWriter(buf, fieldnames=COLUMNS, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(rows)
        return self.send(200, "﻿" + buf.getvalue(), TYPES[kind], disposition)
```

- [ ] **Step 4: POST routes**

Replace the whole `do_POST` method with:

```python
    def do_POST(self):
        if not self.authorized():
            return self.deny()
        routes = {"/run": self.post_run, "/schedule": self.post_schedule, "/schedule/run": self.post_schedule_run,
                  "/schedule/resume": self.post_resume, "/schedule/reload": self.post_reload}
        if self.path not in routes:
            return self.send(404, json.dumps({"error": "Not found"}))
        try:
            data = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        except ValueError as exc:  # JSONDecodeError is a ValueError too
            return self.send(400, json.dumps({"error": str(exc)}))
        return routes[self.path](data)

    def post_run(self, data):
        try:
            argv, query = build_argv(data if isinstance(data, dict) else {})
        except ValueError as exc:
            return self.send(400, json.dumps({"error": str(exc)}))

        started = time.time()
        try:
            proc = subprocess.run(argv, cwd=OUT_DIR, capture_output=True, text=True, timeout=300)
            code, output = proc.returncode, proc.stdout + proc.stderr
        except subprocess.TimeoutExpired as exc:
            partial = (exc.stdout or b"") + (exc.stderr or b"")
            code = -1
            output = (partial.decode(errors="replace") if isinstance(partial, bytes) else partial) + "\n[Timed out after 300s]"

        safe = query.replace(" ", "_")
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

    def post_schedule(self, data):
        try:
            cfg = sweep.validate_config(data)
        except ValueError as exc:
            return self.send(400, json.dumps({"error": str(exc)}))
        old = sweep.load_config()
        sweep.save_config(cfg)
        if (cfg["run_times"], cfg["max_delay_min"]) != (old["run_times"], old["max_delay_min"]):
            sweep.replan_today(cfg)  # new times; slots already run today keep their status
        self.send(200, json.dumps(schedule_payload()))

    def post_schedule_run(self, data):
        if sweep.load_state().get("tripped"):
            return self.send(409, json.dumps({"error": "The breaker has tripped. Press Resume first."}))
        if sweep.lock_holder() is not None:
            return self.send(409, json.dumps({"error": "A run is already in progress."}))
        sweep.DIR.mkdir(parents=True, exist_ok=True)
        with open(sweep.DIR / "sweep.log", "a", encoding="utf-8") as out:
            proc = subprocess.Popen([PYTHON, str(SWEEP_SCRIPT), "--now"], cwd=OUT_DIR, stdout=out,
                                    stderr=subprocess.STDOUT, start_new_session=True)
        threading.Thread(target=proc.wait, daemon=True).start()  # reap it when it ends
        self.send(200, json.dumps({"started": True}))

    def post_resume(self, data):
        sweep.resume()
        self.send(200, json.dumps(schedule_payload()))

    def post_reload(self, data):
        error = ""
        try:
            sweep.write_json(sweep.DIR / "sheet.json", sweep.load_sheet())
        except (OSError, KeyError, ValueError, RuntimeError, httpx.HTTPError) as exc:
            error = f"Reload from sheet failed: {exc!r}"
        self.send(200, json.dumps(schedule_payload(error)))
```

`post_run` is the old `do_POST` body after input validation, unchanged.

- [ ] **Step 5: CSS**

Add before `</style>` in `PAGE`:

```css
 h2.sec{font-size:1.2rem;margin:2.5rem 0 .8rem;padding-top:1rem;border-top:1px solid #ddd}
 .mini{padding:.2rem .6rem;font-weight:400;background:#666;margin:0 .3rem}
 .checks{display:flex;flex-wrap:wrap;gap:.3rem 1rem;margin:.4rem 0;align-items:center}
 .checks label{flex-direction:row;gap:.3rem;color:#1d1d1f;font-size:.85rem}
 .times span{display:inline-flex;align-items:center;margin:.2rem .6rem .2rem 0}
 .times input{margin:0}
 select{font:inherit;padding:.3rem;border-radius:6px}
```

- [ ] **Step 6: HTML**

Replace `<div id="result"></div>` in `PAGE` with:

```html
<div id="result"></div>
<h2 class="sec">Schedule</h2>
<div id="sched"><p>Loading…</p></div>
```

- [ ] **Step 7: JavaScript**

Add before `</script>` in `PAGE`:

```js
const sched = document.getElementById('sched');
let S = null, note = null;
async function api(path, body) {
  const opt = body === undefined ? {} : {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(body)};
  const r = await fetch(path, opt), d = await r.json();
  if (!r.ok || d.error) throw new Error(d.error || ('HTTP ' + r.status));
  return d;
}
function say(text, ok) { note.textContent = text; note.className = ok ? 'ok' : 'bad'; }
async function loadSched() {
  try { S = await api('/schedule'); drawSched(); }
  catch (e) { sched.replaceChildren(el('p', 'Schedule unavailable: ' + e.message, 'bad')); }
}
function inp(type, value, attrs) { const i = el('input'); i.type = type; i.value = value; Object.assign(i, attrs || {}); return i; }
function field(label, input) { const l = el('label', label); l.append(input); return l; }
function btn(text, cls) { const b = el('button', text, cls); b.type = 'button'; return b; }
function checks(title, items, key, label, group, excluded) {
  const fs = el('fieldset'); fs.append(el('legend', title));
  const groups = {};
  items.forEach(it => (groups[it[group]] ||= []).push(it));
  Object.entries(groups).forEach(([g, list]) => {
    const d = el('div', undefined, 'checks'); d.append(el('strong', g));
    list.forEach(it => {
      const cb = inp('checkbox', ''); cb.checked = !excluded.includes(it[key]); cb.dataset.kind = key; cb.dataset.key = it[key];
      const l = el('label'); l.append(cb, label(it)); d.append(l);
    });
    fs.append(d);
  });
  return fs;
}
function drawSched(msg, ok) {
  const c = S.config, parts = [];
  note = el('p'); if (msg) say(msg, ok); parts.push(note);
  if (S.sheet_error) parts.push(el('p', S.sheet_error, 'bad'));
  if (S.tripped) {
    const p = el('p', `Stopped after repeated failures at ${S.tripped.at}: ${S.tripped.error} `, 'bad');
    const b = btn('Resume'); b.onclick = async () => { try { S = await api('/schedule/resume', {}); drawSched('Resumed.', true); } catch (e) { say(e.message); } };
    p.append(b); parts.push(p);
  }
  const next = S.plan ? Object.values(S.plan.slots).filter(s => s.status === 'planned').map(s => s.start).sort()[0] : null;
  parts.push(el('p', [c.enabled ? 'Schedule is on.' : 'Schedule is off.',
    S.running ? `Running since ${S.running.since} (PID ${S.running.pid}).` : '',
    S.pause_until ? `Paused until ${S.pause_until}.` : '',
    next ? `Next planned run: ${next}.` : '',
    `Blinkit requests today: ${S.requests_today} of ${c.daily_request_cap}.`].filter(Boolean).join(' ')));

  const f = el('form');
  const on = inp('checkbox', ''); on.checked = c.enabled;
  const onl = el('label'); onl.style.flexDirection = 'row'; onl.style.gap = '.4rem'; onl.append(on, 'Schedule on');
  const kpr = inp('number', c.keywords_per_run, {min: 1, max: 10, required: true});
  const delay = inp('number', c.max_delay_min, {min: 0, max: 180, required: true});
  const cap = inp('number', c.daily_request_cap, {min: 1, max: 500, required: true});
  const g = el('div', undefined, 'grid');
  g.append(onl, field('Keywords per run', kpr), field('Max random delay (minutes)', delay), field('Daily Blinkit request ceiling', cap));
  const tbox = el('div', undefined, 'times');
  const addTime = v => { const row = el('span'), t = inp('time', v, {required: true}), x = btn('Remove', 'mini');
    x.onclick = () => row.remove(); row.append(t, x); tbox.append(row); };
  c.run_times.forEach(addTime);
  const add = btn('Add time', 'mini'); add.onclick = () => addTime('12:00');
  const fs = el('fieldset'); fs.append(el('legend', 'Settings'), g, el('p', 'Run times (India time):', 'hint'), tbox, add);
  f.append(fs);
  if (S.sheet) {
    f.append(checks(`PINs (${S.sheet.pins.length})`, S.sheet.pins, 'pin', p => `${p.pin} ${p.area}`, 'region', c.exclude_pins));
    f.append(checks(`Keywords (${S.sheet.keywords.length})`, S.sheet.keywords, 'keyword', k => k.keyword, 'category', c.exclude_keywords));
  }
  const save = el('button', 'Save'), runNow = btn('Run now'), reload = btn('Reload from sheet', 'mini');
  f.append(save, ' ', runNow, ' ', reload);
  f.onsubmit = async ev => {
    ev.preventDefault();
    const ex = kind => [...f.querySelectorAll(`input[data-kind="${kind}"]`)].filter(x => !x.checked).map(x => x.dataset.key);
    const body = {enabled: on.checked, keywords_per_run: kpr.value, max_delay_min: delay.value, daily_request_cap: cap.value,
      run_times: [...tbox.querySelectorAll('input')].map(i => i.value),
      exclude_pins: S.sheet ? ex('pin') : c.exclude_pins, exclude_keywords: S.sheet ? ex('keyword') : c.exclude_keywords};
    try { S = await api('/schedule', body); drawSched('Saved.', true); } catch (e) { say('Not saved: ' + e.message); }
  };
  runNow.onclick = async () => {
    try { await api('/schedule/run', {}); say('Started. Each keyword takes about 25 minutes; reload the page to follow it.', true); setTimeout(loadSched, 3000); }
    catch (e) { say(e.message); }
  };
  reload.onclick = async () => { try { S = await api('/schedule/reload', {}); drawSched('Reloaded from the sheet.', true); } catch (e) { say(e.message); } };
  parts.push(f);

  const kind = el('select'); ['csv', 'json'].forEach(k => { const o = el('option', k.toUpperCase()); o.value = k; kind.append(o); });
  const dl = name => { location.href = `/sweeps/${encodeURIComponent(name)}.${kind.value}`; };
  const all = btn('Download all', 'mini'); all.onclick = () => dl('all');
  const bar = el('div', undefined, 'tbar'); bar.append('File type:', kind, all);
  parts.push(el('h2', `Runs (${S.runs.length})`), bar);
  if (S.runs.length) {
    const t = el('table'), hr = el('tr'), tbody = el('tbody');
    ['Run', 'Status', 'Keywords', 'PINs', 'Rows', 'Requests', 'Left out / error', ''].forEach(h => hr.append(el('th', h)));
    S.runs.forEach(r => {
      const tr = el('tr');
      [r.run_id, r.status, r.keywords.join(', '), r.pins, r.rows, `${r.blinkit_requests} Blinkit + ${r.nominatim_requests} geo`,
       [r.error, ...r.left_out].filter(Boolean).join('; ')].forEach(v => tr.append(el('td', v)));
      const b = btn('Download', 'mini'); b.onclick = () => dl(r.run_id);
      const td = el('td'); td.append(b); tr.append(td); tbody.append(tr);
    });
    const thead = el('thead'); thead.append(hr); t.append(thead, tbody);
    const wrap = el('div', undefined, 'twrap'); wrap.append(t); parts.push(wrap);
  }
  sched.replaceChildren(...parts);
}
loadSched();
```

`PAGE` is a plain (not f-) Python string: the JavaScript above contains no backslashes, so paste it as is.

- [ ] **Step 8: Check the portal starts and the existing checks still pass**

Run (portal on a spare port, no password):

```bash
cd /Users/shubhamkr/blowup && PORT=8791 .venv/bin/python blinkit_portal/portal.py > "$CLAUDE_JOB_DIR/tmp/portal.log" 2>&1 &
PORTAL=$!; sleep 2; B=http://127.0.0.1:8791
curl -s -o /dev/null -w 'GET / %{http_code}\n' $B/
curl -s -X POST -H 'Content-Type: application/json' -d '{"query":""}' $B/run; echo
curl -s -X POST -H 'Content-Type: application/json' -d '{"query":"x","pin_code":"12ab"}' $B/run; echo
curl -s -o /dev/null -w 'traversal %{http_code}\n' --path-as-is $B/files/../render.yaml
curl -s -o /dev/null -w 'sweep traversal %{http_code}\n' --path-as-is $B/sweeps/../config.json
curl -s $B/schedule | .venv/bin/python -c "import json,sys; d=json.load(sys.stdin); print(len(d['sheet']['pins']), len(d['sheet']['keywords']), d['config']['enabled'], d['sheet_error'])"
curl -s -X POST -H 'Content-Type: application/json' -d '{"run_times":["25:00"]}' $B/schedule; echo
kill $PORTAL
```

Expected:
```
GET / 200
{"error": "Query is required (max 100 characters)."}
{"error": "PIN code must be exactly 6 digits."}
traversal 404
sweep traversal 404
19 72 False
{"error": "Run times must be 1 to 12 times written as HH:MM (24-hour)."}
```
(The PIN and keyword counts follow the live sheet.)

- [ ] **Step 9: A half-written runs.jsonl line does not break the Schedule section**

Run:

```bash
cd /Users/shubhamkr/blowup && .venv/bin/python -c "
import sys, tempfile, pathlib
sys.path.insert(0, 'blinkit_portal')
import portal, scheduled_sweep as s
d = pathlib.Path(tempfile.mkdtemp()); s.DIR = d
(d / 'runs.jsonl').write_text('{\"run_id\": \"a\"}\n{\"run_id\": \"b\", \"st')
print([r['run_id'] for r in portal.recent_runs()])"
```

Expected: `['a']`

- [ ] **Step 10: Commit**

```bash
git add blinkit_portal/portal.py
git commit -m "feat: portal Schedule section for the scheduled sweep

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: launchd job and live verification

**Files:**
- Create: `scrape/com.blowup.blinkit-sweep.plist`

**Interfaces:**
- Consumes: the `--tick` CLI (Task 5), the portal endpoints (Task 6).

- [ ] **Step 1: Write the plist**

Create `scrape/com.blowup.blinkit-sweep.plist`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.blowup.blinkit-sweep</string>
  <key>ProgramArguments</key>
  <array>
    <string>/Users/shubhamkr/blowup/.venv/bin/python</string>
    <string>/Users/shubhamkr/blowup/scrape/scheduled_sweep.py</string>
    <string>--tick</string>
  </array>
  <key>WorkingDirectory</key><string>/Users/shubhamkr/blowup/scrape</string>
  <key>StartInterval</key><integer>900</integer>
  <key>StandardOutPath</key><string>/Users/shubhamkr/blowup/scrape/sweeps/sweep.log</string>
  <key>StandardErrorPath</key><string>/Users/shubhamkr/blowup/scrape/sweeps/sweep.log</string>
</dict>
</plist>
```

Run: `plutil -lint scrape/com.blowup.blinkit-sweep.plist`
Expected: `scrape/com.blowup.blinkit-sweep.plist: OK`

- [ ] **Step 2: Live checks (spec section 5, about 8 Blinkit requests in total)**

Start the portal as in Task 6 Step 8 (`PORT=8791`, `B=http://127.0.0.1:8791`), then:

1. **Selftest:** `.venv/bin/python scrape/scheduled_sweep.py --selftest` → `selftest passed` (spec tests 1, 7, 8).
2. **Sheet:** `GET /schedule` shows 19 PINs and 72 keywords (spec test 2).
3. **One real run** (spec test 3): save a config with `keywords_per_run` 1 and every PIN excluded except `110017`, `400050`, `560034`:
   ```bash
   curl -s $B/schedule | .venv/bin/python -c "
   import json,sys; d=json.load(sys.stdin); keep={'110017','400050','560034'}
   c=d['config']; c['exclude_pins']=[p['pin'] for p in d['sheet']['pins'] if p['pin'] not in keep]
   print(json.dumps(c))" > "$CLAUDE_JOB_DIR/tmp/cfg.json"
   curl -s -X POST -H 'Content-Type: application/json' --data-binary @"$CLAUDE_JOB_DIR/tmp/cfg.json" $B/schedule > /dev/null
   curl -s -X POST -H 'Content-Type: application/json' -d '{}' $B/schedule/run; echo
   curl -s -X POST -H 'Content-Type: application/json' -d '{}' $B/schedule/run; echo
   ```
   Expected: first `{"started": true}`; second either `{"error": "A run is already in progress."}` or, if the first child had not taken the lock yet, `{"started": true}` followed by a `run already in progress` line in `scrape/sweeps/sweep.log`. Either way exactly one new line appears in `runs.jsonl` (spec test 5, second half).
   Wait about 4 minutes (two 30–120 s gaps), then check `runs.jsonl`'s last line: `status` `done`, `rows` 30, `pins` 3, `blinkit_requests` 3. Download `/sweeps/<run_id>.csv` and `/sweeps/<run_id>.json` and `/sweeps/all.csv`: HTTP 200, the CSV header equals `raw_response_model.COLUMNS`, Region/City/PIN code/Area/Category are filled.
4. **Lock after kill -9** (spec test 5, first half, no Blinkit requests):
   ```bash
   cd scrape && ../.venv/bin/python -c "import scheduled_sweep as s, time; h=s.take_lock('k'); time.sleep(60)" &
   HOLDER=$!; sleep 2; ../.venv/bin/python -c "import scheduled_sweep as s; print(s.lock_holder())"
   kill -9 $HOLDER; sleep 1; ../.venv/bin/python -c "import scheduled_sweep as s; print(s.lock_holder(), s.take_lock('after') is not None)"
   ```
   Expected: first print shows `{'pid': …, 'run_id': 'k', …}`; after the kill: `None True`.
5. **Ceiling** (spec test 6): read `requests_today` from `GET /schedule` as N, save the same config with `daily_request_cap` = N + 2, then `POST /schedule/run`. After about 3 minutes `runs.jsonl` shows `status` `capped`, `blinkit_requests` 2. A second `POST /schedule/run` adds a `capped` record with `blinkit_requests` 0.
6. **Tick** (spec test 4): save the config with `daily_request_cap` 100, `enabled` true, `max_delay_min` 0 and `run_times` set to the current India time minus 1 minute; run `.venv/bin/python scrape/scheduled_sweep.py --tick`. Expected `ran slot HH:MM` (3 Blinkit requests). If it prints `nothing due`, the slot drew the 1-in-7 skip: `GET /schedule` shows it `skipped`; save again (which replans) and repeat. Then save with `enabled` false and run `--tick` again: expected `off`.
7. **Existing checks:** Task 6 Step 8 commands give the same output (spec test 9).
8. **Restore:** save `DEFAULT_CONFIG` (schedule off, no exclusions) through `POST /schedule`; stop the portal.

- [ ] **Step 3: Install the launchd job (schedule stays off)**

```bash
mkdir -p /Users/shubhamkr/blowup/scrape/sweeps
cp /Users/shubhamkr/blowup/scrape/com.blowup.blinkit-sweep.plist ~/Library/LaunchAgents/
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.blowup.blinkit-sweep.plist
launchctl print gui/$(id -u)/com.blowup.blinkit-sweep | grep -E "state|run interval"
```

Expected: the job is listed with `run interval = 900 seconds`. After 15 minutes, `tail -1 scrape/sweeps/sweep.log` ends with `off`.

To remove it later: `launchctl bootout gui/$(id -u)/com.blowup.blinkit-sweep && rm ~/Library/LaunchAgents/com.blowup.blinkit-sweep.plist`.

- [ ] **Step 4: Commit**

```bash
git add scrape/com.blowup.blinkit-sweep.plist
git commit -m "feat: launchd job that ticks the scheduled sweep every 15 minutes

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## Spec coverage

| Spec item | Task |
|---|---|
| 2 PINs, keywords from the sheet via bridge setup | 3 |
| 3 volume, daily ceiling, geocoding budget | 3, 4 |
| 4.1 load_sheet, run, geocoding, ceiling, block stop, breaker, tick, --now, --selftest, lock | 2–5 |
| 4.1 files config/state/run.lock/runs/runs.jsonl/sweep.log | 2, 4, 6, 7 |
| 4.2 portal Schedule section and endpoints | 6 |
| 4.3 launchd job, starts off | 7 |
| 5 testing 1–9 | 2–7 (Task 7 Step 2 maps each) |
| 6 atta context removed | 1 |
