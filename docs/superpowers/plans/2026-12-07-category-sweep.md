# Category Sweep Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One keyword searched at every PIN of a region on the tablet, each result slot written to a Sweep Log tab through the bridge, and a Sweep Board that ranks the category's brands by organic presence, presence, "not seen in top N" PINs and ad share.

**Architecture:** The existing Android app gets a "Category sweep" plan mode and a sweep run loop that reuses the tested Blinkit steps (location, search, guards, outbox). Result screens are read as rows of cards and joined by row signature, so every slot is in shopper order with a trustworthy Ad badge. Brands are resolved in the app from a Brands alias tab and written per row. The bridge gains a Sweep Log row type and a typed `Sweep: <keyword>` Runs subject. The Brands to-resolve list and the Sweep Board are sheet formulas.

**Tech Stack:** Kotlin Android app (no third-party dependencies; JUnit and org.json in tests), Google Apps Script bridge (plain JS; `node --test`), Google Sheets formulas through the Sheets connector.

Spec: `docs/superpowers/specs/2026-12-07-category-sweep-design.md` (approved 2026-12-07, commits b7a4f7f and 171ac9e).

## Global Constraints

- Public repo: no sheet, script or deployment IDs, web app URL, secret, email, or PINs other than 110017 and 560034 (999999 is the fictional test PIN) in committed files. `bridge/.clasp.json` and `bridge/.env` stay git-ignored.
- Never type the owner's password, PIN or secrets; never print or read the bridge secret.
- Never get past login walls, CAPTCHA or block screens. No add-to-cart, no orders. The Blinkit app only (no website).
- Keep the sheet private.
- Run the `andrej-karpathy-skills:karpathy-guidelines` and `ponytail:ponytail` skills before writing code; `ponytail:ponytail-review` on the review pass. Test code is exempt from minimising.
- No new dependencies. Kotlin + Android SDK only in the app; plain JS in the bridge.
- Sweep Log: 23 written columns A-W, header row 1, data from row 2, Platform in column G, Run ID in V, Check key in W = `Run ID|Platform|PIN|Slot`.
- Source is `App`. Runs subject for a sweep is `Sweep: <keyword>`; prospect names starting `Sweep:` are refused.
- N = the sheet's TOPN (today 10) everywhere: planner reservation, Slot validation, read length.
- Brand markers: `(unmapped)`, `(ambiguous)`, `(check)`. Only these may be replaced in old rows.
- Phone layout must be set on the tablet (`wm size 1080x2400`, `wm density 420`); the sweep's pixel constants depend on it.

## Deviations from the spec (flag to the owner)

1. **Calibration was done while writing this plan** (spec section 7 put it first in the build). Findings are in Task 1 and the six real screens are the test fixtures.
2. **Fallback results fail the PIN.** Blinkit never shows an empty list: for a query it has nothing for, it shows "Showing results for ..." with other products. The sweep treats that banner as Failed ("Blinkit showed other products"). The spec did not cover it.
3. **Cut cards are read, with rules (spec section 4 revised).** On the tablet a screen often holds only one whole row, so whole cards alone cannot link two screens. Cut cards (over 300 px visible) take part in row matching; a slot's name, size and price come from the card description, which is complete even when cut; its Ad badge always comes from a sighting with the card's top in view (only a screen's first row can be top-cut, and it is always in the overlap); a first screen that starts cut stops the read.
4. **Short lists are always Partial.** No end-of-list screen exists for a generic keyword (Blinkit keeps filling with related products), so the spec's "Complete when the list ended" case never applies; any read under N slots is Partial.

## File map

| File | Change | Task |
|---|---|---|
| `bridge/Lib.js` | Sweep Log schema and validation, Brands read tab, `Sweep:` Runs subject, `buildContext(..., topN)`, pins info | 3 |
| `bridge/Code.js` | Sweep Log and Brands in the schema check, Brands in setup, TOPN in the append context | 3 |
| `bridge/test/lib.test.js` | sweep validation and end-to-end append tests | 3 |
| `scripts/bridge/check_rows.js` | passes TOPN; checks the sweep sample too | 3 |
| `android/.../Matcher.kt` | `parseCardNodes` keeps each card's node (bounds) | 4 |
| `android/.../Model.kt` | `BrandAlias`, `Setup.brands`, parsed from setup's optional `brands` | 4 |
| `android/.../Sweep.kt` (new) | rows on a screen, slot joining, brand resolution, sweep keywords and plan, `SweepRead` | 4 |
| `android/.../Rows.kt` | `SWEEP`, `sweepKey`, `sweepRows` | 4 |
| `android/.../Blinkit.kt` | sweep constants (calibration), `Blinkit.sweep` | 4 |
| `android/.../Reader.kt` | `nudge()` slow swipe | 4 |
| `android/app/src/test/resources/sweep/*.json` (new) | six real result screens from the tablet | 4 |
| `android/.../SweepTest.kt` (new) | sweep unit tests | 4 |
| `android/.../SweepRunner.kt` (new) | sweep run loop | 5 |
| `android/.../ShelfService.kt` | one start/stop path for audits and sweeps; `startSweep` | 5 |
| `android/.../MainActivity.kt` | "Category sweep" plan mode | 5 |

`android/...` = `android/app/src/main/java/com/shubhamkr/blowup` (tests: `android/app/src/test/java/com/shubhamkr/blowup`).

Order: Task 1 is done. Tasks 2 and 3 need the owner's OK on the sheet layout (Task 2) before the bridge is redeployed (Task 3, step 5: the bridge's schema check needs the new tabs). Task 3 (bridge code) and Task 4 (app logic) touch different directories and can run in parallel; Task 5 follows Task 4.

---

### Task 1 (Claude, done 2026-12-07): tablet calibration

Driven over adb on Blinkit 18.43.0, phone layout, PIN 110017, keyword `sunscreen`. Dumps saved as `r0`-`r3`, `n5`, `n6` (Blinkit nodes only; no PIN, no personal data; checked for 6-digit numbers).

- Results come in rows of up to 3 cards (some rows hold 2; non-card widgets sit between some rows). Cards in a row share the same top edge. Card heights vary between screens (917-961 px).
- The list scrolls under the search bar: a card whose top is at y 258 or above is cut, and a top-cut card can lose its Ad badge (Minimalist Light Fluid: Ad on n5, no badge on n6). A bottom-cut card keeps its name, price and badge.
- `tv_name` and `tv_uom_title` match the card description's name and size on all 59 sightings.
- A slow swipe from y 1900 to 1400 over 1.5 s moves the list about 470 px with no fling. A fast swipe moved 615 px one time and 1047 px the next. The first swipe after the list settles can be ignored.
- No empty result page: a nonsense query shows `Showing results for "<query>"` and other products. A normal search shows no such banner.
- No end-of-list screen for a generic keyword.
- About half the top slots are ads (6 of the first 11 for `sunscreen` at 110017): owner chose organic presence as the board's first sort.

Fixtures: `$CLAUDE_JOB_DIR/tmp/sw/android/app/src/test/resources/sweep/{r0,r1,r2,r3,n5,n6}.json` (copied into the repo in Task 4).

---

### Task 2 (Claude with the Sheets connector, owner OK first): Sweep Log, Brands and Sweep Board tabs

**Files:** none in the repo. Live sheet only.

**Interfaces:**
- Produces: tab `Sweep Log` (row 1 = the 23 headers below), tab `Brands` (row 1 = `Alias`, `Brand`, `Category`; data from row 2), tab `Sweep Board`. Task 3's schema check reads these header rows exactly.

- [ ] **Step 1: Show the owner the layout and seed list, and wait for OK**

Show: the three tabs below, and the Brands seed list. Change nothing before the owner says yes.

- [ ] **Step 2: Create `Sweep Log`**

Add a sheet `Sweep Log`. Row 1, A1:W1:

`Timestamp | Source | Keyword | Region | City | PIN code | Platform | Category | Area | Slot | Product | Size | Selling price (Rs) | MRP (Rs) | Sponsored? (Y/N) | In stock? (Y/N) | Brand | Matched alias | Read | Notes | Screenshot | Run ID | Check key`

Freeze row 1. No formulas on this tab.

- [ ] **Step 3: Create `Brands` and seed it**

Add a sheet `Brands`. A1:C1 = `Alias | Brand | Category`. Rows from 2, Category `Beauty & personal care` on every row:

| Alias | Brand |
|---|---|
| lacto calamine | Lacto Calamine |
| dot & key | Dot & Key |
| hyphen | Hyphen |
| minimalist | Minimalist |
| the derma co | The Derma Co |
| foxtale | Foxtale |
| dr sheth | Dr. Sheth's |
| aqualogica | Aqualogica |
| biluma | Biluma |
| beauty of joseon | Beauty of Joseon |
| re'equil | Re'equil |
| vaseline | Vaseline |
| neutrogena | Neutrogena |
| lakme | Lakme |
| la shield | La Shield |
| cetaphil | Cetaphil |
| deconstruct | Deconstruct |
| pilgrim | Pilgrim |
| plum | Plum |
| mamaearth | Mamaearth |
| wishcare | WishCare |
| bioderma | Bioderma |
| nivea | Nivea |
| lotus herbals | Lotus Herbals |
| suncros | Suncros |
| fixderma | Fixderma |
| sebamed | Sebamed |

E1: `To resolve: Sweep Log products marked (unmapped), (ambiguous) or (check)`. E2:

```
=IFERROR(SORT(UNIQUE(FILTER({'Sweep Log'!K2:K,'Sweep Log'!Q2:Q,'Sweep Log'!R2:R}, LEFT('Sweep Log'!Q2:Q,1)="("))),"none")
```

(The bridge reads only A:C, from row 2.)

- [ ] **Step 4: Create `Sweep Board`**

Add a sheet `Sweep Board`.

- Z1 `Sweep runs`; Z2: `=IFERROR(SORT(FILTER(Runs!A2:A, LEFT(Runs!B2:B,7)="Sweep: "),1,FALSE),"")`
- A1 `Sweep run`; B1: data validation, list from range `Z2:Z`, reject other input.
- A2 `Keyword`; B2: `=IFERROR(MID(XLOOKUP(B1,Runs!A2:A,Runs!B2:B),8,200),"")`
- A3 `Top N read`; B3: `=TOPN`
- A4 `PINs planned`; B4: `=IFERROR(XLOOKUP(B1,Runs!A2:A,Runs!D2:D),"")`
- A5 `PINs Complete`; B5: `=IFERROR(ROWS(UNIQUE(FILTER('Sweep Log'!F2:F,'Sweep Log'!V2:V=B1,'Sweep Log'!S2:S="Complete"))),0)`
- A6 `PINs Partial`; B6: `=IFERROR(ROWS(UNIQUE(FILTER('Sweep Log'!F2:F,'Sweep Log'!V2:V=B1,'Sweep Log'!S2:S="Partial"))),0)`
- A7 `PINs Failed`; B7: `=IFERROR(XLOOKUP(B1,Runs!A2:A,Runs!F2:F),"")`
- A8 `Slots to resolve`; B8: `=COUNTIFS('Sweep Log'!V2:V,B1,'Sweep Log'!Q2:Q,"(*)")`
- A9: `=IF(B8>0,"Board incomplete: resolve these first (Brands tab, column E)","")`
- A10: `Only Complete PINs count toward presence and not-seen. "Not seen in top N for this keyword" is not a distribution gap: the brand may be sold there, below slot N, under another keyword, or out of stock and hidden.`
- A12:K12: `Brand | Organic: seen at (Complete PINs) | Best organic slot | Seen at (Complete PINs) | Complete PINs | Best slot | Average slot | Not seen in top N for this keyword | Sponsored slots | All slots | Ad share`
- A13:

```
=LET(rid,$B$1, run,'Sweep Log'!V2:V, pin,'Sweep Log'!F2:F, br,'Sweep Log'!Q2:Q, slot,'Sweep Log'!J2:J, ad,'Sweep Log'!O2:O, rd,'Sweep Log'!S2:S,
 cat, IFERROR(INDEX(FILTER(Keywords!A4:A, LOWER(Keywords!B4:B)=LOWER($B$2), Keywords!C4:C="Generic", Keywords!D4:D="", Keywords!E4:E="Y"),1),""),
 comp, IFERROR(UNIQUE(FILTER(pin, run=rid, rd="Complete")),"-"),
 roster, IFERROR(FILTER(Brands!B2:B, Brands!C2:C=cat, Brands!B2:B<>""),"-"),
 seen, IFERROR(FILTER(br, run=rid, LEFT(br,1)<>"("),"-"),
 b, IFERROR(UNIQUE(FILTER(VSTACK(roster,seen), VSTACK(roster,seen)<>"-")),""),
 org, MAP(b, LAMBDA(x, IFERROR(ROWS(UNIQUE(FILTER(pin, run=rid, rd="Complete", br=x, ad="N"))),0))),
 borg, MAP(b, LAMBDA(x, IFERROR(MIN(FILTER(slot, run=rid, rd="Complete", br=x, ad="N")),""))),
 pres, MAP(b, LAMBDA(x, IFERROR(ROWS(UNIQUE(FILTER(pin, run=rid, rd="Complete", br=x))),0))),
 ncomp, MAP(b, LAMBDA(x, $B$5)),
 best, MAP(b, LAMBDA(x, IFERROR(MIN(FILTER(slot, run=rid, rd="Complete", br=x)),""))),
 avg, MAP(b, LAMBDA(x, IFERROR(ROUND(AVERAGE(FILTER(slot, run=rid, rd="Complete", br=x)),1),""))),
 notseen, MAP(b, LAMBDA(x, IFERROR(TEXTJOIN(", ",TRUE, FILTER(comp, ISNA(MATCH(comp, IFERROR(FILTER(pin, run=rid, rd="Complete", br=x),"-"),0)))),""))),
 sp, MAP(b, LAMBDA(x, COUNTIFS(run,rid,br,x,ad,"Y"))),
 tot, MAP(b, LAMBDA(x, COUNTIFS(run,rid,br,x))),
 share, MAP(sp, tot, LAMBDA(s,t, IF(t=0,"",s/t))),
 IF(rid="","Pick a sweep run in B1",
  IF(AND(ROWS(b)=1, INDEX(b,1,1)=""), "No brands for this run: add the category's brands to the Brands tab",
  SORT(HSTACK(b, org, borg, pres, ncomp, best, avg, notseen, sp, tot, share), 2, FALSE, 4, FALSE, 7, TRUE))))
```

Format K13:K as percent.

- [ ] **Step 5: Verify the board with temporary rows, then remove them**

Write 6 temporary rows to `Sweep Log` A2:W7 for Run ID `2000-01-01 00:00` and a temporary Runs row (`2000-01-01 00:00 | Sweep: sunscreen | Delhi NCR | 3 | 3 | 0 | Complete`), using PINs 110017, 560034 and 999999 as plain text, region `Delhi NCR`, keyword `sunscreen`, category `Beauty & personal care`:

| PIN | Read | Slot | Brand | Sponsored |
|---|---|---|---|---|
| 110017 | Complete | 1 | Dot & Key | Y |
| 110017 | Complete | 2 | Minimalist | N |
| 560034 | Complete | 1 | Minimalist | N |
| 560034 | Complete | 2 | (unmapped) | N |
| 999999 | Partial | 1 | Dot & Key | N |
| 999999 | Partial | 2 | Hyphen | Y |

Pick `2000-01-01 00:00` in B1 and expect:
- B5 = 2, B6 = 1, B8 = 1, A9 shows "Board incomplete".
- Minimalist first: organic 2, best organic 1, seen 2 of 2, best 1, average 1.5, not seen blank, ads 0/2.
- Dot & Key: organic 0, seen 1 of 2, best 1, not seen `560034`, sponsored 1 of 2 slots, ad share 50%.
- Hyphen: seen 0 (only on the Partial PIN), sponsored 1 of 1.
- Every other roster brand listed with 0.
- Brands E2 lists the `(unmapped)` product.

Then check the all-failed case: set the temporary Runs row to `3 | 0 | 3 | Complete` and clear the 6 Sweep Log rows' Run ID (V) so no row matches. Expect: B5 = 0, B6 = 0, B7 = 3, and the table lists every roster brand of Beauty & personal care with 0 (the category comes from Keywords, not from the rows).

Fix any formula that disagrees (record the fixed formula in the progress ledger), then delete the 6 rows and the Runs row (check each holds Run ID `2000-01-01 00:00` first) and set B1 back to blank.

---

### Task 3: bridge: Sweep Log rows, Brands in setup, typed sweep runs

**Files:**
- Modify: `bridge/Lib.js`, `bridge/Code.js`, `scripts/bridge/check_rows.js`
- Test: `bridge/test/lib.test.js`

**Interfaces:**
- Produces: `buildContext(prospectRows, regionRows, keywordRows, topN)` (ctx gains `pins["<region>|<PIN>"] = {area, search}` and `topN`); `LIB_TABS["Sweep Log"]` (width 23, keyIdx 22, runIdx 21); `LIB_READ_TABS["Brands"]`; setup reply gains `brands: [{Alias, Brand, Category}]`; Runs accepts `Sweep: <keyword>`.

- [ ] **Step 1: Apply the tests first and watch them fail**

Apply only the `bridge/test/lib.test.js` hunks of the patch in Step 3 (`git apply --include='bridge/test/*' <patch>`), then run `cd bridge && node --test`. Expected: the new sweep tests fail (unknown tab `Sweep Log`, `LIB_READ_TABS.Brands` undefined).

- [ ] **Step 2: Save the patch**

Save the patch in Step 3 as `/tmp/t3.patch` (use `$CLAUDE_JOB_DIR/tmp` if set).

- [ ] **Step 3: Apply the implementation**

`git apply --exclude='bridge/test/*' t3.patch`. The full patch (tests included):

```diff
diff --git a/bridge/Code.js b/bridge/Code.js
index 149eeb8..275b2f8 100644
--- a/bridge/Code.js
+++ b/bridge/Code.js
@@ -72,15 +72,16 @@ function schemaProblems(ss, tabs) {
   return null;
 }
 
-var ALL_TABS = ["Availability Log", "Competitor Availability Log", "Search Log", "Runs", "Prospects", "Keywords", "Regions & PINs"];
+var ALL_TABS = ["Availability Log", "Competitor Availability Log", "Search Log", "Runs", "Sweep Log", "Prospects", "Keywords",
+  "Regions & PINs", "Brands"];
 
 function readContextRows(ss) {
-  var pr = sheetOf(ss, "Prospects"), rg = sheetOf(ss, "Regions & PINs"), kw = sheetOf(ss, "Keywords");
+  var pr = sheetOf(ss, "Prospects"), rg = sheetOf(ss, "Regions & PINs"), kw = sheetOf(ss, "Keywords"), br = sheetOf(ss, "Brands");
   function from(sh, first, lastCol) {
     var n = sh.getLastRow() - first + 1;
     return n > 0 ? sh.getRange(first, 1, n, colIndex(lastCol) + 1).getDisplayValues() : [];
   }
-  return { prospects: from(pr, 5, "AQ"), regions: from(rg, 4, "K"), keywords: from(kw, 4, "F") };
+  return { prospects: from(pr, 5, "AQ"), regions: from(rg, 4, "K"), keywords: from(kw, 4, "F"), brands: from(br, 2, "C") };
 }
 
 function today() { return Utilities.formatDate(new Date(), "Asia/Kolkata", "yyyy-MM-dd"); }
@@ -115,6 +116,7 @@ function setupOp() {
     prospects: objects(LIB_READ_TABS["Prospects"].headers, c.prospects.filter(function (r) { return r[18] === "Ready for audit"; })),
     keywords: objects(LIB_READ_TABS["Keywords"].headers, c.keywords),
     regions: objects(LIB_READ_TABS["Regions & PINs"].headers, c.regions),
+    brands: objects(LIB_READ_TABS["Brands"].headers, c.brands),
     today: counts.todayCounts
   };
 }
@@ -129,7 +131,7 @@ function appendOp(tab, rows) {
     if (bad) return bad;
     var t = LIB_TABS[tab], sh = sheetOf(ss, tab);
     var c = readContextRows(ss);
-    var ctx = buildContext(c.prospects, c.regions, c.keywords);
+    var ctx = buildContext(c.prospects, c.regions, c.keywords, ss.getRangeByName("TOPN").getValue());
     var full = readAll(sh, colLetter(t.headers.length - 1));
     var sheetKeyCol = tab === "Search Log" ? colIndex("W") : t.keyIdx;
     var existingKeys = full.slice(1).map(function (r) { return r[sheetKeyCol]; }).filter(Boolean);
diff --git a/bridge/Lib.js b/bridge/Lib.js
index 11bb31e..ee10765 100644
--- a/bridge/Lib.js
+++ b/bridge/Lib.js
@@ -30,10 +30,18 @@ var LIB_TABS = {
       "Run date (auto)", "Status (auto)", "Check (auto)"],
     width: 7, ranges: [["A", "G"]], firstRow: 2, keyIdx: 0, runIdx: 0,
     formulaCells: ["H1", "I1", "J1"]
+  },
+  // Category sweep (docs/superpowers/specs/2026-12-07-category-sweep-design.md section 5): one row per slot.
+  "Sweep Log": {
+    headers: ["Timestamp", "Source", "Keyword", "Region", "City", "PIN code", "Platform", "Category", "Area", "Slot",
+      "Product", "Size", "Selling price (Rs)", "MRP (Rs)", "Sponsored? (Y/N)", "In stock? (Y/N)", "Brand",
+      "Matched alias", "Read", "Notes", "Screenshot", "Run ID", "Check key"],
+    width: 23, ranges: [["A", "W"]], firstRow: 2, keyIdx: 22, runIdx: 21, itemIdx: 9,
+    formulaCells: []
   }
 };
 
-var LIB_LOG_TABS = ["Availability Log", "Competitor Availability Log", "Search Log"];
+var LIB_LOG_TABS = ["Availability Log", "Competitor Availability Log", "Search Log", "Sweep Log"];
 
 var LIB_READ_TABS = {
   "Prospects": {
@@ -58,6 +66,11 @@ var LIB_READ_TABS = {
     headerRow: 3, lastCol: "K",
     headers: ["Region", "City", "Tier", "PIN code", "Area", "Availability checks? (Y/N)", "Search checks? (Y/N)",
       "Blinkit serves? (Y/N)", "Zepto serves? (Y/N)", "Instamart serves? (Y/N)", "Last verified"]
+  },
+  // Sweep brand aliases and the category's candidate roster (sweep spec 6). Read only.
+  "Brands": {
+    headerRow: 1, lastCol: "C",
+    headers: ["Alias", "Brand", "Category"]
   }
 };
 
@@ -100,8 +113,8 @@ var LIB_TIERS = ["", "High", "Medium", "Low"];
 var LIB_TS_RE = /^\d{4}-\d{2}-\d{2} ([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
 var LIB_BANNED = /[;*?~]/;
 
-function buildContext(prospectRows, regionRows, keywordRows) {
-  var ctx = { prospects: {}, regions: {}, keywords: [] };
+function buildContext(prospectRows, regionRows, keywordRows, topN) {
+  var ctx = { prospects: {}, regions: {}, keywords: [], pins: {}, topN: topN };
   prospectRows.forEach(function (r) {
     if (!r[0]) return;
     ctx.prospects[r[0]] = {
@@ -115,6 +128,7 @@ function buildContext(prospectRows, regionRows, keywordRows) {
   regionRows.forEach(function (r) {
     if (!r[0] || !r[3]) return;
     (ctx.regions[r[0]] = ctx.regions[r[0]] || {})[String(r[3])] = r[1];
+    ctx.pins[r[0] + "|" + String(r[3])] = { area: r[4], search: r[6] === "Y" }; // by region and PIN
   });
   keywordRows.forEach(function (r) {
     if (!r[1]) return;
@@ -152,6 +166,7 @@ function validateRow(tab, row, ctx) {
   });
   if (!isRunId(row[t.runIdx])) why.push("Run ID must be YYYY-MM-DD HH:MM and a real date");
   if (tab === "Runs") return why.concat(validateRun(row, ctx));
+  if (tab === "Sweep Log") return why.concat(validateSweep(row, ctx));
 
   if (!LIB_TS_RE.test(String(row[0]))) why.push("Timestamp must be YYYY-MM-DD HH:MM[:SS]");
   if (row[1] !== "App") why.push("Source must be App");
@@ -207,15 +222,72 @@ function validateSearch(row, ctx, p, why) {
   if (LIB_TIERS.indexOf(row[16]) < 0) why.push("Search volume tier must be High, Medium, Low or blank");
 }
 
+/** Active generic keywords for every prospect of a category, matching [kw] (case ignored): what a sweep may search. */
+function sweepKeywords(ctx, kw) {
+  return ctx.keywords.filter(function (k) {
+    return k.active === "Y" && k.type === "Generic" && k.prospect === "" &&
+      String(k.keyword).toLowerCase() === String(kw).toLowerCase();
+  });
+}
+
+function validateSweep(row, ctx) {
+  var why = [];
+  if (!LIB_TS_RE.test(String(row[0]))) why.push("Timestamp must be YYYY-MM-DD HH:MM[:SS]");
+  if (row[1] !== "App") why.push("Source must be App");
+  var kws = sweepKeywords(ctx, row[2]);
+  if (!kws.length) why.push(row[2] + " is not an active generic keyword for all prospects of a category");
+  else if (!kws.some(function (k) { return k.category === row[7]; })) why.push(row[2] + " is not a keyword of " + row[7]);
+  var region = ctx.regions[row[3]], pin = ctx.pins[row[3] + "|" + String(row[5])];
+  if (!region) why.push("unknown region " + row[3]);
+  else if (typeof row[5] !== "string" || !/^\d{6}$/.test(row[5])) why.push("PIN code must be 6 digits as text");
+  else if (!(row[5] in region)) why.push("PIN " + row[5] + " is not in " + row[3]);
+  else {
+    if (region[row[5]] !== row[4]) why.push("City " + row[4] + " does not match PIN " + row[5]);
+    if (!pin.search) why.push("PIN " + row[5] + " has Search checks = N");
+    if (pin.area !== row[8]) why.push("Area must be " + pin.area + " for PIN " + row[5]);
+  }
+  if (LIB_PLATFORMS.indexOf(row[6]) < 0) why.push("Platform must be Blinkit or Zepto");
+  if (!isInt(row[9], 1) || !(row[9] <= ctx.topN)) why.push("Slot must be a whole number from 1 to " + ctx.topN + " (TOPN)");
+  if (typeof row[10] !== "string" || row[10].trim() === "") why.push("Product must not be empty");
+  if (typeof row[11] !== "string") why.push("Size must be text");
+  if (!yn(row[14], false)) why.push("Sponsored must be Y or N");
+  if (!yn(row[15], false)) why.push("In stock must be Y or N");
+  if (blank(row[12])) {
+    if (row[15] !== "N") why.push("Selling price may be blank only when In stock = N");
+    if (!blank(row[13])) why.push("MRP must be blank when Selling price is blank");
+  } else {
+    if (!isNum(row[12], 0) || row[12] === 0) why.push("Selling price must be a number above 0");
+    if (!isNum(row[13], 0) || row[13] === 0) why.push("MRP must be a number above 0");
+    else if (isNum(row[12], 0) && row[13] < row[12]) why.push("MRP below Selling price");
+  }
+  if (typeof row[16] !== "string" || row[16].trim() === "") why.push("Brand must not be empty");
+  if (row[18] !== "Complete" && row[18] !== "Partial") why.push("Read must be Complete or Partial");
+  var key = [row[21], row[6], row[5], row[9]].join("|");
+  if (row[22] !== key) why.push("Check key must be " + key);
+  return why;
+}
+
 function validateRun(row, ctx) {
   var why = [];
-  var names = String(row[1]).split("; ");
+  var subject = String(row[1]);
+  if (subject.indexOf("Sweep: ") === 0) { // a category sweep's run (sweep spec 5): typed subject, no prospects
+    if (ctx.prospects[subject]) why.push("a prospect is named like a sweep: " + subject);
+    if (!sweepKeywords(ctx, subject.slice(7)).length) why.push(subject + " does not name an active generic keyword");
+    return why.concat(validateRunCounts(row, ctx));
+  }
+  var names = subject.split("; ");
   names.forEach(function (n) {
+    if (/^Sweep:/i.test(n)) { why.push("prospect name " + n + " must not start with Sweep:"); return; }
     var p = ctx.prospects[n];
     if (!p) { why.push("unknown prospect " + n); return; }
     if (LIB_BANNED.test(n)) why.push("prospect name " + n + " has a banned character (; * ? ~)");
     if (p.regions.indexOf(row[2]) < 0) why.push(n + " is not audited in " + row[2]);
   });
+  return why.concat(validateRunCounts(row, ctx));
+}
+
+function validateRunCounts(row, ctx) {
+  var why = [];
   if (!ctx.regions[row[2]]) why.push("unknown region " + row[2]);
   if (!isInt(row[3], 1)) why.push("Planned checks must be a whole number >= 1");
   if (!isInt(row[4], 0)) why.push("Done must be a whole number >= 0");
@@ -230,7 +302,7 @@ function validateRun(row, ctx) {
   return why;
 }
 
-var LIB_SHEET_RUN_COL = { "Availability Log": 16, "Competitor Availability Log": 17, "Search Log": 21 };
+var LIB_SHEET_RUN_COL = { "Availability Log": 16, "Competitor Availability Log": 17, "Search Log": 21, "Sweep Log": 21 };
 
 function fail(error, details) { return { ok: false, error: error, details: details }; }
 
diff --git a/bridge/test/lib.test.js b/bridge/test/lib.test.js
index d2cb3b0..ff16291 100644
--- a/bridge/test/lib.test.js
+++ b/bridge/test/lib.test.js
@@ -25,6 +25,11 @@ test("write tabs carry the headers recorded after milestone 2", () => {
   assert.equal(L.LIB_READ_TABS["Regions & PINs"].headers.length, 11);
   assert.equal(L.LIB_TABS["Search Log"].headers[21], "Run ID");
   assert.equal(L.LIB_TABS["Search Log"].width, 19);
+  assert.equal(L.LIB_TABS["Sweep Log"].headers.length, 23);
+  assert.equal(L.LIB_TABS["Sweep Log"].headers[6], "Platform"); // the daily limit counts by this column
+  assert.equal(L.LIB_TABS["Sweep Log"].headers[21], "Run ID");
+  assert.deepEqual(L.LIB_READ_TABS["Brands"].headers, ["Alias", "Brand", "Category"]);
+  assert.ok(L.LIB_LOG_TABS.indexOf("Sweep Log") >= 0);
 });
 
 test("isRunId: format and real date", () => {
@@ -58,7 +63,7 @@ function ctx() {
     [["Beauty & personal care", "sunscreen", "Generic", "", "Y", "Medium"],
      ["Beauty & personal care", "retired term", "Generic", "", "N", ""],
      ["Beauty & personal care", "fixture serum", "Own brand", FIX, "Y", "Low"],
-     ["Beauty & personal care", "old fixture term", "Own brand", FIX, "N", ""]]);
+     ["Beauty & personal care", "old fixture term", "Own brand", FIX, "N", ""]], 10);
 }
 const RID = "2026-12-05 09:00";
 function key(platform, pin, item) { return [RID, platform, pin, item, FIX].join("|"); }
@@ -264,3 +269,109 @@ test("planAppend: the same Run ID twice in one request with different values con
   r = plan({ tab: "Runs", rows: [runRow(), runRow()], runLogCounts: { [RID]: 5 } });
   assert.deepEqual(r.written, [RID]); assert.deepEqual(r.skipped, [RID]);
 });
+
+// ---- Category sweep (docs/superpowers/specs/2026-12-07-category-sweep-design.md section 5)
+
+function swRow(over) {
+  const r = ["2026-12-05 09:04", "App", "sunscreen", "Delhi NCR", "Delhi", "110017", "Blinkit", "Beauty & personal care",
+    "Malviya Nagar / Saket", 1, "Dot & Key Watermelon Cooling Sunscreen", "50 g", 299, 349, "Y", "Y", "Dot & Key",
+    "dot & key", "Complete", "", "110017.png", RID, [RID, "Blinkit", "110017", 1].join("|")];
+  return Object.assign(r, over || {});
+}
+function sweepRun(over) {
+  const r = [RID, "Sweep: sunscreen", "Delhi NCR", 2, 1, 1, "Complete"];
+  return Object.assign(r, over || {});
+}
+
+test("sweep: valid rows pass, including out of stock with blank prices and marker brands", () => {
+  assert.equal(reasons("Sweep Log", swRow()), "");
+  assert.equal(reasons("Sweep Log", swRow({ 12: "", 13: "", 15: "N", 16: "(unmapped)", 17: "", 18: "Partial",
+    19: "Read stopped: row alignment lost" })), "");
+  assert.equal(reasons("Sweep Log", swRow({ 9: 10, 22: [RID, "Blinkit", "110017", 10].join("|") })), "");
+  assert.equal(reasons("Runs", sweepRun()), "");
+});
+
+test("sweep: each Sweep Log rule rejects with its reason", () => {
+  const cases = [
+    [swRow({ 0: "05/12/2026" }), /Timestamp/],
+    [swRow({ 1: "Manual" }), /Source must be App/],
+    [swRow({ 2: "retired term" }), /not an active generic keyword/],
+    [swRow({ 2: "fixture serum" }), /not an active generic keyword/],
+    [swRow({ 7: "Health & supplements" }), /not a keyword of Health/],
+    [swRow({ 3: "Atlantis" }), /unknown region/],
+    [swRow({ 5: 110017 }), /6 digits as text/],
+    [swRow({ 5: "560034", 22: [RID, "Blinkit", "560034", 1].join("|") }), /PIN 560034 is not in Delhi NCR/],
+    [swRow({ 4: "Noida" }), /City/],
+    [swRow({ 8: "Saket" }), /Area must be/],
+    [swRow({ 6: "Instamart", 22: [RID, "Instamart", "110017", 1].join("|") }), /Platform/],
+    [swRow({ 9: 0, 22: [RID, "Blinkit", "110017", 0].join("|") }), /Slot must be a whole number from 1 to 10/],
+    [swRow({ 9: 11, 22: [RID, "Blinkit", "110017", 11].join("|") }), /Slot/],
+    [swRow({ 9: 1.5, 22: [RID, "Blinkit", "110017", 1.5].join("|") }), /Slot/],
+    [swRow({ 10: " " }), /Product/],
+    [swRow({ 14: "yes" }), /Sponsored/],
+    [swRow({ 15: "" }), /In stock/],
+    [swRow({ 12: "" }), /blank only when In stock = N/],
+    [swRow({ 12: "", 15: "N" }), /MRP must be blank/],
+    [swRow({ 12: 0 }), /Selling price must be a number above 0/],
+    [swRow({ 13: "Rs 349" }), /MRP must be a number/],
+    [swRow({ 13: 199 }), /MRP below Selling price/],
+    [swRow({ 16: "" }), /Brand/],
+    [swRow({ 18: "Done" }), /Read/],
+    [swRow({ 22: "wrong" }), /Check key/],
+    [swRow({ 21: "bad id" }), /Run ID/]
+  ];
+  for (const [row, re] of cases) assert.match(reasons("Sweep Log", row), re, String(re));
+});
+
+test("sweep: a PIN with Search checks = N is refused", () => {
+  const c = ctx();
+  c.pins["Delhi NCR|110017"].search = false;
+  assert.match(L.validateRow("Sweep Log", swRow(), c).join(" | "), /Search checks = N/);
+});
+
+test("sweep: PIN details are read for the row's region, not another region with the same PIN", () => {
+  const c = L.buildContext([],
+    [["Delhi NCR", "Delhi", "Tier 1", "110017", "Malviya Nagar / Saket", "Y", "Y", "", "", "", ""],
+     ["Mumbai", "Mumbai", "Tier 1", "110017", "Elsewhere", "Y", "N", "", "", "", ""]],
+    [["Beauty & personal care", "sunscreen", "Generic", "", "Y", "Medium"]], 10);
+  assert.equal(L.validateRow("Sweep Log", swRow(), c).join(" | "), "");
+});
+
+test("sweep: Slot follows TOPN", () => {
+  const c = ctx();
+  c.topN = 5;
+  assert.match(L.validateRow("Sweep Log", swRow({ 9: 6, 22: [RID, "Blinkit", "110017", 6].join("|") }), c).join(" | "), /1 to 5/);
+});
+
+test("sweep: Runs subject is typed, never taken for a prospect", () => {
+  assert.match(reasons("Runs", sweepRun({ 1: "Sweep: retired term" })), /does not name an active generic keyword/);
+  assert.match(reasons("Runs", sweepRun({ 2: "Atlantis" })), /unknown region/);
+  assert.match(reasons("Runs", sweepRun({ 6: "Partial" })), /Status must be Complete/);
+  const c = ctx();
+  c.prospects["Sweep:Co"] = Object.assign({}, c.prospects[FIX]);
+  assert.match(L.validateRow("Runs", sweepRun({ 1: "Sweep:Co" }), c).join(" | "), /must not start with Sweep:/);
+  c.prospects["Sweep: sunscreen"] = Object.assign({}, c.prospects[FIX]);
+  assert.match(L.validateRow("Runs", sweepRun(), c).join(" | "), /named like a sweep/);
+});
+
+test("sweep end to end: append, retry skips by key, daily limit counts sweep rows, Runs closes only with them", () => {
+  const rows = [swRow(), swRow({ 9: 2, 10: "Biluma UVA & UVB Sunscreen", 16: "(unmapped)", 17: "",
+    22: [RID, "Blinkit", "110017", 2].join("|") })];
+  let r = plan({ tab: "Sweep Log", rows, lastUsedRow: 1 });
+  assert.equal(r.ok, true);
+  assert.deepEqual(r.written, rows.map((x) => x[22]));
+  assert.equal(r.data[0].range, "'Sweep Log'!A2:W3");
+  r = plan({ tab: "Sweep Log", rows, existingKeys: rows.map((x) => x[22]), lastUsedRow: 3 });
+  assert.equal(r.ok, true); assert.deepEqual(r.skipped, rows.map((x) => x[22])); assert.deepEqual(r.data, []);
+  r = plan({ tab: "Sweep Log", rows, todayCounts: { Blinkit: 99 } });
+  assert.equal(r.error, "over_cap");
+
+  const sheet = [L.LIB_TABS["Sweep Log"].headers].concat(rows.map((x) => x.map(String)));
+  const counts = L.countLogs({ "Sweep Log": sheet }, "2026-12-05");
+  assert.deepEqual(counts.todayCounts, { Blinkit: 2 });
+  assert.deepEqual(counts.runLogCounts, { [RID]: 2 });
+  r = plan({ tab: "Runs", rows: [sweepRun()], runLogCounts: counts.runLogCounts });
+  assert.equal(r.ok, true);
+  r = plan({ tab: "Runs", rows: [sweepRun()], runLogCounts: {} });
+  assert.equal(r.error, "incomplete_run");
+});
diff --git a/scripts/bridge/check_rows.js b/scripts/bridge/check_rows.js
index 61f360b..2bad60c 100644
--- a/scripts/bridge/check_rows.js
+++ b/scripts/bridge/check_rows.js
@@ -1,5 +1,6 @@
-// Runs rows written by the Android unit tests (RowsTest) through the bridge's own validation.
+// Runs rows written by the Android unit tests (RowsTest, SweepTest) through the bridge's own validation.
 // Usage: node scripts/bridge/check_rows.js android/app/build/rows-sample.json
+//        node scripts/bridge/check_rows.js android/app/build/sweep-rows-sample.json
 const L = require("../../bridge/Lib.js");
 const fs = require("fs");
 
@@ -12,7 +13,7 @@ prospect[28] = "Test Rival Sunscreen 50g (fictional)";
 const ctx = L.buildContext([prospect],
   [["Delhi NCR", "Delhi", "Tier 1", "110017", "Malviya Nagar / Saket", "Y", "Y", "", "", "", ""],
    ["Bengaluru", "Bengaluru", "Tier 1", "560034", "Koramangala", "Y", "Y", "", "", "", ""]],
-  [["Beauty & personal care", "sunscreen", "Generic", "", "Y", "Medium"]]);
+  [["Beauty & personal care", "sunscreen", "Generic", "", "Y", "Medium"]], 10);
 
 const rows = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
 let bad = 0;
```

- [ ] **Step 4: Run the tests**

Run: `cd bridge && node --test`. Expected: `ℹ pass 31`, `ℹ fail 0`. Run `node --check bridge/Code.js`. Expected: no output.

- [ ] **Step 5: Commit**

```bash
git add bridge/Lib.js bridge/Code.js bridge/test/lib.test.js scripts/bridge/check_rows.js
git commit -m "Bridge: Sweep Log rows, Brands in setup, typed Sweep runs (category sweep)"
```

- [ ] **Step 6 (Claude, after Task 2): redeploy and smoke-test**

From `bridge/`: `clasp push -f`, then `clasp deploy -i $(sed -n 's/^# deployment //p' .env)`. Wait 20 s. Call `setup` the same way as the earlier smoke test (never print the secret). Expected: `ok: true`, `headers` lists `Sweep Log` and `Brands` as `ok`, `brands` holds the seeded rows, `settings.topN` = 10.

---

### Task 4: app: sweep logic (rows, slots, brands, plan, read loop)

**Files:**
- Modify: `android/.../Matcher.kt`, `Model.kt`, `Rows.kt`, `Blinkit.kt`, `Reader.kt`
- Create: `android/.../Sweep.kt`, `android/app/src/test/resources/sweep/{r0,r1,r2,r3,n5,n6}.json`
- Test: `android/app/src/test/java/com/shubhamkr/blowup/SweepTest.kt`

**Interfaces:**
- Consumes: `Card`, `N`, `parseCards`, `Keyword`, `Pin`, `Setup`, `PLATFORM`, `runRow` (existing).
- Produces:
  - `data class BrandAlias(alias, brand, category)`; `Setup.brands: List<BrandAlias>`.
  - `parseCardNodes(nodes): List<Pair<N, Card>>`.
  - `data class Seen(card, topCut)`; `screenRows(nodes): List<List<Seen>>`; `enum Join { ADDED, NO_PROGRESS, LOST, AMBIGUOUS }`; `class Slots { join(screen): Join; count; take(n): List<Card> }`.
  - `resolveBrand(name, aliases): Pair<String, String>`; `UNMAPPED`, `AMBIGUOUS`, `CHECK`.
  - `sweepKeywords(setup): List<Keyword>`; `data class SweepPlan(keyword, region, pins, problems, remainingCap, minutes)`; `sweepPlan(setup, region, keyword)`.
  - `data class SweepRead(slots, complete, note)`.
  - `const val SWEEP = "Sweep Log"`; `sweepKey(runId, pin, slot)`; `sweepRows(ts, runId, keyword, pin, read, aliases, shot): List<List<Any>>`.
  - `Blinkit.sweep(q, firstScreen: () -> Unit = {}): SweepRead`; `Reader.nudge()`.

- [ ] **Step 1: Copy the fixtures**

```bash
mkdir -p android/app/src/test/resources/sweep
cp $CLAUDE_JOB_DIR/tmp/sw/android/app/src/test/resources/sweep/*.json android/app/src/test/resources/sweep/
ls android/app/src/test/resources/sweep   # n5 n6 r0 r1 r2 r3 (.json)
```

- [ ] **Step 2: Apply the test file first and watch it fail**

Save the patch in Step 3 as `t4.patch`; `git apply --include='android/app/src/test/*' t4.patch`; run `cd android && ./gradlew testDebugUnitTest`. Expected: compile errors (`Slots`, `screenRows`, `resolveBrand`, `sweepRows`, `BrandAlias` unresolved).

- [ ] **Step 3: Apply the implementation**

`git apply --exclude='android/app/src/test/*' t4.patch`. The full patch:

```diff
diff --git a/android/app/src/main/java/com/shubhamkr/blowup/Blinkit.kt b/android/app/src/main/java/com/shubhamkr/blowup/Blinkit.kt
index 4c3ccd0..440c6ec 100644
--- a/android/app/src/main/java/com/shubhamkr/blowup/Blinkit.kt
+++ b/android/app/src/main/java/com/shubhamkr/blowup/Blinkit.kt
@@ -15,6 +15,16 @@ object BlinkitLabels {
     val POPUPS = arrayOf("Skip login", "Ok, got it!", "Close")
     /** Nodes whose bottom edge is above this (px, phone layout 1080x2400) form the header; the search bar (y 316+) is below it. */
     const val HEADER_MAX_Y = 300
+    /** Search results scroll under the search bar: a card whose top is at or above this is cut and may have lost its Ad badge. */
+    const val LIST_TOP_Y = 258
+    /** Cards cut to under this height are ignored on that screen (sweep row reading); rows are about 920 px tall. */
+    const val MIN_ROW_PX = 300
+    /** Shown above results when Blinkit had nothing for the query and shows other products instead. */
+    const val FALLBACK = "Showing results for"
+    /** Sweep scroll: a slow swipe up (1.5 s) moves the results about 470 px with no fling (calibration 2026-12-07). */
+    const val NUDGE_X = 540f
+    const val NUDGE_FROM_Y = 1900f
+    const val NUDGE_TO_Y = 1400f
 }
 
 /** Blinkit steps (spec 5). Throws Blocked / NotInFront / Unrecognised; the runner decides what they mean for the run. */
@@ -62,6 +72,37 @@ class Blinkit(private val r: Reader, private val topN: Int) {
         return seen.values.take(topN)
     }
 
+    /**
+     * Category sweep read (sweep spec 4): N slots in reading order, joined screen by screen. Stops as Partial when the
+     * rows cannot be joined in exactly one way, or after three scrolls add nothing. [firstScreen] runs once, on the
+     * first screen of results (the PIN's screenshot).
+     */
+    fun sweep(q: String, firstScreen: () -> Unit = {}): SweepRead {
+        openSearch()
+        if (!r.type(q)) throw Unrecognised("search field")
+        if (r.keyboardShown()) r.back()
+        if (!r.waitFor(10_000) { parseCards(r.snapshot()).isNotEmpty() }) {
+            blockReason(r.texts())?.let { throw Blocked(it) }
+            return SweepRead(emptyList(), false, "No results read")
+        }
+        if (r.texts().any { it.startsWith(L.FALLBACK) }) return SweepRead(emptyList(), false, "Blinkit showed other products (no results for \"$q\")")
+        val slots = Slots()
+        var idle = 0
+        var first = true
+        while (true) {
+            val join = slots.join(screenRows(r.snapshot()))
+            if (first) { first = false; firstScreen() }
+            when (join) {
+                Join.LOST -> return SweepRead(slots.take(topN), false, "Read stopped: row alignment lost")
+                Join.AMBIGUOUS -> return SweepRead(slots.take(topN), false, "Read stopped: rows repeat, alignment unclear")
+                Join.NO_PROGRESS -> if (++idle >= 3) return SweepRead(slots.take(topN), false, "Only ${slots.count} results (end of list not confirmed)")
+                Join.ADDED -> idle = 0
+            }
+            if (slots.count >= topN) return SweepRead(slots.take(topN), true, "")
+            r.nudge()
+        }
+    }
+
     /** Hero or competitor SKU check (F7): exact match in search; near match (flagged); the saved link, if it shows this SKU; else not listed (flagged). */
     fun checkSku(sku: String, link: String): SkuResult {
         val cards = search(sku)
diff --git a/android/app/src/main/java/com/shubhamkr/blowup/Matcher.kt b/android/app/src/main/java/com/shubhamkr/blowup/Matcher.kt
index bf9b5ad..eaab5e3 100644
--- a/android/app/src/main/java/com/shubhamkr/blowup/Matcher.kt
+++ b/android/app/src/main/java/com/shubhamkr/blowup/Matcher.kt
@@ -46,7 +46,10 @@ fun count(s: String?): Int? {
 private val CARD = Regex("^(.+?) is (?:available for ₹\\s?([\\d,.]+)|out of stock), (.+)$")
 
 /** Blinkit result cards in reading order (top, then left). Stacked copies of a card (same bounds) count once. */
-fun parseCards(nodes: List<N>): List<Card> = nodes
+fun parseCards(nodes: List<N>): List<Card> = parseCardNodes(nodes).map { it.second }
+
+/** As [parseCards], keeping each card's root node (its on-screen bounds) for the category sweep's row reading. */
+fun parseCardNodes(nodes: List<N>): List<Pair<N, Card>> = nodes
     .mapNotNull { root -> CARD.find(root.desc)?.let { root to it } }
     .distinctBy { (n, _) -> listOf(n.l, n.t, n.r, n.b) }
     .sortedWith(compareBy({ it.first.t }, { it.first.l }))
@@ -57,6 +60,7 @@ fun parseCards(nodes: List<N>): List<Card> = nodes
         Card(name = id("tv_name") ?: m.groupValues[1], size = id("tv_uom_title") ?: m.groupValues[3],
             price = price, mrp = money(id("mrp")) ?: price, inStock = m.groupValues[2].isNotEmpty(),
             ad = inner.any { it.text == "Ad" || it.desc == "Ad" }, ratingCount = count(id("rating_start_view")))
+            .let { root to it }
     }
 
 /** A Blinkit product page (opened from a saved link); null when the screen is not one. */
diff --git a/android/app/src/main/java/com/shubhamkr/blowup/Model.kt b/android/app/src/main/java/com/shubhamkr/blowup/Model.kt
index cdc073d..e1d8e35 100644
--- a/android/app/src/main/java/com/shubhamkr/blowup/Model.kt
+++ b/android/app/src/main/java/com/shubhamkr/blowup/Model.kt
@@ -17,8 +17,12 @@ data class Pin(val region: String, val city: String, val pin: String, val area:
 
 data class Keyword(val category: String, val keyword: String, val type: String, val prospect: String, val tier: String)
 
+/** A Brands tab row: a product name containing [alias] (whole words) is [brand]; [category] puts it on that roster. */
+data class BrandAlias(val alias: String, val brand: String, val category: String)
+
 data class Setup(val prospects: List<Prospect>, val pins: List<Pin>, val keywords: List<Keyword>,
-                 val dailyCap: Int, val topN: Int, val today: Map<String, Int>)
+                 val dailyCap: Int, val topN: Int, val today: Map<String, Int>,
+                 val brands: List<BrandAlias> = emptyList())
 
 /** The bridge's `setup` reply (objects keyed by the sheet's header names) as typed values. Inactive keywords are dropped. */
 fun parseSetup(j: JSONObject): Setup {
@@ -46,5 +50,8 @@ fun parseSetup(j: JSONObject): Setup {
         dailyCap = settings.getInt("dailyCap"),
         topN = settings.getInt("topN"),
         today = today.keys().asSequence().associateWith { today.getInt(it) },
+        // Optional so the app still loads a setup from a bridge without the Brands tab.
+        brands = if (j.has("brands")) list("brands").map { b -> BrandAlias(b.s("Alias"), b.s("Brand"), b.s("Category")) }
+            .filter { it.alias.isNotEmpty() && it.brand.isNotEmpty() } else emptyList(),
     )
 }
diff --git a/android/app/src/main/java/com/shubhamkr/blowup/Reader.kt b/android/app/src/main/java/com/shubhamkr/blowup/Reader.kt
index cbd9533..8c067ab 100644
--- a/android/app/src/main/java/com/shubhamkr/blowup/Reader.kt
+++ b/android/app/src/main/java/com/shubhamkr/blowup/Reader.kt
@@ -133,6 +133,16 @@ class Reader(
         return waitFor(2_500) { changedBeyondChurn(before, inBox()) }
     }
 
+    /** A slow, short swipe up the results (sweep reading): about 470 px with no fling, so rows overlap between screens. */
+    fun nudge() {
+        guard()
+        val l = BlinkitLabels
+        val path = Path().apply { moveTo(l.NUDGE_X, l.NUDGE_FROM_Y); lineTo(l.NUDGE_X, l.NUDGE_TO_Y) }
+        svc.dispatchGesture(GestureDescription.Builder()
+            .addStroke(GestureDescription.StrokeDescription(path, 0, 1_500)).build(), null, null)
+        Thread.sleep(2_500) // the gesture takes 1.5 s; the list then settles
+    }
+
     fun back() {
         guard()
         svc.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK)
diff --git a/android/app/src/main/java/com/shubhamkr/blowup/Rows.kt b/android/app/src/main/java/com/shubhamkr/blowup/Rows.kt
index 549e314..da3573f 100644
--- a/android/app/src/main/java/com/shubhamkr/blowup/Rows.kt
+++ b/android/app/src/main/java/com/shubhamkr/blowup/Rows.kt
@@ -13,6 +13,7 @@ const val AVAILABILITY = "Availability Log"
 const val COMPETITOR = "Competitor Availability Log"
 const val SEARCH = "Search Log"
 const val RUNS = "Runs"
+const val SWEEP = "Sweep Log"
 
 fun stamp(millis: Long, pattern: String): String =
     SimpleDateFormat(pattern, Locale.US).apply { timeZone = TimeZone.getTimeZone("Asia/Kolkata") }.format(Date(millis))
@@ -58,3 +59,19 @@ fun searchRow(ts: String, runId: String, c: Check, prospect: String, s: Stats, n
 fun runRow(runId: String, prospects: List<String>, region: String, planned: Int, done: Int, failed: Int): List<Any> =
     listOf(runId, prospects.joinToString("; "), region, planned.toLong(), done.toLong(), failed.toLong(),
         if (done + failed == planned) "Complete" else "Partial")
+
+fun sweepKey(runId: String, pin: String, slot: Int) = listOf(runId, PLATFORM, pin, slot).joinToString("|")
+
+/**
+ * Sweep Log rows (23 columns, A-W) for one PIN's read, slot 1 first (category sweep spec 5). An in-stock card always
+ * has a price (the card regex needs one), so prices are blank only for an out-of-stock card that shows none.
+ */
+fun sweepRows(ts: String, runId: String, k: Keyword, p: Pin, read: SweepRead, aliases: List<BrandAlias>,
+              shot: String): List<List<Any>> = read.slots.mapIndexed { i, c ->
+    val (brand, alias) = resolveBrand(c.name, aliases)
+    val price = c.price.takeIf { it != null && it > 0 }
+    val mrp = c.mrp?.takeIf { price != null && it >= price } ?: price
+    listOf(ts, "App", k.keyword, p.region, p.city, p.pin, PLATFORM, k.category, p.area, (i + 1).toLong(),
+        c.name, c.size, num(price), num(mrp), yn(c.ad), yn(c.inStock), brand, alias,
+        if (read.complete) "Complete" else "Partial", read.note, shot, runId, sweepKey(runId, p.pin, i + 1))
+}
diff --git a/android/app/src/main/java/com/shubhamkr/blowup/Sweep.kt b/android/app/src/main/java/com/shubhamkr/blowup/Sweep.kt
new file mode 100644
index 0000000..954d06f
--- /dev/null
+++ b/android/app/src/main/java/com/shubhamkr/blowup/Sweep.kt
@@ -0,0 +1,115 @@
+package com.shubhamkr.blowup
+
+import java.text.Normalizer
+
+// Category sweep (spec docs/superpowers/specs/2026-12-07-category-sweep-design.md): pure logic, unit-tested.
+
+/** A card seen on one screen. topCut: its top is under the list's top edge, so its Ad badge may be hidden. */
+data class Seen(val card: Card, val topCut: Boolean)
+
+/**
+ * Result cards on one screen, grouped into rows by their top edge, rows top to bottom, cards left to right (spec 4).
+ * Cards cut to a sliver (under [minRow] px tall) are dropped; they are read on another screen.
+ */
+fun screenRows(nodes: List<N>, listTop: Int = BlinkitLabels.LIST_TOP_Y, minRow: Int = BlinkitLabels.MIN_ROW_PX): List<List<Seen>> =
+    parseCardNodes(nodes).filter { (n, _) -> n.b - n.t >= minRow }
+        .groupBy { (n, _) -> n.t }.toSortedMap().values
+        .map { row -> row.sortedBy { it.first.l }.map { (n, c) -> Seen(c, n.t <= listTop) } }
+
+enum class Join { ADDED, NO_PROGRESS, LOST, AMBIGUOUS }
+
+/** Joins screens of result rows into one sequence of slots, in the order a shopper sees them (spec 4). */
+class Slots {
+    private val rows = mutableListOf<MutableList<Seen>>()
+
+    val count get() = rows.sumOf { it.size }
+
+    /**
+     * Adds a screen: its first rows must repeat the last rows read, card by card, in exactly one way. Cards match on
+     * name and size, and on the Ad badge when both sightings show the card's top (a top-cut card may have lost it).
+     * No fit is LOST, several fits are AMBIGUOUS; nothing is guessed. A screen with no new rows is NO_PROGRESS.
+     * Only the first row of a screen can be top-cut and it is always part of the overlap, so every slot's Ad badge
+     * comes from a sighting with its top in view; a first screen that starts cut is LOST.
+     */
+    fun join(screen: List<List<Seen>>): Join {
+        if (screen.isEmpty()) return Join.NO_PROGRESS
+        if (rows.isEmpty()) {
+            if (screen.flatten().any { it.topCut }) return Join.LOST
+            screen.forEach { rows += it.toMutableList() }
+            return Join.ADDED
+        }
+        fun same(a: Seen, b: Seen) = a.card.name == b.card.name && a.card.size == b.card.size &&
+            (a.topCut || b.topCut || a.card.ad == b.card.ad)
+        fun same(a: List<Seen>, b: List<Seen>) = a.size == b.size && a.indices.all { same(a[it], b[it]) }
+        val fits = (1..minOf(rows.size, screen.size)).filter { k ->
+            (0 until k).all { i -> same(rows[rows.size - k + i], screen[i]) }
+        }
+        if (fits.isEmpty()) return Join.LOST
+        if (fits.size > 1) return Join.AMBIGUOUS
+        val k = fits.single()
+        for (i in 0 until k) {
+            val old = rows[rows.size - k + i]
+            screen[i].forEachIndexed { j, s -> if (old[j].topCut && !s.topCut) old[j] = s }
+        }
+        if (k == screen.size) return Join.NO_PROGRESS
+        screen.drop(k).forEach { rows += it.toMutableList() }
+        return Join.ADDED
+    }
+
+    /** The first [n] slots. A card's Ad badge comes from a sighting with its top in view. */
+    fun take(n: Int): List<Card> = rows.flatten().take(n).map { it.card }
+}
+
+/** Lower case, accents dropped, & as "and", punctuation to spaces, single spaces. */
+fun normBrand(s: String): String =
+    Normalizer.normalize(s, Normalizer.Form.NFD).replace(Regex("\\p{M}"), "").lowercase()
+        .replace("&", " and ").replace(Regex("[^a-z0-9 ]"), " ").replace(Regex("\\s+"), " ").trim()
+
+const val UNMAPPED = "(unmapped)"
+const val AMBIGUOUS = "(ambiguous)"
+const val CHECK = "(check)"
+
+/**
+ * Brand and matched alias for a product name (spec 6). Aliases match whole words. One brand at the start of the
+ * name is the brand; one brand later in the name is (check); two or more brands are (ambiguous); none is (unmapped).
+ */
+fun resolveBrand(name: String, aliases: List<BrandAlias>): Pair<String, String> {
+    val n = " ${normBrand(name)} "
+    val hits = aliases.mapNotNull { a ->
+        val k = normBrand(a.alias)
+        if (k.isEmpty()) null else n.indexOf(" $k ").takeIf { it >= 0 }?.let { at -> Triple(a, at, k.length) }
+    }
+    val brands = hits.map { it.first.brand }.distinct()
+    return when {
+        hits.isEmpty() -> UNMAPPED to ""
+        brands.size > 1 -> AMBIGUOUS to hits.joinToString("; ") { it.first.alias }
+        else -> {
+            val lead = hits.filter { it.second == 0 }.maxByOrNull { it.third }
+            if (lead != null) brands.single() to lead.first.alias
+            else CHECK to hits.maxBy { it.third }.first.alias
+        }
+    }
+}
+
+/** Keywords a sweep can use: active (setup drops the rest) generic keywords for every prospect of a category. */
+fun sweepKeywords(setup: Setup): List<Keyword> =
+    setup.keywords.filter { it.type == "Generic" && it.prospect.isEmpty() }.distinctBy { it.category to it.keyword }
+
+data class SweepPlan(val keyword: Keyword, val region: String, val pins: List<Pin>, val problems: List<String>,
+                     val remainingCap: Int, val minutes: Int) {
+    val canStart get() = problems.isEmpty()
+}
+
+/** One search per PIN of [region] with Search checks = Y; reserves PINs x TOPN rows against the daily limit (spec 3). */
+fun sweepPlan(setup: Setup, region: String, keyword: Keyword, secondsPerPin: Int = 75): SweepPlan {
+    val pins = setup.pins.filter { it.region == region && it.search }
+    val remaining = setup.dailyCap - (setup.today[PLATFORM] ?: 0)
+    val problems = mutableListOf<String>()
+    if (pins.isEmpty()) problems += "No PINs in $region have Search checks = Y"
+    val rows = pins.size * setup.topN
+    if (rows > remaining) problems += "The sweep can write $rows rows; Blinkit has $remaining left today"
+    return SweepPlan(keyword, region, pins, problems, remaining, (pins.size * secondsPerPin + 59) / 60)
+}
+
+/** How one PIN's read ended (spec 4): Complete with N slots, else Partial with the reason; no slots means Failed. */
+data class SweepRead(val slots: List<Card>, val complete: Boolean, val note: String)
diff --git a/android/app/src/test/java/com/shubhamkr/blowup/SweepTest.kt b/android/app/src/test/java/com/shubhamkr/blowup/SweepTest.kt
new file mode 100644
index 0000000..a847141
--- /dev/null
+++ b/android/app/src/test/java/com/shubhamkr/blowup/SweepTest.kt
@@ -0,0 +1,174 @@
+package com.shubhamkr.blowup
+
+import org.json.JSONArray
+import org.json.JSONObject
+import org.junit.Assert.assertEquals
+import org.junit.Assert.assertTrue
+import org.junit.Test
+import java.io.File
+
+/** Category sweep logic. Screens r0-r3, n5, n6 are real Blinkit dumps from the tablet (sunscreen, 2026-12-07). */
+class SweepTest {
+    private fun screen(name: String): List<N> {
+        val a = JSONObject(javaClass.getResource("/sweep/$name.json")!!.readText()).getJSONArray("nodes")
+        return (0 until a.length()).map(a::getJSONObject).map {
+            val b = it.getString("bounds").split(",").map(String::toInt)
+            N(it.optString("text"), it.optString("desc"), it.optString("id"), b[0], b[1], b[2], b[3], it.optBoolean("editable"))
+        }
+    }
+
+    private fun names(rows: List<List<Seen>>) = rows.map { r -> r.map { it.card.name.split(" ").take(2).joinToString(" ") } }
+
+    @Test
+    fun screenRowsGroupsCardsByTopEdgeAndMarksCutTops() {
+        val r0 = screenRows(screen("r0"))
+        assertEquals(listOf(listOf("Lacto Calamine", "Dot &", "Hyphen Filter"), listOf("Minimalist Sunscreen", "Hyphen All", "The Derma")), names(r0))
+        assertEquals(listOf(true, false, true), r0[0].map { it.card.ad })
+        assertTrue(r0.flatten().none { it.topCut })
+        val n6 = screenRows(screen("n6"))
+        assertEquals(listOf(true, true), n6[0].map { it.topCut }) // under the search bar: Ad badge lost
+        assertEquals(listOf(false, false), n6[0].map { it.card.ad })
+        assertEquals(3, n6.size)
+    }
+
+    @Test
+    fun realScreensJoinIntoTenSlotsInShopperOrder() {
+        val s = Slots()
+        assertEquals(Join.ADDED, s.join(screenRows(screen("r0"))))
+        assertEquals(Join.NO_PROGRESS, s.join(screenRows(screen("r1")))) // the cut row became whole; nothing new
+        assertEquals(Join.ADDED, s.join(screenRows(screen("r2"))))
+        assertEquals(Join.ADDED, s.join(screenRows(screen("r3"))))
+        val slots = s.take(10)
+        assertEquals(listOf("Lacto Calamine Vizible Tinted Sunscreen", "Dot & Key Vitamin C + E Super Bright Sunscreen",
+            "Hyphen Filter Shield Max Defence Sunscreen", "Minimalist Sunscreen with Niacinamide", "Hyphen All I Need Sunscreen",
+            "The Derma Co 1% Hyaluronic Sunscreen Gel Aqua", "Minimalist Light Fluid Face Sunscreen",
+            "Dot & Key Watermelon Cooling Sunscreen", "Biluma UVA & UVB Sunscreen", "Beauty of Joseon Rice + Probiotics Sunscreen"),
+            slots.map { it.name })
+        assertEquals(listOf(true, false, true, false, true, false, true, false, true, false), slots.map { it.ad })
+        assertEquals(1035.0, slots[8].price!!, 0.0)
+    }
+
+    @Test
+    fun adBadgeComesFromTheSightingWithTheTopInView() {
+        val s = Slots()
+        s.join(screenRows(screen("n5")))
+        assertEquals(Join.ADDED, s.join(screenRows(screen("n6"))))
+        val slots = s.take(10)
+        assertEquals("Minimalist Light Fluid Face Sunscreen", slots[0].name)
+        assertTrue(slots[0].ad) // n6 shows it cut, without the badge
+        assertEquals(8, slots.size)
+    }
+
+    private fun row(vararg names: String, cut: Boolean = false, ad: Boolean = false) = names.map { Seen(card(it, ad = ad), cut) }
+
+    @Test
+    fun adAndOrganicCopiesOfOneProductStayTwoSlots() {
+        val s = Slots()
+        s.join(listOf(row("A", "B", "C"), row("X", "Y", "Z", ad = true)))
+        assertEquals(Join.ADDED, s.join(listOf(row("X", "Y", "Z", cut = true), row("X", "Q", "R"))))
+        assertEquals(listOf("A", "B", "C", "X", "Y", "Z", "X", "Q", "R"), s.take(10).map { it.name })
+        assertEquals(listOf(true, true, true, false), s.take(10).subList(3, 7).map { it.ad }) // badge kept from the uncut sighting
+    }
+
+    @Test
+    fun rowsThatDifferOnlyByTheAdBadgeDoNotJoin() {
+        val s = Slots()
+        s.join(listOf(row("A", "B", "C"), row("X", "Y", "Z", ad = true)))
+        // The ad row scrolled away; the organic copy of the same products must not be taken for it.
+        assertEquals(Join.LOST, s.join(listOf(row("X", "Y", "Z"), row("D", "E", "F"))))
+        val t = Slots()
+        t.join(listOf(row("A", "B", "C"), row("X", "Y", "Z", ad = true)))
+        // The same ad row seen cut at the top (badge hidden) still joins.
+        assertEquals(Join.ADDED, t.join(listOf(row("X", "Y", "Z", cut = true), row("D", "E", "F"))))
+    }
+
+    @Test
+    fun aFirstScreenThatStartsCutIsLost() {
+        assertEquals(Join.LOST, Slots().join(listOf(row("A", "B", "C", cut = true), row("D", "E", "F"))))
+        assertEquals(Join.LOST, Slots().join(screenRows(screen("n6"))))
+    }
+
+    @Test
+    fun repeatedRowsAreAmbiguousAndAGapIsLost() {
+        val s = Slots()
+        s.join(listOf(row("A", "B", "C"), row("A", "B", "C")))
+        assertEquals(Join.AMBIGUOUS, s.join(listOf(row("A", "B", "C"), row("A", "B", "C"), row("D", "E", "F"))))
+        val t = Slots()
+        t.join(listOf(row("A", "B", "C")))
+        assertEquals(Join.LOST, t.join(listOf(row("D", "E", "F"))))
+        assertEquals(Join.NO_PROGRESS, t.join(listOf(row("A", "B", "C"))))
+        assertEquals(Join.NO_PROGRESS, t.join(emptyList()))
+    }
+
+    private val aliases = listOf(
+        BrandAlias("Dot & Key", "Dot & Key", "Beauty & personal care"),
+        BrandAlias("dr sheth", "Dr. Sheth's", "Beauty & personal care"),
+        BrandAlias("Lakmé", "Lakme", "Beauty & personal care"),
+        BrandAlias("lotus", "Lotus Herbals", "Beauty & personal care"),
+        BrandAlias("lotus herbals", "Lotus Herbals", "Beauty & personal care"),
+        BrandAlias("Minimalist", "Minimalist", "Beauty & personal care"),
+    )
+
+    @Test
+    fun brandResolution() {
+        assertEquals("Dot & Key" to "Dot & Key", resolveBrand("Dot and Key Watermelon Cooling Sunscreen", aliases))
+        assertEquals("Dr. Sheth's" to "dr sheth", resolveBrand("Dr. Sheth's Ceramide & Vitamin C Sunscreen", aliases))
+        assertEquals("Lakme" to "Lakmé", resolveBrand("Lakme Sun Expert SPF 50", aliases))
+        assertEquals("Lotus Herbals" to "lotus herbals", resolveBrand("Lotus Herbals Safe Sun", aliases)) // longest alias
+        assertEquals(CHECK to "Minimalist", resolveBrand("Combo of 2 - Minimalist Sunscreen", aliases))
+        assertEquals(AMBIGUOUS to "Dot & Key; Minimalist", resolveBrand("Dot & Key + Minimalist Sun Kit", aliases))
+        assertEquals(UNMAPPED to "", resolveBrand("Biluma UVA & UVB Sunscreen", aliases))
+        assertEquals(UNMAPPED to "", resolveBrand("Minimalistic Serum", aliases)) // whole words only
+    }
+
+    @Test
+    fun sweepPlanUsesSearchPinsAndReservesTopNRowsEach() {
+        val kw = sweepKeywords(setup()).first { it.keyword == "sunscreen" }
+        assertEquals(listOf("sunscreen", "face wash", "whey protein"), sweepKeywords(setup()).map { it.keyword })
+        val p = sweepPlan(setup(), "Delhi NCR", kw)
+        assertEquals(listOf("110017", "999999"), p.pins.map { it.pin })
+        assertTrue(p.canStart)
+        assertEquals(listOf("The sweep can write 20 rows; Blinkit has 15 left today"), sweepPlan(setup(today = 85), "Delhi NCR", kw).problems)
+        assertEquals(listOf("No PINs in Mumbai have Search checks = Y"), sweepPlan(setup(), "Mumbai", kw).problems)
+    }
+
+    private val runId = "2026-12-05 09:00"
+    private val ts = "2026-12-05 09:01:02"
+    private val kw = Keyword("Beauty & personal care", "sunscreen", "Generic", "", "Medium")
+
+    @Test
+    fun sweepRowsCarrySlotsBrandsAndTheReadOutcome() {
+        val read = SweepRead(listOf(card("Dot & Key Watermelon Cooling Sunscreen", ad = true),
+            Card("Minimalist Sunscreen", "50 g", null, null, false, false, null),
+            Card("Biluma UVA & UVB Sunscreen", "50 ml", 1035.0, 999.0, true, false, null)), false, "Read stopped: row alignment lost")
+        val rows = sweepRows(ts, runId, kw, DELHI, read, aliases, "110017.png")
+        assertEquals(listOf<Any>(ts, "App", "sunscreen", "Delhi NCR", "Delhi", "110017", "Blinkit", "Beauty & personal care",
+            "Malviya Nagar / Saket", 1L, "Dot & Key Watermelon Cooling Sunscreen", "50 g", 299L, 299L, "Y", "Y", "Dot & Key",
+            "Dot & Key", "Partial", "Read stopped: row alignment lost", "110017.png", runId, "$runId|Blinkit|110017|1"), rows[0])
+        assertEquals(listOf<Any>("", "", "N", "N", "Minimalist"), rows[1].slice(listOf(12, 13, 14, 15, 16))) // out of stock, no price
+        assertEquals(listOf<Any>(1035L, 1035L, UNMAPPED, ""), rows[2].slice(listOf(12, 13, 16, 17))) // MRP never below price
+        assertTrue(rows.all { it.size == 23 })
+    }
+
+    /** Written for scripts/bridge/check_rows.js, which runs them through the bridge's own validateRow. */
+    @Test
+    fun writeSweepRowsForTheBridgeCheck() {
+        val read = SweepRead(listOf(card("Dot & Key Watermelon Cooling Sunscreen", ad = true),
+            Card("Minimalist Sunscreen", "50 g", null, null, false, false, null)), true, "")
+        val out = JSONArray(sweepRows(ts, runId, kw, DELHI, read, aliases, "").map { JSONObject().put("tab", SWEEP).put("row", JSONArray(it)) })
+        out.put(JSONObject().put("tab", RUNS).put("row", JSONArray(runRow(runId, listOf("Sweep: sunscreen"), "Delhi NCR", 2, 1, 1))))
+        File("build/sweep-rows-sample.json").apply { parentFile.mkdirs() }.writeText(out.toString(1))
+    }
+
+    @Test
+    fun parseSetupReadsBrandsWhenPresent() {
+        fun reply(brands: JSONArray?) = JSONObject().put("ok", true)
+            .put("settings", JSONObject().put("window", 30).put("dailyCap", 100).put("topN", 10))
+            .put("prospects", JSONArray()).put("regions", JSONArray()).put("keywords", JSONArray())
+            .apply { if (brands != null) put("brands", brands) }
+        val b = JSONArray().put(JSONObject().put("Alias", "dot & key").put("Brand", "Dot & Key").put("Category", "Beauty & personal care"))
+            .put(JSONObject().put("Alias", "").put("Brand", "Blank").put("Category", ""))
+        assertEquals(listOf(BrandAlias("dot & key", "Dot & Key", "Beauty & personal care")), parseSetup(reply(b)).brands)
+        assertEquals(emptyList<BrandAlias>(), parseSetup(reply(null)).brands)
+    }
+}
```

- [ ] **Step 4: Run the tests and the bridge row check**

Run: `cd android && ./gradlew testDebugUnitTest assembleDebug`. Expected: BUILD SUCCESSFUL, 44 tests, 0 failures (32 existing + 12 in SweepTest).
Run: `node scripts/bridge/check_rows.js android/app/build/sweep-rows-sample.json` (needs Task 3; if Task 3 is not merged yet, run it after). Expected: `3 rows, 0 refused`. And `node scripts/bridge/check_rows.js android/app/build/rows-sample.json`: `7 rows, 0 refused`.

- [ ] **Step 5: Commit**

```bash
git add android/app/src/main/java/com/shubhamkr/blowup/{Matcher,Model,Rows,Blinkit,Reader,Sweep}.kt \
  android/app/src/test/java/com/shubhamkr/blowup/SweepTest.kt android/app/src/test/resources/sweep
git commit -m "App: category sweep logic (row reading, slot joining, brand resolution, sweep plan and rows)"
```

---

### Task 5: app: sweep run loop and plan screen

**Files:**
- Create: `android/.../SweepRunner.kt`
- Modify: `android/.../ShelfService.kt`, `android/.../MainActivity.kt`

**Interfaces:**
- Consumes (Task 4): `SweepPlan`, `sweepPlan`, `sweepKeywords`, `Blinkit.sweep`, `sweepRows`, `SWEEP`, `Setup.brands`. Existing: `Store`, `RunInfo`, `closeRun`, `flush`, `Flush`, `shotsDir`, `Reader`, `Blocked`, `NotInFront`, `blockReason`, `runIdAt`, `timestampAt`.
- Produces: `SweepRunner(svc, store, bridge, setup, plan).run(progress): String`; `ShelfService.startSweep(store, bridge, setup, plan): Boolean`.

This task is Android-framework code with no JVM tests (as for Runner and MainActivity in the pilot); it is proven on the tablet in Task 7.

- [ ] **Step 1: Apply the patch**

Save as `t5.patch`; `git apply t5.patch`:

```diff
diff --git a/android/app/src/main/java/com/shubhamkr/blowup/MainActivity.kt b/android/app/src/main/java/com/shubhamkr/blowup/MainActivity.kt
index e5f29a5..eb59c71 100644
--- a/android/app/src/main/java/com/shubhamkr/blowup/MainActivity.kt
+++ b/android/app/src/main/java/com/shubhamkr/blowup/MainActivity.kt
@@ -31,6 +31,8 @@ class MainActivity : Activity() {
     private val keywords = mutableSetOf<String>()
     private var message = ""
     private var closing = false
+    private var sweep = false
+    private var sweepKeyword: Keyword? = null
 
     override fun onCreate(savedInstanceState: Bundle?) {
         super.onCreate(savedInstanceState)
@@ -95,6 +97,12 @@ class MainActivity : Activity() {
         heading("2. Plan")
         button("Load setup from the sheet") { load() }
         val s = setup ?: return
+        check("Category sweep (one keyword at every PIN) instead of a brand audit", sweep) { on ->
+            sweep = on
+            region = null
+            sweepKeyword = null
+        }
+        if (sweep) return renderSweep(s, ready)
         line("Prospects (Status = Ready for audit):")
         s.prospects.forEach { p ->
             check(p.brand, p.brand in picked) { on ->
@@ -138,6 +146,32 @@ class MainActivity : Activity() {
         }
     }
 
+    /** Category sweep plan (sweep spec 3): a region, one keyword, then one search per PIN with Search checks = Y. */
+    private fun renderSweep(s: Setup, ready: Boolean) {
+        line("Region:")
+        s.pins.map { it.region }.distinct().forEach { r -> check(r, r == region) { on -> region = if (on) r else null } }
+        val reg = region ?: return
+        line("Keyword:")
+        sweepKeywords(s).groupBy { it.category }.forEach { (category, ks) ->
+            line(category)
+            ks.forEach { k -> check(k.keyword, k == sweepKeyword) { on -> sweepKeyword = if (on) k else null } }
+        }
+        val k = sweepKeyword ?: return
+        val plan = sweepPlan(s, reg, k)
+        line("${plan.pins.size} PINs: ${plan.pins.joinToString(", ") { it.pin }}")
+        line("Up to ${plan.pins.size * s.topN} rows, about ${plan.minutes} min. Blinkit left today: ${plan.remainingCap} rows.")
+        plan.problems.forEach { line("⚠ $it") }
+        val svc = ShelfService.instance
+        val creds = Secrets.load(this)
+        val unfinished = store.openRun() != null
+        if (unfinished) line("⚠ Close the unfinished run (section 3) before starting another")
+        button("Start sweep", enabled = ready && plan.canStart && svc != null && creds != null && !ShelfService.running && !unfinished) {
+            val ok = svc!!.startSweep(store, Bridge(creds!!.first, creds.second), s, plan)
+            message = if (ok) "Sweep started; Blinkit takes over the screen" else "A run is already going"
+            render()
+        }
+    }
+
     private fun renderRun() {
         heading("3. Run")
         line("Status: ${ShelfService.status.ifEmpty { "no run yet" }}")
diff --git a/android/app/src/main/java/com/shubhamkr/blowup/ShelfService.kt b/android/app/src/main/java/com/shubhamkr/blowup/ShelfService.kt
index 7c31df6..577a388 100644
--- a/android/app/src/main/java/com/shubhamkr/blowup/ShelfService.kt
+++ b/android/app/src/main/java/com/shubhamkr/blowup/ShelfService.kt
@@ -18,7 +18,8 @@ import kotlin.concurrent.thread
 
 /** Hosts the run (only an Accessibility service can read and drive Blinkit) and the adb dump used for calibration. */
 class ShelfService : AccessibilityService() {
-    private var runner: Runner? = null
+    // Stops whichever run is going (brand audit or category sweep).
+    private var stopper: (() -> Unit)? = null
 
     // adb only (senders must hold DUMP): `adb shell am broadcast -a com.shubhamkr.blowup.DUMP`, then pull dump.json.
     private val dump = object : BroadcastReceiver() {
@@ -37,7 +38,7 @@ class ShelfService : AccessibilityService() {
     }
 
     private val stop = object : BroadcastReceiver() {
-        override fun onReceive(c: Context, i: Intent) { runner?.stopRequested = true }
+        override fun onReceive(c: Context, i: Intent) { stopper?.invoke() }
     }
 
     override fun onServiceConnected() {
@@ -53,7 +54,7 @@ class ShelfService : AccessibilityService() {
     override fun onDestroy() { shutdown(); super.onDestroy() }
 
     private fun shutdown() {
-        runner?.stopRequested = true
+        stopper?.invoke()
         runCatching { unregisterReceiver(dump) }
         runCatching { unregisterReceiver(stop) }
         if (instance === this) instance = null
@@ -62,23 +63,33 @@ class ShelfService : AccessibilityService() {
     override fun onAccessibilityEvent(event: AccessibilityEvent?) {}
     override fun onInterrupt() {}
 
-    /** Starts a run on a background thread; false if one is already running. */
+    /** Starts a brand audit on a background thread; false if a run is already going. */
     fun start(store: Store, bridge: Bridge, setup: Setup, plan: Plan, picked: List<Prospect>, region: String): Boolean {
+        val r = Runner(this, store, bridge, setup, plan, picked, region)
+        return launch({ r.stopRequested = true }) { r.run(it) }
+    }
+
+    /** Starts a category sweep on a background thread; false if a run is already going. */
+    fun startSweep(store: Store, bridge: Bridge, setup: Setup, plan: SweepPlan): Boolean {
+        val r = SweepRunner(this, store, bridge, setup, plan)
+        return launch({ r.stopRequested = true }) { r.run(it) }
+    }
+
+    private fun launch(stop: () -> Unit, job: ((String) -> Unit) -> String): Boolean {
         if (running) return false
         running = true
-        val r = Runner(this, store, bridge, setup, plan, picked, region)
-        runner = r
+        stopper = stop
         thread {
-            val result = try { r.run { notifyProgress(it, ongoing = true) } } catch (e: Exception) { "Run error: $e" }
+            val result = try { job { notifyProgress(it, ongoing = true) } } catch (e: Exception) { "Run error: $e" }
             status = result
             notifyProgress(result, ongoing = false)
-            runner = null
+            stopper = null
             running = false
         }
         return true
     }
 
-    fun stopRun() { runner?.stopRequested = true }
+    fun stopRun() { stopper?.invoke() }
 
     private fun notifyProgress(text: String, ongoing: Boolean) {
         status = text
diff --git a/android/app/src/main/java/com/shubhamkr/blowup/SweepRunner.kt b/android/app/src/main/java/com/shubhamkr/blowup/SweepRunner.kt
new file mode 100644
index 0000000..3f24aea
--- /dev/null
+++ b/android/app/src/main/java/com/shubhamkr/blowup/SweepRunner.kt
@@ -0,0 +1,78 @@
+package com.shubhamkr.blowup
+
+import android.accessibilityservice.AccessibilityService
+import java.io.File
+
+/**
+ * One category sweep (sweep spec 3-5): one check per PIN, in plan order. A PIN is done (Complete), flagged (Partial)
+ * or failed (no rows kept); its rows are saved with its state, sent as they come, and the Runs row closes the run.
+ */
+class SweepRunner(
+    private val svc: AccessibilityService, private val store: Store, private val bridge: Bridge,
+    private val setup: Setup, private val plan: SweepPlan,
+) {
+    @Volatile var stopRequested = false
+
+    fun run(progress: (String) -> Unit): String {
+        val k = plan.keyword
+        val run = RunInfo(runIdAt(System.currentTimeMillis()), listOf("Sweep: ${k.keyword}"), plan.region, plan.pins.size)
+        val ids = store.startRun(run, plan.pins.map { "${it.pin} sweep ${k.keyword}" })
+        val reader = Reader(svc) {
+            progress("Paused: Blinkit is not alone on screen. Bring it back, or press Stop")
+            stopRequested
+        }
+        val blinkit = Blinkit(reader, setup.topN)
+        var stop: String? = null
+        var resetFailed = false
+        var shotsFailed = 0
+        for ((i, p) in plan.pins.withIndex()) {
+            if (stopRequested) { stop = "Stopped by you"; break }
+            progress("${i + 1}/${plan.pins.size} · ${p.pin} · sweep ${k.keyword}")
+            try {
+                if (!blinkit.setLocation(p)) {
+                    store.finish(ids[i], "failed", "Location not confirmed", emptyList())
+                    continue
+                }
+                val shot = "${p.pin}.png"
+                var shotSaved = false
+                val read = blinkit.sweep(k.keyword) {
+                    // The PIN's evidence; a failed screenshot only counts as missing, the read goes on.
+                    shotSaved = runCatching { reader.screenshot(File(shotsDir(svc, run.id), shot)) }.getOrDefault(false) == true
+                    if (!shotSaved) shotsFailed++
+                }
+                if (read.slots.isEmpty()) {
+                    store.finish(ids[i], "failed", read.note, emptyList())
+                } else {
+                    val rows = sweepRows(timestampAt(System.currentTimeMillis()), run.id, k, p, read, setup.brands,
+                        if (shotSaved) shot else "")
+                    store.finish(ids[i], if (read.complete) "done" else "flagged", read.note, rows.map { SWEEP to it })
+                }
+                resetFailed = false
+            } catch (e: Blocked) {
+                store.finish(ids[i], "failed", "Block screen: ${e.message}", emptyList())
+                stop = "Block screen (${e.message}): run stopped, nothing was tried to get past it"
+                break
+            } catch (e: NotInFront) {
+                store.finish(ids[i], "failed", e.message.orEmpty(), emptyList())
+                stop = "Stopped by you while Blinkit was not in front"
+                break
+            } catch (e: Exception) {
+                // A block screen behind the error stops the run; it is never reset past (pilot spec 4.6).
+                val block = runCatching { blockReason(reader.texts()) }.getOrNull()
+                if (block != null) {
+                    store.finish(ids[i], "failed", "Block screen: $block", emptyList())
+                    stop = "Block screen ($block): run stopped, nothing was tried to get past it"
+                    break
+                }
+                store.finish(ids[i], "failed", e.message ?: e.toString(), emptyList())
+                // The next PIN starts with a relaunch (setLocation); a second failure in a row stops the run.
+                if (resetFailed) { stop = "Screen still not recognised after a reset: ${e.message}"; break }
+                resetFailed = true
+            }
+            val f = flush(store, bridge)
+            if (f is Flush.Stop) { stop = f.why; break }
+        }
+        val shots = if (shotsFailed > 0) "$shotsFailed screenshot(s) could not be saved" else null
+        return listOfNotNull(stop, shots, closeRun(store, bridge, run)).joinToString(". ")
+    }
+}
```

- [ ] **Step 2: Build and run all tests**

Run: `cd android && ./gradlew testDebugUnitTest assembleDebug`. Expected: BUILD SUCCESSFUL, 44 tests, 0 failures.

- [ ] **Step 3: Commit**

```bash
git add android/app/src/main/java/com/shubhamkr/blowup/{SweepRunner,ShelfService,MainActivity}.kt
git commit -m "App: category sweep run loop and plan screen"
```

---

### Task 6 (owner, about 2 minutes): install

- [ ] Claude: `adb push android/app/build/outputs/apk/debug/app-debug.apk /sdcard/Download/shelf-audit.apk`.
- [ ] Owner: Files > Download > `shelf-audit.apk` > Update. Then Settings > Accessibility > Shelf Audit reader: Off, then On (an update stops the service).
- [ ] Claude: `adb shell dumpsys accessibility | grep -E 'Bound services|Crashed services'` shows the service bound and none crashed.

---

### Task 7 (Claude): the sweep on the tablet

- [ ] **Step 1: Start it**

Over adb (uiautomator dump + taps on our own app): Load setup from the sheet; tick "Category sweep (one keyword at every PIN) instead of a brand audit"; Region Delhi NCR; keyword `sunscreen`. Expect the PIN list for Delhi NCR (Search checks = Y), "Up to 10 x PINs rows", no warning. Press Start sweep. Do not touch the tablet until the notification says the run is closed.

- [ ] **Step 2: Check the rows**

With the connector, read Sweep Log rows for the run's ID and the Runs row. Expect:
- Runs: `Sweep: sunscreen`, Delhi NCR, Planned = PINs, Done + Failed matching the app, Status Complete.
- Each Done PIN: slots 1..k in order, Read the same on all its rows, Check keys `Run ID|Blinkit|PIN|Slot`.
- Pull one PIN's screenshot (`adb pull /sdcard/Android/data/com.shubhamkr.blowup/files/Pictures "$CLAUDE_JOB_DIR/tmp/shots"`) and compare slots 1-3 (names, Ad badges) with it. Delete the pulled screenshots afterwards.

- [ ] **Step 3: Resolve brand markers**

For each `(unmapped)`, `(ambiguous)` or `(check)` product in Brands E2: show the owner the proposed aliases or brand fixes, then add aliases to Brands and replace only those marker cells in Sweep Log (Brand, and Matched alias where an alias now applies).

- [ ] **Step 4: Read the board**

Pick the run in Sweep Board B1. Report the top brands by organic presence, their not-seen PINs and ad share, and the header counts. Owner taps "Delete screenshots" when done.

---

### Task 8: final review, merge and push

- [ ] Codex adversarial review of the branch, in the background (`--base main`), with a 30-minute `perl -e 'alarm 1800; exec @ARGV'` guard. Fix the warranted findings (failing unit test first where the fault is in a pure unit), re-run 44 JVM tests, `node --test`, both `check_rows` samples and `assembleDebug`.
- [ ] Merge `m3b-blinkit-pilot` into `main` and push (owner approved "Merge to main and push" for milestone 3b).

---

## Self-review

- Spec coverage: planning (Task 4 sweepPlan, Task 5 screen), slot reading and joining (Task 4), PIN outcomes (Task 4 SweepRead + Task 5 states), Sweep Log and Runs bridge contract (Task 3), Brands roster and resolution (Tasks 2, 4), Sweep Board with organic sort (Task 2), testing (Tasks 3-4, 7), calibration (Task 1).
- Every code step carries the exact patch verified on 2026-12-07 in a fresh checkout: Task 3 alone gives 31/31 bridge tests; Tasks 3-5 applied in order give 44/44 JVM tests, a clean `assembleDebug`, and both row samples pass the bridge.
- Names match across tasks: `SweepPlan`, `sweepPlan`, `sweepKeywords`, `SweepRead`, `sweepRows`, `SWEEP`, `startSweep`, `buildContext(..., topN)`.

## Codex plan review (2026-12-07) and what changed

| Finding | Change |
|---|---|
| High: clipped cards emitted as slots, against the spec's whole-card rule | Kept by design, with rules, and the spec now says so (Deviation 3). Added: a first screen that starts cut is LOST; test `aFirstScreenThatStartsCutIsLost` (synthetic and the real n6 screen). |
| High: row matching ignores the Ad badge | Cards match on the badge whenever both sightings show the card's top; test `rowsThatDifferOnlyByTheAdBadgeDoNotJoin`. (Putting the badge in the signature unconditionally would break every overlap, since top-cut cards lose it.) |
| Medium: board breaks when every PIN fails | The category now comes from Keywords for the run's keyword; a run with no brands shows a message; Task 2 step 5 checks the all-failed case. |
| Medium: PIN details keyed by PIN only | `ctx.pins` is keyed by region and PIN; test for the same PIN in two regions. |

## Task 2 as built (2026-12-07)

- Owner OK given, with two additions: Data Dictionary section for the three tabs (rows 193-232) and a Brands Category dropdown fed from Categories A4:A50.
- Board formula fix found by the Step 5 test: `COUNTUNIQUE(FILTER(...))` counts FILTER's no-match error as one value, so absent brands showed "seen at 1". Replaced with `ROWS(UNIQUE(FILTER(...)))` inside IFERROR (formulas above already updated).
- Sweep Log A, F, V, W formatted as plain text so hand-typed timestamps and Run IDs are not turned into dates (the bridge writes RAW and is unaffected). Sweep Board helper column Z hidden.
- Step 5 results: test run 2 Complete, 1 Partial, 1 to resolve, Minimalist first (organic 2, best 1, avg 1.5), Dot & Key organic 0, seen 1, not seen 560034, ad share 50%, Hyphen seen 0 with 100% ad share; all-failed case shows 0/0/3 and the full roster at 0. Temporary rows removed.
- Bridge redeployed: setup reports all 9 tab headers ok, 27 brands, topN 10; `smoke.sh setup` passes.

## Task 7 and 8 as run (2026-12-07)

Task 7, tablet sweep of `sunscreen` across Delhi NCR (110017 and a Gurugram PIN). Run 2026-12-07 02:54 closed 2 of 2 PINs Complete, 10 slots each. Screenshots matched slots 1-6 at both PINs (names, sizes, prices, Ad labels), which is the check the owner asked for on the cut-card rules. Earlier attempts: 02:01, 02:23, 02:27 (0 rows; the reader held a disconnected service copy) and 02:42, 02:48 (110017 only; the second PIN failed "Location not confirmed"). Fixes, each verified on the tablet:

- `fed76bf`: the pause message names what is on screen; Stop reaches the run from any service copy.
- `ea4d205`: the reader switches to a connected service copy when its own sees no windows. Cause: `adb shell uiautomator dump` disconnects the accessibility service and Android binds a new copy. Never dump while a run is going; the app's own DUMP broadcast is safe.
- `c81e7c5`: Blinkit is reopened in a cleared task for every PIN. Without it Blinkit resumed the previous PIN's search results, where the location picker cannot be reopened.

One unmapped brand (PHD) was resolved with the owner's OK: Brands row `phd -> PHD`, and that one Sweep Log row's marker replaced.

Task 8, Codex final review (adversarial, branch vs main), owner decisions:

| Finding | Decision |
|---|---|
| High: the foreground guard checks application windows only, so a non-application overlay over Blinkit does not pause the run | Kept as approved (pilot spec: top application window, skipping System UI overlays). Known limit: clicks go to Blinkit's own nodes; only the scroll swipe and the tap fallback use screen positions. |
| High: brand resolution uses every alias, not only the keyword's category | Kept as approved: a brand is the same brand in any category, and the board lists any other resolved brand seen in the run. Clashes surface as `(check)`/`(ambiguous)`/`(unmapped)`. |
| Medium: an MRP read below the price is silently written as the price | Fixed: MRP still falls back to the price so the row lands, and the row's Notes says "MRP read as Rs X, below price" (spec section 5 table updated). |
