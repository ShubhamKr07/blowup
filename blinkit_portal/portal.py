"""Local portal to configure and run blinkit_httpx.py, and to set up the scheduled sweep. Stdlib plus httpx.

Run locally with the project venv (system Python gets 403s from Blinkit):
    .venv/bin/python blinkit_portal/portal.py   then open http://127.0.0.1:8787/
Listens on 127.0.0.1 only. Optional: PORT (default 8787); PORTAL_PASSWORD turns on HTTP Basic auth (any username).
"""
import base64
import csv
import hmac
import http.client
import io
import json
import math
import os
import re
import secrets
import shlex
import signal
import statistics
import subprocess
import sys
import threading
import time
from datetime import datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote

SCRIPT = Path(__file__).resolve().parent.parent / "scrape" / "blinkit_httpx.py"
PYTHON = sys.executable  # same interpreter (and httpx) that runs the portal
OUT_DIR = SCRIPT.parent.resolve()
PORT = int(os.environ.get("PORT", 8787))
HOST = "127.0.0.1"
PASSWORD = os.environ.get("PORTAL_PASSWORD", "")
FILE_RE = re.compile(r"^response_[A-Za-z0-9_.\-]+\.(json|txt|csv)$")
TYPES = {"json": "application/json", "txt": "text/plain", "csv": "text/csv"}
sys.path.insert(0, str(SCRIPT.parent))
import httpx  # noqa: E402
import scheduled_sweep as sweep  # noqa: E402
from raw_response_model import COLUMNS  # noqa: E402

SWEEP_SCRIPT = SCRIPT.parent / "scheduled_sweep.py"
SWEEP_FILE_RE = re.compile(r"^(\d{4}-\d{2}-\d{2}_\d{6}|all)\.(csv|json)$")
STATIC_DIR = (Path(__file__).resolve().parent / "static").resolve()
STATIC_RE = re.compile(r"^[A-Za-z0-9_\-][A-Za-z0-9_.\-]*\.(html|js)$")  # one plain file name, no folders
STATIC_TYPES = {"html": "text/html", "js": "text/javascript"}
PUSH_LOCK = threading.Lock()  # one portal push at a time
DEFAULT_PACE = 1.25  # minutes per Blinkit request until 3 runs have shown the real pace
QUICK_TIMEOUT = 300  # seconds a quick check may run (the same limit as POST /run)
QUICK_POLL = 0.5     # seconds between looks at a running quick check
QUICK_GRACE = 3.0    # seconds a cancelled quick check gets after SIGTERM before SIGKILL
QUICK_LOCK = threading.RLock()  # the job record is changed under this lock
QUICK_PROCS = {}  # job id -> Popen, for the job this portal process started (a picked-up job has none)

def output_files(query, started):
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


def build_argv(data):
    """Validate form data and return the script argv. Raises ValueError on bad input."""
    s = lambda k: str(data.get(k) or "").strip()
    query = s("query")
    if not query or len(query) > 100:
        raise ValueError("Query is required (max 100 characters).")
    try:
        pages = int(s("max_pages") or 5)
    except ValueError:
        raise ValueError("Max pages must be a whole number.")
    if not 1 <= pages <= 50:
        raise ValueError("Max pages must be between 1 and 50.")
    pin = s("pin_code")
    if pin and not re.fullmatch(r"\d{6}", pin):
        raise ValueError("PIN code must be exactly 6 digits.")
    lat, lon = s("lat"), s("lon")
    if bool(lat) != bool(lon):
        raise ValueError("Latitude and longitude must be given together.")
    if lat:
        try:
            if not (-90 <= float(lat) <= 90 and -180 <= float(lon) <= 180):
                raise ValueError
        except ValueError:
            raise ValueError("Latitude/longitude must be valid coordinates.")
    argv = [PYTHON, str(SCRIPT), query, "--max-pages", str(pages)]
    for key, flag in (("pin_code", "--pin-code"), ("city", "--city"), ("region", "--region"), ("area", "--area")):
        value = s(key)
        if len(value) > 100:
            raise ValueError(f"{key} is too long (max 100 characters).")
        if value:
            argv += [flag, value]
    if lat:
        argv += ["--lat", lat, "--lon", lon]
    return argv, query


def recent_runs(limit=100):
    """Newest first. A line that does not parse (half-written by a crash) is skipped, so the page always loads."""
    return list(sweep.run_records().values())[::-1][:limit]


def pace_min_per_request(records):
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


# ---- quick check: one search in the background, one at a time ----------------------------------------------------
# The job lives in scrape/sweeps/quick_job.json (and its output in quick_<id>.log), so a portal restart can pick it up.

def quick_path():
    return sweep.DIR / "quick_job.json"


def quick_load():
    return sweep.read_json(quick_path(), None)


def job_alive(job):
    """True while the job's leader process runs our script in the recorded process group (the script's name and the
    group guard against a reused PID)."""
    try:
        if os.getpgid(job["pid"]) != job["pgid"]:
            return False
        out = subprocess.run(["ps", "-o", "command=", "-p", str(job["pid"])], capture_output=True, text=True, timeout=5).stdout
    except (OSError, subprocess.TimeoutExpired, KeyError):  # ProcessLookupError is an OSError
        return False
    return job.get("script", "\0") in out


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
        if proc is not None:
            proc.poll()  # a leader that died just now is a zombie until reaped
        return
    end = time.time() + QUICK_GRACE
    while time.time() < end:
        if proc is not None:
            proc.poll()  # a finished leader is a zombie, and a zombie keeps its group alive, until it is reaped
        if not group_alive(pgid):
            if proc is not None:
                proc.poll()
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
                if code is not None:  # the leader is gone: no grandchild may keep searching
                    try:
                        os.killpg(job["pgid"], signal.SIGKILL)
                    except (ProcessLookupError, PermissionError):
                        pass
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
                fh.write(f"\n[Timed out after {QUICK_TIMEOUT}s]\n".encode())
            quick_finish(job_id, state="failed")
            kill_group(job["pgid"], proc)
            return
        quick_refresh()
        time.sleep(QUICK_POLL)


def quick_start(argv, query, pages):
    """Start the search; return (job, None), or (None, why) when another quick check is running or today's
    Blinkit requests cannot cover its `pages`. The pages are reserved against the daily limit only here, after
    validation and the one-at-a-time check, so a refused request never costs budget. A quick check that is
    later cancelled or fails keeps its reservation: it may already have sent requests."""
    with QUICK_LOCK:
        job = quick_refresh()
        if job and job["state"] == "running":
            return None, "A quick check is already running."
        day, cap = sweep.now().date().isoformat(), sweep.load_config()["daily_request_cap"]
        if not sweep.reserve_requests(day, cap, pages):
            left = max(0, cap - sweep.load_state().get("requests", {}).get(day, 0))
            return None, f"Not enough of today's Blinkit requests left: this quick check needs {pages}, {left} left."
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
    return job, None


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


def schedule_payload(lists_error=""):
    lists = None
    try:
        lists = sweep.get_lists(fresh=not (sweep.DIR / "lists.json").exists())
    except RuntimeError as exc:
        lists_error = lists_error or str(exc)
    state = sweep.load_state()
    pushed, missing = set(state.get("pushed", [])), set(state.get("files_missing", []))
    t = sweep.now()
    pause = state.get("pause_until")
    if pause and datetime.fromisoformat(pause) <= t:
        pause = None
    plan = state.get("plan")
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
        "plan": plan, "pace_min_per_request": pace, "estimate": estimate(cfg, lists, pace) if lists else None,
        "quick": quick_public(quick_refresh()),
        "runs": [{**r, "pushed": r["run_id"] in pushed, "files_missing": r["run_id"] in missing}
                 for r in recent_runs()],
    }


class Handler(BaseHTTPRequestHandler):
    def send(self, code, body, ctype="application/json", extra=None):
        data = body if isinstance(body, bytes) else body.encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype + "; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(data)

    def authorized(self):
        if not PASSWORD:
            return True
        header = self.headers.get("Authorization", "")
        if not header.startswith("Basic "):
            return False
        try:
            _, _, given = base64.b64decode(header[6:]).decode().partition(":")
        except ValueError:
            return False
        return hmac.compare_digest(given.encode(), PASSWORD.encode())

    def deny(self):
        self.send(401, json.dumps({"error": "Login required"}),
                  extra={"WWW-Authenticate": 'Basic realm="Blinkit portal"'})

    def do_GET(self):
        if not self.authorized():
            return self.deny()
        if self.path.split("?", 1)[0] == "/":
            return self.send_static("index.html")
        if self.path.startswith("/static/"):
            return self.send_static(unquote(self.path[len("/static/"):].split("?", 1)[0]))
        if self.path.startswith("/files/"):
            name = unquote(self.path[len("/files/"):])
            path = (OUT_DIR / name).resolve()
            if FILE_RE.match(name) and path.parent == OUT_DIR and path.is_file():
                return self.send(200, path.read_bytes(), TYPES[path.suffix[1:]],
                                 {"Content-Disposition": f'attachment; filename="{name}"'})
        if self.path == "/schedule":
            return self.send(200, json.dumps(schedule_payload()))
        if self.path.startswith("/sweeps/"):
            return self.send_sweep(unquote(self.path[len("/sweeps/"):]))
        m = re.fullmatch(r"/quick/([0-9a-f]{12})", self.path)
        if m:
            job = quick_refresh()
            if job and job["id"] == m.group(1):
                return self.send(200, json.dumps(quick_public(job, with_result=True)))
        self.send(404, json.dumps({"error": "Not found"}))

    def send_static(self, name):
        if STATIC_RE.fullmatch(name):  # checked before any path is built: no folders, no dots first, no odd bytes
            path = (STATIC_DIR / name).resolve()
            if path.parent == STATIC_DIR and path.is_file():
                return self.send(200, path.read_bytes(), STATIC_TYPES[path.suffix[1:]], {"Cache-Control": "no-store"})
        self.send(404, json.dumps({"error": "Not found"}))

    def send_sweep(self, name):
        m = SWEEP_FILE_RE.fullmatch(name)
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

    def do_POST(self):
        if not self.authorized():
            return self.deny()
        # Other sites can send text/plain or form POSTs without a CORS preflight; JSON forces one, never answered.
        if self.headers.get("Content-Type", "").split(";")[0].strip().lower() != "application/json":
            return self.send(415, json.dumps({"error": "Send JSON (Content-Type: application/json)."}))
        routes = {"/run": self.post_run, "/schedule": self.post_schedule, "/schedule/run": self.post_schedule_run,
                  "/schedule/resume": self.post_resume, "/schedule/reload": self.post_reload,
                  "/schedule/push": self.post_push, "/schedule/stop": self.post_stop,
                  "/quick": self.post_quick}
        cancel = re.fullmatch(r"/quick/([0-9a-f]{12})/cancel", self.path)
        if cancel:
            return self.post_quick_cancel(cancel.group(1))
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

        self.send(200, json.dumps(run_result(argv, query, started, code, output, round(time.time() - started, 1))))

    def post_quick(self, data):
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
        job, why = quick_start(argv, query, pages)
        if job is None:
            return self.send(409, json.dumps({"error": why}))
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
        estimate_now = schedule_payload()["estimate"]  # before the start: a failure here must not follow a started run
        sweep.DIR.mkdir(parents=True, exist_ok=True)
        with open(sweep.DIR / "sweep.log", "a", encoding="utf-8") as out:
            proc = subprocess.Popen([PYTHON, str(SWEEP_SCRIPT), "--now"], cwd=OUT_DIR, stdout=out,
                                    stderr=subprocess.STDOUT, start_new_session=True)
        threading.Thread(target=proc.wait, daemon=True).start()  # reap it when it ends
        self.send(200, json.dumps({"started": True, "estimate": estimate_now}))

    def post_stop(self, data):
        """Ask the running sweep to stop before its next search. The request names the run that holds run.lock."""
        holder = sweep.lock_holder()
        if not holder or not holder.get("run_id"):
            return self.send(409, json.dumps({"error": "No sweep is running."}))
        sweep.request_stop(holder["run_id"])
        self.send(200, json.dumps({**schedule_payload(), "stopping": True}))

    def post_resume(self, data):
        sweep.resume()
        self.send(200, json.dumps(schedule_payload()))

    def post_reload(self, data):
        error = ""
        try:
            sweep.write_json(sweep.DIR / "lists.json", sweep.load_lists())
        except Exception as exc:  # the message names scrape/supabase.env at most, never the key
            error = f"Reload lists failed: {exc}"
        self.send(200, json.dumps(schedule_payload(error)))

    def post_push(self, data):
        """Retry push: the same push as `scheduled_sweep.py --push --run`, one at a time."""
        run_id = data.get("run_id") if isinstance(data, dict) else None
        if sweep.find_run(run_id) is None:  # run ID pattern and runs.jsonl
            return self.send(400, json.dumps({"error": "Unknown run ID."}))
        if not PUSH_LOCK.acquire(blocking=False):
            return self.send(409, json.dumps({"error": "push already in progress"}))
        try:
            message = sweep.push(run_id, manual=True)
        except Exception as exc:  # the message names scrape/supabase.env at most, never the key
            return self.send(502, json.dumps({"error": f"Push failed: {exc}"}))
        finally:
            PUSH_LOCK.release()
        self.send(200, json.dumps({**schedule_payload(), "message": message}))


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
elif q == "orphan":  # exits at once and leaves a child running: a normal finish must not leave it searching
    child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
    open("orphan.pid", "w").write(str(child.pid))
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
        # the reply is built before the run starts: if that fails, no run was started
        global schedule_payload
        real, log_before = schedule_payload, (sweep.DIR / "sweep.log").read_text(encoding="utf-8")
        schedule_payload = lambda *a, **k: 1 / 0
        try:
            srv.call("POST", "/schedule/run", {})
        except (http.client.HTTPException, OSError):
            pass
        finally:
            schedule_payload = real
        time.sleep(0.5)
        assert (sweep.DIR / "sweep.log").read_text(encoding="utf-8") == log_before
        lock = sweep.take_lock("2026-01-05_090000")
        assert srv.call("POST", "/schedule/run", {})[0] == 409                  # a run is going
        lock.close()
        sweep.update_state(tripped={"at": "2026-01-05T09:00:00+05:30", "error": "x"})
        assert srv.call("POST", "/schedule/run", {})[0] == 409                  # the breaker has tripped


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
        # a leader that exits normally takes a leftover child with it
        code, orphan = srv.call("POST", "/quick", {"query": "orphan"})
        assert _wait(lambda: srv.call("GET", f"/quick/{orphan['id']}")[1]["state"] != "running")
        assert _wait(lambda: (root / "orphan.pid").exists())
        stray = int((root / "orphan.pid").read_text(encoding="utf-8"))
        def stray_gone():
            try:
                os.kill(stray, 0)
            except ProcessLookupError:
                return True
            return False
        assert _wait(stray_gone, 5), "the orphaned child survived the normal finish"
    # kill_group reaps a leader that died before the signal
    dead = subprocess.Popen([PYTHON, "-c", "pass"], start_new_session=True)
    time.sleep(0.5)
    kill_group(dead.pid, dead)
    assert dead.returncode is not None


def _t_quick_budget(root):
    """A quick check reserves its results pages against the daily Blinkit limit (owner decision 2026-12-19)."""
    sweep.write_json(sweep.DIR / "lists.json", FAKE_LISTS)
    day = sweep.now().date().isoformat()
    used = lambda: sweep.load_state().get("requests", {}).get(day, 0)
    cap = sweep.load_config()["daily_request_cap"]
    done = lambda srv, j: _wait(lambda: srv.call("GET", f"/quick/{j['id']}")[1]["state"] != "running")
    with _Server() as srv:
        code, job = srv.call("POST", "/quick", {"query": "fast", "max_pages": 3})
        assert code == 200 and used() == 3 and done(srv, job)
        code, job = srv.call("POST", "/quick", {"query": "fast"})                        # default 1 page
        assert code == 200 and used() == 4 and done(srv, job)
        assert srv.call("GET", "/schedule")[1]["requests_today"] == 4                  # the meter sees it
        # invalid input never consumes budget
        for bad in ({"query": "fast", "max_pages": 6}, {"query": "fast", "max_pages": "x"}, {"query": ""},
                    {"query": "fast", "pin_code": "12"}):
            assert srv.call("POST", "/quick", bad)[0] == 400 and used() == 4, bad
        # not enough left: 409 with a plain message, count unchanged
        sweep.reserve_requests(day, cap, cap - 4 - 2)                                  # leaves exactly 2
        assert used() == cap - 2
        code, err = srv.call("POST", "/quick", {"query": "fast", "max_pages": 3})
        assert code == 409 and used() == cap - 2
        assert err == {"error": "Not enough of today's Blinkit requests left: this quick check needs 3, 2 left."}
        code, job = srv.call("POST", "/quick", {"query": "fast", "max_pages": 2})        # exact fit
        assert code == 200 and used() == cap and done(srv, job)
        code, err = srv.call("POST", "/quick", {"query": "fast", "max_pages": 1})
        assert code == 409 and used() == cap and err["error"].endswith("needs 1, 0 left.")
    # a second concurrent quick check is refused without taking budget; a cancelled check keeps its reservation
    with _Server() as srv:
        sweep.update_state(requests={day: 0})
        code, tree = srv.call("POST", "/quick", {"query": "tree", "max_pages": 2})
        assert code == 200 and used() == 2
        assert srv.call("POST", "/quick", {"query": "fast", "max_pages": 4}) == (409, {"error": "A quick check is already running."})
        assert used() == 2
        assert srv.call("POST", f"/quick/{tree['id']}/cancel", {})[0] == 200 and used() == 2
        assert srv.call("POST", "/run", {"query": ""})[0] == 400 and used() == 2        # /run is untouched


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
    assert not job_alive({**quick_load(), "pgid": proc.pid + 1})                        # a reused PID is never the job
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
        global STATIC_DIR                      # a symlink inside static/ that points outside it is not served
        real, STATIC_DIR = STATIC_DIR, root / "static"
        try:
            STATIC_DIR.mkdir()
            (STATIC_DIR / "link_out.js").symlink_to(root / "stand_in.py")
            assert srv.call("GET", "/static/link_out.js")[0] == 404
        finally:
            STATIC_DIR = real
    for name in ("index.html", "app.js", "helpers.js"):          # nothing from the server or a file is turned into HTML
        text = (STATIC_DIR / name).read_text(encoding="utf-8")
        assert "innerHTML" not in text and "insertAdjacentHTML" not in text and "document.write" not in text, name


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


def startup():
    """Before serving: forget a stop request left from before the portal restarted, and pick up a quick check
    that was running."""
    sweep.clear_stop()
    quick_resume()


if __name__ == "__main__":
    if "--selftest" in sys.argv[1:]:
        selftest()
    else:
        startup()
        print(f"Portal: http://{HOST}:{PORT}/")
        ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
