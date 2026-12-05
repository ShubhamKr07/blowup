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
     ["Beauty & personal care", "retired term", "Generic", "", "N", ""]]);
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

test("a prospect name with a banned character is refused in Runs", () => {
  const c = ctx();
  c.prospects["Bad*Name"] = Object.assign({}, c.prospects[FIX]);
  assert.match(L.validateRow("Runs", runRow({ 1: "Bad*Name" }), c).join(" | "), /banned character/);
});
