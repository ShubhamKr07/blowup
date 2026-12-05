# Sheet Bridge (Milestone 3a) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An Apps Script web app, bound to the live sheet, that gives the tablet two operations, `setup` and `append`, exactly as `docs/superpowers/specs/2026-12-05-sheet-bridge-design.md` defines them.

**Architecture:** All decisions live in `bridge/Lib.js`, pure functions with no Apps Script calls, tested with `node --test`. `bridge/Code.js` is a thin layer: secret check, sheet reads with `getDisplayValues`, script lock, grid growth, one RAW `Sheets.Spreadsheets.Values.batchUpdate`. clasp pushes the code to a script bound to the live sheet; a curl smoke test proves it end to end with the test prospect.

**Tech Stack:** Google Apps Script (V8), Sheets advanced service v4, clasp 2.4.2, Node 18+ (`node --test`, no npm dependencies), bash + curl + python3 for the smoke test.

## Global Constraints

- Spec: `docs/superpowers/specs/2026-12-05-sheet-bridge-design.md` (sections 2–5 are binding).
- Public repo: no sheet ID, script ID, deployment ID, web app URL, secret, email or PIN beyond the fixture's 110017/560034 in committed files. `bridge/.clasp.json` and `bridge/.env` are git-ignored.
- The secret is set only by the owner (Script property `BRIDGE_SECRET`, 32+ characters) and written only by the owner into `bridge/.env`. Claude never types, prints or logs it.
- Writes use `valueInputOption: "RAW"` only, to the writable ranges: Availability Log A:R, Competitor Availability Log A:S, Search Log A:Q and V:W, Runs A:G. Never formula columns.
- First data row: logs 3 (row 2 is the example), Runs 2.
- Live tests touch only `Test: Fixture Co (fictional)`; every row they add is deleted in Task 6, and the fixture baseline is re-checked (Runs I2:I6 `Complete, Complete, Complete, Complete, Partial`; Scorecard AE39 `22`; Leaderboard B6 blank).
- Every task ends by appending one line to `.superpowers/sdd/progress.md`: `M3a Task N: complete (<one-line result>)`.
- Code style: plain functions, `var`/`function` declarations at top level in Apps Script files (they share one global scope); no classes, no npm packages.

---

## File structure

| File | Responsibility |
|---|---|
| `bridge/appsscript.json` | Manifest: timezone, V8, Sheets advanced service, web app settings. |
| `bridge/.claspignore` | Push only `appsscript.json`, `Lib.js`, `Code.js`. |
| `bridge/Lib.js` | Schema constants, header comparison, Run ID rule, context building, row validation, append planning, A1 ranges, row scans. |
| `bridge/Code.js` | `doPost`, `authorize`, secret check, `setup`, `append`, sheet I/O. |
| `bridge/test/lib.test.js` | Unit tests for `Lib.js`. |
| `bridge/README.md` | How to recreate `.clasp.json`, deploy, and run tests. |
| `scripts/bridge/smoke.sh` | Live smoke test against the deployed web app. |
| `.gitignore` | Adds `bridge/.clasp.json`, `bridge/.env`. |

---

### Task 1: Schema, header comparison and Run ID rule

**Files:**
- Create: `bridge/Lib.js`, `bridge/test/lib.test.js`, `bridge/appsscript.json`, `bridge/.claspignore`
- Modify: `.gitignore`

**Interfaces:**
- Produces: `LIB_TABS` (write tabs), `LIB_READ_TABS` (read tabs), `compareHeaders(expected: string[], actual: string[]) -> {col: string, expected: string, actual: string}[]`, `isRunId(s: any) -> boolean`, `colLetter(i: number) -> string`, `colIndex(letter: string) -> number`.

- [ ] **Step 1: Ignore files and manifest.** Append to `.gitignore`:

```
bridge/.clasp.json
bridge/.env
```

Create `bridge/appsscript.json`:

```json
{
  "timeZone": "Asia/Kolkata",
  "runtimeVersion": "V8",
  "exceptionLogging": "STACKDRIVER",
  "dependencies": {
    "enabledAdvancedServices": [
      { "userSymbol": "Sheets", "serviceId": "sheets", "version": "v4" }
    ]
  },
  "oauthScopes": ["https://www.googleapis.com/auth/spreadsheets"],
  "webapp": { "executeAs": "USER_DEPLOYING", "access": "ANYONE_ANONYMOUS" }
}
```

Create `bridge/.claspignore`:

```
**/**
!appsscript.json
!Lib.js
!Code.js
```

- [ ] **Step 2: Write the failing tests.** Create `bridge/test/lib.test.js`:

```js
const test = require("node:test");
const assert = require("node:assert/strict");
const L = require("../Lib.js");

test("compareHeaders: equal lists give no differences", () => {
  assert.deepEqual(L.compareHeaders(["A", "B"], ["A", "B"]), []);
});

test("compareHeaders: reports the exact differing column", () => {
  assert.deepEqual(L.compareHeaders(["Run ID", "Prospects", "Region"], ["Run ID", "Prospect", "Region"]),
    [{ col: "B", expected: "Prospects", actual: "Prospect" }]);
});

test("compareHeaders: a missing trailing column is reported", () => {
  assert.deepEqual(L.compareHeaders(["A", "B", "C"], ["A", "B"]), [{ col: "C", expected: "C", actual: "" }]);
});

test("write tabs carry the headers recorded after milestone 2", () => {
  assert.equal(L.LIB_TABS["Availability Log"].headers.length, 20);
  assert.equal(L.LIB_TABS["Competitor Availability Log"].headers.length, 19);
  assert.equal(L.LIB_TABS["Search Log"].headers.length, 25);
  assert.equal(L.LIB_TABS["Runs"].headers.length, 10);
  assert.equal(L.LIB_READ_TABS["Prospects"].headers.length, 43);
  assert.equal(L.LIB_READ_TABS["Keywords"].headers.length, 6);
  assert.equal(L.LIB_READ_TABS["Regions & PINs"].headers.length, 11);
  assert.equal(L.LIB_TABS["Search Log"].headers[21], "Run ID");
  assert.equal(L.LIB_TABS["Search Log"].width, 19);
});

test("isRunId: format and real date", () => {
  assert.equal(L.isRunId("2026-12-01 10:00"), true);
  assert.equal(L.isRunId("2026-12-01 23:59"), true);
  for (const bad of ["2026-12-01 24:00", "2026-12-01 25:99", "2026-13-01 10:00", "2026-02-30 10:00",
                     "2026-12-01", "bad id", 46351.4166, "", null]) {
    assert.equal(L.isRunId(bad), false, String(bad));
  }
});

test("colLetter and colIndex round-trip", () => {
  assert.equal(L.colLetter(0), "A");
  assert.equal(L.colLetter(25), "Z");
  assert.equal(L.colLetter(42), "AQ");
  assert.equal(L.colIndex("AQ"), 42);
  assert.equal(L.colIndex("W"), 22);
});
```

- [ ] **Step 3: Run to see it fail.** `node --test bridge/test/lib.test.js` → FAIL, `Cannot find module '../Lib.js'`.

- [ ] **Step 4: Implement.** Create `bridge/Lib.js`:

```js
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
  }
};

var LIB_LOG_TABS = ["Availability Log", "Competitor Availability Log", "Search Log"];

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
  }
};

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

if (typeof module !== "undefined") {
  module.exports = { LIB_TABS: LIB_TABS, LIB_READ_TABS: LIB_READ_TABS, LIB_LOG_TABS: LIB_LOG_TABS,
    compareHeaders: compareHeaders, isRunId: isRunId, colLetter: colLetter, colIndex: colIndex };
}
```

- [ ] **Step 5: Run to see it pass.** `node --test bridge/test/lib.test.js` → all tests pass (6).

- [ ] **Step 6: Commit.**

```bash
git add .gitignore bridge/appsscript.json bridge/.claspignore bridge/Lib.js bridge/test/lib.test.js
git commit -m "Bridge: schema constants, header comparison, Run ID rule"
```

Ledger: `M3a Task 1: complete (schema + headers + Run ID, 6 tests pass)`.

---

### Task 2: Context and row validation

**Files:**
- Modify: `bridge/Lib.js` (add functions before the `module.exports` block, and export them)
- Modify: `bridge/test/lib.test.js` (append tests)

**Interfaces:**
- Consumes: `LIB_TABS`, `isRunId` (Task 1).
- Produces: `buildContext(prospectRows: string[][], regionRows: string[][], keywordRows: string[][]) -> ctx`, `validateRow(tab: string, row: any[], ctx) -> string[]` (empty when valid). Rows are the display values starting at the first data row (Prospects row 5 A:AQ, Regions & PINs row 4 A:K, Keywords row 4 A:F). `ctx = {prospects: {brand: {category, regions: string[], competitors: string[], heroSkus: string[], competitorSkus: string[], status}}, regions: {region: {pin: city}}, keywords: [{category, keyword, type, prospect, active}]}`.

- [ ] **Step 1: Confirm the Search type list.** Read the data validation of `'Search Log'!H3` and `Keywords!C4` (connector `get_spreadsheet` with `fields: sheets.data.rowData.values.dataValidation`, ranges `'Search Log'!H3:H3` and `Keywords!C4:C4`). Expected list: `Generic`, `Own brand`, `Competitor brand`. If the sheet's list differs, use the sheet's list in `LIB_SEARCH_TYPES` below and note it in the ledger line.

- [ ] **Step 2: Write the failing tests.** Append to `bridge/test/lib.test.js`:

```js
const FIX = "Test: Fixture Co (fictional)";
function ctx() {
  const prospect = new Array(43).fill("");
  prospect[0] = FIX; prospect[1] = "Beauty & personal care"; prospect[2] = "Delhi NCR; Bengaluru";
  prospect[18] = "Test fixture"; prospect[19] = "Test Rival (fictional)";
  prospect[22] = "Fixture Co Sunscreen SPF 50 50g"; prospect[23] = "Fixture Co Face Wash 100ml";
  prospect[28] = "Test Rival Sunscreen 50g (fictional)";
  return L.buildContext([prospect],
    [["Delhi NCR", "Delhi", "Tier 1", "110017", "Malviya Nagar / Saket", "Y", "Y", "", "", "", ""],
     ["Bengaluru", "Bengaluru", "Tier 1", "560034", "Koramangala", "Y", "Y", "", "", "", ""],
     ["Mumbai", "Mumbai", "Tier 1", "400050", "Bandra West", "Y", "Y", "", "", "", ""]],
    [["Beauty & personal care", "sunscreen", "Generic", "", "Y", "Medium"],
     ["Beauty & personal care", "retired term", "Generic", "", "N", ""],
     ["Beauty & personal care", "fixture serum", "Own brand", FIX, "Y", "Low"],
     ["Beauty & personal care", "old fixture term", "Own brand", FIX, "N", ""]]);
}
const RID = "2026-12-05 09:00";
function key(platform, pin, item) { return [RID, platform, pin, item, FIX].join("|"); }
function avRow(over) {
  const r = ["2026-12-05 09:01", "App", FIX, "Delhi NCR", "Delhi", "110017", "Blinkit",
    "Fixture Co Sunscreen SPF 50 50g", "Y", "Y", 299, 349, "", "", 4.1, 120, RID,
    key("Blinkit", "110017", "Fixture Co Sunscreen SPF 50 50g")];
  return Object.assign(r, over || {});
}
function calRow(over) {
  const r = ["2026-12-05 09:02", "App", FIX, "Delhi NCR", "Delhi", "110017", "Blinkit",
    "Test Rival Sunscreen 50g (fictional)", "Y", "N", "", "", "", "", "", "", "Test Rival (fictional)", RID,
    key("Blinkit", "110017", "Test Rival Sunscreen 50g (fictional)")];
  return Object.assign(r, over || {});
}
function slRow(over) {
  const r = ["2026-12-05 09:03", "App", FIX, "Delhi NCR", "Delhi", "110017", "Blinkit", "Generic", "sunscreen",
    2, 1, 0, 3, "Test Rival (fictional)", "Y", "", "Medium", RID, key("Blinkit", "110017", "sunscreen")];
  return Object.assign(r, over || {});
}
function runRow(over) {
  const r = [RID, FIX, "Delhi NCR", 6, 5, 0, "Partial"];
  return Object.assign(r, over || {});
}
function reasons(tab, row) { return L.validateRow(tab, row, ctx()).join(" | "); }

test("valid rows of every tab pass", () => {
  assert.equal(reasons("Availability Log", avRow()), "");
  assert.equal(reasons("Availability Log", avRow({ 8: "N", 9: "", 10: "", 11: "", 14: "", 15: "",
    7: "Fixture Co Face Wash 100ml", 17: key("Blinkit", "110017", "Fixture Co Face Wash 100ml") })), "");
  assert.equal(reasons("Competitor Availability Log", calRow()), "");
  assert.equal(reasons("Search Log", slRow()), "");
  assert.equal(reasons("Search Log", slRow({ 7: "Own brand", 8: "fixture co", 9: "", 16: "",
    18: key("Blinkit", "110017", "fixture co") })), "");
  assert.equal(reasons("Runs", runRow()), "");
  assert.equal(reasons("Runs", runRow({ 4: 6, 6: "Complete" })), "");
});

test("width is checked first", () => {
  assert.match(reasons("Availability Log", avRow().slice(0, 17)), /width 17, expected 18/);
});

test("each log rule rejects with its reason", () => {
  const cases = [
    ["Availability Log", avRow({ 16: "2026-02-30 09:00" }), /Run ID/],
    ["Availability Log", avRow({ 17: "wrong key" }), /Check key/],
    ["Availability Log", avRow({ 0: "05/12/2026" }), /Timestamp/],
    ["Availability Log", avRow({ 1: "Manual" }), /Source/],
    ["Availability Log", avRow({ 2: "Nobody" }), /unknown prospect/],
    ["Availability Log", avRow({ 3: "Mumbai", 4: "Mumbai", 5: "400050", 17: key("Blinkit", "400050", "Fixture Co Sunscreen SPF 50 50g") }), /not audited in Mumbai/],
    ["Availability Log", avRow({ 3: "Atlantis" }), /unknown region/],
    ["Availability Log", avRow({ 5: "560034", 17: key("Blinkit", "560034", "Fixture Co Sunscreen SPF 50 50g") }), /PIN 560034 is not in Delhi NCR/],
    ["Availability Log", avRow({ 4: "Noida" }), /City/],
    ["Availability Log", avRow({ 6: "Instamart", 17: key("Instamart", "110017", "Fixture Co Sunscreen SPF 50 50g") }), /Platform/],
    ["Availability Log", avRow({ 7: "Some Other SKU", 17: key("Blinkit", "110017", "Some Other SKU") }), /not a hero SKU/],
    ["Availability Log", avRow({ 8: "yes" }), /Listed/],
    ["Availability Log", avRow({ 9: "maybe" }), /In stock/],
    ["Availability Log", avRow({ 10: "Rs 299" }), /Selling price/],
    ["Availability Log", avRow({ 11: -1 }), /MRP/],
    ["Availability Log", avRow({ 10: 400 }), /Selling price above MRP/],
    ["Availability Log", avRow({ 8: "N" }), /Listed = N/],
    ["Availability Log", avRow({ 9: "" }), /Listed = Y needs In stock/],
    ["Availability Log", avRow({ 14: 6 }), /Rating/],
    ["Availability Log", avRow({ 15: 1.5 }), /Rating count/],
    ["Competitor Availability Log", calRow({ 7: "Fixture Co Sunscreen SPF 50 50g", 18: key("Blinkit", "110017", "Fixture Co Sunscreen SPF 50 50g") }), /not a competitor SKU/],
    ["Competitor Availability Log", calRow({ 16: "Someone Else" }), /Competitor brand/],
    ["Search Log", slRow({ 7: "Sponsored" }), /Search type/],
    ["Search Log", slRow({ 8: "retired term", 18: key("Blinkit", "110017", "retired term") }), /not an active generic keyword/],
    ["Search Log", slRow({ 7: "Own brand", 8: "", 18: key("Blinkit", "110017", "") }), /Keyword/],
    ["Search Log", slRow({ 9: 0 }), /rank/],
    ["Search Log", slRow({ 10: -2 }), /organic/],
    ["Search Log", slRow({ 12: "" }), /Total sponsored/],
    ["Search Log", slRow({ 11: 4 }), /sponsored slots above total/],
    ["Search Log", slRow({ 14: "yes" }), /#1 sponsored/],
    ["Search Log", slRow({ 16: "Huge" }), /tier/],
    ["Availability Log", avRow({ 5: 110017 }), /PIN/]
  ];
  for (const [tab, row, re] of cases) assert.match(reasons(tab, row), re, tab + " " + re);
});

test("each Runs rule rejects with its reason", () => {
  const cases = [
    [runRow({ 0: "bad id" }), /Run ID/],
    [runRow({ 1: "Nobody" }), /unknown prospect Nobody/],
    [runRow({ 1: FIX + ";Other" }), /unknown prospect/],
    [runRow({ 2: "Mumbai" }), /not audited in Mumbai/],
    [runRow({ 3: 0 }), /Planned/],
    [runRow({ 4: "5" }), /Done/],
    [runRow({ 5: -1 }), /Failed/],
    [runRow({ 4: 6, 5: 1 }), /Done \+ Failed above Planned/],
    [runRow({ 4: 6 }), /Status must be Complete/],
    [runRow({ 6: "Complete" }), /Status must be Partial/]
  ];
  for (const [row, re] of cases) assert.match(reasons("Runs", row), re);
});

test("brand searches: a Keywords row of that type, or part of the brand or competitor name", () => {
  const s = (type, kw) => reasons("Search Log", slRow({ 7: type, 8: kw, 16: "", 18: key("Blinkit", "110017", kw) }));
  assert.equal(s("Own brand", "fixture co"), "");
  assert.equal(s("Own brand", "Fixture Co"), "");
  assert.equal(s("Own brand", "fixture serum"), "");
  assert.equal(s("Competitor brand", "test rival"), "");
  assert.match(s("Own brand", "fixtur co"), /not an active own brand keyword/);
  assert.match(s("Own brand", "old fixture term"), /not an active own brand keyword/);
  assert.match(s("Own brand", "test rival"), /not an active own brand keyword/);
  assert.match(s("Competitor brand", "fixture co"), /not an active competitor brand keyword/);
  assert.match(s("Competitor brand", "fixture serum"), /not an active competitor brand keyword/);
});

test("a prospect name with a banned character is refused in Runs", () => {
  const c = ctx();
  c.prospects["Bad*Name"] = Object.assign({}, c.prospects[FIX]);
  assert.match(L.validateRow("Runs", runRow({ 1: "Bad*Name" }), c).join(" | "), /banned character/);
});
```

- [ ] **Step 3: Run to see it fail.** `node --test bridge/test/lib.test.js` → new tests FAIL (`L.buildContext is not a function`).

- [ ] **Step 4: Implement.** Add to `bridge/Lib.js` above the export block:

```js
var LIB_PLATFORMS = ["Blinkit", "Zepto"];
var LIB_SEARCH_TYPES = ["Generic", "Own brand", "Competitor brand"];
var LIB_TIERS = ["", "High", "Medium", "Low"];
var LIB_TS_RE = /^\d{4}-\d{2}-\d{2} ([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
var LIB_BANNED = /[;*?~]/;

function buildContext(prospectRows, regionRows, keywordRows) {
  var ctx = { prospects: {}, regions: {}, keywords: [] };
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

  if (!LIB_TS_RE.test(String(row[0]))) why.push("Timestamp must be YYYY-MM-DD HH:MM[:SS]");
  if (row[1] !== "App") why.push("Source must be App");
  var p = checkPlace(row, ctx, why);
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

function validateRun(row, ctx) {
  var why = [];
  var names = String(row[1]).split("; ");
  names.forEach(function (n) {
    var p = ctx.prospects[n];
    if (!p) { why.push("unknown prospect " + n); return; }
    if (LIB_BANNED.test(n)) why.push("prospect name " + n + " has a banned character (; * ? ~)");
    if (p.regions.indexOf(row[2]) < 0) why.push(n + " is not audited in " + row[2]);
  });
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
```

Export: add `buildContext: buildContext, validateRow: validateRow` to `module.exports`.

- [ ] **Step 5: Run to see it pass.** `node --test bridge/test/lib.test.js` → all pass. If a case fails because the expected message text differs from the implementation's wording, change the implementation's message, not the test's intent.

- [ ] **Step 6: Commit.** `git add bridge/Lib.js bridge/test/lib.test.js && git commit -m "Bridge: context building and row validation"`. Ledger: `M3a Task 2: complete (validation, N tests pass; search types <list>)`.

---

### Task 3: Append planning, ranges and row scans

**Files:**
- Modify: `bridge/Lib.js`, `bridge/test/lib.test.js`

**Interfaces:**
- Consumes: `LIB_TABS`, `validateRow`, `colIndex` (Tasks 1–2).
- Produces:
  - `planAppend(p) -> {ok: true, written: string[], skipped: string[], startRow: number, data: {range: string, values: any[][]}[]} | {ok: false, error: string, details: any}` where `p = {tab, rows, ctx, existingKeys: string[], existingRuns: {runId: string[6]} , runLogCounts: {runId: number}, todayCounts: {platform: number}, today: "YYYY-MM-DD", dailyCap: number, lastUsedRow: number}`.
  - `toRanges(tab, startRow, rows) -> {range, values}[]`.
  - `lastFilledRow(values: string[][]) -> number` (1-based sheet row of the last row with any non-empty cell; 0 when none; `values[0]` is sheet row 1).
  - `allEmpty(values: string[][]) -> boolean`.
  - `countLogs(rowsByTab: {tab: string[][]}, today) -> {todayCounts, runLogCounts}`, where each tab's rows are its full display rows from row 1 (header included) as read in Code.js.

- [ ] **Step 1: Write the failing tests.** Append:

```js
function plan(over) {
  return L.planAppend(Object.assign({ tab: "Availability Log", rows: [avRow()], ctx: ctx(), existingKeys: [],
    existingRuns: {}, runLogCounts: {}, todayCounts: {}, today: "2026-12-05", dailyCap: 100, lastUsedRow: 12 }, over));
}

test("planAppend: one bad row writes nothing", () => {
  const r = plan({ rows: [avRow(), avRow({ 10: "Rs 299" })] });
  assert.equal(r.ok, false); assert.equal(r.error, "invalid_rows");
  assert.equal(r.details.length, 1); assert.equal(r.details[0].row, 1);
});

test("planAppend: bad request sizes", () => {
  assert.equal(plan({ rows: [] }).error, "bad_request");
  assert.equal(plan({ rows: new Array(201).fill(avRow()) }).error, "bad_request");
  assert.equal(plan({ tab: "Prospects" }).error, "bad_request");
});

test("planAppend: keys in the sheet and repeats in the batch are skipped", () => {
  const k = avRow()[17];
  const second = avRow({ 7: "Fixture Co Face Wash 100ml", 8: "N", 9: "", 10: "", 11: "", 14: "", 15: "",
    17: key("Blinkit", "110017", "Fixture Co Face Wash 100ml") });
  let r = plan({ rows: [avRow(), avRow(), second] });
  assert.deepEqual(r.written, [k, second[17]]); assert.deepEqual(r.skipped, [k]);
  r = plan({ rows: [avRow()], existingKeys: [k] });
  assert.deepEqual(r.written, []); assert.deepEqual(r.skipped, [k]); assert.deepEqual(r.data, []);
});

test("planAppend: target row is after the last used row, never above the first data row", () => {
  assert.equal(plan({ lastUsedRow: 12 }).startRow, 13);
  assert.equal(plan({ lastUsedRow: 1 }).startRow, 3);
  assert.equal(plan({ tab: "Runs", rows: [runRow()], runLogCounts: { [RID]: 5 }, lastUsedRow: 1 }).startRow, 2);
  assert.equal(plan({ lastUsedRow: 1000 }).startRow, 1001);
});

test("planAppend: Search Log rows split into A:Q and V:W on the same rows", () => {
  const r = plan({ tab: "Search Log", rows: [slRow()], lastUsedRow: 11 });
  assert.deepEqual(r.data.map(d => d.range), ["'Search Log'!A12:Q12", "'Search Log'!V12:W12"]);
  assert.equal(r.data[0].values[0].length, 17); assert.deepEqual(r.data[1].values[0], [RID, slRow()[18]]);
});

test("planAppend: over_cap only counts rows dated today", () => {
  let r = plan({ todayCounts: { Blinkit: 100 } });
  assert.equal(r.error, "over_cap"); assert.equal(r.details.platform, "Blinkit");
  r = plan({ todayCounts: { Blinkit: 99 } }); assert.equal(r.ok, true);
  r = plan({ todayCounts: { Blinkit: 100 }, today: "2026-12-06" }); assert.equal(r.ok, true);
});

test("planAppend: Runs row refused until its log rows exist", () => {
  let r = plan({ tab: "Runs", rows: [runRow()], runLogCounts: { [RID]: 4 } });
  assert.equal(r.error, "incomplete_run"); assert.deepEqual(r.details, { runId: RID, logRows: 4, done: 5 });
  r = plan({ tab: "Runs", rows: [runRow()], runLogCounts: { [RID]: 5 } }); assert.equal(r.ok, true);
});

test("planAppend: repeated Run ID with the same values is skipped, different values conflict", () => {
  const same = [FIX, "Delhi NCR", "6", "5", "0", "Partial"];
  let r = plan({ tab: "Runs", rows: [runRow()], existingKeys: [RID], existingRuns: { [RID]: same } });
  assert.deepEqual(r.skipped, [RID]);
  r = plan({ tab: "Runs", rows: [runRow({ 4: 4 })], existingKeys: [RID], existingRuns: { [RID]: same } });
  assert.equal(r.error, "conflict"); assert.equal(r.details.runId, RID);
});

test("lastFilledRow and allEmpty", () => {
  assert.equal(L.lastFilledRow([["h", "h"], ["a", ""], ["", ""], ["", "x"], ["", ""]]), 4);
  assert.equal(L.lastFilledRow([]), 0);
  assert.equal(L.allEmpty([["", ""], [""]]), true);
  assert.equal(L.allEmpty([["", "x"]]), false);
});

test("countLogs: today per platform and rows per Run ID", () => {
  const av = [L.LIB_TABS["Availability Log"].headers, avRow().map(String),
    avRow({ 6: "Zepto", 16: "2026-12-04 09:00" }).map(String)];
  const sl = [L.LIB_TABS["Search Log"].headers, (() => { const r = new Array(25).fill(""); r[6] = "Blinkit"; r[21] = RID; return r; })()];
  const out = L.countLogs({ "Availability Log": av, "Search Log": sl, "Competitor Availability Log": [] }, "2026-12-05");
  assert.deepEqual(out.todayCounts, { Blinkit: 2 });
  assert.deepEqual(out.runLogCounts, { [RID]: 2, "2026-12-04 09:00": 1 });
});
```

Note: `countLogs` receives full display rows, so its Run ID column index is the sheet column (Availability Q = 16, Competitor R = 17, Search V = 21), not the request-row index (Search Log request rows put Run ID at 17).

- [ ] **Step 2: Run to see it fail.** `node --test bridge/test/lib.test.js` → FAIL (`L.planAppend is not a function`).

- [ ] **Step 3: Implement.** Add to `bridge/Lib.js`:

```js
var LIB_SHEET_RUN_COL = { "Availability Log": 16, "Competitor Availability Log": 17, "Search Log": 21 };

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
      if (p.tab === "Runs" && p.existingRuns[k] && !sameRun(p.existingRuns[k], r)) return fail("conflict", { runId: k });
      skipped.push(k);
      continue;
    }
    seen[k] = true; write.push(r); written.push(k);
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
```

Export `planAppend, toRanges, lastFilledRow, allEmpty, countLogs`.

- [ ] **Step 4: Run to see it pass.** `node --test bridge/test/lib.test.js` → all pass.

- [ ] **Step 5: Commit.** `git add bridge && git commit -m "Bridge: append planning (dedupe, conflict, cap, incomplete run, ranges)"`. Ledger: `M3a Task 3: complete (planning, all tests pass)`.

---

### Task 4: Code.js and README

**Files:**
- Create: `bridge/Code.js`, `bridge/README.md`

**Interfaces:**
- Consumes: everything exported by `Lib.js` (in Apps Script they are globals).
- Produces: web app `doPost` honouring spec section 2; `authorize()` for the owner's first permission prompt.

Code.js cannot run under Node; it is verified by `node --check` here and by the live smoke test in Task 6.

- [ ] **Step 1: Implement.** Create `bridge/Code.js`:

```js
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
  ["WINDOW", "DAILY_CAP"].forEach(function (n, i) {
    var rg = ss.getRangeByName(n);
    var want = i === 0 ? "B61" : "B62";
    if (!rg || rg.getSheet().getName() !== "Start Here" || rg.getA1Notation() !== want) schema.push(n + " must point to 'Start Here'!" + want);
    else if (!(typeof rg.getValue() === "number" && rg.getValue() > 0)) schema.push(n + " must be a positive number");
  });
  if (Object.keys(headers).length) return { ok: false, error: "headers_mismatch", details: headers };
  if (schema.length) return { ok: false, error: "schema_broken", details: schema };
  return null;
}

var ALL_TABS = ["Availability Log", "Competitor Availability Log", "Search Log", "Runs", "Prospects", "Keywords", "Regions & PINs"];

function readContextRows(ss) {
  var pr = sheetOf(ss, "Prospects"), rg = sheetOf(ss, "Regions & PINs"), kw = sheetOf(ss, "Keywords");
  function from(sh, first, lastCol) {
    var n = sh.getLastRow() - first + 1;
    return n > 0 ? sh.getRange(first, 1, n, colIndex(lastCol) + 1).getDisplayValues() : [];
  }
  return { prospects: from(pr, 5, "AQ"), regions: from(rg, 4, "K"), keywords: from(kw, 4, "F") };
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
    settings: { window: ss.getRangeByName("WINDOW").getValue(), dailyCap: ss.getRangeByName("DAILY_CAP").getValue() },
    prospects: objects(LIB_READ_TABS["Prospects"].headers, c.prospects.filter(function (r) { return r[18] === "Ready for audit"; })),
    keywords: objects(LIB_READ_TABS["Keywords"].headers, c.keywords),
    regions: objects(LIB_READ_TABS["Regions & PINs"].headers, c.regions),
    today: counts.todayCounts
  };
}

function appendOp(tab, rows) {
  if (!LIB_TABS[tab]) return { ok: false, error: "bad_request", details: "unknown tab " + tab };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return { ok: false, error: "busy" };
  try {
    var ss = SpreadsheetApp.getActive();
    var bad = schemaProblems(ss, [tab, "Prospects", "Keywords", "Regions & PINs"]);
    if (bad) return bad;
    var t = LIB_TABS[tab], sh = sheetOf(ss, tab);
    var c = readContextRows(ss);
    var ctx = buildContext(c.prospects, c.regions, c.keywords);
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
```

- [ ] **Step 2: Syntax check.** `node --check bridge/Code.js && node --test bridge/test/lib.test.js` → no output from `--check`; tests pass.

- [ ] **Step 3: README.** Create `bridge/README.md`:

```markdown
# Sheet bridge

Apps Script web app bound to the live sheet. Spec: `docs/superpowers/specs/2026-12-05-sheet-bridge-design.md`.

- Tests: `node --test bridge/test/lib.test.js`
- `.clasp.json` (script ID) and `.env` (web app URL, secret) are git-ignored. To recreate `.clasp.json` on a new machine:
  `cd bridge && clasp clone <scriptId> --rootDir .` (the script ID is in the Apps Script editor under Project Settings).
- Push code: `cd bridge && clasp push -f`.
- Redeploy keeping the same URL: `clasp deploy -i <deploymentId> -d "<what changed>"` (deployment ID: `clasp deployments`).
- The secret lives only in Script properties (`BRIDGE_SECRET`, 32+ characters) and, for the smoke test, in `bridge/.env`. Rotate it there to revoke access.
- Requests are POST JSON. Apps Script runs `doPost`, then answers 302 to a googleusercontent URL that serves the result to a GET. Clients follow that redirect as GET (curl `-L` does; do not use `--post302`, which re-sends the POST and fails). On Android, read `Location` and GET it.
```

- [ ] **Step 4: Commit.** `git add bridge/Code.js bridge/README.md && git commit -m "Bridge: Apps Script layer (doPost, setup, append) and README"`. Ledger: `M3a Task 4: complete (Code.js syntax ok, tests pass)`.

---

### Task 5: Deploy (controller with the owner; not a subagent task)

Hand-off points are marked **OWNER**. The controller asks for each in one message and waits.

- [ ] **Step 1: Install clasp.** `npm i -g @google/clasp@2.4.2 && clasp --version` → `2.4.2`.
- [ ] **Step 2: OWNER.** Turn on "Google Apps Script API" at script.google.com/home/usersettings, then run `! clasp login` in the session and finish the browser sign-in.
- [ ] **Step 3: Create the bound script.** From `bridge/`: `clasp create --type sheets --title "BlowUp sheet bridge" --parentId <SHEET_ID> --rootDir .` (SHEET_ID from the ledger; never written to a tracked file). If clasp writes a new `appsscript.json` over ours, restore it with `git checkout bridge/appsscript.json`. Then `clasp push -f` → pushes 3 files. Check `git status` shows no `.clasp.json`.
- [ ] **Step 4: OWNER.** In the sheet: Extensions → Apps Script. Run `authorize` once and accept the permission prompt. Project Settings → Script properties → add `BRIDGE_SECRET` with 32+ random characters (for example from `openssl rand -base64 36` run by the owner).
- [ ] **Step 5: Deploy.** `clasp deploy -d "M3a bridge v1"` → note the deployment ID and web app URL (`https://script.google.com/macros/s/<id>/exec`). Write `bridge/.env` with only `BRIDGE_URL=<url>` and a `BRIDGE_SECRET=` line left empty.
- [ ] **Step 6: OWNER.** Put the secret after `BRIDGE_SECRET=` in `bridge/.env`.
- [ ] **Step 7: Ledger.** `M3a Task 5: complete (deployed; deployment ID in bridge/.env comment only)`. Add `# deployment <id>` as the first line of `bridge/.env`.

---

### Task 6: Live smoke test and cleanup

**Files:**
- Create: `scripts/bridge/smoke.sh`

**Interfaces:**
- Consumes: deployed web app; `bridge/.env` (`BRIDGE_URL`, `BRIDGE_SECRET`).

- [ ] **Step 1: Fixture competitor SKU.** Read `Prospects!A6`, `Prospects!AC4` and `Prospects!AC6`. Stop and report unless A6 is exactly `Test: Fixture Co (fictional)` and AC4 is exactly `Competitor SKU 1`. Then: AC6 already `Test Rival Sunscreen 50g (fictional)` → nothing to do; AC6 blank → set it to that value (connector `update_values`), which becomes part of the permanent fixture; anything else → stop and report. Record which in the ledger.

- [ ] **Step 1b: Preflight the Run IDs.** The smoke test uses `2026-01-01 00:01` and `2026-01-01 00:59` (outside the 30-day window, so a leftover row cannot move any average, and not today, so the daily cap is untouched). Read Availability Log Q:Q, Competitor Availability Log R:R, Search Log V:V and Runs A:A (connector `get_values`). Stop and report if either Run ID appears anywhere; otherwise every row holding them after Step 3 is the smoke test's own.

- [ ] **Step 2: Write the smoke script.** Create `scripts/bridge/smoke.sh` (executable):

```bash
#!/usr/bin/env bash
# Live smoke test for the sheet bridge. Uses only the test prospect.
# Usage: scripts/bridge/smoke.sh [step]   steps: auth setup append resend invalid incomplete conflict all
set -uo pipefail   # no -e: every step runs and failures are counted, so cleanup always follows
cd "$(dirname "$0")/../.."
set -a; . bridge/.env; set +a
: "${BRIDGE_URL:?}"; : "${BRIDGE_SECRET:?}"
FIX="Test: Fixture Co (fictional)"
RID="2026-01-01 00:01"
RID2="${RID%:*}:59"
TS="$(TZ=Asia/Kolkata date +%Y-%m-%d\ %H:%M:%S)"

post() { curl -sSL -H 'Content-Type: application/json' --data-binary @- "$BRIDGE_URL"; }
call() { python3 -c 'import json,os,sys; b=json.loads(sys.argv[1]); b.setdefault("secret", os.environ["BRIDGE_SECRET"]); print(json.dumps(b))' "$1" | post; }
FAILFILE=$(mktemp)   # expect runs in a pipeline subshell (macOS bash 3.2), so failures go to a file
# expect WANT [written=N] [skipped=N] [setup]  -- exits non-zero on any mismatch; caller counts it
expect() {
  python3 -c '
import json, sys
raw = sys.stdin.read()
try: r = json.loads(raw)
except Exception: print("FAIL not JSON:", raw[:200]); sys.exit(1)
want, checks = sys.argv[1], sys.argv[2:]
got = r.get("error") or ("ok" if r.get("ok") else "?")
bad = [] if got == want else ["status " + got]
for c in checks:
    if c == "setup":
        if r.get("settings") != {"window": 30, "dailyCap": 100}: bad.append("settings %s" % r.get("settings"))
        if any(h != "ok" for h in r.get("headers", {"-": "missing"}).values()): bad.append("headers %s" % r.get("headers"))
        if any(p.get("Brand") == "Test: Fixture Co (fictional)" for p in r.get("prospects", [])): bad.append("fixture listed")
        if not isinstance(r.get("today"), dict): bad.append("today missing")
    else:
        k, n = c.split("=")
        if len(r.get(k, [])) != int(n): bad.append("%s %d != %s" % (k, len(r.get(k, [])), n))
print("PASS" if not bad else "FAIL", want, bad, json.dumps({k: v for k, v in r.items() if k in ("written", "skipped", "details")})[:300])
sys.exit(1 if bad else 0)' "$@" || echo x >> "$FAILFILE"
}
k() { printf '%s|%s|%s|%s|%s' "$1" Blinkit 110017 "$2" "$FIX"; }

AV=$(python3 - "$RID" "$TS" "$FIX" "$(k "$RID" 'Fixture Co Sunscreen SPF 50 50g')" "$(k "$RID" 'Fixture Co Face Wash 100ml')" <<'PY'
import json,sys
rid,ts,fix,k1,k2=sys.argv[1:]
print(json.dumps([[ts,"App",fix,"Delhi NCR","Delhi","110017","Blinkit","Fixture Co Sunscreen SPF 50 50g","Y","Y",299,349,"","smoke test",4.1,120,rid,k1],
                  [ts,"App",fix,"Delhi NCR","Delhi","110017","Blinkit","Fixture Co Face Wash 100ml","N","","","","","smoke test","","",rid,k2]]))
PY
)
CAL=$(python3 - "$RID" "$TS" "$FIX" "$(k "$RID" 'Test Rival Sunscreen 50g (fictional)')" <<'PY'
import json,sys
rid,ts,fix,k1=sys.argv[1:]
print(json.dumps([[ts,"App",fix,"Delhi NCR","Delhi","110017","Blinkit","Test Rival Sunscreen 50g (fictional)","Y","N","","","","smoke test","","","Test Rival (fictional)",rid,k1]]))
PY
)
SL=$(python3 - "$RID" "$TS" "$FIX" "$(k "$RID" 'sunscreen')" "$(k "$RID" 'fixture co')" <<'PY'
import json,sys
rid,ts,fix,k1,k2=sys.argv[1:]
print(json.dumps([[ts,"App",fix,"Delhi NCR","Delhi","110017","Blinkit","Generic","sunscreen",2,1,0,3,"Test Rival (fictional)","Y","smoke test","Medium",rid,k1],
                  [ts,"App",fix,"Delhi NCR","Delhi","110017","Blinkit","Own brand","fixture co",1,2,0,1,"Fixture Co","N","smoke test","",rid,k2]]))
PY
)
RUN=$(python3 -c 'import json,sys; print(json.dumps([[sys.argv[1],sys.argv[2],"Delhi NCR",6,5,0,"Partial"]]))' "$RID" "$FIX")

app() { call "{\"op\":\"append\",\"tab\":\"$1\",\"rows\":$2}"; }
step="${1:-all}"
run() { [ "$step" = all ] || [ "$step" = "$1" ]; }

if run auth;  then echo '{"secret":"wrong-secret-wrong-secret-wrong-secret","op":"setup"}' | post | expect unauthorized; fi
if run setup; then call '{"op":"setup"}' | expect ok setup; fi
if run append; then
  app "Availability Log" "$AV" | expect ok written=2 skipped=0
  app "Competitor Availability Log" "$CAL" | expect ok written=1 skipped=0
  app "Search Log" "$SL" | expect ok written=2 skipped=0
  app "Runs" "$RUN" | expect ok written=1 skipped=0
fi
if run resend; then
  app "Availability Log" "$AV" | expect ok written=0 skipped=2
  app "Competitor Availability Log" "$CAL" | expect ok written=0 skipped=1
  app "Search Log" "$SL" | expect ok written=0 skipped=2
  app "Runs" "$RUN" | expect ok written=0 skipped=1
fi
if run invalid; then
  BAD=$(echo "$AV" | python3 -c 'import json,sys; r=json.load(sys.stdin); r[0][10]="Rs 299"; print(json.dumps(r))')
  app "Availability Log" "$BAD" | expect invalid_rows
fi
if run incomplete; then
  app "Runs" "$(python3 -c 'import json,sys; print(json.dumps([[sys.argv[1],sys.argv[2],"Delhi NCR",4,4,0,"Complete"]]))' "$RID2" "$FIX")" | expect incomplete_run
fi
if run conflict; then
  app "Runs" "$(python3 -c 'import json,sys; print(json.dumps([[sys.argv[1],sys.argv[2],"Delhi NCR",6,4,0,"Partial"]]))' "$RID" "$FIX")" | expect conflict
fi
FAILS=$(wc -l < "$FAILFILE" | tr -d ' '); rm -f "$FAILFILE"
echo "run id: $RID; failures: $FAILS"
exit $(( FAILS > 0 ))
```

- [ ] **Step 3: Run it.** `scripts/bridge/smoke.sh all`. Expected: 13 `PASS` lines (unauthorized; setup with headers, settings 30/100, today, fixture absent; four appends with exact written counts; four resends with only skipped; invalid_rows; incomplete_run; conflict), `failures: 0`, exit 0. Whatever the result, go on to Step 4 and Step 5: cleanup is never skipped.

- [ ] **Step 4: Check the sheet (connector).** For the four tabs read the new rows:
  - Find the new rows by Run ID `2026-01-01 00:01`: expect 2 in Availability Log (directly after its last used row), 1 in Competitor Availability Log (row 3; firstRow is 3 for every log), 2 in Search Log, 1 in Runs; values as sent.
  - `get_spreadsheet` `userEnteredValue` on the Run ID, PIN and Timestamp cells of those rows: `stringValue`, not `numberValue`.
  - the new rows' Search Log R:U and X:Y and Availability Log S:T: computed, no `#ERROR!`/`#VALUE!`. the new Runs row's H:J: a date, `Partial`, blank.

- [ ] **Step 5: Cleanup (connector).** Delete only rows whose Run ID is `2026-01-01 00:01` **and** whose Prospect is `Test: Fixture Co (fictional)` (Availability Log Q and C, Competitor Availability Log R and C, Search Log V and C, Runs A and B), with `deleteDimension` per tab, highest row first. Step 1b proved no other row held that Run ID. Then confirm:
  - no cell in those columns contains `2026-01-01 00:01` or `2026-01-01 00:59`;
  - Runs I2:I6 `Complete, Complete, Complete, Complete, Partial`, J2:J6 blank, row 7 empty;
  - Scorecard AE39 `22`, D5 `Average`; Leaderboard B6 blank; Prospects S6 `Test fixture`.

- [ ] **Step 6: Commit.** `git add scripts/bridge/smoke.sh && git commit -m "Bridge: live smoke test"`. Ledger: `M3a Task 6: complete (smoke all expected; rows cleaned; fixture baseline intact)`.

---

## Self-review notes

- Spec 2.1 `setup`: Task 4 `setupOp` (headers, schema, settings, prospects filter, keywords, regions, today). 2.2 steps 1–7: `appendOp` + `planAppend`. 2.3 rules: Task 2. Section 3 layout: Tasks 1, 4. Section 4 deploy: Task 5. Section 5 tests: Tasks 1–3 (unit), Task 6 (smoke 1–8).
- `existingKeys` for Search Log come from sheet column W (index 22), while request rows hold the key at index 18: handled in `appendOp` (`sheetKeyCol`).
- Competitor Availability Log has no formula columns, so its `formulaCells` is empty.

## Codex plan review (2026-12-05)

- Accepted:
  - Smoke cleanup safety: fixed past Run ID, preflight absence check, delete by Run ID and Prospect, no `set -e`, cleanup always runs.
  - Guard on the AC6 fixture write.
  - `setup` returns `headers`.
  - Machine-checked smoke assertions: exact written/skipped counts; setup settings, headers and fixture absence.
- Rejected, display values break identity: on the live sheet every existing Run ID and Check key is stored as text (`stringValue`, checked 2026-12-05). Dedupe keys on the text Check key column. The sheet's own Runs I rule reads Run IDs with `TO_TEXT`, which is the display value.
- Rejected, keep POST across redirect: Apps Script runs `doPost` before it sends the 302. The redirect target only serves the result, and only to a GET. `--post302` would break the call. The README now says this.
