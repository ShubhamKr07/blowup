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

import blinkit_httpx as bh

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
