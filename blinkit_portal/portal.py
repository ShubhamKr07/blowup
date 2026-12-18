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
PUSH_LOCK = threading.Lock()  # one portal push at a time
DEFAULT_PACE = 1.25  # minutes per Blinkit request until 3 runs have shown the real pace
QUICK_TIMEOUT = 300  # seconds a quick check may run (the same limit as POST /run)
QUICK_POLL = 0.5     # seconds between looks at a running quick check
QUICK_GRACE = 3.0    # seconds a cancelled quick check gets after SIGTERM before SIGKILL
QUICK_LOCK = threading.RLock()  # the job record is changed under this lock
QUICK_ID_RE = re.compile(r"^[0-9a-f]{12}$")
QUICK_PROCS = {}  # job id -> Popen, for the job this portal process started (a picked-up job has none)

PAGE = """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>Blinkit search runner</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
 body{font:15px/1.5 system-ui,sans-serif;max-width:1200px;margin:2rem auto;padding:0 1rem;color:#1d1d1f;background:#fafafa}
 h1{font-size:1.4rem;margin:0 0 1rem}
 fieldset{border:1px solid #ddd;border-radius:8px;margin:0 0 1rem;padding:.8rem 1rem;background:#fff}
 legend{font-weight:600;padding:0 .3rem}
 .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:.7rem 1rem}
 label{display:flex;flex-direction:column;font-size:.85rem;color:#555}
 input{font:inherit;padding:.4rem .5rem;border:1px solid #ccc;border-radius:6px;margin-top:.2rem}
 .hint{font-size:.8rem;color:#777;margin:.5rem 0 0}
 button{font:inherit;font-weight:600;padding:.55rem 1.4rem;border:0;border-radius:6px;background:#0c831f;color:#fff;cursor:pointer}
 button:disabled{background:#999;cursor:wait}
 #result{margin-top:1.2rem}
 .ok{color:#0c831f}.bad{color:#c62828}.grey{color:#888}
 pre{background:#111;color:#e6e6e6;padding:.8rem;border-radius:8px;max-height:420px;overflow:auto;white-space:pre-wrap;word-break:break-all;font-size:.8rem}
 code{font-size:.8rem;background:#eee;padding:.1rem .3rem;border-radius:4px;word-break:break-all}
 ul{padding-left:1.2rem}
 .tbar{display:flex;gap:1rem;align-items:center;margin:.5rem 0;font-size:.85rem;color:#555}
 .tbar input{margin:0}
 .twrap{overflow:auto;max-height:600px;border:1px solid #ddd;border-radius:8px;background:#fff}
 table{border-collapse:collapse;font-size:.82rem;width:100%}
 th,td{padding:.35rem .6rem;border-bottom:1px solid #eee;text-align:left;white-space:nowrap}
 td.wrap{white-space:normal;min-width:240px}
 th{position:sticky;top:0;background:#f3f3f3;cursor:pointer;user-select:none}
 th:hover{background:#e6e6e6}
 td.num{text-align:right;font-variant-numeric:tabular-nums}
 tr:hover td{background:#f7fbf8}
 details{margin-top:1rem}summary{cursor:pointer;color:#555}
 h2.sec{font-size:1.2rem;margin:2.5rem 0 .8rem;padding-top:1rem;border-top:1px solid #ddd}
 .mini{padding:.2rem .6rem;font-weight:400;background:#666;margin:0 .3rem}
 .checks{display:flex;flex-wrap:wrap;gap:.3rem 1rem;margin:.4rem 0;align-items:center}
 .checks label{flex-direction:row;gap:.3rem;color:#1d1d1f;font-size:.85rem}
 .times span{display:inline-flex;align-items:center;margin:.2rem .6rem .2rem 0}
 .times input{margin:0}
 select{font:inherit;padding:.3rem;border-radius:6px}
</style></head><body>
<h1>Blinkit search runner</h1>
<form id="f">
 <fieldset><legend>Search</legend><div class="grid">
  <label>Query<input name="query" value="aata" required maxlength="100"></label>
  <label>Max pages<input name="max_pages" type="number" min="1" max="50" value="5" required></label>
 </div></fieldset>
 <fieldset><legend>Location</legend><div class="grid">
  <label>PIN code<input name="pin_code" pattern="\\d{6}" placeholder="e.g. 110001" maxlength="6"></label>
  <label>City<input name="city" maxlength="100"></label>
  <label>Region / state<input name="region" maxlength="100"></label>
  <label>Area<input name="area" maxlength="100"></label>
  <label>Latitude<input name="lat" type="number" step="any"></label>
  <label>Longitude<input name="lon" type="number" step="any"></label>
 </div>
 <p class="hint">Latitude + longitude override the PIN code. With neither, the script's built-in default location is used. City/region also refine PIN geocoding; area is only a CSV label.</p>
 </fieldset>
 <button id="go">Run</button>
</form>
<div id="result"></div>
<h2 class="sec">Schedule</h2>
<div id="sched"><p>Loading…</p></div>
<script>
const f = document.getElementById('f'), go = document.getElementById('go'), out = document.getElementById('result');
function el(tag, text, cls){const e=document.createElement(tag); if(text!==undefined) e.textContent=text; if(cls) e.className=cls; return e;}
const KEY_COLS = ['Slot','Product','Size','Selling price (Rs)','MRP (Rs)','Discount (%)','Sponsored? (Y/N)','In stock? (Y/N)','Brand','Category'];
const isNum = v => v !== '' && !isNaN(v);
function renderTable(rows) {
  const box = el('div'), bar = el('div', undefined, 'tbar'), wrap = el('div', undefined, 'twrap');
  const all = el('input'); all.type = 'checkbox';
  const lab = el('label'); lab.style.flexDirection = 'row'; lab.style.gap = '.4rem';
  lab.append(all, `Show all ${Object.keys(rows[0]).length} columns`);
  bar.append(lab, el('span', 'Click a column header to sort.'));
  let sortCol = null, asc = true;
  function draw() {
    const cols = all.checked ? Object.keys(rows[0]) : KEY_COLS.filter(c => c in rows[0]);
    const data = sortCol === null ? rows : [...rows].sort((a, b) => {
      const x = a[sortCol], y = b[sortCol];
      const c = isNum(x) && isNum(y) ? x - y : String(x).localeCompare(String(y));
      return asc ? c : -c;
    });
    const t = el('table'), hr = el('tr');
    cols.forEach(c => {
      const th = el('th', c + (c === sortCol ? (asc ? ' ▲' : ' ▼') : ''));
      th.onclick = () => { asc = sortCol === c ? !asc : true; sortCol = c; draw(); };
      hr.append(th);
    });
    const thead = el('thead'), tbody = el('tbody'); thead.append(hr);
    data.forEach(r => {
      const tr = el('tr');
      cols.forEach(c => tr.append(el('td', r[c], c === 'Product' ? 'wrap' : isNum(r[c]) ? 'num' : '')));
      tbody.append(tr);
    });
    t.append(thead, tbody); wrap.replaceChildren(t);
  }
  all.onchange = draw; draw();
  box.append(bar, wrap); return box;
}
f.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  go.disabled = true; go.textContent = 'Running…'; out.replaceChildren(el('p','Running the script — this can take up to a few minutes.'));
  try {
    const r = await fetch('/run', {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(Object.fromEntries(new FormData(f)))});
    const d = await r.json();
    out.replaceChildren();
    if (d.error) { out.append(el('p', 'Error: ' + d.error, 'bad')); return; }
    const status = el('p', '', d.returncode === 0 ? 'ok' : 'bad');
    status.append(el('strong', d.returncode === 0 ? 'Finished' : 'Failed'), ` — exit code ${d.returncode}, ${d.elapsed}s`);
    const cmd = el('p'); cmd.append('Command: ', el('code', d.command));
    out.append(status, cmd);
    if (d.files.length) {
      const ul = el('ul');
      d.files.forEach(n => { const li = el('li'), a = el('a', n); a.href = '/files/' + encodeURIComponent(n); li.append(a); ul.append(li); });
      out.append(el('p', 'Output files:'), ul);
    }
    if (d.rows && d.rows.length) out.append(el('h2', `Products (${d.rows.length})`), renderTable(d.rows));
    const log = el('details'); log.open = !(d.rows && d.rows.length);
    log.append(el('summary', 'Script output'), el('pre', d.output || '(no output)'));
    out.append(log);
  } catch (e) {
    out.replaceChildren(el('p', 'Request failed: ' + e, 'bad'));
  } finally { go.disabled = false; go.textContent = 'Run'; }
});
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
  if (S.lists_error) parts.push(el('p', S.lists_error, 'bad'));
  if (S.tripped) {
    const p = el('p', `Stopped after repeated failures at ${S.tripped.at}: ${S.tripped.error} `, 'bad');
    const b = btn('Resume'); b.onclick = async () => { try { S = await api('/schedule/resume', {}); drawSched('Resumed.', true); } catch (e) { say(e.message); } };
    p.append(b); parts.push(p);
  }
  const next = c.enabled && S.plan ? Object.values(S.plan.slots).filter(s => s.status === 'planned').map(s => s.start).sort()[0] : null;
  parts.push(el('p', [c.enabled ? 'Schedule is on.' : 'Schedule is off.',
    S.running ? `Running since ${S.running.since} (PID ${S.running.pid}).` : '',
    S.pause_until ? `Paused until ${S.pause_until}.` : '',
    next ? `Next planned run: ${next}.` : '',
    `Blinkit requests today: ${S.requests_today} of ${c.daily_request_cap}.`].filter(Boolean).join(' ')));

  const f = el('form');
  const on = inp('checkbox', ''); on.checked = c.enabled;
  const onl = el('label'); onl.style.flexDirection = 'row'; onl.style.gap = '.4rem'; onl.append(on, 'Schedule on');
  const kpr = inp('number', c.keywords_per_run, {min: 1, max: 10, required: true});
  const topn = inp('number', c.top_n, {min: 1, max: 50, required: true});
  const delay = inp('number', c.max_delay_min, {min: 0, max: 180, required: true});
  const cap = inp('number', c.daily_request_cap, {min: 1, max: 500, required: true});
  const g = el('div', undefined, 'grid');
  g.append(onl, field('Keywords per run', kpr), field('Top N (products kept per search)', topn),
    field('Max random delay (minutes)', delay), field('Daily Blinkit request ceiling', cap));
  const tbox = el('div', undefined, 'times');
  const addTime = v => { const row = el('span'), t = inp('time', v, {required: true}), x = btn('Remove', 'mini');
    x.onclick = () => row.remove(); row.append(t, x); tbox.append(row); };
  c.run_times.forEach(addTime);
  const add = btn('Add time', 'mini'); add.onclick = () => addTime('12:00');
  const fs = el('fieldset'); fs.append(el('legend', 'Settings'), g, el('p', 'Run times (India time):', 'hint'), tbox, add);
  f.append(fs);
  if (S.lists) {
    f.append(checks(`PINs (${S.lists.pins.length})`, S.lists.pins, 'pin', p => `${p.pin} ${p.area}`, 'region', c.exclude_pins));
    f.append(checks(`Keywords (${S.lists.keywords.length})`, S.lists.keywords, 'keyword', k => k.keyword, 'category', c.exclude_keywords));
  }
  const save = el('button', 'Save'), runNow = btn('Run now'), reload = btn('Reload lists', 'mini');
  f.append(save, ' ', runNow, ' ', reload);
  f.onsubmit = async ev => {
    ev.preventDefault();
    const ex = kind => [...f.querySelectorAll(`input[data-kind="${kind}"]`)].filter(x => !x.checked).map(x => x.dataset.key);
    const body = {enabled: on.checked, keywords_per_run: kpr.value, top_n: topn.value, max_delay_min: delay.value, daily_request_cap: cap.value,
      run_times: [...tbox.querySelectorAll('input')].map(i => i.value),
      exclude_pins: S.lists ? ex('pin') : c.exclude_pins, exclude_keywords: S.lists ? ex('keyword') : c.exclude_keywords};
    try { S = await api('/schedule', body); drawSched('Saved.', true); } catch (e) { say('Not saved: ' + e.message); }
  };
  runNow.onclick = async () => {
    try { await api('/schedule/run', {}); say('Started. Each keyword takes about 25 minutes; reload the page to follow it.', true); setTimeout(loadSched, 3000); }
    catch (e) { say(e.message); }
  };
  reload.onclick = async () => { try { S = await api('/schedule/reload', {}); drawSched('Reloaded lists.', true); } catch (e) { say(e.message); } };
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
       [r.error, ...r.left_out, r.duplicates_dropped ? `${r.duplicates_dropped} duplicates dropped` : '']
         .filter(Boolean).join('; ')].forEach(v => tr.append(el('td', v)));
      const td = el('td');
      if (r.files_missing) {
        const retry = btn('Retry push', 'mini');
        retry.onclick = async () => {
          retry.disabled = true;
          try { S = await api('/schedule/push', {run_id: r.run_id}); drawSched(S.message, S.message.startsWith('Pushed')); }
          catch (e) { say(e.message); retry.disabled = false; }
        };
        td.append(el('span', 'files missing', 'bad'), ' ', retry);
      } else {
        const b = btn('Download', 'mini'); b.onclick = () => dl(r.run_id); td.append(b);
        if (!r.pushed) td.append(' ', el('span', 'not pushed', 'grey'));
      }
      tr.append(td); tbody.append(tr);
    });
    const thead = el('thead'); thead.append(hr); t.append(thead, tbody);
    const wrap = el('div', undefined, 'twrap'); wrap.append(t); parts.push(wrap);
  }
  sched.replaceChildren(...parts);
}
loadSched();
</script></body></html>"""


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
    """True while the job's leader process runs our script (the script's name guards against a reused PID)."""
    try:
        out = subprocess.run(["ps", "-o", "command=", "-p", str(job["pid"])], capture_output=True, text=True, timeout=5).stdout
    except (OSError, subprocess.TimeoutExpired, KeyError):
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
                fh.write(f"\n[Timed out after {QUICK_TIMEOUT}s]\n".encode())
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
        if self.path == "/":
            return self.send(200, PAGE, "text/html")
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
