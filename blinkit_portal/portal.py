"""Local portal to configure and run blinkit_httpx.py, and to set up the scheduled sweep. Stdlib plus httpx.

Run locally with the project venv (system Python gets 403s from Blinkit):
    .venv/bin/python blinkit_portal/portal.py   then open http://127.0.0.1:8787/
Listens on 127.0.0.1 only. Optional: PORT (default 8787); PORTAL_PASSWORD turns on HTTP Basic auth (any username).
"""
import base64
import csv
import hmac
import io
import json
import os
import re
import shlex
import subprocess
import sys
import threading
import time
from datetime import datetime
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
    return {
        "config": sweep.load_config(), "lists": lists, "lists_error": lists_error,
        "running": sweep.lock_holder(), "tripped": state.get("tripped"), "pause_until": pause,
        "requests_today": state.get("requests", {}).get(t.date().isoformat(), 0),
        "plan": plan,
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
                  "/schedule/push": self.post_push}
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


if __name__ == "__main__":
    print(f"Portal: http://{HOST}:{PORT}/")
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
