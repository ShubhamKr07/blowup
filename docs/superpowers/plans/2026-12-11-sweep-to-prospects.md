# Sweep to Prospects Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After every complete category sweep, and once a day, the bridge classifies sweep brands (Scale / Hero SKU / Watch) and adds the qualifying ones to Prospects with the fields the sweep can supply.

**Architecture:** All decisions are pure functions in `bridge/Lib.js` (node-tested): settings check, `classifySweeps`, `planProspects`, `prospectRanges`. `bridge/Code.js` stays thin: it reads the tabs, calls Lib, and writes Sweep Brands and Prospects in one `values.batchUpdate`. It runs after a complete sweep Runs row is appended, from a new `refresh` op, and from a daily time-driven trigger. Sheet changes (new columns, settings, tab, board columns, dictionary) are made with the Google Sheets connector.

**Tech Stack:** Google Apps Script (V8) with the Sheets advanced service; Node 18+ `node:test` for Lib tests; clasp for push/deploy; Google Sheets connector (MCP) for sheet edits.

**Spec:** `docs/superpowers/specs/2026-12-11-sweep-to-prospects-design.md` (approved 2026-12-11).

## Global Constraints

- Settings (Start Here, named ranges): UD_MAX_COVER 50% (B65), UD_MIN_PINS 2 (B66), UD_TOP_SLOT 5 (B67), REG_WINDOW 60 (B68), REG_MIN_RUNS 5 (B69), EST_MIN_RUNS 2 (B70). WINDOW stays B61, DAILY_CAP B62, TOPN B31. UD_TOP_SLOT must not exceed TOPN.
- Only Sweep Log rows with Read = `Complete`, of runs whose Runs row has Prospects starting `Sweep: `, Status (auto) = Complete, Done = Planned > 0 and Failed = 0, are used. Marker brands `(unmapped)`, `(ambiguous)`, `(check)` and brands with no Brands row are left out.
- Track precedence: `Hero SKU` > `Scale` > `Watch`. Regularity labels exactly: `Regular: same keyword`, `Regular: across keywords`, `Not picked up regularly`.
- Prospects: Status for new rows `Added from sweep`; never overwrite a non-blank cell except Track (auto), Regularity, Sweep keywords and a Regions to audit region append; never touch sheet row 5 (example) or rows whose Brand starts `Test:`. New columns AR `Track (auto)`, AS `Track override`, AT `Regularity`, AU `Sweep keywords`, header in row 4.
- Sweep Brands (new, hidden): header row 1, columns A-H `Brand`, `Region`, `Track (auto)`, `Regularity`, `Keywords`, `Coverage`, `Strong PINs`, `Updated`; replaced in full every refresh.
- The add is idempotent: running it twice in a row changes nothing the second time.
- A refresh failure never refuses sweep rows: the Runs append returns ok with a `warning`.
- Public repo: no sheet ID, script ID, deployment ID, web app URL, secret or email in committed files. PINs in committed files only 110017, 560034, or fictional ones (999999 and 99999x in tests).
- Bridge writes values RAW. Lib.js stays plain ES5-style (`var`, `function`), as today; it must load in Node and Apps Script.
- Never print or read the BRIDGE_SECRET value.

## File Structure

- Modify `bridge/Lib.js`: settings list and check; Prospects schema to AU; Sweep Brands read tab; `classifySweeps`, `prefill`, `planProspects`, `prospectRanges` and helpers; exports.
- Modify `bridge/test/lib.test.js`: tests for the above.
- Modify `bridge/Code.js`: settings and sweep-column checks (refresh only); `prospectsTo` (Prospects to AU when present); `refreshLocked`, `refreshOp`, `dailyRefresh`, `installTrigger`; hook in `appendOp`; `refresh` op.
- Modify `bridge/appsscript.json`: add the `script.scriptapp` scope (time-driven trigger).
- Modify `scripts/bridge/smoke.sh`: `refresh` step.
- Modify `bridge/README.md`: refresh op and trigger.
- Sheet (connector): Prospects AR-AU and formula fill, Start Here settings, Sweep Brands tab, Sweep Board N-O, Data Dictionary rows.

---

### Task 1: Settings check and schema registry

**Files:**
- Modify: `bridge/Lib.js` (registry near `LIB_READ_TABS`, new `settingsProblems`, `isCompleteSweepRun`, exports)
- Test: `bridge/test/lib.test.js`

**Interfaces:**
- Produces:
  - `LIB_SETTINGS` (array of `[name, a1]`, all nine), `LIB_BASE_SETTINGS` (`["WINDOW", "DAILY_CAP", "TOPN"]`, the ones every request checks today), `settingsProblems(values, names) -> string[]` (values: object keyed by setting name; names: the settings to check).
  - `LIB_PROSPECT_SWEEP_HEADERS` (the four AR-AU headers). `LIB_READ_TABS["Prospects"]` stays A-AQ (43 headers): appends and setup keep checking only those, so a missing sweep column can never refuse a sweep row (Codex plan review). The refresh checks AR-AU itself.
  - `LIB_READ_TABS["Sweep Brands"]` `{headerRow: 1, lastCol: "H", headers}` and `LIB_SWEEP_BRANDS_HEADERS`. Sweep Brands is not added to the append's tab list; only the refresh checks it.
  - `isCompleteSweepRun(runsRow) -> boolean`: Runs row (A-G as sent by the app) whose Prospects starts `Sweep: `, Planned > 0, Done = Planned, Failed = 0.

- [ ] **Step 1: Write the failing tests**

Append to `bridge/test/lib.test.js`:

```js
test("sweep columns AR-AU and Sweep Brands are known to the refresh only", () => {
  assert.equal(L.LIB_READ_TABS["Prospects"].headers.length, 43); // appends and setup still check A-AQ only
  assert.deepEqual(L.LIB_PROSPECT_SWEEP_HEADERS, ["Track (auto)", "Track override", "Regularity", "Sweep keywords"]);
  assert.deepEqual(L.LIB_READ_TABS["Sweep Brands"], { headerRow: 1, lastCol: "H",
    headers: ["Brand", "Region", "Track (auto)", "Regularity", "Keywords", "Coverage", "Strong PINs", "Updated"] });
});

const GOOD_SETTINGS = { WINDOW: 30, DAILY_CAP: 100, TOPN: 10, UD_MAX_COVER: 0.5, UD_MIN_PINS: 2, UD_TOP_SLOT: 5,
  REG_WINDOW: 60, REG_MIN_RUNS: 5, EST_MIN_RUNS: 2 };
const ALL_NAMES = Object.keys(GOOD_SETTINGS);

test("settingsProblems: defaults pass; each rule reports its setting; base check ignores sweep settings", () => {
  assert.deepEqual(L.settingsProblems(GOOD_SETTINGS, ALL_NAMES), []);
  assert.deepEqual(L.LIB_SETTINGS.map((s) => s[0]), ALL_NAMES);
  assert.deepEqual(L.LIB_BASE_SETTINGS, ["WINDOW", "DAILY_CAP", "TOPN"]);
  assert.deepEqual(L.LIB_SETTINGS.find((s) => s[0] === "UD_MAX_COVER"), ["UD_MAX_COVER", "B65"]);
  assert.deepEqual(L.LIB_SETTINGS.find((s) => s[0] === "EST_MIN_RUNS"), ["EST_MIN_RUNS", "B70"]);
  const bad = (o) => L.settingsProblems(Object.assign({}, GOOD_SETTINGS, o), ALL_NAMES);
  assert.deepEqual(bad({ REG_WINDOW: "" }), ["REG_WINDOW must be a positive number"]);
  assert.deepEqual(bad({ UD_MIN_PINS: 0 }), ["UD_MIN_PINS must be a positive number"]);
  assert.deepEqual(bad({ UD_TOP_SLOT: 2.5 }), ["UD_TOP_SLOT must be a whole number"]);
  assert.deepEqual(bad({ TOPN: 10.5 }), ["TOPN must be a whole number"]);
  assert.deepEqual(bad({ UD_MAX_COVER: 1.2 }), ["UD_MAX_COVER must be at most 100%"]);
  assert.deepEqual(bad({ UD_TOP_SLOT: 11 }), ["UD_TOP_SLOT must not exceed TOPN"]);
  assert.deepEqual(bad({ WINDOW: 30.5 }), []); // WINDOW and DAILY_CAP keep today's rule: positive only
  assert.deepEqual(L.settingsProblems({ WINDOW: 30, DAILY_CAP: 100, TOPN: 10 }, L.LIB_BASE_SETTINGS), []);
});

test("isCompleteSweepRun: only a sweep run with Done = Planned and no failures", () => {
  assert.equal(L.isCompleteSweepRun(["2026-12-11 14:56", "Sweep: sunscreen", "Delhi NCR", 6, 6, 0, "Complete"]), true);
  assert.equal(L.isCompleteSweepRun(["2026-12-11 14:56", "Sweep: sunscreen", "Delhi NCR", 6, 5, 1, "Complete"]), false);
  assert.equal(L.isCompleteSweepRun(["2026-12-11 14:56", "Sweep: sunscreen", "Delhi NCR", 0, 0, 0, "Complete"]), false);
  assert.equal(L.isCompleteSweepRun(["2026-12-11 14:56", "Test: Fixture Co (fictional)", "Delhi NCR", 6, 6, 0, "Complete"]), false);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test bridge/test/lib.test.js`
Expected: FAIL (`L.LIB_PROSPECT_SWEEP_HEADERS` undefined, `L.settingsProblems is not a function`).

- [ ] **Step 3: Implement**

In `bridge/Lib.js`, after the `"Brands"` entry of `LIB_READ_TABS`, add:

```js
  // Written by the bridge's sweep-to-Prospects refresh (sweep-to-prospects spec 4); hidden. Checked by the refresh only.
  "Sweep Brands": {
    headerRow: 1, lastCol: "H",
    headers: ["Brand", "Region", "Track (auto)", "Regularity", "Keywords", "Coverage", "Strong PINs", "Updated"]
  }
```

Below `LIB_READ_TABS`, add:

```js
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
```

Add to `module.exports`: `LIB_SETTINGS: LIB_SETTINGS, LIB_BASE_SETTINGS: LIB_BASE_SETTINGS, settingsProblems: settingsProblems, LIB_SWEEP_BRANDS_HEADERS: LIB_SWEEP_BRANDS_HEADERS, LIB_PROSPECT_SWEEP_HEADERS: LIB_PROSPECT_SWEEP_HEADERS, isCompleteSweepRun: isCompleteSweepRun`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test bridge/test/lib.test.js`
Expected: all pass (31 existing + 3 new = 34).

- [ ] **Step 5: Commit**

```bash
git add bridge/Lib.js bridge/test/lib.test.js
git commit -m "Bridge: sweep-to-Prospects settings check, sweep columns, Sweep Brands tab, complete-sweep test"
```

---

### Task 2: Classify sweep brands

**Files:**
- Modify: `bridge/Lib.js` (new section "Sweep to Prospects" before the `module.exports` block)
- Test: `bridge/test/lib.test.js`

**Interfaces:**
- Consumes: `isRunId` (existing).
- Produces:
  - `classifySweeps(sweepRows, runs, brands, s) -> Entry[]`. `sweepRows`: Sweep Log data rows (columns A-W as display strings, header excluded). `runs`: Runs data rows (A-I, header excluded). `brands`: Brands data rows (A-C, header excluded). `s`: `{window, regWindow, maxCover, minPins, topSlot, regMinRuns, estMinRuns}` (numbers).
  - `Entry`: `{brand, region, track ("Hero SKU"|"Scale"|"Watch"), regularity (label), keywords: string[], coverage: number 0-1, strongPins: number, updated: Run ID string, rows: Read[]}`, sorted by region then brand. `Read`: `{kw, region, pin, cat, slot, product, size, price (NaN when blank), ad (bool), brand, run, day}`; `rows` holds every row of the classified reads of the keywords that gave the track (all brands), for Task 3's prefill.
  - `sweepBrandRows(entries) -> any[][]`: rows for the Sweep Brands tab, `[brand, region, track, regularity, keywords.join("; "), coverage, strongPins, updated]`.
  - `LIB_REG_LABELS` (the three labels, best first), `LIB_TRACKS` (`["Hero SKU", "Scale", "Watch"]`).

- [ ] **Step 1: Write the failing tests**

Append to `bridge/test/lib.test.js`:

```js
// ---- Sweep to Prospects (docs/superpowers/specs/2026-12-11-sweep-to-prospects-design.md). PINs 99999x are fictional.
const CAT = "Beauty & personal care";
const S = { window: 30, regWindow: 60, maxCover: 0.5, minPins: 2, topSlot: 5, regMinRuns: 5, estMinRuns: 2 };
const BRANDS = [["dot & key", "Dot & Key", CAT], ["hyphen", "Hyphen", CAT], ["wishcare", "WishCare", CAT],
  ["pilgrim", "Pilgrim", CAT], ["plum", "Plum", CAT]];
const PINS = ["999991", "999992", "999993", "999994"];
function sw(o) {
  const r = Array(23).fill("");
  r[1] = "App"; r[2] = o.kw || "sunscreen"; r[3] = o.region || "Delhi NCR"; r[5] = o.pin; r[6] = "Blinkit"; r[7] = CAT;
  r[9] = String(o.slot); r[10] = o.product || o.brand + " Sunscreen"; r[11] = o.size === undefined ? "50 g" : o.size;
  r[12] = o.price === undefined ? "300" : String(o.price); r[13] = r[12]; r[14] = o.ad ? "Y" : "N"; r[15] = "Y";
  r[16] = o.brand; r[18] = o.read || "Complete"; r[21] = o.run; r[22] = [o.run, "Blinkit", o.pin, o.slot].join("|");
  return r;
}
// One read: brands in slot order at one PIN of one run.
function read(run, pin, brands, kw) { return brands.map((b, i) => sw({ run, pin, slot: i + 1, brand: b, kw })); }
function sweepRunRow(id, planned, o = {}) {
  return [id, "Sweep: " + (o.kw || "sunscreen"), "Delhi NCR", String(planned), String(o.done === undefined ? planned : o.done),
    String(o.failed || 0), "Complete", "", o.status || "Complete"];
}
const day = (d) => `2026-${d} 10:00`;
const pick = (entries, b) => entries.find((e) => e.brand === b);

test("classify: Established needs coverage over the cap and EST_MIN_RUNS runs; underdog needs strong PINs", () => {
  // Two runs x 4 PINs = 8 reads. Dot & Key everywhere at slot 1; Hyphen at slot 2 on two PINs (4/8 = 50%);
  // WishCare once at slot 7 (no strong PIN); Pilgrim at slot 3 on one PIN only (1 strong PIN).
  const rows = [];
  for (const run of [day("12-01"), day("12-11")]) {
    PINS.forEach((pin, i) => rows.push(...read(run, pin, ["Dot & Key", i < 2 ? "Hyphen" : "Plum", i === 0 ? "Pilgrim" : "Plum"])));
  }
  rows.push(sw({ run: day("12-11"), pin: PINS[0], slot: 7, brand: "WishCare" }));
  const e = L.classifySweeps(rows, [sweepRunRow(day("12-01"), 4), sweepRunRow(day("12-11"), 4)], BRANDS, S);
  assert.equal(pick(e, "Dot & Key").track, "Hero SKU");
  assert.equal(pick(e, "Dot & Key").coverage, 1);
  assert.equal(pick(e, "Hyphen").track, "Watch"); // 50% is an underdog, but 2 runs are not regular
  assert.equal(pick(e, "Hyphen").regularity, "Not picked up regularly");
  assert.equal(pick(e, "Hyphen").coverage, 0.5);
  assert.equal(pick(e, "Hyphen").strongPins, 2);
  assert.equal(pick(e, "WishCare"), undefined);
  assert.equal(pick(e, "Pilgrim"), undefined); // strong at UD_MIN_PINS - 1 PINs
  assert.equal(pick(e, "Dot & Key").updated, day("12-11"));

  const one = L.classifySweeps(rows.filter((r) => r[21] === day("12-11")), [sweepRunRow(day("12-11"), 4)], BRANDS, S);
  assert.equal(pick(one, "Dot & Key").track, "Watch"); // one run over the cap is not yet Established
});

test("classify: incomplete runs, Partial rows, marker and unknown brands are ignored", () => {
  const rows = [...read(day("12-01"), PINS[0], ["Dot & Key"]), ...read(day("12-11"), PINS[0], ["Dot & Key"]),
    ...read(day("12-12"), PINS[0], ["Hyphen"]), ...read(day("12-13"), PINS[0], ["Hyphen"]),
    sw({ run: day("12-11"), pin: PINS[1], slot: 1, brand: "Pilgrim", read: "Partial" }),
    sw({ run: day("12-01"), pin: PINS[0], slot: 2, brand: "(unmapped)" }),
    sw({ run: day("12-11"), pin: PINS[0], slot: 2, brand: "(unmapped)" }),
    sw({ run: day("12-11"), pin: PINS[0], slot: 3, brand: "Nobody Co" })];
  const runs = [sweepRunRow(day("12-01"), 1), sweepRunRow(day("12-11"), 1), sweepRunRow(day("12-12"), 2, { done: 1, failed: 1 }),
    sweepRunRow(day("12-13"), 1, { status: "Partial" })];
  // A marker is ignored even when someone lists it on Brands (it is in every read here: 100% coverage, 2 runs).
  const e = L.classifySweeps(rows, runs, BRANDS.concat([["(unmapped)", "(unmapped)", CAT]]), S);
  assert.deepEqual(e.map((x) => x.brand), ["Dot & Key"]);
  assert.equal(e[0].coverage, 1); // the Partial Pilgrim read at another PIN does not count as a read
});

// Hyphen strong (slot 1) at PINs 1-2 and absent at PINs 3-4 in each run: coverage 50%, 2 strong PINs.
function underdogRuns(dates, kw) {
  return dates.flatMap((d) => PINS.flatMap((pin, i) => read(day(d), pin, i < 2 ? ["Hyphen"] : ["Plum"], kw)));
}

test("classify: regularity level 1, level 2, neither, and the REG_WINDOW cut-off", () => {
  const five = ["10-15", "10-25", "11-04", "11-14", "11-24"];
  let rows = underdogRuns(five, "sunscreen");
  let runs = five.map((d) => sweepRunRow(day(d), 4));
  let h = pick(L.classifySweeps(rows, runs, BRANDS, S), "Hyphen");
  assert.equal(h.track, "Scale");
  assert.equal(h.regularity, "Regular: same keyword");

  rows = underdogRuns(five.slice(0, 3), "sunscreen").concat(underdogRuns(five.slice(3), "face wash"));
  runs = five.slice(0, 3).map((d) => sweepRunRow(day(d), 4)).concat(five.slice(3).map((d) => sweepRunRow(day(d), 4, { kw: "face wash" })));
  h = L.classifySweeps(rows, runs, BRANDS, S).filter((x) => x.brand === "Hyphen");
  assert.deepEqual(h.map((x) => [x.track, x.regularity]), [["Scale", "Regular: across keywords"]]);
  assert.deepEqual(h[0].keywords, ["face wash", "sunscreen"]);

  rows = underdogRuns(five.slice(1), "sunscreen");
  runs = five.slice(1).map((d) => sweepRunRow(day(d), 4));
  assert.equal(pick(L.classifySweeps(rows, runs, BRANDS, S), "Hyphen").track, "Watch"); // 4 runs

  const late = ["09-20", "10-25", "11-04", "11-14", "11-24"]; // 09-20 is 65 days before 11-24
  rows = underdogRuns(late, "sunscreen");
  runs = late.map((d) => sweepRunRow(day(d), 4));
  assert.equal(pick(L.classifySweeps(rows, runs, BRANDS, S), "Hyphen").regularity, "Not picked up regularly");
});

test("classify: Established under one keyword wins over Scale under another", () => {
  const five = ["10-15", "10-25", "11-04", "11-14", "11-24"];
  const rows = underdogRuns(five, "sunscreen")
    .concat(["11-20", "11-25"].flatMap((d) => PINS.flatMap((pin) => read(day(d), pin, ["Hyphen"], "face wash"))));
  const runs = five.map((d) => sweepRunRow(day(d), 4)).concat(["11-20", "11-25"].map((d) => sweepRunRow(day(d), 4, { kw: "face wash" })));
  const h = L.classifySweeps(rows, runs, BRANDS, S).filter((x) => x.brand === "Hyphen");
  assert.equal(h.length, 1);
  assert.equal(h[0].track, "Hero SKU");
  assert.deepEqual(h[0].keywords, ["face wash"]);
  assert.equal(h[0].regularity, "Regular: same keyword"); // best level under any keyword
  assert.deepEqual(L.sweepBrandRows(h), [["Hyphen", "Delhi NCR", "Hero SKU", "Regular: same keyword", "face wash", 1, 4,
    day("11-25")]]);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test bridge/test/lib.test.js`
Expected: FAIL with `L.classifySweeps is not a function`.

- [ ] **Step 3: Implement**

In `bridge/Lib.js`, before the `if (typeof module !== "undefined")` block, add:

```js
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
  runs.forEach(function (r) {
    var planned = Number(r[3]);
    if (String(r[1]).indexOf("Sweep: ") === 0 && r[8] === "Complete" && planned > 0 &&
        Number(r[4]) === planned && Number(r[5]) === 0) good[r[0]] = true;
  });
  brands.forEach(function (b) { if (b[1]) known[b[1]] = true; });
  sweepRows.forEach(function (r) {
    if (!good[r[21]] || r[18] !== "Complete" || !isRunId(r[21])) return;
    rows.push({ kw: r[2], region: r[3], pin: String(r[5]), cat: r[7], slot: Number(r[9]), product: String(r[10]),
      size: String(r[11]), price: r[12] === "" ? NaN : Number(r[12]), ad: r[14] === "Y", brand: String(r[16]),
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
```

Add to `module.exports`: `classifySweeps: classifySweeps, sweepBrandRows: sweepBrandRows, LIB_REG_LABELS: LIB_REG_LABELS, LIB_TRACKS: LIB_TRACKS`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test bridge/test/lib.test.js`
Expected: all pass (38).

- [ ] **Step 5: Commit**

```bash
git add bridge/Lib.js bridge/test/lib.test.js
git commit -m "Bridge: classify sweep brands into Hero SKU, Scale and Watch"
```

---

### Task 3: Plan the Prospects writes

**Files:**
- Modify: `bridge/Lib.js` (same section as Task 2)
- Test: `bridge/test/lib.test.js`

**Interfaces:**
- Consumes: `classifySweeps` entries (Task 2), `colLetter`, `colIndex` (existing), `LIB_TRACKS`, `LIB_REG_LABELS`.
- Produces:
  - `prefill(entry, brands) -> {hero: string[] (<= 5), competitors: string[] (<= 3), sponsored: "Y"|"N"}`.
  - `planProspects(prospectRows, entries, brands) -> {updates: [{row, col, value}], appends: string[][] (47 values each), added: string[]}`. `prospectRows`: Prospects display rows from sheet row 5 (index 0 = row 5), columns A-AU. `row` is the sheet row number, `col` a column letter.
  - `prospectRanges(startRow, rows) -> [{range, values}]`: A1 ranges `'Prospects'!A:C`, `I`, `L`, `S:AA`, `AR:AU` for appended rows (formula columns untouched).

- [ ] **Step 1: Write the failing tests**

Append to `bridge/test/lib.test.js`:

```js
// Prospects display row (A-AU, 47 cells) with the given cells set by column letter.
function prow(cells) {
  const r = Array(47).fill("");
  Object.entries(cells).forEach(([col, v]) => { r[L.colIndex(col)] = v; });
  return r;
}
function applyPlan(rows, plan) {
  const out = rows.map((r) => r.slice());
  plan.updates.forEach((u) => { out[u.row - 5][L.colIndex(u.col)] = String(u.value); });
  return out.concat(plan.appends.map((r) => r.map(String)));
}
function entry(o) {
  return Object.assign({ region: "Delhi NCR", regularity: "Not picked up regularly", keywords: ["sunscreen"], coverage: 1,
    strongPins: 4, updated: day("12-11") }, o);
}
// Rows of two reads at PIN 999991: Dot & Key twice (one an ad), Hyphen, Pilgrim (pricier), Plum (out of band).
const EVIDENCE = [
  sw({ run: day("12-01"), pin: PINS[0], slot: 1, brand: "Dot & Key", product: "Dot & Key Watermelon Sunscreen", size: "50 g", price: 400, ad: true }),
  sw({ run: day("12-01"), pin: PINS[0], slot: 2, brand: "Hyphen", price: 350 }),
  sw({ run: day("12-01"), pin: PINS[0], slot: 3, brand: "Dot & Key", product: "Dot & Key Vitamin C Sunscreen", size: "50 g", price: 440 }),
  sw({ run: day("12-01"), pin: PINS[0], slot: 4, brand: "Plum", price: 900 }),
  sw({ run: day("12-11"), pin: PINS[0], slot: 1, brand: "Dot & Key", product: "Dot & Key Watermelon Sunscreen", size: "50 g", price: 400 }),
  sw({ run: day("12-11"), pin: PINS[0], slot: 2, brand: "Pilgrim", price: 500 }),
  sw({ run: day("12-11"), pin: PINS[0], slot: 3, brand: "Hyphen", price: 350 }),
  sw({ run: day("12-11"), pin: PINS[0], slot: 4, brand: "(unmapped)", price: 380 }),
].map((r) => ({ kw: r[2], region: r[3], pin: r[5], cat: r[7], slot: Number(r[9]), product: r[10], size: r[11],
  price: Number(r[12]), ad: r[14] === "Y", brand: r[16], run: r[21] }));

test("prefill: hero SKUs by reads then slot, competitors by shared reads in the price band, sponsored flag", () => {
  const p = L.prefill(entry({ brand: "Dot & Key", track: "Hero SKU", rows: EVIDENCE }), BRANDS);
  assert.deepEqual(p.hero, ["Dot & Key Watermelon Sunscreen 50 g", "Dot & Key Vitamin C Sunscreen 50 g"]);
  assert.deepEqual(p.competitors, ["Hyphen", "Pilgrim"]); // Plum (900 vs median 420) out of band; marker skipped
  assert.equal(p.sponsored, "Y");
  assert.equal(L.prefill(entry({ brand: "Hyphen", track: "Scale", rows: EVIDENCE }), BRANDS).sponsored, "N");
});

test("planProspects: new brand appended with prefill; Watch not added; example and Test rows untouched", () => {
  const rows = [prow({ A: "Example: GlowLab (fictional)", B: CAT, S: "Audit in progress" }),
    prow({ A: "Test: Fixture Co (fictional)", B: CAT, S: "Test fixture" })];
  const entries = [entry({ brand: "Dot & Key", track: "Hero SKU", rows: EVIDENCE }),
    entry({ brand: "Hyphen", track: "Watch", rows: EVIDENCE })];
  const plan = L.planProspects(rows, entries, BRANDS);
  assert.deepEqual(plan.updates, []);
  assert.deepEqual(plan.added, ["Dot & Key"]);
  assert.deepEqual(plan.appends, [prow({ A: "Dot & Key", B: CAT, C: "Delhi NCR", I: "Y", L: "Y", S: "Added from sweep",
    T: "Hyphen", U: "Pilgrim", W: "Dot & Key Watermelon Sunscreen 50 g", X: "Dot & Key Vitamin C Sunscreen 50 g",
    AR: "Hero SKU", AT: "Not picked up regularly", AU: "sunscreen" })]);
});

test("planProspects: existing row fills only blanks, appends a region once, refreshes the sweep columns", () => {
  const rows = [prow({ A: "Example: GlowLab (fictional)" }),
    prow({ A: "dot & key ", B: "Skincare (typed)", C: "Bengaluru", S: "Screened out", T: "Minimalist", AR: "Scale",
      AS: "Scale" }),
    prow({ A: "Old Sweep Brand", AR: "Scale", AT: "Regular: same keyword", AU: "sunscreen" })];
  const plan = L.planProspects(rows, [entry({ brand: "Dot & Key", track: "Hero SKU", rows: EVIDENCE })], BRANDS);
  assert.deepEqual(plan.appends, []);
  assert.deepEqual(plan.updates, [
    { row: 6, col: "AR", value: "Hero SKU" }, { row: 6, col: "AT", value: "Not picked up regularly" },
    { row: 6, col: "AU", value: "sunscreen" }, { row: 6, col: "C", value: "Bengaluru; Delhi NCR" },
    { row: 6, col: "I", value: "Y" }, { row: 6, col: "L", value: "Y" },
    { row: 6, col: "W", value: "Dot & Key Watermelon Sunscreen 50 g" }, { row: 6, col: "X", value: "Dot & Key Vitamin C Sunscreen 50 g" },
    { row: 7, col: "AR", value: "" }, { row: 7, col: "AT", value: "" }, { row: 7, col: "AU", value: "" }]);
  // B (typed), S (typed), T-V (one competitor typed) and AS (override) are kept.
});

test("planProspects: running the plan twice changes nothing the second time", () => {
  const rows = [prow({ A: "Example: GlowLab (fictional)" }), prow({ A: "Dot & Key", C: "Bengaluru" })];
  const entries = [entry({ brand: "Dot & Key", track: "Hero SKU", rows: EVIDENCE }),
    entry({ brand: "Hyphen", track: "Scale", regularity: "Regular: same keyword", coverage: 0.5, rows: EVIDENCE })];
  const once = applyPlan(rows, L.planProspects(rows, entries, BRANDS));
  const again = L.planProspects(once, entries, BRANDS);
  assert.deepEqual(again, { updates: [], appends: [], added: [] });
});

test("prospectRanges: appended rows write only the sweep-filled columns", () => {
  const r = prow({ A: "Dot & Key", B: CAT, C: "Delhi NCR", I: "Y", L: "N", S: "Added from sweep", W: "x 50 g", AR: "Scale" });
  assert.deepEqual(L.prospectRanges(9, [r]), [
    { range: "'Prospects'!A9:C9", values: [["Dot & Key", CAT, "Delhi NCR"]] },
    { range: "'Prospects'!I9:I9", values: [["Y"]] },
    { range: "'Prospects'!L9:L9", values: [["N"]] },
    { range: "'Prospects'!S9:AA9", values: [["Added from sweep", "", "", "", "x 50 g", "", "", "", ""]] },
    { range: "'Prospects'!AR9:AU9", values: [["Scale", "", "", ""]] }]);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test bridge/test/lib.test.js`
Expected: FAIL with `L.prefill is not a function`.

- [ ] **Step 3: Implement**

In `bridge/Lib.js`, after `sweepBrandRows`, add:

```js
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
```

Add to `module.exports`: `prefill: prefill, planProspects: planProspects, prospectRanges: prospectRanges`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test bridge/test/lib.test.js`
Expected: all pass (43).

- [ ] **Step 5: Commit**

```bash
git add bridge/Lib.js bridge/test/lib.test.js
git commit -m "Bridge: plan Prospects rows from sweep classification (prefill, blanks only, idempotent)"
```

---

### Task 4: Wire the refresh into the bridge

**Files:**
- Modify: `bridge/Code.js`
- Modify: `bridge/appsscript.json`
- Modify: `scripts/bridge/smoke.sh`
- Modify: `bridge/README.md`

**Interfaces:**
- Consumes: `LIB_SETTINGS`, `LIB_BASE_SETTINGS`, `settingsProblems`, `LIB_PROSPECT_SWEEP_HEADERS`, `isCompleteSweepRun`, `compareHeaders`, `classifySweeps`, `sweepBrandRows`, `planProspects`, `prospectRanges`, `lastFilledRow` (Lib).
- Produces: request `{"op":"refresh"}` → `{ok: true, added: string[], updated: string[] (A1 cells), brands: number}` or an error object; Runs append reply gains `warning` (string) when the refresh after it failed; Apps Script functions `dailyRefresh()` and `installTrigger()`.

No node test covers Code.js (it calls Apps Script services); its decisions are in Lib (tested), and Task 6 verifies the wiring against the live sheet, including the after-sweep hook on the next real sweep.

- [ ] **Step 1: Settings and sweep-column checks, refresh only for the new ones**

In `bridge/Code.js`, change `function schemaProblems(ss, tabs) {` to `function schemaProblems(ss, tabs, refresh) {` (existing callers pass two arguments, so `refresh` is `undefined` for setup and append, which keep today's checks). Replace the block

```js
  [["WINDOW", "B61"], ["DAILY_CAP", "B62"], ["TOPN", "B31"]].forEach(function (p) {
    var n = p[0], want = p[1], rg = ss.getRangeByName(n);
    if (!rg || rg.getSheet().getName() !== "Start Here" || rg.getA1Notation() !== want) schema.push(n + " must point to 'Start Here'!" + want);
    else if (!(typeof rg.getValue() === "number" && rg.getValue() > 0)) schema.push(n + " must be a positive number");
    else if (n === "TOPN" && !Number.isInteger(rg.getValue())) schema.push("TOPN must be a whole number");
  });
```

with

```js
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
```

- [ ] **Step 2: Read Prospects to AU when the columns exist**

In `bridge/Code.js` `readContextRows`, replace `prospects: from(pr, 5, "AQ")` with `prospects: prospectsTo(pr, "AU")` and add above `readContextRows`:

```js
// Prospects rows from row 5, as wide as the sheet allows up to lastCol, padded with "" (before the sweep columns
// exist the sheet stops at AQ, and appends must keep working).
function prospectsTo(pr, lastCol) {
  var n = pr.getLastRow() - 4, want = colIndex(lastCol) + 1, w = Math.min(pr.getMaxColumns(), want);
  if (n < 1) return [];
  return pr.getRange(5, 1, n, w).getDisplayValues().map(function (r) { while (r.length < want) r.push(""); return r; });
}
```

`ALL_TABS` is unchanged (Sweep Brands is not in it; the refresh adds it to its own check).

- [ ] **Step 3: Add the refresh**

Append to `bridge/Code.js`:

```js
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
```

- [ ] **Step 4: Call it after a complete sweep Runs row, and expose the op**

In `doPost`, after `if (req.op === "append") return reply(appendOp(req.tab, req.rows));` add:

```js
    if (req.op === "refresh") return reply(refreshOp());
```

In `appendOp`, replace

```js
    return { ok: true, written: plan.written, skipped: plan.skipped };
```

with

```js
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
```

- [ ] **Step 5: Trigger scope**

In `bridge/appsscript.json`, change `"oauthScopes"` to:

```json
  "oauthScopes": ["https://www.googleapis.com/auth/spreadsheets", "https://www.googleapis.com/auth/script.scriptapp"],
```

- [ ] **Step 6: Smoke step**

In `scripts/bridge/smoke.sh`:
- In the `expect` Python, change `print("PASS" ...` line's key filter `("written", "skipped", "details")` to `("written", "skipped", "details", "added", "updated", "warning")`.
- Update the usage comment's step list to `auth setup append resend invalid incomplete conflict refresh all`.
- Before the `FAILS=$(...)` line, add:

```bash
if run refresh; then
  call '{"op":"refresh"}' | expect ok
  call '{"op":"refresh"}' | expect ok added=0 updated=0   # idempotent: the second run changes nothing
fi
```

- [ ] **Step 7: README**

In `bridge/README.md`, append:

```markdown
- Sweep to Prospects: `{"op":"refresh"}` recalculates Sweep Brands and adds qualifying sweep brands to Prospects (spec `docs/superpowers/specs/2026-12-11-sweep-to-prospects-design.md`). It also runs after every complete sweep Runs row and daily at 06:00 from a time-driven trigger. After the first push with the trigger scope, run `installTrigger` once from the script editor (it asks for the new permission).
```

- [ ] **Step 8: Check Lib still loads and tests pass**

Run: `node --test bridge/test/lib.test.js && node -e "require('./bridge/Lib.js')"`
Expected: all pass (43), no error.

- [ ] **Step 9: Commit**

```bash
git add bridge/Code.js bridge/appsscript.json scripts/bridge/smoke.sh bridge/README.md
git commit -m "Bridge: refresh op, after-sweep hook and daily trigger for sweep-to-Prospects"
```

---

### Task 5: Sheet changes (connector)

Done with the Google Sheets connector on the live sheet (ID from the session, never committed). Finish before Task 6: until these exist the refresh refuses with `headers_mismatch` or `schema_broken` (appends and setup are not affected).

**Files:** none in the repo.

- [ ] **Step 1: Look up sheet IDs and free cells**

Call `get_spreadsheet` with `fields: ["sheets.properties.sheetId", "sheets.properties.title", "sheets.properties.gridProperties"]`. Note the sheetIds of Prospects, Start Here, Sweep Board, Data Dictionary. Read `'Start Here'!A63:B70`, `'Sweep Board'!N12:O14` and confirm they are empty; stop and report if not.

- [ ] **Step 2: Prospects columns AR-AU and formula fill**

- `appendDimension` 4 COLUMNS on Prospects (it has 43, A-AQ).
- `update_values` `Prospects!AR4:AU4` = `[["Track (auto)", "Track override", "Regularity", "Sweep keywords"]]`; copy the header format of AQ4 to AR4:AU4 (`copyPaste` PASTE_FORMAT).
- Data validation on `Prospects!AS5:AS1000`: ONE_OF_LIST `Scale`, `Hero SKU`, strict, show dropdown.
- Fill the per-row formulas to row 1000 so appended rows get them: `copyPaste` PASTE_FORMULA from `F6:F6` to `F7:F1000` and from `N6:R6` to `N7:R1000`.
- Verify: read `Prospects!N999:R999` formulas (`get_spreadsheet` with `userEnteredValue`) refer to row 999.

- [ ] **Step 3: Start Here settings**

- `update_values` `'Start Here'!A64:B70` = `[["Sweep to Prospects", ""], ["Underdog: most coverage (share of reads)", 0.5], ["Underdog: strong PINs needed", 2], ["Strong: slot at or above", 5], ["Regularity look-back (days)", 60], ["Regular: runs needed at a PIN", 5], ["Established: runs needed within WINDOW", 2]]` (USER_ENTERED).
- Format B65 as percent `0%`; copy A60's section-heading format to A64.
- `addNamedRange` for UD_MAX_COVER B65, UD_MIN_PINS B66, UD_TOP_SLOT B67, REG_WINDOW B68, REG_MIN_RUNS B69, EST_MIN_RUNS B70 (sheet Start Here).

- [ ] **Step 4: Sweep Brands tab**

- `addSheet` title `Sweep Brands`, hidden.
- `update_values` `'Sweep Brands'!A1:H1` = `[["Brand", "Region", "Track (auto)", "Regularity", "Keywords", "Coverage", "Strong PINs", "Updated"]]`; bold row 1; freeze row 1; format column F `0%` and column H as plain text `@`.

- [ ] **Step 5: Sweep Board columns**

- `update_values` `'Sweep Board'!N12:O12` = `[["Track", "Regularity"]]`; copy M12's format to N12:O12.
- `update_formulas` `'Sweep Board'!N13` = `=MAP(A13:A, LAMBDA(b, IF(b="", "", IFERROR(INDEX(FILTER('Sweep Brands'!C2:C, 'Sweep Brands'!A2:A=b), 1), ""))))` and `O13` = the same with `D2:D`.
- Verify by reading `'Sweep Board'!A12:O20`: N13:O hold blanks until the first refresh (Task 6).

- [ ] **Step 6: Data Dictionary rows**

Append to `'Data Dictionary'` after the last row (columns A-G: Tab, Column / cell, Field, Filled by, Format, Meaning, Source), a section row `Sweep to Prospects (part 1): sweep brands added to Prospects` then:

| Tab | Column / cell | Field | Filled by | Format | Meaning | Source |
|---|---|---|---|---|---|---|
| Start Here | B65 (UD_MAX_COVER) | Underdog: most coverage | Setting | %, default 50% | Coverage at or below this can be an underdog; above it can be Established. | Agency judgment |
| Start Here | B66 (UD_MIN_PINS) | Underdog: strong PINs needed | Setting | Whole number, default 2 | Strong PINs an underdog needs, and regular PINs a regularity level needs. | Agency judgment |
| Start Here | B67 (UD_TOP_SLOT) | Strong: slot at or above | Setting | Whole number, default 5, at most TOPN | A slot from 1 to this, organic or sponsored, is strong. | Agency judgment |
| Start Here | B68 (REG_WINDOW) | Regularity look-back (days) | Setting | Whole number, default 60 | Runs in this many days ending at the region's latest sweep count toward regularity. | Agency judgment |
| Start Here | B69 (REG_MIN_RUNS) | Regular: runs needed at a PIN | Setting | Whole number, default 5 | A PIN is regular when the brand was strong there in at least this many runs. | Owner: more than 4 runs |
| Start Here | B70 (EST_MIN_RUNS) | Established: runs needed within WINDOW | Setting | Whole number, default 2 | Complete runs of a keyword needed before a brand can be Established under it. | Owner |
| Sweep Brands | A-H | Brand, Region, Track (auto), Regularity, Keywords, Coverage, Strong PINs, Updated | Bridge | Text, %, number, Run ID | One row per brand x region with a track (Hero SKU, Scale, Watch), replaced at every refresh. Coverage = reads where the brand holds any slot / reads, over WINDOW. Hidden. | Calculated from Sweep Log and Runs (complete sweep runs, Complete reads) |
| Prospects | AR | Track (auto) | Bridge | Scale / Hero SKU / blank | Scale = regular underdog; Hero SKU = Established (coverage above UD_MAX_COVER over EST_MIN_RUNS runs). Blank when the latest sweeps no longer qualify the brand. | Sweep Brands |
| Prospects | AS | Track override | You | Scale / Hero SKU / blank | Wins over Track (auto). | Auditor |
| Prospects | AT | Regularity | Bridge | Regular: same keyword / Regular: across keywords / Not picked up regularly | At least UD_MIN_PINS PINs strong in REG_MIN_RUNS runs of one keyword, else of any keywords of the category, within REG_WINDOW. | Sweep Brands |
| Prospects | AU | Sweep keywords | Bridge | Keywords joined by '; ' | Keywords that gave the track. | Sweep Brands |
| Prospects | A-C, I, L, S-AA | Brand … Hero SKU 5 (sweep-added rows) | Bridge, then you | As above | For brands added from sweeps: category, region, On Blinkit = Y, sponsored Y/N, Status 'Added from sweep', competitors (most shared reads, per-pack price within ±50%), hero SKUs (most reads, then best average slot). Filled only when blank; set Status to 'Ready for audit' to audit the brand in the app. | Sweep Log |
| Sweep Board | N-O | Track, Regularity | Formula | Text | The brand's Track (auto) and Regularity from Sweep Brands. | Sweep Brands |

Copy the grey section-row format from the previous section row ("Category sweep (milestone 3b)…") to the new section row.

---

### Task 6: Deploy and verify live

**Files:** none (deploy only); fix commits if a step fails.

- [ ] **Step 1: Tests**

Run: `node --test bridge/test/lib.test.js`
Expected: 43 pass, 0 fail.

- [ ] **Step 2: Push and redeploy keeping the URL**

```bash
cd bridge && clasp push -f && clasp deployments
clasp deploy -i <the web app deploymentId from the list> -d "Sweep to Prospects: refresh op, after-sweep hook, daily trigger"
```

Expected: push lists Code.js, Lib.js, appsscript.json; deploy prints the same deployment ID.

- [ ] **Step 3: Owner runs installTrigger**

Ask the owner to open the script editor, choose `installTrigger`, press Run and accept the new permission (manage triggers). Confirm afterwards in the editor's Triggers page: one `dailyRefresh`, time-driven, daily 06:00-07:00. (The deployed web app runs as the owner, so the new scope must be granted before the after-sweep hook can be relied on; the refresh itself needs only the spreadsheet scope.)

- [ ] **Step 4: Smoke test**

Run: `scripts/bridge/smoke.sh setup` then `scripts/bridge/smoke.sh refresh`
Expected: `PASS ok` for setup; `PASS ok` then `PASS ok` with `added` and `updated` empty on the second refresh call.

- [ ] **Step 5: Check the live result**

Read `'Sweep Brands'!A1:H40`, `Prospects!A4:C40`, `Prospects!AR4:AU40`, `'Sweep Board'!A12:O30`. With today's data (sunscreen runs of 2026-12-07 02:54 and 2026-12-11 14:56: 2 runs, 8 reads), expect: brands seen in more than 4 of the 8 reads have Track `Hero SKU` and were appended to Prospects with Status `Added from sweep`, hero SKUs and competitors filled; no `Scale` brands yet (regularity needs 5 runs); underdogs show `Watch` on Sweep Brands and the Sweep Board; rows 5 and 6 (example, Test) unchanged. Report the added brands to the owner.

- [ ] **Step 6: The after-sweep hook on the next real sweep**

After the owner's next complete sweep (day 2, `face wash`), read `'Sweep Brands'!H2:H3` and confirm Updated is that sweep's Run ID, and open the script editor's Executions page: the `doPost` run for the Runs append shows no `prospects refresh` error. If it does, fix, push, redeploy, and call `{"op":"refresh"}` once to repair.

- [ ] **Step 7: Commit any fixes, then hand back**

If a step needed a fix, commit it with a message naming the failing step. Then report: commits, test count, smoke result, brands added.

---

## Self-review notes

- Spec 2 settings: Task 1 (check), Task 5 step 3 (cells, named ranges). Spec 3 classification: Task 2. Spec 4 writing: Task 3 (plan), Task 4 (writes, hook, op, trigger), Task 5 (columns, tab, board, dictionary). Spec 5 errors: Task 4 step 4 (warning, never refuses), step 3 (schema refusal, rows check). Spec 6 testing: Tasks 2-3 tests, Task 6 smoke and live check.
- The end-to-end node test of spec 6 ("a complete sweep Runs row appends Sweep Log rows, then Prospects rows") is covered in two halves: the existing sweep end-to-end test (Sweep Log then Runs) and Task 3's plan tests; the join (the hook) is Apps Script and is verified live in Task 6 step 5.
- Competitors and hero SKUs fill only when their whole group is blank (stricter than "fill blank cells"), so a typed partial list is never mixed with sweep picks.
