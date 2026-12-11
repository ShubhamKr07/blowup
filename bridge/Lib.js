// Pure logic for the sheet bridge. No Apps Script calls here: Node loads this file in tests.
// Spec: docs/superpowers/specs/2026-12-05-sheet-bridge-design.md

var LIB_AV_HEADERS = ["Timestamp", "Source", "Prospect", "Region", "City", "PIN code", "Platform", "Hero SKU",
  "Listed? (Y/N)", "In stock? (Y/N)", "Selling price (Rs)", "MRP (Rs)", "Competitor comparable price (Rs)", "Notes",
  "Rating (out of 5, optional)", "Rating count (optional)"];

var LIB_TABS = {
  "Availability Log": {
    headers: LIB_AV_HEADERS.concat(["Run ID", "Check key", "Run status (auto)", "In average (auto)"]),
    width: 18, ranges: [["A", "R"]], firstRow: 3, keyIdx: 17, runIdx: 16, itemIdx: 7,
    formulaCells: ["S1", "T1"]
  },
  "Competitor Availability Log": {
    headers: LIB_AV_HEADERS.concat(["Competitor brand", "Run ID", "Check key"]),
    width: 19, ranges: [["A", "S"]], firstRow: 3, keyIdx: 18, runIdx: 17, itemIdx: 7,
    formulaCells: []
  },
  "Search Log": {
    headers: ["Timestamp", "Source", "Prospect", "Region", "City", "PIN code", "Platform", "Search type", "Keyword",
      "Prospect best rank (blank if absent)", "Prospect organic slots in top N", "Prospect sponsored slots in top N",
      "Total sponsored slots in top N", "Brand at #1", "Is #1 sponsored? (Y/N)", "Notes", "Search volume tier",
      "Keyword weight (auto)", "Weighted organic slots (auto)", "Weighted prospect sponsored slots (auto)",
      "Weighted total sponsored slots (auto)", "Run ID", "Check key", "Run status (auto)", "In average (auto)"],
    width: 19, ranges: [["A", "Q"], ["V", "W"]], firstRow: 3, keyIdx: 18, runIdx: 17, itemIdx: 8,
    formulaCells: ["R1", "S1", "T1", "U1", "X1", "Y1"]
  },
  "Runs": {
    headers: ["Run ID", "Prospects", "Region", "Planned checks", "Done", "Failed", "Status",
      "Run date (auto)", "Status (auto)", "Check (auto)"],
    width: 7, ranges: [["A", "G"]], firstRow: 2, keyIdx: 0, runIdx: 0,
    formulaCells: ["H1", "I1", "J1"]
  },
  // Category sweep (docs/superpowers/specs/2026-12-07-category-sweep-design.md section 5): one row per slot.
  "Sweep Log": {
    headers: ["Timestamp", "Source", "Keyword", "Region", "City", "PIN code", "Platform", "Category", "Area", "Slot",
      "Product", "Size", "Selling price (Rs)", "MRP (Rs)", "Sponsored? (Y/N)", "In stock? (Y/N)", "Brand",
      "Matched alias", "Read", "Notes", "Screenshot", "Run ID", "Check key"],
    width: 23, ranges: [["A", "W"]], firstRow: 2, keyIdx: 22, runIdx: 21, itemIdx: 9,
    formulaCells: []
  }
};

var LIB_LOG_TABS = ["Availability Log", "Competitor Availability Log", "Search Log", "Sweep Log"];

var LIB_READ_TABS = {
  "Prospects": {
    headerRow: 4, lastCol: "AQ",
    headers: ["Brand", "Category", "Regions to audit", "Latest annual revenue (Rs Cr)", "Last year's revenue (Rs Cr)",
      "Revenue growth", "Raised funding in last 24 months? (Y/N)", "Revenue source", "On Blinkit? (Y/N)",
      "On Zepto? (Y/N)", "On Instamart? (Y/N)", "Seen in a sponsored slot? (Y/N)", "Meta ads active? (Y/N)",
      "Apps listed", "Meets revenue bar?", "Screen score (0-100)", "Decision", "Ability to pay (0-100)", "Status",
      "Competitor 1", "Competitor 2", "Competitor 3", "Hero SKU 1", "Hero SKU 2", "Hero SKU 3", "Hero SKU 4",
      "Hero SKU 5", "Notes", "Competitor SKU 1", "Competitor SKU 2", "Competitor SKU 3", "Competitor SKU 4",
      "Competitor SKU 5", "Hero SKU 1 Blinkit link", "Hero SKU 2 Blinkit link", "Hero SKU 3 Blinkit link",
      "Hero SKU 4 Blinkit link", "Hero SKU 5 Blinkit link", "Competitor SKU 1 Blinkit link",
      "Competitor SKU 2 Blinkit link", "Competitor SKU 3 Blinkit link", "Competitor SKU 4 Blinkit link",
      "Competitor SKU 5 Blinkit link"]
  },
  "Keywords": {
    headerRow: 3, lastCol: "F",
    headers: ["Category", "Keyword", "Search type", "Prospect (blank = all in category)", "Active? (Y/N)",
      "Search volume tier (High/Medium/Low)"]
  },
  "Regions & PINs": {
    headerRow: 3, lastCol: "K",
    headers: ["Region", "City", "Tier", "PIN code", "Area", "Availability checks? (Y/N)", "Search checks? (Y/N)",
      "Blinkit serves? (Y/N)", "Zepto serves? (Y/N)", "Instamart serves? (Y/N)", "Last verified"]
  },
  // Sweep brand aliases and the category's candidate roster (sweep spec 6). Read only.
  "Brands": {
    headerRow: 1, lastCol: "C",
    headers: ["Alias", "Brand", "Category"]
  },
  // Written by the bridge's sweep-to-Prospects refresh (sweep-to-prospects spec 4); hidden. Checked by the refresh only.
  "Sweep Brands": {
    headerRow: 1, lastCol: "H",
    headers: ["Brand", "Region", "Track (auto)", "Regularity", "Keywords", "Coverage", "Strong PINs", "Updated"]
  }
};

var LIB_SWEEP_BRANDS_HEADERS = LIB_READ_TABS["Sweep Brands"].headers;
// Prospects AR-AU (row 4). Not part of LIB_READ_TABS["Prospects"], so appends never depend on them.
var LIB_PROSPECT_SWEEP_HEADERS = ["Track (auto)", "Track override", "Regularity", "Sweep keywords"];

// Named settings on Start Here and their cells. WINDOW and DAILY_CAP need only be positive (today's rule).
var LIB_SETTINGS = [["WINDOW", "B61"], ["DAILY_CAP", "B62"], ["TOPN", "B31"], ["UD_MAX_COVER", "B65"],
  ["UD_MIN_PINS", "B66"], ["UD_TOP_SLOT", "B67"], ["REG_WINDOW", "B68"], ["REG_MIN_RUNS", "B69"], ["EST_MIN_RUNS", "B70"]];
var LIB_BASE_SETTINGS = ["WINDOW", "DAILY_CAP", "TOPN"];
var LIB_WHOLE_SETTINGS = ["TOPN", "UD_MIN_PINS", "UD_TOP_SLOT", "REG_WINDOW", "REG_MIN_RUNS", "EST_MIN_RUNS"];

function settingsProblems(v, names) {
  var out = [];
  names.forEach(function (n) {
    var x = v[n];
    if (!(typeof x === "number" && x > 0)) out.push(n + " must be a positive number");
    else if (LIB_WHOLE_SETTINGS.indexOf(n) >= 0 && !Number.isInteger(x)) out.push(n + " must be a whole number");
  });
  if (names.indexOf("UD_MAX_COVER") >= 0 && typeof v.UD_MAX_COVER === "number" && v.UD_MAX_COVER > 1) {
    out.push("UD_MAX_COVER must be at most 100%");
  }
  if (names.indexOf("UD_TOP_SLOT") >= 0 && typeof v.UD_TOP_SLOT === "number" && typeof v.TOPN === "number" &&
      v.UD_TOP_SLOT > v.TOPN) out.push("UD_TOP_SLOT must not exceed TOPN");
  return out;
}

// A Runs row (as the app sends it) that closes a complete sweep: the bridge refreshes Prospects after it.
function isCompleteSweepRun(r) {
  var planned = Number(r[3]);
  return String(r[1]).indexOf("Sweep: ") === 0 && planned > 0 && Number(r[4]) === planned && Number(r[5]) === 0;
}

function colLetter(i) {
  var s = "";
  i += 1;
  while (i > 0) { var r = (i - 1) % 26; s = String.fromCharCode(65 + r) + s; i = Math.floor((i - 1) / 26); }
  return s;
}

function colIndex(letter) {
  var n = 0;
  for (var k = 0; k < letter.length; k++) n = n * 26 + (letter.charCodeAt(k) - 64);
  return n - 1;
}

function compareHeaders(expected, actual) {
  var out = [];
  for (var i = 0; i < expected.length; i++) {
    var a = actual[i] === undefined ? "" : String(actual[i]);
    if (a !== expected[i]) out.push({ col: colLetter(i), expected: expected[i], actual: a });
  }
  return out;
}

var LIB_RUN_ID_RE = /^(\d{4})-(\d{2})-(\d{2}) ([01]\d|2[0-3]):[0-5]\d$/;

function isRunId(s) {
  if (typeof s !== "string") return false;
  var m = LIB_RUN_ID_RE.exec(s);
  if (!m) return false;
  var y = +m[1], mo = +m[2], d = +m[3];
  var dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

var LIB_PLATFORMS = ["Blinkit", "Zepto"];
var LIB_SEARCH_TYPES = ["Generic", "Own brand", "Competitor brand"];
var LIB_TIERS = ["", "High", "Medium", "Low"];
var LIB_TS_RE = /^\d{4}-\d{2}-\d{2} ([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
var LIB_BANNED = /[;*?~]/;

function buildContext(prospectRows, regionRows, keywordRows, topN) {
  var ctx = { prospects: {}, regions: {}, keywords: [], pins: {}, topN: topN };
  prospectRows.forEach(function (r) {
    if (!r[0]) return;
    ctx.prospects[r[0]] = {
      category: r[1], status: r[18],
      regions: String(r[2]).split(";").map(function (s) { return s.trim(); }).filter(Boolean),
      competitors: r.slice(19, 22).filter(Boolean),
      heroSkus: r.slice(22, 27).filter(Boolean),
      competitorSkus: r.slice(28, 33).filter(Boolean)
    };
  });
  regionRows.forEach(function (r) {
    if (!r[0] || !r[3]) return;
    (ctx.regions[r[0]] = ctx.regions[r[0]] || {})[String(r[3])] = r[1];
    ctx.pins[r[0] + "|" + String(r[3])] = { area: r[4], search: r[6] === "Y" }; // by region and PIN
  });
  keywordRows.forEach(function (r) {
    if (!r[1]) return;
    ctx.keywords.push({ category: r[0], keyword: r[1], type: r[2], prospect: r[3], active: r[4] });
  });
  return ctx;
}

function isInt(v, min) { return typeof v === "number" && Number.isInteger(v) && v >= min; }
function isNum(v, min, max) { return typeof v === "number" && isFinite(v) && v >= min && (max === undefined || v <= max); }
function blank(v) { return v === ""; }
function yn(v, allowBlank) { return v === "Y" || v === "N" || (allowBlank && v === ""); }

function checkPlace(row, ctx, why) {
  var p = ctx.prospects[row[2]];
  if (!p) { why.push("unknown prospect " + row[2]); return null; }
  var region = ctx.regions[row[3]];
  if (!region) { why.push("unknown region " + row[3]); return p; }
  if (p.regions.indexOf(row[3]) < 0) why.push(row[2] + " is not audited in " + row[3]);
  if (typeof row[5] !== "string" || !/^\d{6}$/.test(row[5])) why.push("PIN code must be 6 digits as text");
  else if (!(row[5] in region)) why.push("PIN " + row[5] + " is not in " + row[3]);
  else if (region[row[5]] !== row[4]) why.push("City " + row[4] + " does not match PIN " + row[5]);
  if (LIB_PLATFORMS.indexOf(row[6]) < 0) why.push("Platform must be Blinkit or Zepto");
  return p;
}

function validateRow(tab, row, ctx) {
  var t = LIB_TABS[tab];
  if (!Array.isArray(row) || row.length !== t.width) {
    return ["width " + (Array.isArray(row) ? row.length : "?") + ", expected " + t.width];
  }
  var why = [];
  row.forEach(function (v, i) {
    if (typeof v !== "string" && typeof v !== "number") why.push("cell " + i + " must be text or a number");
  });
  if (!isRunId(row[t.runIdx])) why.push("Run ID must be YYYY-MM-DD HH:MM and a real date");
  if (tab === "Runs") return why.concat(validateRun(row, ctx));
  if (tab === "Sweep Log") return why.concat(validateSweep(row, ctx));

  if (!LIB_TS_RE.test(String(row[0]))) why.push("Timestamp must be YYYY-MM-DD HH:MM[:SS]");
  if (row[1] !== "App") why.push("Source must be App");
  var p = checkPlace(row, ctx, why);
  if (/\|/.test(String(row[2]) + String(row[t.itemIdx]))) why.push("Prospect and " + t.headers[t.itemIdx] + " must not contain |");
  var expectedKey = [row[t.runIdx], row[6], row[5], row[t.itemIdx], row[2]].join("|");
  if (row[t.keyIdx] !== expectedKey) why.push("Check key must be " + expectedKey);
  if (tab === "Search Log") validateSearch(row, ctx, p, why);
  else validateAvailability(tab, row, p, why);
  return why;
}

function validateAvailability(tab, row, p, why) {
  var own = tab === "Availability Log";
  if (p && own && p.heroSkus.indexOf(row[7]) < 0) why.push(row[7] + " is not a hero SKU of " + row[2]);
  if (p && !own && p.competitorSkus.indexOf(row[7]) < 0) why.push(row[7] + " is not a competitor SKU of " + row[2]);
  if (p && !own && p.competitors.indexOf(row[16]) < 0) why.push("Competitor brand must be one of " + row[2] + "'s competitors");
  if (!yn(row[8], false)) why.push("Listed must be Y or N");
  if (!yn(row[9], true)) why.push("In stock must be Y, N or blank");
  [[10, "Selling price"], [11, "MRP"], [12, "Competitor comparable price"]].forEach(function (c) {
    if (!blank(row[c[0]]) && !isNum(row[c[0]], 0)) why.push(c[1] + " must be a number >= 0 or blank");
  });
  if (isNum(row[10], 0) && isNum(row[11], 0) && row[10] > row[11]) why.push("Selling price above MRP");
  if (row[8] === "N" && !(blank(row[9]) && blank(row[10]) && blank(row[11]) && blank(row[12]))) {
    why.push("Listed = N needs In stock and prices blank");
  }
  if (row[8] === "Y" && !yn(row[9], false)) why.push("Listed = Y needs In stock Y or N");
  if (!blank(row[14]) && !isNum(row[14], 0, 5)) why.push("Rating must be 0-5 or blank");
  if (!blank(row[15]) && !isInt(row[15], 0)) why.push("Rating count must be a whole number >= 0 or blank");
}

function validateSearch(row, ctx, p, why) {
  if (LIB_SEARCH_TYPES.indexOf(row[7]) < 0) why.push("Search type must be one of " + LIB_SEARCH_TYPES.join(", "));
  if (typeof row[8] !== "string" || row[8].trim() === "") why.push("Keyword must not be empty");
  else if (p && LIB_SEARCH_TYPES.indexOf(row[7]) >= 0) {
    // Listed in Keywords for this type, or (brand searches) part of the brand / a competitor's name,
    // because the sheet searches those names automatically without Keywords rows.
    var kw = row[8].toLowerCase();
    var listed = ctx.keywords.some(function (k) {
      return k.active === "Y" && k.type === row[7] && k.category === p.category &&
        (k.prospect === "" || k.prospect === row[2]) && String(k.keyword).toLowerCase() === kw;
    });
    var names = row[7] === "Own brand" ? [row[2]] : row[7] === "Competitor brand" ? p.competitors : [];
    var named = names.some(function (n) { return n.toLowerCase().indexOf(kw) >= 0; });
    if (!listed && !named) why.push(row[8] + " is not an active " + row[7].toLowerCase() + " keyword for " + row[2]);
  }
  if (!blank(row[9]) && !isInt(row[9], 1)) why.push("Prospect best rank must be a whole number >= 1 or blank");
  if (!blank(row[10]) && !isInt(row[10], 0)) why.push("Prospect organic slots must be a whole number >= 0 or blank");
  if (!blank(row[11]) && !isInt(row[11], 0)) why.push("Prospect sponsored slots must be a whole number >= 0 or blank");
  if (!isInt(row[12], 0)) why.push("Total sponsored slots must be a whole number >= 0");
  if (isInt(row[11], 0) && isInt(row[12], 0) && row[11] > row[12]) why.push("Prospect sponsored slots above total");
  if (!yn(row[14], true)) why.push("Is #1 sponsored must be Y, N or blank");
  if (LIB_TIERS.indexOf(row[16]) < 0) why.push("Search volume tier must be High, Medium, Low or blank");
}

/** Active generic keywords for every prospect of a category, matching [kw] (case ignored): what a sweep may search. */
function sweepKeywords(ctx, kw) {
  return ctx.keywords.filter(function (k) {
    return k.active === "Y" && k.type === "Generic" && k.prospect === "" &&
      String(k.keyword).toLowerCase() === String(kw).toLowerCase();
  });
}

function validateSweep(row, ctx) {
  var why = [];
  if (!LIB_TS_RE.test(String(row[0]))) why.push("Timestamp must be YYYY-MM-DD HH:MM[:SS]");
  if (row[1] !== "App") why.push("Source must be App");
  var kws = sweepKeywords(ctx, row[2]);
  if (!kws.length) why.push(row[2] + " is not an active generic keyword for all prospects of a category");
  else if (!kws.some(function (k) { return k.category === row[7]; })) why.push(row[2] + " is not a keyword of " + row[7]);
  var region = ctx.regions[row[3]], pin = ctx.pins[row[3] + "|" + String(row[5])];
  if (!region) why.push("unknown region " + row[3]);
  else if (typeof row[5] !== "string" || !/^\d{6}$/.test(row[5])) why.push("PIN code must be 6 digits as text");
  else if (!(row[5] in region)) why.push("PIN " + row[5] + " is not in " + row[3]);
  else {
    if (region[row[5]] !== row[4]) why.push("City " + row[4] + " does not match PIN " + row[5]);
    if (!pin.search) why.push("PIN " + row[5] + " has Search checks = N");
    if (pin.area !== row[8]) why.push("Area must be " + pin.area + " for PIN " + row[5]);
  }
  if (LIB_PLATFORMS.indexOf(row[6]) < 0) why.push("Platform must be Blinkit or Zepto");
  if (!isInt(row[9], 1) || !(row[9] <= ctx.topN)) why.push("Slot must be a whole number from 1 to " + ctx.topN + " (TOPN)");
  if (typeof row[10] !== "string" || row[10].trim() === "") why.push("Product must not be empty");
  if (typeof row[11] !== "string") why.push("Size must be text");
  if (!yn(row[14], false)) why.push("Sponsored must be Y or N");
  if (!yn(row[15], false)) why.push("In stock must be Y or N");
  if (blank(row[12])) {
    if (row[15] !== "N") why.push("Selling price may be blank only when In stock = N");
    if (!blank(row[13])) why.push("MRP must be blank when Selling price is blank");
  } else {
    if (!isNum(row[12], 0) || row[12] === 0) why.push("Selling price must be a number above 0");
    if (!isNum(row[13], 0) || row[13] === 0) why.push("MRP must be a number above 0");
    else if (isNum(row[12], 0) && row[13] < row[12]) why.push("MRP below Selling price");
  }
  if (typeof row[16] !== "string" || row[16].trim() === "") why.push("Brand must not be empty");
  if (row[18] !== "Complete" && row[18] !== "Partial") why.push("Read must be Complete or Partial");
  var key = [row[21], row[6], row[5], row[9]].join("|");
  if (row[22] !== key) why.push("Check key must be " + key);
  return why;
}

function validateRun(row, ctx) {
  var why = [];
  var subject = String(row[1]);
  if (subject.indexOf("Sweep: ") === 0) { // a category sweep's run (sweep spec 5): typed subject, no prospects
    if (ctx.prospects[subject]) why.push("a prospect is named like a sweep: " + subject);
    if (!sweepKeywords(ctx, subject.slice(7)).length) why.push(subject + " does not name an active generic keyword");
    return why.concat(validateRunCounts(row, ctx));
  }
  var names = subject.split("; ");
  names.forEach(function (n) {
    if (/^Sweep:/i.test(n)) { why.push("prospect name " + n + " must not start with Sweep:"); return; }
    var p = ctx.prospects[n];
    if (!p) { why.push("unknown prospect " + n); return; }
    if (LIB_BANNED.test(n)) why.push("prospect name " + n + " has a banned character (; * ? ~)");
    if (p.regions.indexOf(row[2]) < 0) why.push(n + " is not audited in " + row[2]);
  });
  return why.concat(validateRunCounts(row, ctx));
}

function validateRunCounts(row, ctx) {
  var why = [];
  if (!ctx.regions[row[2]]) why.push("unknown region " + row[2]);
  if (!isInt(row[3], 1)) why.push("Planned checks must be a whole number >= 1");
  if (!isInt(row[4], 0)) why.push("Done must be a whole number >= 0");
  if (!isInt(row[5], 0)) why.push("Failed must be a whole number >= 0");
  if (isInt(row[3], 1) && isInt(row[4], 0) && isInt(row[5], 0)) {
    if (row[4] + row[5] > row[3]) why.push("Done + Failed above Planned");
    else {
      var status = row[4] + row[5] === row[3] ? "Complete" : "Partial";
      if (row[6] !== status) why.push("Status must be " + status);
    }
  }
  return why;
}

var LIB_SHEET_RUN_COL = { "Availability Log": 16, "Competitor Availability Log": 17, "Search Log": 21, "Sweep Log": 21 };

function fail(error, details) { return { ok: false, error: error, details: details }; }

function toRanges(tab, startRow, rows) {
  var t = LIB_TABS[tab], offset = 0, out = [];
  var endRow = startRow + rows.length - 1;
  t.ranges.forEach(function (rg) {
    var w = colIndex(rg[1]) - colIndex(rg[0]) + 1;
    out.push({
      range: "'" + tab + "'!" + rg[0] + startRow + ":" + rg[1] + endRow,
      values: rows.map(function (r) { return r.slice(offset, offset + w); })
    });
    offset += w;
  });
  return out;
}

function planAppend(p) {
  var t = LIB_TABS[p.tab];
  if (!t) return fail("bad_request", "unknown tab " + p.tab);
  if (!Array.isArray(p.rows) || p.rows.length < 1 || p.rows.length > 200) return fail("bad_request", "rows must hold 1-200 rows");
  var bad = [];
  p.rows.forEach(function (r, i) {
    var why = validateRow(p.tab, r, p.ctx);
    if (why.length) bad.push({ row: i, reasons: why });
  });
  if (bad.length) return fail("invalid_rows", bad);

  var existing = {};
  p.existingKeys.forEach(function (k) { existing[k] = true; });
  var seen = {}, write = [], written = [], skipped = [];
  for (var i = 0; i < p.rows.length; i++) {
    var r = p.rows[i], k = String(r[t.keyIdx]);
    if (existing[k] || seen[k]) {
      var prior = p.existingRuns[k] || (seen[k] && seen[k].slice(1, 7));
      if (p.tab === "Runs" && prior && !sameRun(prior, r)) return fail("conflict", { runId: k });
      skipped.push(k);
      continue;
    }
    seen[k] = r; write.push(r); written.push(k);
  }

  if (p.tab === "Runs") {
    for (var j = 0; j < write.length; j++) {
      var n = p.runLogCounts[write[j][0]] || 0;
      if (n < write[j][4]) return fail("incomplete_run", { runId: write[j][0], logRows: n, done: write[j][4] });
    }
  } else {
    var add = {};
    write.forEach(function (r) {
      if (String(r[t.runIdx]).slice(0, 10) === p.today) add[r[6]] = (add[r[6]] || 0) + 1;
    });
    for (var pf in add) {
      var now = p.todayCounts[pf] || 0;
      if (now + add[pf] > p.dailyCap) return fail("over_cap", { platform: pf, today: now, adding: add[pf], cap: p.dailyCap });
    }
  }

  var startRow = Math.max(t.firstRow, p.lastUsedRow + 1);
  return { ok: true, written: written, skipped: skipped, startRow: startRow,
    data: write.length ? toRanges(p.tab, startRow, write) : [] };
}

function sameRun(existingBG, row) {
  for (var i = 0; i < 6; i++) if (String(existingBG[i]) !== String(row[i + 1])) return false;
  return true;
}

function lastFilledRow(values) {
  for (var i = values.length - 1; i >= 0; i--) {
    if (values[i].some(function (v) { return v !== "" && v !== null && v !== undefined; })) return i + 1;
  }
  return 0;
}

function allEmpty(values) {
  return values.every(function (r) { return r.every(function (v) { return v === "" || v === null || v === undefined; }); });
}

function countLogs(rowsByTab, today) {
  var todayCounts = {}, runLogCounts = {};
  LIB_LOG_TABS.forEach(function (tab) {
    var rows = rowsByTab[tab] || [], col = LIB_SHEET_RUN_COL[tab];
    for (var i = 1; i < rows.length; i++) {
      var rid = String(rows[i][col] || "");
      if (!rid) continue;
      runLogCounts[rid] = (runLogCounts[rid] || 0) + 1;
      if (rid.slice(0, 10) === today) todayCounts[rows[i][6]] = (todayCounts[rows[i][6]] || 0) + 1;
    }
  });
  return { todayCounts: todayCounts, runLogCounts: runLogCounts };
}

// ---- Sweep to Prospects (docs/superpowers/specs/2026-12-11-sweep-to-prospects-design.md) ----

var LIB_TRACKS = ["Hero SKU", "Scale", "Watch"]; // precedence, highest first
var LIB_MARKERS = ["(unmapped)", "(ambiguous)", "(check)"];

// A brand that can be classified: on Brands and never a marker (even if someone lists a marker on Brands).
function isRealBrand(known, b) { return !!known[b] && LIB_MARKERS.indexOf(b) < 0; }
var LIB_REG_LABELS = ["Regular: same keyword", "Regular: across keywords", "Not picked up regularly"];

function uniq(xs) {
  var seen = {}, out = [];
  xs.forEach(function (x) { if (!seen[x]) { seen[x] = true; out.push(x); } });
  return out;
}

function maxOf(xs) { return xs.reduce(function (a, b) { return b > a ? b : a; }, -Infinity); }

function dayNum(runId) {
  var m = LIB_RUN_ID_RE.exec(runId);
  return Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000;
}

function readKey(x) { return x.run + "|" + x.pin; }

// Regularity level (index into LIB_REG_LABELS) of brand b for keyword kw, over the region's REG_WINDOW rows.
function regularityLevel(reg, b, kw, kwCat, s) {
  function regularPins(rows) {
    var runsAt = {};
    rows.forEach(function (x) {
      if (x.brand === b && x.slot <= s.topSlot) (runsAt[x.pin] = runsAt[x.pin] || {})[x.run] = true;
    });
    return Object.keys(runsAt).filter(function (p) { return Object.keys(runsAt[p]).length >= s.regMinRuns; }).length;
  }
  if (regularPins(reg.filter(function (x) { return x.kw === kw; })) >= s.minPins) return 0;
  if (regularPins(reg.filter(function (x) { return x.cat === kwCat; })) >= s.minPins) return 1;
  return 2;
}

function classifySweeps(sweepRows, runs, brands, s) {
  var good = {}, known = {}, rows = [], out = [];
  runs.forEach(function (r) { if (isCompleteSweepRun(r) && r[8] === "Complete") good[r[0]] = true; });
  brands.forEach(function (b) { if (b[1]) known[b[1]] = true; });
  sweepRows.forEach(function (r) {
    if (!good[r[21]] || r[18] !== "Complete" || !isRunId(r[21])) return;
    rows.push({ kw: r[2], region: r[3], pin: String(r[5]), cat: r[7], slot: Number(r[9]), product: String(r[10]),
      size: String(r[11]), price: r[12] === "" ? NaN : Number(String(r[12]).replace(/[^\d.]/g, "")), ad: r[14] === "Y", brand: String(r[16]),
      run: r[21], day: dayNum(r[21]) });
  });
  uniq(rows.map(function (x) { return x.region; })).sort().forEach(function (region) {
    var rr = rows.filter(function (x) { return x.region === region; });
    var latest = maxOf(rr.map(function (x) { return x.day; }));
    var updated = rr.map(function (x) { return x.run; }).sort().pop();
    var reg = rr.filter(function (x) { return x.day > latest - s.regWindow; });
    var perBrand = {};
    uniq(rr.map(function (x) { return x.kw; })).sort().forEach(function (kw) {
      var kr = rr.filter(function (x) { return x.kw === kw; });
      var kLatest = maxOf(kr.map(function (x) { return x.day; }));
      var win = kr.filter(function (x) { return x.day > kLatest - s.window; });
      var reads = uniq(win.map(readKey)).length;
      var runsN = uniq(win.map(function (x) { return x.run; })).length;
      uniq(win.map(function (x) { return x.brand; })).forEach(function (b) {
        if (!isRealBrand(known, b)) return;
        var mine = win.filter(function (x) { return x.brand === b; });
        var coverage = uniq(mine.map(readKey)).length / reads;
        var strong = uniq(mine.filter(function (x) { return x.slot <= s.topSlot; }).map(function (x) { return x.pin; }));
        var level = regularityLevel(reg, b, kw, kr[0].cat, s);
        var track = coverage > s.maxCover ? (runsN >= s.estMinRuns ? "Hero SKU" : "Watch")
          : strong.length >= s.minPins ? (level < 2 ? "Scale" : "Watch") : null;
        if (track) (perBrand[b] = perBrand[b] || []).push({ kw: kw, track: track, level: level, coverage: coverage,
          strong: strong, rows: win });
      });
    });
    Object.keys(perBrand).sort().forEach(function (b) {
      var es = perBrand[b];
      var track = LIB_TRACKS.filter(function (t) { return es.some(function (e) { return e.track === t; }); })[0];
      var top = es.filter(function (e) { return e.track === track; });
      out.push({ brand: b, region: region, track: track,
        regularity: LIB_REG_LABELS[Math.min.apply(null, es.map(function (e) { return e.level; }))],
        keywords: top.map(function (e) { return e.kw; }),
        coverage: maxOf(top.map(function (e) { return e.coverage; })),
        strongPins: uniq([].concat.apply([], top.map(function (e) { return e.strong; }))).length,
        updated: updated,
        rows: [].concat.apply([], top.map(function (e) { return e.rows; })) });
    });
  });
  return out;
}

function sweepBrandRows(entries) {
  return entries.map(function (e) {
    return [e.brand, e.region, e.track, e.regularity, e.keywords.join("; "), e.coverage, e.strongPins, e.updated];
  });
}

function median(xs) {
  xs = xs.filter(function (x) { return isFinite(x); }).sort(function (a, b) { return a - b; });
  if (!xs.length) return NaN;
  var m = Math.floor(xs.length / 2);
  return xs.length % 2 ? xs[m] : (xs[m - 1] + xs[m]) / 2;
}

function byCountThenName(a, b) { return b.n - a.n || (a.k < b.k ? -1 : a.k > b.k ? 1 : 0); }

// Hero SKUs, competitors and the sponsored flag for an entry, from the reads that gave its track.
function prefill(e, brands) {
  var known = {};
  brands.forEach(function (b) { if (b[1]) known[b[1]] = true; });
  var own = e.rows.filter(function (x) { return x.brand === e.brand; });
  var ownReads = {}, sku = {};
  own.forEach(function (x) {
    ownReads[readKey(x)] = true;
    var name = (x.product + " " + x.size).trim();
    var s = sku[name] = sku[name] || { reads: {}, slots: [] };
    s.reads[readKey(x)] = true;
    s.slots.push(x.slot);
  });
  var hero = Object.keys(sku).map(function (k) {
    var s = sku[k];
    return { k: k, n: Object.keys(s.reads).length, avg: s.slots.reduce(function (a, b) { return a + b; }, 0) / s.slots.length };
  }).sort(function (a, b) { return b.n - a.n || a.avg - b.avg || (a.k < b.k ? -1 : a.k > b.k ? 1 : 0); })
    .slice(0, 5).map(function (h) { return h.k; });
  var mine = median(own.map(function (x) { return x.price; }));
  var shared = {}, prices = {};
  e.rows.forEach(function (x) {
    if (x.brand === e.brand || !isRealBrand(known, x.brand)) return;
    (prices[x.brand] = prices[x.brand] || []).push(x.price);
    if (ownReads[readKey(x)]) (shared[x.brand] = shared[x.brand] || {})[readKey(x)] = true;
  });
  // ponytail: price per pack, not per ml or gram (spec 7); upgrade when pack sizes are parsed.
  var competitors = Object.keys(shared).filter(function (b) {
    var m = median(prices[b]);
    return !isFinite(mine) || (isFinite(m) && m >= 0.5 * mine && m <= 1.5 * mine);
  }).map(function (b) { return { k: b, n: Object.keys(shared[b]).length }; }).sort(byCountThenName)
    .slice(0, 3).map(function (c) { return c.k; });
  return { hero: hero, competitors: competitors, sponsored: own.some(function (x) { return x.ad; }) ? "Y" : "N" };
}

var LIB_P = { brand: 0, category: 1, regions: 2, onBlinkit: 8, sponsored: 11, status: 18, comp: 19, hero: 22,
  track: 43, regularity: 45, keywords: 46 };

function splitRegions(s) { return String(s).split(";").map(function (x) { return x.trim(); }).filter(Boolean); }

function planProspects(prospectRows, entries, brands) {
  var category = {};
  brands.forEach(function (b) { if (b[1]) category[b[1]] = b[2]; });
  // One record per brand (all regions) that qualifies: Scale or Hero SKU.
  var q = {};
  entries.forEach(function (e) {
    if (e.track === "Watch") return;
    var key = e.brand.trim().toLowerCase(), r = q[key];
    if (!r) r = q[key] = { brand: e.brand, regions: [], keywords: [], best: e, regularity: e.regularity };
    if (r.regions.indexOf(e.region) < 0) r.regions.push(e.region);
    e.keywords.forEach(function (k) { if (r.keywords.indexOf(k) < 0) r.keywords.push(k); });
    var rank = LIB_TRACKS.indexOf(e.track), bestRank = LIB_TRACKS.indexOf(r.best.track);
    if (rank < bestRank || (rank === bestRank && e.coverage > r.best.coverage)) r.best = e;
    if (LIB_REG_LABELS.indexOf(e.regularity) < LIB_REG_LABELS.indexOf(r.regularity)) r.regularity = e.regularity;
  });
  Object.keys(q).forEach(function (k) { q[k].keywords.sort(); });

  var updates = [], seen = {};
  prospectRows.forEach(function (row, i) {
    var name = String(row[0]).trim();
    if (!name) return;
    var key = name.toLowerCase();
    seen[key] = true;
    if (i === 0 || name.indexOf("Test:") === 0) return; // sheet row 5 is the example
    var sheetRow = 5 + i, r = q[key];
    function set(idx, v) { if (String(row[idx]) !== String(v)) updates.push({ row: sheetRow, col: colLetter(idx), value: v }); }
    function fill(idx, v) { if (row[idx] === "" && v !== "") updates.push({ row: sheetRow, col: colLetter(idx), value: v }); }
    set(LIB_P.track, r ? r.best.track : "");
    set(LIB_P.regularity, r ? r.regularity : "");
    set(LIB_P.keywords, r ? r.keywords.join("; ") : "");
    if (!r) return;
    var regions = splitRegions(row[LIB_P.regions]);
    var extra = r.regions.filter(function (x) { return regions.indexOf(x) < 0; });
    if (extra.length) set(LIB_P.regions, regions.concat(extra).join("; "));
    var p = prefill(r.best, brands);
    fill(LIB_P.category, category[r.brand] || "");
    fill(LIB_P.onBlinkit, "Y");
    fill(LIB_P.sponsored, p.sponsored);
    // Competitors and hero SKUs are filled only when the whole group is blank, so a typed list is never mixed.
    if ([0, 1, 2].every(function (j) { return row[LIB_P.comp + j] === ""; })) {
      p.competitors.forEach(function (v, j) { fill(LIB_P.comp + j, v); });
    }
    if ([0, 1, 2, 3, 4].every(function (j) { return row[LIB_P.hero + j] === ""; })) {
      p.hero.forEach(function (v, j) { fill(LIB_P.hero + j, v); });
    }
  });

  var appends = [], added = [];
  Object.keys(q).sort().forEach(function (key) {
    if (seen[key]) return;
    var r = q[key], p = prefill(r.best, brands), out = [];
    for (var j = 0; j < 47; j++) out.push("");
    out[LIB_P.brand] = r.brand;
    out[LIB_P.category] = category[r.brand] || "";
    out[LIB_P.regions] = r.regions.join("; ");
    out[LIB_P.onBlinkit] = "Y";
    out[LIB_P.sponsored] = p.sponsored;
    out[LIB_P.status] = "Added from sweep";
    p.competitors.forEach(function (v, j) { out[LIB_P.comp + j] = v; });
    p.hero.forEach(function (v, j) { out[LIB_P.hero + j] = v; });
    out[LIB_P.track] = r.best.track;
    out[LIB_P.regularity] = r.regularity;
    out[LIB_P.keywords] = r.keywords.join("; ");
    appends.push(out);
    added.push(r.brand);
  });
  return { updates: updates, appends: appends, added: added };
}

var LIB_PROSPECT_WRITE_RANGES = [["A", "C"], ["I", "I"], ["L", "L"], ["S", "AA"], ["AR", "AU"]];

function prospectRanges(startRow, rows) {
  var endRow = startRow + rows.length - 1;
  return LIB_PROSPECT_WRITE_RANGES.map(function (rg) {
    var a = colIndex(rg[0]), b = colIndex(rg[1]);
    return { range: "'Prospects'!" + rg[0] + startRow + ":" + rg[1] + endRow,
      values: rows.map(function (r) { return r.slice(a, b + 1); }) };
  });
}

// ---- Revenue lookup (part 3, spec 2026-12-11-revenue-lookup-design.md) ----

var LIB_REV = { latest: 3, last: 4, funding: 6, source: 7 }; // Prospects D, E, G, H

// Indian financial year: April 2026 to March 2027 is FY27.
function fyNow(d) { return d.getFullYear() % 100 + (d.getMonth() >= 3 ? 1 : 0); }

function revenueRow(r, i) {
  var b = String(r[0]).trim();
  return i > 0 && b !== "" && b.indexOf("Test:") !== 0; // row 5 (i = 0) is the example
}

// Brands to look up: Latest revenue (D) and Revenue source (H) both blank.
function revenueTodo(rows) {
  return rows.filter(function (r, i) { return revenueRow(r, i) && r[LIB_REV.latest] === "" && r[LIB_REV.source] === ""; })
    .map(function (r) { return String(r[0]).trim(); });
}

function revenueProblem(e, maxFy) {
  if (typeof e.source !== "string" || !e.source.trim()) return "source must be text";
  if (e.latest === null || e.latest === undefined) {
    return e.source.indexOf("Not found") === 0 && e.last == null && !e.funding ? null
      : "an entry without a figure carries only a 'Not found' source";
  }
  if (!(typeof e.latest === "number" && isFinite(e.latest) && e.latest > 0)) return "latest must be a number above 0";
  if (e.last != null && !(typeof e.last === "number" && isFinite(e.last) && e.last > 0)) return "last must be a number above 0";
  if (!(isInt(e.fy, 18) && e.fy <= maxFy)) return "fy must be a whole number from 18 to " + maxFy;
  if (e.funding != null && e.funding !== "" && e.funding !== "Y" && e.funding !== "N") return "funding must be Y, N or blank";
  return null;
}

// Cells to write for the lookup's entries. rows = Prospects from row 5, read under the lock just before writing:
// an entry whose row has D or H filled by now is skipped as "changed"; E and G fill only when blank.
function planRevenue(rows, found, maxFy) {
  var at = {}, seen = {}, updates = [], written = [], skipped = [];
  rows.forEach(function (r, i) {
    var k = String(r[0]).trim().toLowerCase();
    if (revenueRow(r, i) && !(k in at)) at[k] = i;
  });
  found.forEach(function (e) {
    var brand = e && typeof e.brand === "string" ? e.brand.trim() : "", k = brand.toLowerCase();
    var why = !e || typeof e !== "object" ? "not an object" : !brand ? "brand missing" : seen[k] ? "duplicate brand"
      : !(k in at) ? "not on Prospects" : revenueProblem(e, maxFy);
    if (brand) seen[k] = true;
    if (why) { skipped.push({ brand: brand, reason: why }); return; }
    var i = at[k], r = rows[i], row = 5 + i;
    if (r[LIB_REV.latest] !== "" || r[LIB_REV.source] !== "") { skipped.push({ brand: brand, reason: "changed" }); return; }
    function put(col, v) { updates.push({ row: row, col: colLetter(col), value: v }); }
    if (e.latest != null) {
      put(LIB_REV.latest, e.latest);
      if (e.last != null && r[LIB_REV.last] === "") put(LIB_REV.last, e.last);
      if ((e.funding === "Y" || e.funding === "N") && r[LIB_REV.funding] === "") put(LIB_REV.funding, e.funding);
    }
    put(LIB_REV.source, e.source.trim());
    written.push(brand);
  });
  return { updates: updates, written: written, skipped: skipped };
}

if (typeof module !== "undefined") {
  module.exports = { LIB_TABS: LIB_TABS, LIB_READ_TABS: LIB_READ_TABS, LIB_LOG_TABS: LIB_LOG_TABS,
    compareHeaders: compareHeaders, isRunId: isRunId, colLetter: colLetter, colIndex: colIndex,
    buildContext: buildContext, validateRow: validateRow,
    planAppend: planAppend, toRanges: toRanges, lastFilledRow: lastFilledRow, allEmpty: allEmpty,
    countLogs: countLogs,
    LIB_SETTINGS: LIB_SETTINGS, LIB_BASE_SETTINGS: LIB_BASE_SETTINGS, settingsProblems: settingsProblems,
    LIB_SWEEP_BRANDS_HEADERS: LIB_SWEEP_BRANDS_HEADERS, LIB_PROSPECT_SWEEP_HEADERS: LIB_PROSPECT_SWEEP_HEADERS,
    isCompleteSweepRun: isCompleteSweepRun,
    classifySweeps: classifySweeps, sweepBrandRows: sweepBrandRows, LIB_REG_LABELS: LIB_REG_LABELS, LIB_TRACKS: LIB_TRACKS,
    prefill: prefill, planProspects: planProspects, prospectRanges: prospectRanges,
    fyNow: fyNow, revenueTodo: revenueTodo, planRevenue: planRevenue };
}
