# Revenue Lookup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A command on this Mac that looks up revenue for Prospects brands on Inc42 company pages and Entrackr articles, and writes it into Prospects (blank cells only, marked unconfirmed) through a new bridge op.

**Architecture:** Python standard-library script `scripts/revenue/` (pure parsing plus a polite fetcher in `revenue.py`, the command in `lookup.py`) talks to the existing Apps Script bridge. The bridge gains one op, `revenue`: without `found` it returns the brands to look up; with `found` it re-reads Prospects under the script lock and writes only cells that are still blank. The pure bridge logic lives in `bridge/Lib.js` (node-tested); `bridge/Code.js` is the thin Apps Script layer.

**Tech Stack:** Python 3.9 standard library (`urllib.request`, `urllib.robotparser`, `re`, `html`, `unittest`), run with the macOS system Python `/usr/bin/python3`; Google Apps Script (V8) with the Sheets advanced service; node `node:test`.

Spec: `docs/superpowers/specs/2026-12-11-revenue-lookup-design.md` (approved, Codex fixes a82e1e2).

## Global Constraints

- Python standard library only; must run on `/usr/bin/python3` (Python 3.9.6): no syntax or library newer than 3.9. HTTPS certificate checks are never turned off (the python.org Python 3.13 on this Mac has no CA certificates installed, which is why the system Python is used).
- Only these pages are requested: `https://inc42.com/company/<slug>/`, `https://entrackr.com/tags/<slug>`, Entrackr article paths found on a tag page, and each site's `robots.txt`. No search pages, no Tofler, no Tracxn, no LLM.
- robots.txt is fetched by the script with its own user agent and obeyed. User agent exactly `BlowUpRevenueResearch/0.1`. At least 10 s between any two requests (`GAP = 10.0`). At most 5 page requests per brand (`MAX_PAGES = 5`). No cookies, logins, browser imitation or stealth. A 403 or 429 stops that site for the rest of the run.
- Writes go only through the bridge op `revenue`; only blank cells are filled; Prospects row 5 (example) and rows whose Brand starts with `Test:` are never touched.
- Found figures: H = `Unconfirmed: Inc42 FY<yy> <link>` (plus `; page also shows Rs <x> Cr`) or `Unconfirmed: Entrackr FY<yy> <link>`. Misses: H = `Not found: Inc42, Entrackr (<yyyy-mm-dd>)`. Retryable failures write nothing.
- Public repo: no sheet ID, script ID, deployment ID, web-app URL, secret or email in committed files. Tests use made-up page snippets only (no copied article text). Never print or read out `BRIDGE_SECRET`.
- `bridge/Lib.js` keeps its ES5 style (`var`, `function`).
- Commit messages end with a blank line and `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Notes against the spec (owner approved 2026-12-11; spec updated to match)

1. **Rounded figures agree.** Spec section 4 says two different figures for the newest FY are a conflict. A live Entrackr article had the headline "Rs 515 Cr in FY25" and the body "Rs 514.8 crore in FY25, from Rs 347.4 crore in FY24"; read literally that is a conflict and the article is lost. The plan treats two figures as the same only when one is the other rounded (515 and 514.8 agree; 517.6 and 517.4 do not), then takes the one with a previous year, then the most precise. Any other difference is still a conflict (Codex plan review: no percentage tolerance).
3. **Inc42 summary line not used for figures.** Spec section 4 lets the summary line `Revenue: ₹A Cr+ (FYyy) ±g% Prev. FY` fill revenue when the page has no `reported revenue of` sentence. On the live Minimalist page the summary shows Rs 448.3 Cr while the sentence and Entrackr's operating revenue show about Rs 515 Cr, so it is a different measure. The plan takes figures only from the sentence; a page with only the summary gives nothing from Inc42 and the lookup goes on to Entrackr. The summary is still noted in H when it differs.
4. **If Inc42 cannot be reached, the Entrackr figure is used** (owner's decision, overriding Codex's suggestion to retry the whole brand), with the Entrackr article as the link in H; with no Entrackr figure the brand is a retry, not a miss. **Any robots.txt answer other than a page (404 and redirects included) is a retry,** per spec section 2 ("cannot be read"). **Redirect hops count toward the 5 pages per brand.**
2. **Entrackr links.** The live tag page links articles as `/fintrackr/<slug>-<id>` and, for older ones, `/YYYY/MM/<slug>/`, newest first. The plan accepts those paths too and keeps page order; `income` counts as a revenue word in the slug.

## File Structure

| File | Responsibility |
|---|---|
| `bridge/Lib.js` (modify) | `fyNow`, `revenueTodo`, `planRevenue`: which brands need a lookup, which cells to write. |
| `bridge/test/lib.test.js` (modify) | Node tests for the above. |
| `bridge/Code.js` (modify) | `revenueOp` and the `revenue` op in `doPost`. |
| `scripts/bridge/smoke.sh`, `bridge/README.md` (modify) | Read-only smoke step; one README line. |
| `scripts/revenue/revenue.py` (create) | Slugs, title check, Inc42 and Entrackr parsing, polite `Fetcher`, `lookup` for one brand. |
| `scripts/revenue/lookup.py` (create) | The command: todo from the bridge, look up each brand, send results, print a summary. |
| `scripts/revenue/test_revenue.py` (create) | `unittest` tests for both Python files. |

Test counts: node 44 now, 50 after Task 1. Python 33 after Task 3, 36 after Task 4. All code below was run in a scratch copy of this branch: node 50/50, Python 36/36 on both `/usr/bin/python3` and Python 3.13, `node --check` on Lib.js + Code.js clean, `bash -n smoke.sh` clean; `parse_inc42` and `parse_entrackr` were also checked on saved live pages (Minimalist: Inc42 FY25 Rs 517.6 Cr from Rs 350.1 Cr, funding N, note "page also shows Rs 448.3 Cr"; Entrackr FY26 Rs 690.2 Cr from Rs 506.5 Cr).

---

### Task 1: Bridge Lib: what to look up and what to write

**Files:**
- Modify: `bridge/Lib.js` (insert before `if (typeof module !== "undefined") {`, extend `module.exports`)
- Test: `bridge/test/lib.test.js` (append)

**Interfaces:**
- Consumes: existing `colLetter(i)`, `isInt(v, min)` in Lib.js.
- Produces: `fyNow(date) -> number`; `revenueTodo(rows) -> string[]`; `planRevenue(rows, found, maxFy) -> {updates: [{row, col, value}], written: string[], skipped: [{brand, reason}]}`. `rows` = Prospects display values from row 5 (index 0 = row 5), at least 8 columns (A-H).

- [ ] **Step 1: Write the failing tests** (append to `bridge/test/lib.test.js`)

```js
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
```

- [ ] **Step 2: Run them to see them fail**

Run: `node --test bridge/test/lib.test.js`
Expected: 6 failures (`L.fyNow is not a function`, `L.revenueTodo is not a function`, `L.planRevenue is not a function`), 44 pass.

- [ ] **Step 3: Implement** (insert into `bridge/Lib.js` immediately before the line `if (typeof module !== "undefined") {`)

```js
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
```

Then in `module.exports` replace

```js
    prefill: prefill, planProspects: planProspects, prospectRanges: prospectRanges };
```

with

```js
    prefill: prefill, planProspects: planProspects, prospectRanges: prospectRanges,
    fyNow: fyNow, revenueTodo: revenueTodo, planRevenue: planRevenue };
```

- [ ] **Step 4: Run the tests**

Run: `node --test bridge/test/lib.test.js`
Expected: `pass 50`, `fail 0`.

- [ ] **Step 5: Commit**

```bash
git add bridge/Lib.js bridge/test/lib.test.js
git commit -m "Bridge: plan revenue lookup writes (todo, blank-only fill, changed rows skipped, entry checks)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Bridge op `revenue`, smoke step, README

**Files:**
- Modify: `bridge/Code.js` (doPost; append `revenueOp`)
- Modify: `scripts/bridge/smoke.sh`, `bridge/README.md`

**Interfaces:**
- Consumes: Task 1's `revenueTodo`, `planRevenue`, `fyNow`; existing `schemaProblems(ss, tabs)`, `prospectsTo(pr, lastCol)`, `sheetOf`.
- Produces: POST `{"op":"revenue"}` -> `{ok: true, todo: [brand]}`; POST `{"op":"revenue","found":[entry]}` -> `{ok: true, written: [brand], skipped: [{brand, reason}]}`; errors `{ok: false, error: "busy" | "bad_request" | "headers_mismatch" | "schema_broken", details}`. Entry: `{brand, latest, last, fy, funding, source}`; a miss is `{brand, latest: null, source: "Not found: ..."}`.

- [ ] **Step 1: Add the op to doPost.** After the line

```js
    if (req.op === "refresh") return reply(refreshOp());
```

add

```js
    if (req.op === "revenue") return reply(revenueOp(req.found));
```

- [ ] **Step 2: Append to the end of `bridge/Code.js`**

```js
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
```

- [ ] **Step 3: Smoke step.** In `scripts/bridge/smoke.sh`:
  - in the usage comment, replace `conflict refresh all` with `conflict refresh revenue all`;
  - in the `expect` helper's print filter, replace `"details", "added", "updated", "warning")` with `"details", "added", "updated", "warning", "todo")`;
  - insert immediately before the line starting `FAILS=$(`:

```bash
if run revenue; then
  # Read-only: todo never lists the Test row, and an entry for it is refused, so nothing is written.
  call '{"op":"revenue"}' | expect ok
  call "{\"op\":\"revenue\",\"found\":[{\"brand\":\"$FIX\",\"latest\":null,\"source\":\"Not found: smoke\"}]}" | expect ok written=0 skipped=1
fi
```

- [ ] **Step 4: README.** Append this line at the end of `bridge/README.md`:

```markdown
- Revenue lookup: `{"op":"revenue"}` returns `todo` (Prospects brands with Latest revenue and Revenue source blank); `{"op":"revenue","found":[...]}` fills D, E, G, H blank-only and returns `written` and `skipped`. Used by `/usr/bin/python3 scripts/revenue/lookup.py` (spec `docs/superpowers/specs/2026-12-11-revenue-lookup-design.md`).
```

- [ ] **Step 5: Check**

Run: `node --test bridge/test/lib.test.js` (expect pass 50, fail 0); `cat bridge/Lib.js bridge/Code.js > "$TMPDIR/rev_all.js" && node --check "$TMPDIR/rev_all.js" && rm "$TMPDIR/rev_all.js"` (no output); `bash -n scripts/bridge/smoke.sh` (no output). Do not run smoke.sh here (live service; Task 6).

- [ ] **Step 6: Commit**

```bash
git add bridge/Code.js scripts/bridge/smoke.sh bridge/README.md
git commit -m "Bridge: revenue op (todo, blank-only write under the lock), read-only smoke step

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Python lookup library

**Files:**
- Create: `scripts/revenue/revenue.py`
- Test: `scripts/revenue/test_revenue.py`

**Interfaces:**
- Produces (used by Task 4): `AGENT`, `GAP`, `MAX_PAGES`, `Retry`, `fmt(x) -> str`, `Fetcher(opener=None, clock=time.monotonic, sleep=time.sleep)` with `.allow(pages)` (page budget for the next brand) and `.get(url) -> str | None` (raises `Retry`), `lookup(get, brand, today) -> ("found", entry) | ("miss", entry) | ("retry", reason)` where entry is the bridge entry of Task 2.

- [ ] **Step 1: Write the failing tests** — create `scripts/revenue/test_revenue.py`:

```python
"""Tests for revenue.py. Run: python3 -m unittest discover -s scripts/revenue -v
Page snippets here are made up; they only mimic the shape of the real pages."""
import datetime
import email.message
import io
import unittest
import urllib.error

import revenue as R

TODAY = datetime.date(2026, 12, 11)


def inc42(title, body):
    return "<html><head><title>%s — Funding, Revenue &amp; Investors (2026) | Inc42</title></head><body>%s</body></html>" % (title, body)


def article(title, body):
    return "<html><head><title>%s - Entrackr</title></head><body><p>%s</p></body></html>" % (title, body)


class Names(unittest.TestCase):
    def test_slugs(self):
        self.assertEqual(R.slugs("Minimalist"), ["minimalist"])
        self.assertEqual(R.slugs("Dot & Key"), ["dot-and-key", "dotandkey"])
        self.assertEqual(R.slugs("The Derma Co"), ["the-derma-co", "derma-co"])
        self.assertEqual(R.slugs("Re'equil"), ["re-equil", "reequil"])

    def test_title_check(self):
        self.assertTrue(R.title_ok(inc42("Dot & Key", ""), "Dot & Key"))
        self.assertTrue(R.title_ok(inc42("Dot and Key", ""), "Dot & Key"))
        self.assertTrue(R.title_ok(inc42("dot &amp; key", ""), "Dot & Key"))
        self.assertFalse(R.title_ok(inc42("Dot & Key Wellness", ""), "Dot & Key"))
        self.assertFalse(R.title_ok("<html>no title</html>", "Dot & Key"))


class Inc42(unittest.TestCase):
    def test_sentence_form(self):
        p = inc42("Glowco", "Glowco reported revenue of ₹517.6 Cr in FY25, an increase of 47.9% from FY24 (₹350.1 Cr).")
        r = R.parse_inc42(p, TODAY)
        self.assertEqual((r["latest"], r["last"], r["fy"], r["note"]), (517.6, 350.1, 25, None))

    def test_summary_line_alone_gives_no_figure(self):
        self.assertIsNone(R.parse_inc42(inc42("Glowco", "Revenue: ₹110 Cr+ (FY25) +10% Prev. FY"), TODAY))

    def test_decrease_sentence(self):
        p = inc42("Glowco", "revenue of ₹80 Cr in FY25, a decrease of 20% from FY24 (₹100 Cr)")
        self.assertEqual(R.parse_inc42(p, TODAY)["last"], 100.0)

    def test_both_forms_differ_sentence_wins_with_note(self):
        p = inc42("Glowco", "Revenue: ₹448.3 Cr+ (FY25) +32.83% Prev. FY ... "
                            "revenue of ₹517.6 Cr in FY25, an increase of 47.9% from FY24 (₹350.1 Cr)")
        r = R.parse_inc42(p, TODAY)
        self.assertEqual(r["latest"], 517.6)
        self.assertEqual(r["note"], "page also shows Rs 448.3 Cr")

    def test_newest_fy_wins_over_older_sentence_first(self):
        p = inc42("Glowco", "revenue of ₹50 Cr in FY23, an increase of 5% from FY22 (₹47.6 Cr). "
                            "revenue of ₹70 Cr in FY24, an increase of 40% from FY23 (₹50 Cr).")
        self.assertEqual(R.parse_inc42(p, TODAY)["fy"], 24)

    def test_near_conflict_is_still_a_conflict_but_rounding_agrees(self):
        near = inc42("Glowco", "revenue of ₹517.6 Cr in FY25, an increase of 5% from FY24 (₹490 Cr). "
                               "revenue of ₹517.4 Cr in FY25, an increase of 5% from FY24 (₹490 Cr).")
        self.assertIsNone(R.parse_inc42(near, TODAY))
        rounded = inc42("Glowco", "revenue of ₹515 Cr in FY25, an increase of 5% from FY24 (₹490 Cr). "
                                  "revenue of ₹514.8 Cr in FY25, an increase of 5% from FY24 (₹490.2 Cr).")
        self.assertEqual(R.parse_inc42(rounded, TODAY)["latest"], 514.8)

    def test_conflicting_sentences_same_fy_is_a_miss(self):
        p = inc42("Glowco", "revenue of ₹50 Cr in FY25, an increase of 5% from FY24 (₹47.6 Cr). "
                            "revenue of ₹60 Cr in FY25, an increase of 5% from FY24 (₹57 Cr).")
        self.assertIsNone(R.parse_inc42(p, TODAY))

    def test_previous_year_not_fy_minus_one_is_dropped(self):
        p = inc42("Glowco", "revenue of ₹50 Cr in FY25, an increase of 25% from FY23 (₹40 Cr)")
        self.assertIsNone(R.parse_inc42(p, TODAY)["last"])

    def test_lakh_and_future_fy_ignored(self):
        self.assertIsNone(R.parse_inc42(inc42("Glowco", "revenue of ₹50 L in FY25, an increase of 5% from FY24 (₹47 L)"), TODAY))
        self.assertIsNone(R.parse_inc42(inc42("Glowco", "revenue of ₹50 Cr in FY29, an increase of 5% from FY28 (₹47 Cr)"), TODAY))
        self.assertIsNone(R.parse_inc42(inc42("Glowco", "No financials yet."), TODAY))

    def test_funding(self):
        body = "revenue of ₹50 Cr in FY25, an increase of 5% from FY24 (₹47.6 Cr) Last funding: DATE"
        self.assertEqual(R.parse_inc42(inc42("Glowco", body.replace("DATE", "28/07/2025")), TODAY)["funding"], "Y")
        self.assertEqual(R.parse_inc42(inc42("Glowco", body.replace("DATE", "28/07/2021")), TODAY)["funding"], "N")
        self.assertIsNone(R.parse_inc42(inc42("Glowco", body.replace("DATE", "unknown")), TODAY)["funding"])

    def test_fy_now(self):
        self.assertEqual(R.fy_now(datetime.date(2026, 3, 31)), 26)
        self.assertEqual(R.fy_now(datetime.date(2026, 4, 1)), 27)


class Entrackr(unittest.TestCase):
    def test_sentence_with_and_without_from(self):
        p = article("Glowco FY25 revenue grows", "Glowco's revenue from operations grew 49% to Rs 517 crore in FY25 "
                                                  "from Rs 347 crore in FY24. Losses narrowed.")
        self.assertEqual(R.parse_entrackr(p, "Glowco", TODAY), {"fy": 25, "latest": 517.0, "last": 347.0})
        p = article("Glowco numbers", "Glowco posted revenue of Rs 120 crore in FY2025.")
        self.assertEqual(R.parse_entrackr(p, "Glowco", TODAY), {"fy": 25, "latest": 120.0, "last": None})

    def test_rounded_headline_agrees_with_precise_body(self):
        p = article("Glowco revenue spikes 48% to Rs 515 Cr in FY25",
                    "Glowco revenue spikes 48% to Rs 515 Cr in FY25. "
                    "Glowco's revenue from operations spiked to Rs 514.8 crore in FY25, from Rs 347.4 crore in FY24.")
        self.assertEqual(R.parse_entrackr(p, "Glowco", TODAY), {"fy": 25, "latest": 514.8, "last": 347.4})

    def test_different_precise_figures_conflict(self):
        p = article("Glowco FY25", "Glowco's revenue was Rs 514.8 crore in FY25. Glowco's revenue hit Rs 514.6 crore in FY25.")
        self.assertIsNone(R.parse_entrackr(p, "Glowco", TODAY))

    def test_other_company_sentence_ignored(self):
        p = article("Glowco and peers: FY25 roundup", "Glowco raised funds last year. "
                                                       "Rivalco's revenue rose to Rs 900 crore in FY25.")
        self.assertIsNone(R.parse_entrackr(p, "Glowco", TODAY))

    def test_title_must_name_brand(self):
        p = article("Beauty startups in FY25", "Glowco's revenue rose to Rs 100 crore in FY25.")
        self.assertIsNone(R.parse_entrackr(p, "Glowco", TODAY))

    def test_amount_too_far_from_revenue(self):
        p = article("Glowco update", "Glowco's revenue " + "x" * 130 + " Rs 100 crore in FY25.")
        self.assertIsNone(R.parse_entrackr(p, "Glowco", TODAY))

    def test_ampersand_brand(self):
        p = article("Dot & Key FY25", "Dot and Key's revenue rose to Rs 300 crore in FY25.")
        self.assertEqual(R.parse_entrackr(p, "Dot & Key", TODAY)["latest"], 300.0)

    def test_article_links_page_order_revenue_only(self):
        tag = ('<a href="/fintrackr/glowco-nears-rs-70-cr-income-in-fy26-1300">a</a>'
               '<a href="https://entrackr.com/news/glowco-raises-rs-10-cr-1200">b</a>'
               '<a href="/2024/09/glowco-posts-rs-35-cr-revenue-in-fy24/">c</a>'
               '<a href="/fintrackr/glowco-nears-rs-70-cr-income-in-fy26-1300">dup</a>'
               '<a href="/rss/tags/glowco">feed</a>')
        self.assertEqual(R.article_links(tag), ["/fintrackr/glowco-nears-rs-70-cr-income-in-fy26-1300",
                                                "/2024/09/glowco-posts-rs-35-cr-revenue-in-fy24/"])


class FakeOpener:
    """Answers from a dict url -> str body or int HTTP code or (code, location) or Exception."""

    def __init__(self, pages):
        self.pages, self.seen = pages, []

    def open(self, req, timeout):
        url = req.full_url
        self.seen.append((url, req.get_header("User-agent")))
        a = self.pages.get(url, 404)
        if isinstance(a, Exception):
            raise a
        if isinstance(a, tuple) or isinstance(a, int):
            code, loc = a if isinstance(a, tuple) else (a, None)
            h = email.message.Message()
            if loc:
                h["Location"] = loc
            raise urllib.error.HTTPError(url, code, "x", h, None)
        return io.BytesIO(a.encode())


class Clock:
    def __init__(self):
        self.t, self.slept = 1000.0, []

    def now(self):
        return self.t

    def sleep(self, s):
        self.slept.append(s)
        self.t += s


def fetcher(pages):
    o, c = FakeOpener(pages), Clock()
    return R.Fetcher(opener=o, clock=c.now, sleep=c.sleep), o, c


ROBOTS = "https://inc42.com/robots.txt"


class Fetching(unittest.TestCase):
    def test_robots_fetched_with_our_agent_and_disallowed_never_requested(self):
        f, o, _ = fetcher({ROBOTS: "User-agent: *\nDisallow: /company/secret/\n"})
        self.assertIsNone(f.get("https://inc42.com/company/secret/"))
        self.assertEqual(o.seen, [(ROBOTS, R.AGENT)])

    def test_robots_unreadable_means_retry_and_no_request(self):
        for answer in (503, 403, 404, (301, "/elsewhere"), OSError("timeout")):
            f, o, _ = fetcher({ROBOTS: answer})
            with self.assertRaises(R.Retry):
                f.get("https://inc42.com/company/glowco/")
            self.assertEqual([u for u, _ in o.seen], [ROBOTS], answer)

    def test_page_budget_counts_redirect_hops(self):
        f, o, _ = fetcher({ROBOTS: "", "https://inc42.com/company/a/": (301, "/company/a-co/"),
                           "https://inc42.com/company/a-co/": "page", "https://inc42.com/company/b/": "B"})
        f.allow(2)
        self.assertEqual(f.get("https://inc42.com/company/a/"), "page")
        self.assertIsNone(f.get("https://inc42.com/company/b/"))
        self.assertEqual(len([u for u, _ in o.seen if u != ROBOTS]), 2)
        f.allow(1)
        self.assertEqual(f.get("https://inc42.com/company/b/"), "B")

    def test_requests_are_gap_seconds_apart(self):
        f, o, c = fetcher({ROBOTS: "", "https://inc42.com/company/a/": "A", "https://inc42.com/company/b/": "B"})
        f.get("https://inc42.com/company/a/")
        f.get("https://inc42.com/company/b/")
        self.assertEqual(c.slept, [R.GAP, R.GAP])

    def test_same_site_redirect_followed_once_if_allowed(self):
        f, o, _ = fetcher({ROBOTS: "User-agent: *\nDisallow: /blocked/\n",
                           "https://inc42.com/company/a/": (301, "/company/a-co/"),
                           "https://inc42.com/company/a-co/": "page",
                           "https://inc42.com/company/b/": (302, "https://other.example/x"),
                           "https://inc42.com/company/c/": (302, "/blocked/c")})
        self.assertEqual(f.get("https://inc42.com/company/a/"), "page")
        self.assertIsNone(f.get("https://inc42.com/company/b/"))
        self.assertIsNone(f.get("https://inc42.com/company/c/"))
        self.assertNotIn("https://other.example/x", [u for u, _ in o.seen])
        self.assertNotIn("https://inc42.com/blocked/c", [u for u, _ in o.seen])

    def test_refusal_stops_the_site(self):
        f, o, _ = fetcher({ROBOTS: "", "https://inc42.com/company/a/": 429})
        with self.assertRaises(R.Retry):
            f.get("https://inc42.com/company/a/")
        with self.assertRaises(R.Retry):
            f.get("https://inc42.com/company/b/")
        self.assertNotIn("https://inc42.com/company/b/", [u for u, _ in o.seen])


SENTENCE = "Glowco reported revenue of ₹50 Cr in FY25, an increase of 25% from FY24 (₹40 Cr). Last funding: 01/01/2026"


class Lookup(unittest.TestCase):
    def test_found_on_inc42(self):
        pages = {"https://inc42.com/company/glowco/": inc42("Glowco", SENTENCE)}
        kind, e = R.lookup(pages.get, "Glowco", TODAY)
        self.assertEqual(kind, "found")
        self.assertEqual(e, {"brand": "Glowco", "latest": 50.0, "last": 40.0, "fy": 25, "funding": "Y",
                             "source": "Unconfirmed: Inc42 FY25 https://inc42.com/company/glowco/"})

    def test_wrong_company_page_falls_back_to_entrackr(self):
        pages = {"https://inc42.com/company/glowco/": inc42("Glowco Foods", SENTENCE),
                 "https://entrackr.com/tags/glowco": '<a href="/news/glowco-fy25-revenue-500">x</a>',
                 "https://entrackr.com/news/glowco-fy25-revenue-500":
                     article("Glowco FY25", "Glowco's revenue rose to Rs 60 crore in FY25 from Rs 50 crore in FY24.")}
        kind, e = R.lookup(pages.get, "Glowco", TODAY)
        self.assertEqual((kind, e["latest"], e["funding"]), ("found", 60.0, None))
        self.assertEqual(e["source"], "Unconfirmed: Entrackr FY25 https://entrackr.com/news/glowco-fy25-revenue-500")

    def test_all_sources_answer_without_figure_is_a_miss(self):
        kind, e = R.lookup({}.get, "Glowco", TODAY)
        self.assertEqual(kind, "miss")
        self.assertEqual(e, {"brand": "Glowco", "latest": None, "source": "Not found: Inc42, Entrackr (2026-12-11)"})

    def test_a_retryable_failure_is_not_a_miss(self):
        def get(url):
            if "inc42" in url:
                raise R.Retry("timeout")
            return None
        self.assertEqual(R.lookup(get, "Glowco", TODAY), ("retry", "timeout"))

    def test_inc42_unreachable_uses_the_entrackr_figure(self):
        hit = {"https://entrackr.com/tags/glowco": '<a href="/news/glowco-fy25-revenue-500">x</a>',
               "https://entrackr.com/news/glowco-fy25-revenue-500":
                   article("Glowco FY25", "Glowco's revenue rose to Rs 60 crore in FY25.")}

        def get(url):
            if "inc42" in url:
                raise R.Retry("inc42.com refused (HTTP 429)")
            return hit.get(url)
        kind, e = R.lookup(get, "Glowco", TODAY)
        self.assertEqual((kind, e["latest"], e["funding"]), ("found", 60.0, None))
        self.assertEqual(e["source"], "Unconfirmed: Entrackr FY25 https://entrackr.com/news/glowco-fy25-revenue-500")

    def test_entrackr_retry_after_inc42_answered_is_a_retry(self):
        def get(url):
            if "entrackr" in url:
                raise R.Retry("entrackr.com HTTP 503")
            return None
        self.assertEqual(R.lookup(get, "Glowco", TODAY), ("retry", "entrackr.com HTTP 503"))


if __name__ == "__main__":
    unittest.main()
```

- [ ] **Step 2: Run them to see them fail**

Run: `/usr/bin/python3 -m unittest discover -s scripts/revenue`
Expected: error `ModuleNotFoundError: No module named 'revenue'`.

- [ ] **Step 3: Implement** — create `scripts/revenue/revenue.py`:

```python
"""Revenue lookup for Prospects: find a brand's revenue on allowed public pages.

Spec: docs/superpowers/specs/2026-12-11-revenue-lookup-design.md. Standard library only. Sources, in order:
the Inc42 company page, then the brand's Entrackr tag page and at most 2 of its revenue articles.
robots.txt is obeyed, requests are at least GAP seconds apart, and a site that refuses (403/429) is not asked again
in the run.
"""
import datetime
import html
import re
import time
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser

AGENT = "BlowUpRevenueResearch/0.1"
GAP = 10.0          # seconds between any two requests, robots.txt included
MAX_PAGES = 5       # page requests per brand (robots.txt not counted)
INC42 = "https://inc42.com/company/%s/"
ENTRACKR = "https://entrackr.com"
NUM = r"(\d[\d,]*(?:\.\d+)?)"


class Retry(Exception):
    """A failure worth trying again on a later run (network, timeout, 5xx, refusal, robots.txt unreadable)."""


# ---- names -------------------------------------------------------------------------------------------------

def norm(s):
    """Lower case, '&' read as 'and', everything but letters and digits dropped."""
    return re.sub(r"[^a-z0-9]+", "", html.unescape(s).lower().replace("&", " and "))


def slugs(brand):
    """Address slugs to try, in order: 'Dot & Key' -> ['dot-and-key', 'dotandkey']."""
    s = re.sub(r"[^a-z0-9]+", "-", brand.lower().replace("&", " and ")).strip("-")
    alt = s[4:] if s.startswith("the-") else s.replace("-", "")
    return [s] if not alt or alt == s else [s, alt]


def page_title(page):
    """The <title> up to the first ' — ', ' - ' or ' | '."""
    m = re.search(r"<title[^>]*>(.*?)</title>", page, re.S | re.I)
    if not m:
        return ""
    t = " ".join(html.unescape(m.group(1)).split())
    cuts = [i for i in (t.find(" — "), t.find(" - "), t.find(" | ")) if i >= 0]
    return t[:min(cuts)] if cuts else t


def title_ok(page, brand):
    return norm(page_title(page)) == norm(brand)


def page_text(page):
    """Visible text: scripts and styles dropped, tags replaced by spaces, entities decoded, spaces collapsed."""
    t = re.sub(r"<(script|style)\b.*?</\1>", " ", page, flags=re.S | re.I)
    t = re.sub(r"<[^>]+>", " ", t)
    return " ".join(html.unescape(t).split())


# ---- figures -----------------------------------------------------------------------------------------------

def fy_now(today):
    """Indian financial year number: April 2026 to March 2027 is FY27."""
    return today.year % 100 + (1 if today.month >= 4 else 0)


def fy_of(s):
    return int(s) % 100


def amount(s):
    return float(s.replace(",", ""))


def _newest(cands, today):
    """Candidates (fy, latest, ...) with a valid FY (FY18 to now) and latest > 0; those of the newest FY."""
    ok = [c for c in cands if 18 <= c["fy"] <= fy_now(today) and c["latest"] > 0]
    if not ok:
        return []
    top = max(c["fy"] for c in ok)
    return [c for c in ok if c["fy"] == top]


def _decimals(x):
    t = fmt(x)
    return len(t) - t.index(".") - 1 if "." in t else 0


def _same(a, b):
    """Equal, or one is the other rounded (a headline's 'Rs 515 Cr' for the body's 'Rs 514.8 crore')."""
    d = min(_decimals(a), _decimals(b))
    return round(a, d) == round(b, d)


def _one(cands):
    """The figure among same-FY candidates, or None when two of them differ beyond rounding (a conflict).
    Agreeing figures give the one with a previous year, then the most precise."""
    if any(not _same(a["latest"], b["latest"]) for a in cands for b in cands):
        return None
    return max(cands, key=lambda c: (c["last"] is not None, _decimals(c["latest"])))


INC42_SENTENCE = re.compile(
    r"revenue of ₹\s?" + NUM + r" Cr in FY ?(\d{2,4}), an? (increase|decrease) of ([\d.]+)% from FY ?(\d{2,4})"
    r" \(₹\s?" + NUM + r" Cr\)", re.I)
INC42_SUMMARY = re.compile(r"Revenue: ₹\s?" + NUM + r" Cr\+? \(FY ?(\d{2,4})\)", re.I)
INC42_FUNDING = re.compile(r"Last funding:\s*(\d{2})/(\d{2})/(\d{4})")


def parse_inc42(page, today):
    """{latest, last, fy, funding, note} from an Inc42 company page, or None (no figure, or a conflict).
    Figures come only from the FAQ sentence 'reported revenue of ...': the page's 'Revenue: ... (FYyy)' summary line
    can be a different measure (seen: Rs 448.3 Cr against the sentence's and Entrackr's operating revenue of about
    Rs 515 Cr), so it is only noted when it differs."""
    text = page_text(page)
    sent = []
    for m in INC42_SENTENCE.finditer(text):
        fy, prev, b = fy_of(m.group(2)), fy_of(m.group(5)), amount(m.group(6))
        sent.append({"fy": fy, "latest": amount(m.group(1)), "last": b if prev == fy - 1 and b > 0 else None})
    newest = _newest(sent, today)
    pick = _one(newest) if newest else None
    if pick is None:
        return None
    note = None
    for m in INC42_SUMMARY.finditer(text):
        a = amount(m.group(1))
        if fy_of(m.group(2)) == pick["fy"] and not _same(a, pick["latest"]):
            note = "page also shows Rs %s Cr" % fmt(a)
            break
    return {"latest": pick["latest"], "last": pick["last"], "fy": pick["fy"], "funding": funding(text, today),
            "note": note}


def funding(text, today):
    """Y if the page's last funding date is within 730 days of today, N if older, None if no date."""
    m = INC42_FUNDING.search(text)
    if not m:
        return None
    try:
        d = datetime.date(int(m.group(3)), int(m.group(2)), int(m.group(1)))
    except ValueError:
        return None
    return "Y" if 0 <= (today - d).days <= 730 else "N"


def fmt(x):
    return ("%.1f" % x).rstrip("0").rstrip(".")


ARTICLE_LINK = re.compile(
    r'href="(?:https://entrackr\.com)?(/(?:fintrackr|news|snippets|exclusive|report|\d{4}/\d{2})/[^"#?]+)"')
REVENUE_SLUG = re.compile(r"revenue|income|fy-?\d|profit|loss")


def article_links(tag_page):
    """Revenue-related article paths on an Entrackr tag page, in page order (the tag page lists newest first)."""
    paths = []
    for p in ARTICLE_LINK.findall(tag_page):
        if p not in paths and REVENUE_SLUG.search(p.rstrip("/").rsplit("/", 1)[-1]):
            paths.append(p)
    return paths


def brand_pattern(brand):
    """The brand as it may be written in a sentence: words in order, '&' or 'and' between, any punctuation."""
    words = re.findall(r"[A-Za-z0-9]+|&", brand)
    parts = ["(?:&|and)" if w == "&" or w.lower() == "and" else re.escape(w) for w in words]
    return re.compile(r"\b" + r"\W*".join(parts) + r"\b", re.I)


ENTRACKR_FIGURE = re.compile(
    r"revenue.{0,120}?Rs\.?\s?" + NUM + r"\s?(?:crore|Cr)\b\s+in\s+FY\s?'?(\d{2,4})"
    r"(?:.{0,80}?from\s+Rs\.?\s?" + NUM + r"\s?(?:crore|Cr)\b\s+in\s+FY\s?'?(\d{2,4}))?", re.I)


def parse_entrackr(page, brand, today):
    """{latest, last, fy} from an Entrackr article about this brand, or None."""
    if norm(brand) not in norm(page_title(page)):
        return None
    who = brand_pattern(brand)
    cands = []
    for sentence in re.split(r"(?<=[.!?])\s+", page_text(page)):
        b, r = who.search(sentence), re.search(r"revenue", sentence, re.I)
        if not b or not r or b.start() > r.start():
            continue
        m = ENTRACKR_FIGURE.search(sentence, r.start())
        if not m:
            continue
        fy = fy_of(m.group(2))
        last = None
        if m.group(3) and fy_of(m.group(4)) == fy - 1 and amount(m.group(3)) > 0:
            last = amount(m.group(3))
        cands.append({"fy": fy, "latest": amount(m.group(1)), "last": last})
    newest = _newest(cands, today)
    return _one(newest) if newest else None


# ---- fetching ----------------------------------------------------------------------------------------------

class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None  # urllib then raises HTTPError with the 3xx code; Fetcher decides


class Fetcher:
    """Polite GET: robots.txt per site (fetched with AGENT; unreadable means retry), GAP seconds between requests,
    at most `left` page requests until allow() is called again, no automatic redirects, one same-site redirect
    followed if allowed, a refusing site stopped for the run."""

    def __init__(self, opener=None, clock=time.monotonic, sleep=time.sleep):
        self.opener = opener or urllib.request.build_opener(_NoRedirect)
        self.clock, self.sleep = clock, sleep
        self.robots, self.stopped, self.last = {}, set(), None
        self.left = MAX_PAGES

    def allow(self, pages):
        """Page requests the next brand may make (robots.txt not counted, redirect hops counted)."""
        self.left = pages

    def _open(self, url):
        if self.last is not None:
            wait = GAP - (self.clock() - self.last)
            if wait > 0:
                self.sleep(wait)
        self.last = self.clock()
        req = urllib.request.Request(url, headers={"User-Agent": AGENT})
        with self.opener.open(req, timeout=20) as resp:
            return resp.read(3_000_000).decode("utf-8", "replace")

    def _rules(self, host):
        if host not in self.robots:
            rp = urllib.robotparser.RobotFileParser()
            try:
                rp.parse(self._open("https://%s/robots.txt" % host).splitlines())
            except urllib.error.HTTPError as e:
                raise Retry("%s robots.txt unreadable (HTTP %d)" % (host, e.code))
            except (urllib.error.URLError, OSError) as e:
                raise Retry("%s robots.txt unreadable (%s)" % (host, e))
            self.robots[host] = rp
        return self.robots[host]

    def get(self, url, hops=1):
        """The page's HTML, or None when there is no page (404/410, disallowed, redirect elsewhere). Raises Retry."""
        host = urllib.parse.urlsplit(url).netloc
        if host in self.stopped:
            raise Retry("%s refused earlier in this run" % host)
        if not self._rules(host).can_fetch(AGENT, url) or self.left <= 0:
            return None
        self.left -= 1
        try:
            return self._open(url)
        except urllib.error.HTTPError as e:
            if e.code in (404, 410):
                return None
            if e.code in (403, 429):
                self.stopped.add(host)
                raise Retry("%s refused (HTTP %d)" % (host, e.code))
            if e.code in (301, 302, 303, 307, 308):
                to = urllib.parse.urljoin(url, e.headers.get("Location") or "")
                if hops > 0 and urllib.parse.urlsplit(to).netloc == host:
                    return self.get(to, hops - 1)
                return None
            raise Retry("%s HTTP %d" % (url, e.code))
        except (urllib.error.URLError, OSError) as e:
            raise Retry("%s %s" % (url, e))


# ---- one brand ---------------------------------------------------------------------------------------------

def lookup(get, brand, today):
    """('found', entry) | ('miss', entry) | ('retry', reason). get(url) -> HTML or None, may raise Retry.
    If Inc42 cannot be reached, an Entrackr figure is still used (owner, 2026-12-11); with no Entrackr figure the brand
    is a retry, not a miss, because Inc42 never answered."""
    retry = None
    try:
        for s in slugs(brand):
            url = INC42 % s
            p = get(url)
            if p is None:
                continue
            r = parse_inc42(p, today) if title_ok(p, brand) else None
            if r:
                src = "Unconfirmed: Inc42 FY%d %s" % (r["fy"], url) + ("; " + r["note"] if r["note"] else "")
                return "found", entry(brand, r, r["funding"], src)
            break
    except Retry as e:
        retry = str(e)
    try:
        tag = None
        for s in slugs(brand):
            tag = get(ENTRACKR + "/tags/" + s)
            if tag is not None:
                break
        results = []
        for path in article_links(tag or "")[:2]:
            p = get(ENTRACKR + path)
            r = parse_entrackr(p, brand, today) if p else None
            if r:
                results.append((r, ENTRACKR + path))
    except Retry as e:
        return "retry", retry or str(e)
    if results:
        top = max(r["fy"] for r, _ in results)
        r, url = next(x for x in results if x[0]["fy"] == top)
        return "found", entry(brand, r, None, "Unconfirmed: Entrackr FY%d %s" % (r["fy"], url))
    if retry:
        return "retry", retry
    return "miss", {"brand": brand, "latest": None, "source": "Not found: Inc42, Entrackr (%s)" % today.isoformat()}


def entry(brand, r, fund, source):
    return {"brand": brand, "latest": r["latest"], "last": r["last"], "fy": r["fy"], "funding": fund,
            "source": source}
```

- [ ] **Step 4: Run the tests**

Run: `/usr/bin/python3 -m unittest discover -s scripts/revenue -v`
Expected: `Ran 33 tests`, `OK`.

- [ ] **Step 5: Commit**

```bash
git add scripts/revenue/revenue.py scripts/revenue/test_revenue.py
git commit -m "Revenue lookup: Inc42 and Entrackr parsing, polite fetcher (robots.txt, 10 s gap, no redirects off-site)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: The command

**Files:**
- Create: `scripts/revenue/lookup.py`
- Test: `scripts/revenue/test_revenue.py` (append)

**Interfaces:**
- Consumes: Task 3's `revenue` module; Task 2's bridge op; `bridge/.env` with `BRIDGE_URL` and `BRIDGE_SECRET` (gitignored; never print it).
- Produces: `/usr/bin/python3 scripts/revenue/lookup.py [--dry-run]`; `main(argv, call=None, look=R.lookup, today=None) -> exit code`.

- [ ] **Step 1: Write the failing tests** (append to `scripts/revenue/test_revenue.py`)

```python
import contextlib
import lookup as CLI


class Command(unittest.TestCase):
    def run_cli(self, argv, results, write_reply=None):
        calls = []

        def call(body):
            calls.append(body)
            if "found" in body:
                return write_reply or {"ok": True, "written": [e["brand"] for e in body["found"]], "skipped": []}
            return {"ok": True, "todo": list(results)}

        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = CLI.main(argv, call=call, look=lambda get, b, t: results[b], today=TODAY)
        return code, calls, out.getvalue()

    def test_writes_found_and_misses_but_not_retries(self):
        hit = {"brand": "A", "latest": 50.0, "last": None, "fy": 25, "funding": None, "source": "Unconfirmed: Inc42 FY25 u"}
        miss = {"brand": "B", "latest": None, "source": "Not found: Inc42, Entrackr (2026-12-11)"}
        code, calls, out = self.run_cli([], {"A": ("found", hit), "B": ("miss", miss), "C": ("retry", "timeout")})
        self.assertEqual(code, 0)
        self.assertEqual(calls[1], {"op": "revenue", "found": [hit, miss]})
        self.assertIn("summary: 1 found, 1 not found, 1 to retry (C)", out)

    def test_dry_run_writes_nothing(self):
        code, calls, out = self.run_cli(["--dry-run"], {"A": ("retry", "x")})
        self.assertEqual(len(calls), 1)
        self.assertIn("dry run: nothing written", out)

    def test_bridge_refusal_is_reported(self):
        code, calls, out = self.run_cli([], {"A": ("miss", {"brand": "A", "latest": None, "source": "Not found"})},
                                        write_reply={"ok": False, "error": "headers_mismatch"})
        self.assertEqual(code, 1)
        self.assertIn("bridge refused the write", out)
```

- [ ] **Step 2: Run them to see them fail**

Run: `/usr/bin/python3 -m unittest discover -s scripts/revenue`
Expected: error `ModuleNotFoundError: No module named 'lookup'`.

- [ ] **Step 3: Implement** — create `scripts/revenue/lookup.py`:

```python
"""Fill Prospects revenue from allowed public pages (spec docs/superpowers/specs/2026-12-11-revenue-lookup-design.md).

Run with the macOS system Python, which checks HTTPS certificates against the system's trust store:
    /usr/bin/python3 scripts/revenue/lookup.py             look up, then write through the bridge
    /usr/bin/python3 scripts/revenue/lookup.py --dry-run   look up and print only
Needs BRIDGE_URL and BRIDGE_SECRET in bridge/.env, like scripts/bridge/smoke.sh.
"""
import datetime
import json
import os
import sys
import urllib.request

import revenue as R

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def env(path):
    out = {}
    with open(path) as fh:
        for line in fh:
            k, _, v = line.strip().partition("=")
            if k and not k.startswith("#"):
                out[k.strip()] = v.strip().strip('"').strip("'")
    return out


def bridge(url, secret, body):
    data = json.dumps(dict(body, secret=secret)).encode()
    req = urllib.request.Request(url, data=data, headers={"Content-Type": "application/json"})
    # Apps Script answers a POST with a redirect to the result; urllib follows it as a GET.
    with urllib.request.urlopen(req, timeout=120) as resp:
        return json.loads(resp.read().decode())


def describe(e):
    last = "Rs %s Cr" % R.fmt(e["last"]) if e["last"] is not None else "-"
    return "Rs %s Cr FY%d, last year %s, funding %s, %s" % (R.fmt(e["latest"]), e["fy"], last, e["funding"] or "-",
                                                          e["source"])


def main(argv, call=None, look=R.lookup, today=None):
    dry = "--dry-run" in argv
    if call is None:
        cfg = env(os.path.join(ROOT, "bridge", ".env"))
        call = lambda body: bridge(cfg["BRIDGE_URL"], cfg["BRIDGE_SECRET"], body)
    today = today or datetime.date.today()
    r = call({"op": "revenue"})
    if not r.get("ok"):
        print("bridge refused: %s" % json.dumps(r))
        return 1
    print("%d brand(s) to look up" % len(r["todo"]))
    fetcher = R.Fetcher()
    found, retry, misses = [], [], 0
    for brand in r["todo"]:
        fetcher.allow(R.MAX_PAGES)
        kind, info = look(fetcher.get, brand, today)
        if kind == "retry":
            retry.append(brand)
            print("RETRY  %s: %s" % (brand, info))
            continue
        found.append(info)
        if kind == "found":
            print("FOUND  %s: %s" % (brand, describe(info)))
        else:
            misses += 1
            print("MISS   %s" % brand)
    if dry:
        print("dry run: nothing written")
    elif found:
        w = call({"op": "revenue", "found": found})
        if not w.get("ok"):
            print("bridge refused the write: %s" % json.dumps(w))
            return 1
        print("written: %s" % (", ".join(w["written"]) or "none"))
        for s in w["skipped"]:
            print("skipped %s: %s" % (s["brand"], s["reason"]))
    print("summary: %d found, %d not found, %d to retry%s" % (len(found) - misses, misses, len(retry),
                                                              " (%s)" % ", ".join(retry) if retry else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
```

- [ ] **Step 4: Run the tests**

Run: `/usr/bin/python3 -m unittest discover -s scripts/revenue -v`
Expected: `Ran 36 tests`, `OK`.

- [ ] **Step 5: Commit**

```bash
git add scripts/revenue/lookup.py scripts/revenue/test_revenue.py
git commit -m "Revenue lookup: command (todo from the bridge, look up, write found and misses, list retries)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Data Dictionary (sheet, via the Google Sheets connector)

**Files:** none (sheet only; the spreadsheet ID is given to the executor out of band and is never committed).

- [ ] **Step 1: Check the rows.** Read `'Data Dictionary'!A36:B40`. Expected: `Prospects|D`, `Prospects|E`, `Prospects|F`, `Prospects|G`, `Prospects|H`. If the rows differ, find the rows whose A = `Prospects` and B = D, E, G, H and use those instead.

- [ ] **Step 2: Write column D (Filled by) and column G (Data source)** for those rows:

| Row | D (Filled by) | G (Data source / calculated from) |
|---|---|---|
| D (36) | You, or the revenue lookup (unconfirmed) | Latest MCA filing via Tofler or Tracxn; or the revenue lookup: Inc42 company page or Entrackr article, unconfirmed until H no longer starts with 'Unconfirmed' |
| E (37) | You, or the revenue lookup (unconfirmed) | Prior-year MCA filing via Tofler or Tracxn; or the revenue lookup (as D) |
| G (39) | You, or the revenue lookup (unconfirmed) | Funding databases or press (e.g. Tracxn, funding news); or the revenue lookup: Inc42 'Last funding' date within 730 days |
| H (40) | You, or the revenue lookup | Citation for column D. The revenue lookup writes 'Unconfirmed: <source> FY<yy> <link>' (delete 'Unconfirmed: ' once checked) or 'Not found: Inc42, Entrackr (<date>)' (clear H to look the brand up again) |

- [ ] **Step 3: Read back** `'Data Dictionary'!A36:G40` and confirm the four rows.

---

### Task 6: Deploy and run live

**Files:** none (deploy and run); fix commits if a step fails.

- [ ] **Step 1: Tests.** `node --test bridge/test/lib.test.js` (50 pass) and `/usr/bin/python3 -m unittest discover -s scripts/revenue` (36, OK).

- [ ] **Step 2: Push and redeploy keeping the URL**

```bash
cd bridge && clasp push -f && clasp deployments
clasp deploy -i <the web app deploymentId from the list (the versioned one, not @HEAD)> -d "Revenue lookup op"
```

Expected: push lists Code.js, Lib.js, appsscript.json; deploy prints the same deployment ID with a new version. No new OAuth scope is added, so no re-authorization is needed.

- [ ] **Step 3: Smoke.** `scripts/bridge/smoke.sh revenue`. Expected: `PASS ok` (todo listed), then `PASS ok` with `written` empty and one `skipped` ("not on Prospects"); `failures: 0`. Nothing is written.

- [ ] **Step 4: Dry run.** `/usr/bin/python3 scripts/revenue/lookup.py --dry-run`. Expected: `5 brand(s) to look up` (Dot & Key, Hyphen, Minimalist, The Derma Co, WishCare: the sweep-added rows with D and H blank), one FOUND / MISS / RETRY line each, about 10-50 s per brand, `dry run: nothing written`. Show the lines to the owner.

- [ ] **Step 5: Write.** `/usr/bin/python3 scripts/revenue/lookup.py`. Expected: `written:` lists the FOUND and MISS brands; RETRY brands are not written. Then read `Prospects!A5:H12` and check: D/E numbers and H `Unconfirmed: ...` on found rows, only H on missed rows, rows 5 and 6 unchanged, F/O/Q/R recalculated for found rows.

- [ ] **Step 6: Second run changes nothing.** Run `/usr/bin/python3 scripts/revenue/lookup.py --dry-run` again. Expected: `0 brand(s) to look up` unless a brand was RETRY in Step 5.

- [ ] **Step 7: Report** to the owner: commits, test counts, smoke result, and per brand the figure, FY and source written (or Not found / retry).

---

## Self-review notes

- Spec 2 sources and rules: Task 3 (`Fetcher`: robots.txt with AGENT, GAP, no automatic redirects and one same-site redirect, 403/429 stop, `allow(MAX_PAGES)` page budget per brand; `lookup`: order Inc42 then Entrackr). Spec 3 slugs and title check: Task 3 (`slugs`, `title_ok`). Spec 4 figures: Task 3 (`parse_inc42`, `parse_entrackr`, `funding`, newest FY, previous year only FY − 1, sentence form only, conflicts except rounding). Spec 5 writing: Task 1 (`revenueTodo`, `planRevenue`), Task 2 (`revenueOp` re-reads under the lock), Task 4 (miss vs retry, summary). Spec 6 errors: Tasks 3-4 (Retry leaves the brand untouched; a bridge refusal is printed). Spec 7 sheet: Task 5. Spec 8 testing: Tasks 1, 3, 4 and the live run in Task 6.
- `revenueOp` reads A-H with `prospectsTo(pr, "H")` immediately before planning, under the script lock: this is the spec's re-read before write; the sub-second window to a person typing is accepted as in part 1.
- A brand whose robots.txt fetch fails is a retry, not a miss, so nothing is written for it.
- Codex plan review (5 findings) addressed: Inc42 unreachable plus no Entrackr figure is a retry, never a miss (owner chose to keep the Entrackr fallback); any robots.txt failure is a retry; Inc42 figures only from the sentence form; conflicts only forgiven for rounding; redirect hops charged to the page budget (`Fetcher.allow`). Tests added for each.
