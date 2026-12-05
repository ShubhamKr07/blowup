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
