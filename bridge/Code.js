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

function schemaProblems(ss, tabs) {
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
  [["WINDOW", "B61"], ["DAILY_CAP", "B62"], ["TOPN", "B31"]].forEach(function (p) {
    var n = p[0], want = p[1], rg = ss.getRangeByName(n);
    if (!rg || rg.getSheet().getName() !== "Start Here" || rg.getA1Notation() !== want) schema.push(n + " must point to 'Start Here'!" + want);
    else if (!(typeof rg.getValue() === "number" && rg.getValue() > 0)) schema.push(n + " must be a positive number");
    else if (n === "TOPN" && !Number.isInteger(rg.getValue())) schema.push("TOPN must be a whole number");
  });
  if (Object.keys(headers).length) return { ok: false, error: "headers_mismatch", details: headers };
  if (schema.length) return { ok: false, error: "schema_broken", details: schema };
  return null;
}

var ALL_TABS = ["Availability Log", "Competitor Availability Log", "Search Log", "Runs", "Sweep Log", "Prospects", "Keywords",
  "Regions & PINs", "Brands"];

function readContextRows(ss) {
  var pr = sheetOf(ss, "Prospects"), rg = sheetOf(ss, "Regions & PINs"), kw = sheetOf(ss, "Keywords"), br = sheetOf(ss, "Brands");
  function from(sh, first, lastCol) {
    var n = sh.getLastRow() - first + 1;
    return n > 0 ? sh.getRange(first, 1, n, colIndex(lastCol) + 1).getDisplayValues() : [];
  }
  return { prospects: from(pr, 5, "AQ"), regions: from(rg, 4, "K"), keywords: from(kw, 4, "F"), brands: from(br, 2, "C") };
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
    return { ok: true, written: plan.written, skipped: plan.skipped };
  } finally {
    lock.releaseLock();
  }
}
