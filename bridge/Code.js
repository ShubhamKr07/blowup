// Thin Apps Script layer for the sheet bridge. Decisions live in Lib.js.
// Spec: docs/superpowers/specs/2026-12-05-sheet-bridge-design.md

function doPost(e) {
  var req;
  try { req = JSON.parse(e && e.postData ? e.postData.contents : ""); }
  catch (x) { return reply({ ok: false, error: "bad_request", details: "body must be JSON" }); }
  try {
    if (!authorized(req.secret)) return reply({ ok: false, error: "unauthorized" });
    if (req.op === "setup") return reply(setupOp());
    if (req.op === "append") return reply(appendOp(req.tab, req.rows));
    if (req.op === "refresh") return reply(refreshOp());
    if (req.op === "revenue") return reply(revenueOp(req.found));
    return reply({ ok: false, error: "bad_request", details: "unknown op" });
  } catch (x) {
    console.error(x && x.stack ? x.stack : String(x));
    return reply({ ok: false, error: "internal", details: String(x && x.message) });
  }
}

// Run once from the script editor so Google asks for permissions.
function authorize() {
  var ss = SpreadsheetApp.getActive();
  Sheets.Spreadsheets.get(ss.getId(), { fields: "spreadsheetId" });
  return ss.getName();
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function authorized(given) {
  var secret = PropertiesService.getScriptProperties().getProperty("BRIDGE_SECRET");
  if (!secret || secret.length < 32 || typeof given !== "string" || given.length !== secret.length) return false;
  var diff = 0;
  for (var i = 0; i < secret.length; i++) diff |= secret.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

function sheetOf(ss, name) {
  var sh = ss.getSheetByName(name);
  if (!sh) throw new Error("missing tab " + name);
  return sh;
}

function readAll(sh, lastCol) {
  var rows = sh.getLastRow();
  if (rows < 1) return [];
  return sh.getRange(1, 1, rows, colIndex(lastCol) + 1).getDisplayValues();
}

function schemaProblems(ss, tabs, refresh) {
  var headers = {}, schema = [];
  tabs.forEach(function (name) {
    var sh = ss.getSheetByName(name);
    if (!sh) { headers[name] = [{ col: "-", expected: "tab " + name, actual: "missing" }]; return; }
    var w = LIB_TABS[name], r = LIB_READ_TABS[name];
    var spec = w ? { row: 1, headers: w.headers } : { row: r.headerRow, headers: r.headers };
    var actual = sh.getRange(spec.row, 1, 1, spec.headers.length).getDisplayValues()[0];
    var diff = compareHeaders(spec.headers, actual);
    if (diff.length) headers[name] = diff;
    if (w) w.formulaCells.forEach(function (a1) {
      if (!sh.getRange(a1).getFormula()) schema.push(name + "!" + a1 + " has no formula");
    });
  });
  // Setup and append check only the base settings; the refresh also checks its own (Codex plan review:
  // a missing sweep setting or column must never refuse a sweep row).
  var names = refresh ? LIB_SETTINGS.map(function (p) { return p[0]; }) : LIB_BASE_SETTINGS;
  var values = {}, placed = true;
  LIB_SETTINGS.forEach(function (p) {
    var n = p[0], want = p[1];
    if (names.indexOf(n) < 0) return;
    var rg = ss.getRangeByName(n);
    if (!rg || rg.getSheet().getName() !== "Start Here" || rg.getA1Notation() !== want) {
      schema.push(n + " must point to 'Start Here'!" + want);
      placed = false;
    } else values[n] = rg.getValue();
  });
  if (placed) schema = schema.concat(settingsProblems(values, names));
  if (refresh) {
    var pr = ss.getSheetByName("Prospects"), first = colIndex("AR");
    if (pr && pr.getMaxColumns() < first + LIB_PROSPECT_SWEEP_HEADERS.length) {
      headers["Prospects AR-AU"] = [{ col: "AR", expected: "columns AR-AU", actual: "missing" }];
    } else if (pr) {
      var diff = compareHeaders(LIB_PROSPECT_SWEEP_HEADERS, pr.getRange("AR4:AU4").getDisplayValues()[0]);
      if (diff.length) headers["Prospects AR-AU"] = diff.map(function (d) {
        return { col: colLetter(first + colIndex(d.col)), expected: d.expected, actual: d.actual };
      });
    }
  }
  if (Object.keys(headers).length) return { ok: false, error: "headers_mismatch", details: headers };
  if (schema.length) return { ok: false, error: "schema_broken", details: schema };
  return null;
}

var ALL_TABS = ["Availability Log", "Competitor Availability Log", "Search Log", "Runs", "Sweep Log", "Prospects", "Keywords",
  "Regions & PINs", "Brands"];

// Prospects rows from row 5, as wide as the sheet allows up to lastCol, padded with "" (before the sweep columns
// exist the sheet stops at AQ, and appends must keep working).
function prospectsTo(pr, lastCol) {
  var n = pr.getLastRow() - 4, want = colIndex(lastCol) + 1, w = Math.min(pr.getMaxColumns(), want);
  if (n < 1) return [];
  return pr.getRange(5, 1, n, w).getDisplayValues().map(function (r) { while (r.length < want) r.push(""); return r; });
}

function readContextRows(ss) {
  var pr = sheetOf(ss, "Prospects"), rg = sheetOf(ss, "Regions & PINs"), kw = sheetOf(ss, "Keywords"), br = sheetOf(ss, "Brands");
  function from(sh, first, lastCol) {
    var n = sh.getLastRow() - first + 1;
    return n > 0 ? sh.getRange(first, 1, n, colIndex(lastCol) + 1).getDisplayValues() : [];
  }
  return { prospects: prospectsTo(pr, "AU"), regions: from(rg, 4, "K"), keywords: from(kw, 4, "F"), brands: from(br, 2, "C") };
}

function today() { return Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd"); }

function logRows(ss) {
  var out = {};
  LIB_LOG_TABS.forEach(function (name) { out[name] = readAll(sheetOf(ss, name), colLetter(LIB_TABS[name].headers.length - 1)); });
  return out;
}

function objects(headers, rows) {
  return rows.filter(function (r) { return r[0] !== ""; }).map(function (r) {
    var o = {};
    headers.forEach(function (h, i) { o[h] = r[i]; });
    return o;
  });
}

function setupOp() {
  var ss = SpreadsheetApp.getActive();
  var bad = schemaProblems(ss, ALL_TABS);
  if (bad) return bad;
  var c = readContextRows(ss);
  var counts = countLogs(logRows(ss), today());
  var headers = {};
  ALL_TABS.forEach(function (t) { headers[t] = "ok"; });
  return {
    ok: true,
    headers: headers,
    settings: { window: ss.getRangeByName("WINDOW").getValue(), dailyCap: ss.getRangeByName("DAILY_CAP").getValue(),
      topN: ss.getRangeByName("TOPN").getValue() },
    prospects: objects(LIB_READ_TABS["Prospects"].headers, c.prospects.filter(function (r) { return r[18] === "Ready for audit"; })),
    keywords: objects(LIB_READ_TABS["Keywords"].headers, c.keywords),
    regions: objects(LIB_READ_TABS["Regions & PINs"].headers, c.regions),
    brands: objects(LIB_READ_TABS["Brands"].headers, c.brands),
    today: counts.todayCounts
  };
}

function appendOp(tab, rows) {
  if (!LIB_TABS[tab]) return { ok: false, error: "bad_request", details: "unknown tab " + tab };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return { ok: false, error: "busy" };
  try {
    var ss = SpreadsheetApp.getActive();
    var bad = schemaProblems(ss, ALL_TABS); // all logs too: countLogs reads every log by column position
    if (bad) return bad;
    var t = LIB_TABS[tab], sh = sheetOf(ss, tab);
    var c = readContextRows(ss);
    var ctx = buildContext(c.prospects, c.regions, c.keywords, ss.getRangeByName("TOPN").getValue());
    var full = readAll(sh, colLetter(t.headers.length - 1));
    var sheetKeyCol = tab === "Search Log" ? colIndex("W") : t.keyIdx;
    var existingKeys = full.slice(1).map(function (r) { return r[sheetKeyCol]; }).filter(Boolean);
    var existingRuns = {};
    if (tab === "Runs") full.slice(1).forEach(function (r) { if (r[0]) existingRuns[r[0]] = r.slice(1, 7); });
    var counts = countLogs(logRows(ss), today());
    var writable = full.map(function (r) {
      return t.ranges.reduce(function (acc, rg) { return acc.concat(r.slice(colIndex(rg[0]), colIndex(rg[1]) + 1)); }, []);
    });
    var plan = planAppend({ tab: tab, rows: rows, ctx: ctx, existingKeys: existingKeys, existingRuns: existingRuns,
      runLogCounts: counts.runLogCounts, todayCounts: counts.todayCounts, today: today(),
      dailyCap: ss.getRangeByName("DAILY_CAP").getValue(), lastUsedRow: lastFilledRow(writable) });
    if (!plan.ok) return plan;
    if (plan.data.length) {
      var endRow = plan.startRow + plan.written.length - 1;
      if (endRow > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), endRow - sh.getMaxRows());
      var now = plan.data.map(function (d) { return ss.getRange(d.range).getDisplayValues(); });
      if (!now.every(allEmpty)) return { ok: false, error: "target_not_empty", details: plan.startRow };
      Sheets.Spreadsheets.Values.batchUpdate({ valueInputOption: "RAW", data: plan.data }, ss.getId());
    }
    var res = { ok: true, written: plan.written, skipped: plan.skipped };
    var sweepClosed = tab === "Runs" && rows.some(function (r) { return plan.written.indexOf(String(r[0])) >= 0 && isCompleteSweepRun(r); });
    if (sweepClosed) {
      // The sweep rows are already in; a refresh failure must not refuse them (the daily trigger retries).
      try {
        var f = refreshLocked(ss);
        if (!f.ok) res.warning = "prospects refresh: " + f.error;
      } catch (x) {
        console.error(x && x.stack ? x.stack : String(x));
        res.warning = "prospects refresh: " + String(x && x.message);
      }
    }
    return res;
  } finally {
    lock.releaseLock();
  }
}

// ---- Sweep to Prospects (docs/superpowers/specs/2026-12-11-sweep-to-prospects-design.md section 4) ----

function setting(ss, name) { return ss.getRangeByName(name).getValue(); }

// Recalculates Sweep Brands and makes Prospects match. Caller holds the script lock. Safe to run any number of times.
// The script is bound to the sheet, so SpreadsheetApp.getActive() is that sheet in web app and trigger runs alike.
function refreshLocked(ss) {
  var bad = schemaProblems(ss, ALL_TABS.concat(["Sweep Brands"]), true);
  if (bad) return bad;
  SpreadsheetApp.flush(); // a Runs row just written must show its Status (auto)
  var sweep = readAll(sheetOf(ss, "Sweep Log"), "W").slice(1);
  var runs = readAll(sheetOf(ss, "Runs"), "I").slice(1);
  var c = readContextRows(ss);
  var s = { window: setting(ss, "WINDOW"), regWindow: setting(ss, "REG_WINDOW"), maxCover: setting(ss, "UD_MAX_COVER"),
    minPins: setting(ss, "UD_MIN_PINS"), topSlot: setting(ss, "UD_TOP_SLOT"), regMinRuns: setting(ss, "REG_MIN_RUNS"),
    estMinRuns: setting(ss, "EST_MIN_RUNS") };
  var entries = classifySweeps(sweep, runs, c.brands, s);
  var plan = planProspects(c.prospects, entries, c.brands);
  var pr = sheetOf(ss, "Prospects");
  var data = plan.updates.map(function (u) { return { range: "'Prospects'!" + u.col + u.row, values: [[u.value]] }; });
  if (plan.appends.length) {
    // After the last row with anything in it (formula cells show "" on empty rows), not just the last Brand.
    var start = 5 + lastFilledRow(c.prospects), end = start + plan.appends.length - 1;
    if (end > pr.getMaxRows()) return { ok: false, error: "schema_broken", details: ["Prospects needs rows up to " + end] };
    data = data.concat(prospectRanges(start, plan.appends));
  }
  // The script lock does not stop a person or the connector editing Prospects meanwhile: if anything changed since
  // the read, write nothing; the next sweep or the daily trigger runs the refresh again.
  if (JSON.stringify(prospectsTo(pr, "AU")) !== JSON.stringify(c.prospects)) {
    return { ok: false, error: "busy", details: "Prospects changed during the refresh; it will run again" };
  }
  var sb = sheetOf(ss, "Sweep Brands"), out = sweepBrandRows(entries), oldLast = sb.getLastRow();
  if (out.length + 1 > sb.getMaxRows()) sb.insertRowsAfter(sb.getMaxRows(), out.length + 1 - sb.getMaxRows());
  if (out.length) data.push({ range: "'Sweep Brands'!A2:H" + (out.length + 1), values: out });
  if (data.length) Sheets.Spreadsheets.Values.batchUpdate({ valueInputOption: "RAW", data: data }, ss.getId());
  // Only after the new rows are in: clear rows left over from a longer previous list.
  if (oldLast > out.length + 1) sb.getRange(out.length + 2, 1, oldLast - out.length - 1, 8).clearContent();
  return { ok: true, added: plan.added, updated: plan.updates.map(function (u) { return u.col + u.row; }), brands: out.length };
}

function refreshOp() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return { ok: false, error: "busy" };
  try { return refreshLocked(SpreadsheetApp.getActive()); } finally { lock.releaseLock(); }
}

// Daily retry (time-driven trigger): repairs a refresh that failed after a sweep.
function dailyRefresh() {
  var r = refreshOp();
  if (!r.ok) console.error("dailyRefresh: " + JSON.stringify(r));
}

// Run once from the script editor (like authorize): replaces any daily trigger with one at 06:00.
function installTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "dailyRefresh") ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("dailyRefresh").timeBased().everyDays(1).atHour(6).create();
}

// ---- Revenue lookup (part 3): the Mac command asks for todo, then sends what it found ----

function revenueOp(found) {
  if (found !== undefined && !Array.isArray(found)) return { ok: false, error: "bad_request", details: "found must be a list" };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return { ok: false, error: "busy" };
  try {
    var ss = SpreadsheetApp.getActive();
    var bad = schemaProblems(ss, ["Prospects"]);
    if (bad) return bad;
    // Read under the lock immediately before writing: a row someone filled since todo is skipped as "changed".
    var rows = prospectsTo(sheetOf(ss, "Prospects"), "H");
    if (found === undefined) return { ok: true, todo: revenueTodo(rows) };
    var plan = planRevenue(rows, found, fyNow(new Date()));
    if (plan.updates.length) {
      Sheets.Spreadsheets.Values.batchUpdate({ valueInputOption: "RAW", data: plan.updates.map(function (u) {
        return { range: "'Prospects'!" + u.col + u.row, values: [[u.value]] };
      }) }, ss.getId());
    }
    return { ok: true, written: plan.written, skipped: plan.skipped };
  } finally {
    lock.releaseLock();
  }
}
