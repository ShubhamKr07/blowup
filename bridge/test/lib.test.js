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
  assert.equal(L.LIB_TABS["Sweep Log"].headers.length, 23);
  assert.equal(L.LIB_TABS["Sweep Log"].headers[6], "Platform"); // the daily limit counts by this column
  assert.equal(L.LIB_TABS["Sweep Log"].headers[21], "Run ID");
  assert.deepEqual(L.LIB_READ_TABS["Brands"].headers, ["Alias", "Brand", "Category"]);
  assert.ok(L.LIB_LOG_TABS.indexOf("Sweep Log") >= 0);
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
     ["Mumbai", "Mumbai", "Tier 1", "999999", "Bandra West", "Y", "Y", "", "", "", ""]],
    [["Beauty & personal care", "sunscreen", "Generic", "", "Y", "Medium"],
     ["Beauty & personal care", "retired term", "Generic", "", "N", ""],
     ["Beauty & personal care", "fixture serum", "Own brand", FIX, "Y", "Low"],
     ["Beauty & personal care", "old fixture term", "Own brand", FIX, "N", ""]], 10);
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
    ["Availability Log", avRow({ 3: "Mumbai", 4: "Mumbai", 5: "999999", 17: key("Blinkit", "999999", "Fixture Co Sunscreen SPF 50 50g") }), /not audited in Mumbai/],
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

test("a prospect name with a banned character is refused in Runs", () => {
  const c = ctx();
  c.prospects["Bad*Name"] = Object.assign({}, c.prospects[FIX]);
  assert.match(L.validateRow("Runs", runRow({ 1: "Bad*Name" }), c).join(" | "), /banned character/);
});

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

test("a | in the prospect or item is refused (it separates Check key parts)", () => {
  const c = ctx();
  c.prospects[FIX].heroSkus.push("Odd|SKU");
  const row = avRow({ 7: "Odd|SKU", 17: key("Blinkit", "110017", "Odd|SKU") });
  assert.match(L.validateRow("Availability Log", row, c).join(" | "), /must not contain \|/);
});

test("planAppend: the same Run ID twice in one request with different values conflicts", () => {
  let r = plan({ tab: "Runs", rows: [runRow(), runRow({ 4: 4 })], runLogCounts: { [RID]: 5 } });
  assert.equal(r.error, "conflict"); assert.equal(r.details.runId, RID);
  r = plan({ tab: "Runs", rows: [runRow(), runRow()], runLogCounts: { [RID]: 5 } });
  assert.deepEqual(r.written, [RID]); assert.deepEqual(r.skipped, [RID]);
});

// ---- Category sweep (docs/superpowers/specs/2026-12-07-category-sweep-design.md section 5)

function swRow(over) {
  const r = ["2026-12-05 09:04", "App", "sunscreen", "Delhi NCR", "Delhi", "110017", "Blinkit", "Beauty & personal care",
    "Malviya Nagar / Saket", 1, "Dot & Key Watermelon Cooling Sunscreen", "50 g", 299, 349, "Y", "Y", "Dot & Key",
    "dot & key", "Complete", "", "110017.png", RID, [RID, "Blinkit", "110017", 1].join("|")];
  return Object.assign(r, over || {});
}
function sweepRun(over) {
  const r = [RID, "Sweep: sunscreen", "Delhi NCR", 2, 1, 1, "Complete"];
  return Object.assign(r, over || {});
}

test("sweep: valid rows pass, including out of stock with blank prices and marker brands", () => {
  assert.equal(reasons("Sweep Log", swRow()), "");
  assert.equal(reasons("Sweep Log", swRow({ 12: "", 13: "", 15: "N", 16: "(unmapped)", 17: "", 18: "Partial",
    19: "Read stopped: row alignment lost" })), "");
  assert.equal(reasons("Sweep Log", swRow({ 9: 10, 22: [RID, "Blinkit", "110017", 10].join("|") })), "");
  assert.equal(reasons("Runs", sweepRun()), "");
});

test("sweep: each Sweep Log rule rejects with its reason", () => {
  const cases = [
    [swRow({ 0: "05/12/2026" }), /Timestamp/],
    [swRow({ 1: "Manual" }), /Source must be App/],
    [swRow({ 2: "retired term" }), /not an active generic keyword/],
    [swRow({ 2: "fixture serum" }), /not an active generic keyword/],
    [swRow({ 7: "Health & supplements" }), /not a keyword of Health/],
    [swRow({ 3: "Atlantis" }), /unknown region/],
    [swRow({ 5: 110017 }), /6 digits as text/],
    [swRow({ 5: "560034", 22: [RID, "Blinkit", "560034", 1].join("|") }), /PIN 560034 is not in Delhi NCR/],
    [swRow({ 4: "Noida" }), /City/],
    [swRow({ 8: "Saket" }), /Area must be/],
    [swRow({ 6: "Instamart", 22: [RID, "Instamart", "110017", 1].join("|") }), /Platform/],
    [swRow({ 9: 0, 22: [RID, "Blinkit", "110017", 0].join("|") }), /Slot must be a whole number from 1 to 10/],
    [swRow({ 9: 11, 22: [RID, "Blinkit", "110017", 11].join("|") }), /Slot/],
    [swRow({ 9: 1.5, 22: [RID, "Blinkit", "110017", 1.5].join("|") }), /Slot/],
    [swRow({ 10: " " }), /Product/],
    [swRow({ 14: "yes" }), /Sponsored/],
    [swRow({ 15: "" }), /In stock/],
    [swRow({ 12: "" }), /blank only when In stock = N/],
    [swRow({ 12: "", 15: "N" }), /MRP must be blank/],
    [swRow({ 12: 0 }), /Selling price must be a number above 0/],
    [swRow({ 13: "Rs 349" }), /MRP must be a number/],
    [swRow({ 13: 199 }), /MRP below Selling price/],
    [swRow({ 16: "" }), /Brand/],
    [swRow({ 18: "Done" }), /Read/],
    [swRow({ 22: "wrong" }), /Check key/],
    [swRow({ 21: "bad id" }), /Run ID/]
  ];
  for (const [row, re] of cases) assert.match(reasons("Sweep Log", row), re, String(re));
});

test("sweep: a PIN with Search checks = N is refused", () => {
  const c = ctx();
  c.pins["Delhi NCR|110017"].search = false;
  assert.match(L.validateRow("Sweep Log", swRow(), c).join(" | "), /Search checks = N/);
});

test("sweep: PIN details are read for the row's region, not another region with the same PIN", () => {
  const c = L.buildContext([],
    [["Delhi NCR", "Delhi", "Tier 1", "110017", "Malviya Nagar / Saket", "Y", "Y", "", "", "", ""],
     ["Mumbai", "Mumbai", "Tier 1", "110017", "Elsewhere", "Y", "N", "", "", "", ""]],
    [["Beauty & personal care", "sunscreen", "Generic", "", "Y", "Medium"]], 10);
  assert.equal(L.validateRow("Sweep Log", swRow(), c).join(" | "), "");
});

test("sweep: Slot follows TOPN", () => {
  const c = ctx();
  c.topN = 5;
  assert.match(L.validateRow("Sweep Log", swRow({ 9: 6, 22: [RID, "Blinkit", "110017", 6].join("|") }), c).join(" | "), /1 to 5/);
});

test("sweep: Runs subject is typed, never taken for a prospect", () => {
  assert.match(reasons("Runs", sweepRun({ 1: "Sweep: retired term" })), /does not name an active generic keyword/);
  assert.match(reasons("Runs", sweepRun({ 2: "Atlantis" })), /unknown region/);
  assert.match(reasons("Runs", sweepRun({ 6: "Partial" })), /Status must be Complete/);
  const c = ctx();
  c.prospects["Sweep:Co"] = Object.assign({}, c.prospects[FIX]);
  assert.match(L.validateRow("Runs", sweepRun({ 1: "Sweep:Co" }), c).join(" | "), /must not start with Sweep:/);
  c.prospects["Sweep: sunscreen"] = Object.assign({}, c.prospects[FIX]);
  assert.match(L.validateRow("Runs", sweepRun(), c).join(" | "), /named like a sweep/);
});

test("sweep end to end: append, retry skips by key, daily limit counts sweep rows, Runs closes only with them", () => {
  const rows = [swRow(), swRow({ 9: 2, 10: "Biluma UVA & UVB Sunscreen", 16: "(unmapped)", 17: "",
    22: [RID, "Blinkit", "110017", 2].join("|") })];
  let r = plan({ tab: "Sweep Log", rows, lastUsedRow: 1 });
  assert.equal(r.ok, true);
  assert.deepEqual(r.written, rows.map((x) => x[22]));
  assert.equal(r.data[0].range, "'Sweep Log'!A2:W3");
  r = plan({ tab: "Sweep Log", rows, existingKeys: rows.map((x) => x[22]), lastUsedRow: 3 });
  assert.equal(r.ok, true); assert.deepEqual(r.skipped, rows.map((x) => x[22])); assert.deepEqual(r.data, []);
  r = plan({ tab: "Sweep Log", rows, todayCounts: { Blinkit: 99 } });
  assert.equal(r.error, "over_cap");

  const sheet = [L.LIB_TABS["Sweep Log"].headers].concat(rows.map((x) => x.map(String)));
  const counts = L.countLogs({ "Sweep Log": sheet }, "2026-12-05");
  assert.deepEqual(counts.todayCounts, { Blinkit: 2 });
  assert.deepEqual(counts.runLogCounts, { [RID]: 2 });
  r = plan({ tab: "Runs", rows: [sweepRun()], runLogCounts: counts.runLogCounts });
  assert.equal(r.ok, true);
  r = plan({ tab: "Runs", rows: [sweepRun()], runLogCounts: {} });
  assert.equal(r.error, "incomplete_run");
});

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

test("classifySweeps: a price shown with a thousands separator is still read as a number", () => {
  const rows = PINS.flatMap((pin) => [day("12-01"), day("12-11")].map((run) => sw({ run, pin, slot: 1, brand: "Dot & Key", price: "1,299" })));
  const e = L.classifySweeps(rows, [sweepRunRow(day("12-01"), 4), sweepRunRow(day("12-11"), 4)], BRANDS, S);
  assert.deepEqual(uniqPrices(pick(e, "Dot & Key").rows), [1299]);
});
function uniqPrices(rows) { return [...new Set(rows.map((r) => r.price))]; }

// ---- Revenue lookup (part 3) ----

function revRow(brand, over) {
  const r = new Array(8).fill("");
  r[0] = brand;
  Object.entries(over || {}).forEach(([k, v]) => { r[Number(k)] = v; });
  return r;
}
const REV_ROWS = [revRow("Example: GlowLab (fictional)"), revRow("Test: Fixture Co (fictional)"),
  revRow("Glowco"), revRow("Has Revenue", { 3: "12.0" }), revRow("Has Source", { 7: "Not found: Inc42, Entrackr (2026-12-01)" }),
  revRow("Typed E", { 4: "40" })];
const HIT = { brand: "Glowco", latest: 50, last: 40, fy: 25, funding: "Y", source: "Unconfirmed: Inc42 FY25 https://inc42.com/company/glowco/" };

test("fyNow: April starts the next financial year", () => {
  assert.equal(L.fyNow(new Date(2026, 2, 31)), 26);
  assert.equal(L.fyNow(new Date(2026, 3, 1)), 27);
});

test("revenueTodo: only rows with D and H blank; example and Test rows never listed", () => {
  assert.deepEqual(L.revenueTodo(REV_ROWS), ["Glowco", "Typed E"]);
});

test("planRevenue: a found entry fills D, E, G and H of the brand's row", () => {
  const p = L.planRevenue(REV_ROWS, [HIT], 27);
  assert.deepEqual(p.updates, [{ row: 7, col: "D", value: 50 }, { row: 7, col: "E", value: 40 },
    { row: 7, col: "G", value: "Y" }, { row: 7, col: "H", value: HIT.source }]);
  assert.deepEqual(p.written, ["Glowco"]);
  assert.deepEqual(p.skipped, []);
});

test("planRevenue: E and G fill only when blank; a miss writes only H", () => {
  const typed = L.planRevenue(REV_ROWS, [Object.assign({}, HIT, { brand: "Typed E" })], 27);
  assert.deepEqual(typed.updates.map((u) => u.col), ["D", "G", "H"]);
  const miss = L.planRevenue(REV_ROWS, [{ brand: "glowco", latest: null, source: "Not found: Inc42, Entrackr (2026-12-11)" }], 27);
  assert.deepEqual(miss.updates, [{ row: 7, col: "H", value: "Not found: Inc42, Entrackr (2026-12-11)" }]);
});

test("planRevenue: a row filled since todo is skipped as changed", () => {
  const p = L.planRevenue(REV_ROWS, [Object.assign({}, HIT, { brand: "Has Revenue" }), Object.assign({}, HIT, { brand: "Has Source" })], 27);
  assert.deepEqual(p.updates, []);
  assert.deepEqual(p.skipped, [{ brand: "Has Revenue", reason: "changed" }, { brand: "Has Source", reason: "changed" }]);
});

test("planRevenue: bad entries are refused with a reason", () => {
  const bad = [
    [Object.assign({}, HIT, { brand: "Test: Fixture Co (fictional)" }), "not on Prospects"],
    [Object.assign({}, HIT, { brand: "Example: GlowLab (fictional)" }), "not on Prospects"],
    [Object.assign({}, HIT, { brand: "Nobody" }), "not on Prospects"],
    [Object.assign({}, HIT, { latest: "50" }), "latest must be a number above 0"],
    [Object.assign({}, HIT, { latest: 0 }), "latest must be a number above 0"],
    [Object.assign({}, HIT, { last: -1 }), "last must be a number above 0"],
    [Object.assign({}, HIT, { fy: 17 }), "fy must be a whole number from 18 to 27"],
    [Object.assign({}, HIT, { fy: 28 }), "fy must be a whole number from 18 to 27"],
    [Object.assign({}, HIT, { funding: "yes" }), "funding must be Y, N or blank"],
    [Object.assign({}, HIT, { source: " " }), "source must be text"],
    [{ brand: "Glowco", latest: null, last: 4, source: "Not found" }, "an entry without a figure carries only a 'Not found' source"],
    [{ brand: "", latest: 1 }, "brand missing"],
  ];
  bad.forEach(([e, why]) => assert.deepEqual(L.planRevenue(REV_ROWS, [e], 27).skipped, [{ brand: e.brand.trim(), reason: why }], why));
  const dup = L.planRevenue(REV_ROWS, [HIT, HIT], 27);
  assert.deepEqual(dup.written, ["Glowco"]);
  assert.deepEqual(dup.skipped, [{ brand: "Glowco", reason: "duplicate brand" }]);
});
