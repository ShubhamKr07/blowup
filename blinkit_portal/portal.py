"""Local portal to configure and run blinkit_httpx.py. Stdlib only.

Run locally with the project venv (system Python gets 403s from Blinkit):
    .venv/bin/python blinkit_portal/portal.py   then open http://127.0.0.1:8787/
On Render: PORT is set by the platform; PORTAL_PASSWORD is required (HTTP Basic auth, any username).
"""
import base64
import csv
import hmac
import json
import os
import re
import shlex
import subprocess
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote

SCRIPT = Path(__file__).resolve().parent.parent / "scrape" / "blinkit_httpx.py"
PYTHON = sys.executable  # same interpreter (and httpx) that runs the portal
OUT_DIR = SCRIPT.parent.resolve()
PORT = int(os.environ.get("PORT", 8787))
HOST = "0.0.0.0" if "PORT" in os.environ else "127.0.0.1"
PASSWORD = os.environ.get("PORTAL_PASSWORD", "")
FILE_RE = re.compile(r"^response_[A-Za-z0-9_.\-]+\.(json|txt|csv)$")
TYPES = {"json": "application/json", "txt": "text/plain", "csv": "text/csv"}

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
 .ok{color:#0c831f}.bad{color:#c62828}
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
        self.send(404, json.dumps({"error": "Not found"}))

    def do_POST(self):
        if not self.authorized():
            return self.deny()
        if self.path != "/run":
            return self.send(404, json.dumps({"error": "Not found"}))
        try:
            data = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
            argv, query = build_argv(data if isinstance(data, dict) else {})
        except ValueError as exc:  # JSONDecodeError is a ValueError too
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


if __name__ == "__main__":
    if os.environ.get("RENDER") and not PASSWORD:
        sys.exit("PORTAL_PASSWORD must be set on Render; refusing to start an open portal.")
    print(f"Portal: http://{HOST}:{PORT}/")
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
