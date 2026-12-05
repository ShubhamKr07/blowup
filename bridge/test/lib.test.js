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
