# Milestone 3b: Blinkit pilot app Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The tablet app runs a supervised Blinkit audit of one prospect in Delhi NCR at 2 PINs and appends its rows to the live sheet through the bridge, with no laptop during the run.

**Architecture:** One Kotlin Android app in `android/` (package `com.shubhamkr.blowup`), grown from the spike app. Pure units (`Planner`, `Matcher`, `Rows`, `Sender`, window and header rules in `Verdict`) hold every decision and are JVM unit-tested. The Accessibility service hosts the run loop (`Runner`), which drives Blinkit through `Reader` and `Blinkit`, saves each check with its rows in SQLite (`Store`), and sends rows through the sheet bridge (`Bridge`). `MainActivity` is the setup checklist, plan screen and run controls.

**Tech Stack:** Kotlin 2.2.10, AGP 8.11.0, compileSdk 36, minSdk 33, Java 21 toolchain (JVM target 17); Android SDK only (`android.database.sqlite`, `HttpURLConnection`, `org.json`, Android Keystore, plain Views); JUnit 4.13.2 and `org.json:json` for JVM tests; Apps Script bridge (clasp 2.4.2) and Node for the bridge tests.

Spec: `docs/superpowers/specs/2026-12-06-blinkit-pilot-app-design.md` (approved 2026-12-06).

## Global Constraints

- No dependencies beyond the Android SDK and Kotlin stdlib; tests may use JUnit 4.13.2 and `org.json:json:20240303` (test scope only).
- Package `com.shubhamkr.blowup`; Blinkit package exactly `com.grofers.customerapp`; platform name in rows exactly `Blinkit`; Source exactly `App`.
- Run ID `YYYY-MM-DD HH:MM`, timestamps `YYYY-MM-DD HH:MM:SS`, both Asia/Kolkata.
- Check key = `RunID|Platform|PIN|item|Prospect`.
- Row widths: Availability Log 18 (A:R), Competitor Availability Log 19 (A:S), Search Log 19 (A:Q, then Run ID and Check key), Runs 7.
- Pacing: random 3–8 s before every driving action. Stop at once on a block screen; never try to get past a login wall, CAPTCHA or block screen. No add-to-cart, no orders. Blinkit's app only, never the website.
- Never type, print or read the bridge secret or the owner's passwords or PINs. The owner enters the secret on the tablet. Checking only that the secret has 32+ characters is allowed.
- Public repo: never commit sheet, script or deployment IDs, the web app URL, the secret, an email address, or PIN codes other than the fixture's 110017/560034 and the fictional 999999 used in tests. `bridge/.clasp.json` and `bridge/.env` stay git-ignored.
- `TOPN` = named range `'Start Here'!B31` (positive whole number, 10 by default); `WINDOW` B61 (30); `DAILY_CAP` B62 (100).
- Outbox batches of at most 50 rows per request, one tab per request; back off 5 s, 15 s, 60 s when closing a run.
- Screenshots: 20 sampled checks per run (all if fewer), saved under the app's external `Pictures/<Run ID>/`.
- Test code is exempt from the simplicity rules (CLAUDE.md); production code follows them.

## Deviations from the spec (flagged for the owner)

1. **Calibration dump kept** (spec 8 says the broadcast command interface is removed). The shipped service keeps one read-only op, `com.shubhamkr.blowup.DUMP`, that writes the current Blinkit screen and window list to the app's files folder. Only senders holding `android.permission.DUMP` (adb) can trigger it; it cannot click, type or scroll. Task 6 needs it to calibrate the Blinkit labels. The spike's `act`, `type`, `click` and `scroll` broadcast ops and gesture logging are removed.
2. **Test-data marker ignored in brand matching**: `belongs()` ignores the literal text "(fictional)" in a brand name (the sheet's marker for test data), so the fixture's "Test Rival (fictional)" matches its competitor SKU "Test Rival Sunscreen 50g (fictional)". Any other bracketed text is matched as written.
3. **Saved link must show the SKU** (an addition, not in the spec): the product page opened from a saved link counts only when one of its texts is the SKU (alone, or with another text as its pack size); otherwise Listed N, Notes "Saved link shows another product", flagged.
4. **Screenshot names**: every character other than letters, digits, `.` and `-` becomes `_` (the spec replaces only `|`), because the Run ID's space and colon are unsafe in some Android storage paths.
5. **Store tables are leaner** than spec 6 lists: `run(id, prospects, region, planned, ended)`, `chk(id, run, pos, label, state, reason)`, `outbox(id, chk, tab, row, sent)`. Counts and status are computed when the Runs row is built; nothing in the spec reads the extra columns.
6. **One unfinished run at a time** (an addition): Start stays disabled while a run is not closed; the owner closes it with "Close as Partial" first. The outbox therefore only ever holds one run's rows.

## Codex plan review (2026-12-06)

Fixed in this plan:
- The Accessibility service no longer limits `packageNames` to Blinkit, so the foreground guard sees other apps' windows (Task 6 still proves it with a floating window and split screen).
- `Reader.waitFor` stops the run on a block screen seen while waiting; an error with a block screen behind it stops the run instead of resetting.
- One unfinished run at a time (deviation 6); "Close as Partial" cannot run twice at once.
- `Store.finish` changes only pending checks; a screenshot error after a check is saved cannot turn it into a failed check; failed sampled screenshots are counted in the end message.
- Typing focuses the field, requires `ACTION_SET_TEXT` to succeed, refuses when several fields exist and none is focused, and verifies on a fresh read.
- Spec order restored for SKUs (near match before the saved link); the link's page must show the SKU (deviation 3).
- The secret is sent only to `https://script.google.com/macros/s/…/exec`; the redirect must stay on `script.googleusercontent.com` or `script.google.com` (unit-tested).
- `launch()` is paced; zero-size click targets are skipped.
- The brand-matching deviation is narrowed to the literal "(fictional)" marker.

Not changed: field selection by resource id (Task 6 calibrates the labels against real dumps first); device-level tests beyond Tasks 6–7 (the dry run is the device test).

---

## File map

| File | Task | Responsibility |
|---|---|---|
| `bridge/Code.js` | 1 | `setup` returns `settings.topN`; schema check covers `TOPN` |
| `scripts/bridge/smoke.sh` | 1 | Setup check expects `{window: 30, dailyCap: 100, topN: 10}` |
| `docs/superpowers/specs/2026-12-05-sheet-bridge-design.md` | 1 | Documents `topN` |
| `android/app/build.gradle.kts` | 2 | Adds `org.json` for JVM tests |
| `android/app/src/main/java/com/shubhamkr/blowup/Model.kt` | 2 | Setup data types; parse the bridge's `setup` reply |
| `.../Planner.kt` | 2 | Ordered checks, keyword choices, cap and setup problems, duration |
| `.../Matcher.kt` | 2 | Text normalising, SKU matching, brand attribution, card and product-page parsing, search stats |
| `.../Rows.kt` | 3 | Bridge rows for every tab; Check keys; Asia/Kolkata stamps |
| `.../Sender.kt` | 3 | Outbox flush state machine; bridge reply mapping |
| `scripts/bridge/check_rows.js` | 3 | Runs rows built by the Kotlin tests through the bridge's own `validateRow` |
| `.../Verdict.kt` | 4 | Window guard, churn filter, header match, block screens (replaces the spike file) |
| `.../Reader.kt` | 4 | Hardened reader: guarded, paced actions on Blinkit's window |
| `.../Blinkit.kt` | 4 | Blinkit steps and the calibration labels |
| `.../Store.kt` | 4 | SQLite run, checks, outbox |
| `.../Bridge.kt` | 4 | HTTP client for `setup` and `append` |
| `.../Secrets.kt` | 4 | Keystore-encrypted bridge URL and secret |
| `.../Runner.kt` | 4 | Run loop; `closeRun` |
| `.../ShelfService.kt` | 4 | Hosts the run; notification with Stop; adb calibration dump (replaces the spike file) |
| `.../MainActivity.kt` | 4 | Setup checklist, plan screen, run controls (replaces the spike file) |
| `android/app/src/main/AndroidManifest.xml`, `res/xml/shelf_service.xml` | 4 | Permissions, Blinkit package visibility, screenshots, Blinkit-only service |
| Tests: `Fixtures.kt`, `PlannerTest.kt`, `MatcherTest.kt` (2); `RowsTest.kt`, `SenderTest.kt` (3); `VerdictTest.kt`, `BridgeTest.kt` (4) | | |

All commands run from the repo root unless a step says otherwise. Android builds need `android/local.properties` with `sdk.dir=/Users/shubhamkr/Library/Android/sdk` (git-ignored); create it if missing.

---

### Task 1: Bridge returns TOPN

**Files:**
- Modify: `bridge/Code.js` (schema check block near line 64; `setupOp` settings near line 113)
- Modify: `scripts/bridge/smoke.sh:28`
- Modify: `docs/superpowers/specs/2026-12-05-sheet-bridge-design.md` (lines 31, 36, 120)

**Interfaces:**
- Produces: `setup` reply `settings` = `{window, dailyCap, topN}`; `topN` is a positive whole number. Task 2's `parseSetup` reads `settings.topN`.

- [ ] **Step 1: Change the smoke test first (it must fail against the live bridge)**

In `scripts/bridge/smoke.sh`, replace

```python
        if r.get("settings") != {"window": 30, "dailyCap": 100}: bad.append("settings %s" % r.get("settings"))
```

with

```python
        if r.get("settings") != {"window": 30, "dailyCap": 100, "topN": 10}: bad.append("settings %s" % r.get("settings"))
```

- [ ] **Step 2: Run it against the live bridge to see it fail**

Run: `scripts/bridge/smoke.sh setup`
Expected: one `FAIL ok ["settings {'window': 30, 'dailyCap': 100}"]` line.

- [ ] **Step 3: Add TOPN to the schema check**

In `bridge/Code.js`, replace

```js
  ["WINDOW", "DAILY_CAP"].forEach(function (n, i) {
    var rg = ss.getRangeByName(n);
    var want = i === 0 ? "B61" : "B62";
    if (!rg || rg.getSheet().getName() !== "Start Here" || rg.getA1Notation() !== want) schema.push(n + " must point to 'Start Here'!" + want);
    else if (!(typeof rg.getValue() === "number" && rg.getValue() > 0)) schema.push(n + " must be a positive number");
  });
```

with

```js
  [["WINDOW", "B61"], ["DAILY_CAP", "B62"], ["TOPN", "B31"]].forEach(function (p) {
    var n = p[0], want = p[1], rg = ss.getRangeByName(n);
    if (!rg || rg.getSheet().getName() !== "Start Here" || rg.getA1Notation() !== want) schema.push(n + " must point to 'Start Here'!" + want);
    else if (!(typeof rg.getValue() === "number" && rg.getValue() > 0)) schema.push(n + " must be a positive number");
    else if (n === "TOPN" && !Number.isInteger(rg.getValue())) schema.push("TOPN must be a whole number");
  });
```

- [ ] **Step 4: Return topN from setup**

In `bridge/Code.js` `setupOp`, replace

```js
    settings: { window: ss.getRangeByName("WINDOW").getValue(), dailyCap: ss.getRangeByName("DAILY_CAP").getValue() },
```

with

```js
    settings: { window: ss.getRangeByName("WINDOW").getValue(), dailyCap: ss.getRangeByName("DAILY_CAP").getValue(),
      topN: ss.getRangeByName("TOPN").getValue() },
```

- [ ] **Step 5: Update the bridge spec**

In `docs/superpowers/specs/2026-12-05-sheet-bridge-design.md`:
- line 31: `- \`settings\`: \`window\` (Start Here B61, named range WINDOW), \`dailyCap\` (B62, DAILY_CAP) and \`topN\` (B31, TOPN; added in milestone 3b).`
- line 36: start with `- Schema integrity: named ranges WINDOW, DAILY_CAP and TOPN exist, point to 'Start Here'!B61, B62 and B31, and hold positive numbers (TOPN a whole number);` and keep the rest of the line.
- line 120: `2. \`setup\` → headers ok, settings 30, 100 and 10, today's counts, test prospect absent from \`prospects\`.`

- [ ] **Step 6: Unit tests still pass**

Run: `node --test bridge/test/lib.test.js`
Expected: `# pass 24`, `# fail 0`.

- [ ] **Step 7: Push and redeploy on the same deployment**

Run (the deployment ID is the `# deployment <id>` comment in `bridge/.env`; never print the rest of that file):

```bash
cd bridge && clasp push -f && DEP=$(sed -n 's/^# deployment //p' .env) && clasp deploy -i "$DEP" -d "3b: topN in setup" && cd ..
```

Expected: `Pushed N files.` and `Deployed <id> @<version>`.

- [ ] **Step 8: Smoke test passes**

Run: `scripts/bridge/smoke.sh setup`
Expected: `PASS ok [] ...` and `failures: 0`.

The schema check also guards `append`, so run the full smoke test once, as in milestone 3a (`docs/superpowers/plans/2026-12-05-sheet-bridge.md` Task 6):
  1. Preflight with the Sheets connector: no row in Availability Log (Q), Competitor Availability Log (R), Search Log (V) or Runs (A) holds Run ID `2026-01-01 00:01`.
  2. `scripts/bridge/smoke.sh all`. Expected: 13 `PASS` lines, `failures: 0`, exit 0.
  3. Cleanup, never skipped: with the connector, delete only rows whose Run ID is `2026-01-01 00:01` and whose Prospect is `Test: Fixture Co (fictional)` (Availability Log Q and C, Competitor Availability Log R and C, Search Log V and C, Runs A and B), `deleteDimension` per tab, highest row first. Then confirm the baseline: Runs I2:I6 Complete ×4 then Partial; Scorecard AE39 22 and D5 "Average"; Leaderboard B6 blank.

- [ ] **Step 9: Commit**

```bash
git add bridge/Code.js scripts/bridge/smoke.sh docs/superpowers/specs/2026-12-05-sheet-bridge-design.md
git commit -m "Bridge: setup returns topN (TOPN) and checks it"
```

---

### Task 2: Planning core (model, planner, matcher)

**Files:**
- Modify: `android/app/build.gradle.kts` (test dependency)
- Create: `android/app/src/main/java/com/shubhamkr/blowup/Model.kt`, `Planner.kt`, `Matcher.kt`
- Test: `android/app/src/test/java/com/shubhamkr/blowup/Fixtures.kt`, `PlannerTest.kt`, `MatcherTest.kt`

**Interfaces:**
- Consumes: the bridge `setup` reply (Task 1): `settings.{window,dailyCap,topN}`, `prospects`/`regions`/`keywords` as arrays of objects keyed by sheet header, `today` as `{platform: rows}`.
- Produces (used by Tasks 3–4):
  - `const val BLINKIT = "com.grofers.customerapp"`, `const val PLATFORM = "Blinkit"`
  - `data class Prospect(brand, category, regions: List<String>, competitors: List<String>, heroSkus, competitorSkus, heroLinks, competitorLinks: List<String> /* 5 slots each */)`
  - `data class Pin(region, city, pin, area: String, availability: Boolean, search: Boolean)`
  - `data class Keyword(category, keyword, type, prospect, tier: String)`
  - `data class Setup(prospects, pins, keywords, dailyCap: Int, topN: Int, today: Map<String, Int>)`; `fun parseSetup(j: JSONObject): Setup`
  - `enum class Kind { COMPETITOR_SKU, HERO_SKU, SEARCH }`
  - `data class Check(kind, pin: Pin, item: String, prospects: List<String>, searchType = "", tier = "", skuIndex = -1, competitorBrand = "", link = "")` with `rows: Int` and `label: String`
  - `data class Plan(checks, problems: List<String>, remainingCap: Int, minutes: Int)` with `rows`, `canStart`
  - `fun plan(setup, picked: List<Prospect>, region: String, pins: Set<String>, keywords: Set<String>, secondsPerCheck: Int = 40): Plan`
  - `fun keywordChoices(setup, picked): List<String>`, `fun applies(k: Keyword, p: Prospect): Boolean`, `fun competitorBrandOf(sku, p): String?`
  - `data class N(text, desc, id: String, l, t, r, b: Int, editable: Boolean = false)` with `label`, `inside(o)`
  - `data class Card(name, size: String, price: Double?, mrp: Double?, inStock: Boolean, ad: Boolean, ratingCount: Int?)`
  - `enum class Match { EXACT, NEAR, NONE }`; `fun norm(s)`, `fun belongs(text, brand)`, `fun matchSku(sku, name, size): Match`, `fun money(s): Double?`, `fun count(s): Int?`
  - `fun parseCards(nodes: List<N>): List<Card>`, `fun parseProductPage(nodes: List<N>): Card?`, `fun pageShows(sku, nodes: List<N>): Boolean`
  - `data class Stats(bestRank: Int?, organic, sponsored, totalSponsored: Int, brandAt1: String, firstAd: Boolean)`; `fun searchStats(cards, topN, prospect, competitors): Stats`

- [ ] **Step 1: Add the JVM test dependency**

In `android/app/build.gradle.kts`, replace the `dependencies` block with:

```kotlin
dependencies {
    testImplementation("junit:junit:4.13.2")
    // Android's org.json is a stub in JVM tests; this is the same API.
    testImplementation("org.json:json:20240303")
}
```

- [ ] **Step 2: Write the test fixtures and failing tests**

`android/app/src/test/java/com/shubhamkr/blowup/Fixtures.kt`:

```kotlin
package com.shubhamkr.blowup

// Fictional data mirroring bridge/test/lib.test.js, so rows built here also pass the bridge's validation.
const val FIX = "Test: Fixture Co (fictional)"
const val RIVAL = "Test Rival (fictional)"
const val HERO1 = "Fixture Co Sunscreen SPF 50 50g"
const val HERO2 = "Fixture Co Face Wash 100ml"
const val COMP1 = "Test Rival Sunscreen 50g (fictional)"

val DELHI = Pin("Delhi NCR", "Delhi", "110017", "Malviya Nagar / Saket", availability = true, search = true)
val DELHI2 = Pin("Delhi NCR", "Delhi", "999999", "Test Area (fictional)", availability = true, search = true)
val BLR = Pin("Bengaluru", "Bengaluru", "560034", "Koramangala", availability = true, search = true)

fun five(vararg v: String) = List(5) { v.getOrElse(it) { "" } }

val FIXTURE = Prospect(FIX, "Beauty & personal care", listOf("Delhi NCR", "Bengaluru"), listOf(RIVAL),
    five(HERO1, HERO2), five(COMP1), five(), five())

fun setup(prospects: List<Prospect> = listOf(FIXTURE), today: Int = 0) = Setup(
    prospects = prospects,
    pins = listOf(DELHI, DELHI2, BLR),
    keywords = listOf(
        Keyword("Beauty & personal care", "sunscreen", "Generic", "", "Medium"),
        Keyword("Beauty & personal care", "face wash", "Generic", "", "High"),
        Keyword("Beauty & personal care", "glowlab vitamin c", "Own brand", "Example: GlowLab (fictional)", "High"),
        Keyword("Health & supplements", "whey protein", "Generic", "", "Medium"),
    ),
    dailyCap = 100, topN = 10, today = mapOf("Blinkit" to today),
)

fun card(name: String, size: String = "50 g", price: Double? = 299.0, ad: Boolean = false, inStock: Boolean = true) =
    Card(name, size, price, price, inStock, ad, 120)
```

`android/app/src/test/java/com/shubhamkr/blowup/PlannerTest.kt`:

```kotlin
package com.shubhamkr.blowup

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PlannerTest {
    private val allPins = setOf("110017", "999999")
    private val allKw = setOf("sunscreen", "face wash")

    @Test
    fun orderIsByPinThenSkusThenSearches() {
        val p = plan(setup(), listOf(FIXTURE), "Delhi NCR", allPins, allKw)
        assertEquals(listOf(
            "110017 competitor_sku $COMP1", "110017 hero_sku $HERO1", "110017 hero_sku $HERO2",
            "110017 search sunscreen", "110017 search face wash",
            "110017 search ${FIX.lowercase()}", "110017 search ${RIVAL.lowercase()}",
            "999999 competitor_sku $COMP1", "999999 hero_sku $HERO1", "999999 hero_sku $HERO2",
            "999999 search sunscreen", "999999 search face wash",
            "999999 search ${FIX.lowercase()}", "999999 search ${RIVAL.lowercase()}",
        ), p.checks.map { it.label })
        assertTrue(p.canStart)
        assertEquals(RIVAL, p.checks[0].competitorBrand)
        assertEquals(0, p.checks[0].skuIndex)
        assertEquals("High", p.checks.first { it.item == "face wash" }.tier)
        assertEquals("Own brand", p.checks[5].searchType)
        assertEquals("Competitor brand", p.checks[6].searchType)
        assertEquals(14, p.rows)
        assertEquals(10, p.minutes) // 14 × 40 s, rounded up
    }

    @Test
    fun untickedPinsAndKeywordsAreLeftOut() {
        val p = plan(setup(), listOf(FIXTURE), "Delhi NCR", setOf("999999"), setOf("sunscreen"))
        assertTrue(p.checks.all { it.pin.pin == "999999" })
        assertEquals(listOf("sunscreen"), p.checks.filter { it.searchType == "Generic" }.map { it.item })
    }

    @Test
    fun genericSearchIsSharedOnlyByProspectsItAppliesTo() {
        val other = FIXTURE.copy(brand = "Example: GlowLab (fictional)", competitors = emptyList(),
            heroSkus = five(), competitorSkus = five())
        val health = FIXTURE.copy(brand = "Whey Co", category = "Health & supplements", competitors = emptyList(),
            heroSkus = five(), competitorSkus = five())
        val s = setup(listOf(FIXTURE, other, health))
        val p = plan(s, listOf(FIXTURE, other, health), "Delhi NCR", setOf("110017"),
            setOf("sunscreen", "glowlab vitamin c", "whey protein"))
        val sun = p.checks.single { it.item == "sunscreen" }
        assertEquals(listOf(FIX, other.brand), sun.prospects)
        assertEquals(2, sun.rows)
        assertEquals(listOf("Whey Co"), p.checks.single { it.item == "whey protein" }.prospects)
        // A keyword scoped to one prospect is searched for that prospect only.
        assertEquals(listOf(other.brand), p.checks.single { it.item == "glowlab vitamin c" }.prospects)
        assertEquals(listOf("sunscreen", "face wash", "glowlab vitamin c", "whey protein"),
            keywordChoices(s, listOf(FIXTURE, other, health)))
        assertEquals(listOf("sunscreen", "face wash"), keywordChoices(s, listOf(FIXTURE)))
    }

    @Test
    fun capCountsRowsNotChecks() {
        val p = plan(setup(today = 87), listOf(FIXTURE), "Delhi NCR", allPins, allKw)
        assertEquals(13, p.remainingCap)
        assertFalse(p.canStart)
        assertTrue(p.problems.single().contains("14 rows"))
    }

    @Test
    fun competitorSkuMustNameExactlyOneCompetitor() {
        val bad = FIXTURE.copy(competitorSkus = five("Unbranded Sunscreen 50g"))
        val p = plan(setup(listOf(bad)), listOf(bad), "Delhi NCR", setOf("110017"), allKw)
        assertFalse(p.canStart)
        assertTrue(p.problems.single().contains("Unbranded Sunscreen 50g"))
    }

    @Test
    fun emptyPlanAndWrongRegionAreProblems() {
        assertTrue("Nothing to check" in plan(setup(), listOf(FIXTURE), "Delhi NCR", emptySet(), allKw).problems)
        val delhiOnly = FIXTURE.copy(regions = listOf("Delhi NCR"))
        assertTrue(plan(setup(listOf(delhiOnly)), listOf(delhiOnly), "Bengaluru", setOf("560034"), allKw)
            .problems.any { it.contains("not audited in Bengaluru") })
    }

    @Test
    fun parseSetupReadsTheBridgeReply() {
        val prospect = JSONObject().put("Brand", FIX).put("Category", "Beauty & personal care")
            .put("Regions to audit", "Delhi NCR; Bengaluru").put("Competitor 1", RIVAL).put("Competitor 2", "")
            .put("Hero SKU 1", HERO1).put("Hero SKU 2", HERO2).put("Competitor SKU 1", COMP1)
            .put("Hero SKU 1 Blinkit link", "https://blinkit.com/prn/x/prid/1")
        val region = JSONObject().put("Region", "Delhi NCR").put("City", "Delhi").put("PIN code", "110017")
            .put("Area", "Saket").put("Availability checks? (Y/N)", "Y").put("Search checks? (Y/N)", "N")
        val kw = { active: String -> JSONObject().put("Category", "Beauty & personal care").put("Keyword", "sunscreen")
            .put("Search type", "Generic").put("Prospect (blank = all in category)", "").put("Active? (Y/N)", active)
            .put("Search volume tier (High/Medium/Low)", "Medium") }
        val j = JSONObject().put("ok", true)
            .put("settings", JSONObject().put("window", 30).put("dailyCap", 100).put("topN", 10))
            .put("prospects", JSONArray().put(prospect)).put("regions", JSONArray().put(region))
            .put("keywords", JSONArray().put(kw("Y")).put(kw("N"))).put("today", JSONObject().put("Blinkit", 7))
        val s = parseSetup(j)
        assertEquals(listOf("Delhi NCR", "Bengaluru"), s.prospects[0].regions)
        assertEquals(listOf(RIVAL), s.prospects[0].competitors)
        assertEquals(five(HERO1, HERO2), s.prospects[0].heroSkus)
        assertEquals("https://blinkit.com/prn/x/prid/1", s.prospects[0].heroLinks[0])
        assertEquals(Pin("Delhi NCR", "Delhi", "110017", "Saket", availability = true, search = false), s.pins.single())
        assertEquals(1, s.keywords.size)
        assertEquals(10, s.topN)
        assertEquals(7, s.today["Blinkit"])
    }
}
```

`android/app/src/test/java/com/shubhamkr/blowup/MatcherTest.kt`:

```kotlin
package com.shubhamkr.blowup

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MatcherTest {
    @Test
    fun skuMatching() {
        assertEquals(Match.EXACT, matchSku(HERO1, "Fixture Co Sunscreen SPF 50", "50g"))
        assertEquals(Match.EXACT, matchSku(HERO1, "Fixture Co Sunscreen SPF 50 50g", ""))
        assertEquals(Match.EXACT, matchSku("Fixture Co 10% Serum - 30 ml", "Fixture Co 10% Serum", "30 ml"))
        assertEquals(Match.NEAR, matchSku(HERO1, "Fixture Co Sunscreen SPF 50", "100 g"))
        assertEquals(Match.NONE, matchSku(HERO1, "Other Brand Sunscreen", "50g"))
        assertEquals(Match.NONE, matchSku(HERO1, "", "50g"))
    }

    @Test
    fun brandAttributionUsesWholeWords() {
        assertTrue(belongs("Minimalist 10% Niacinamide Face Serum", "Minimalist"))
        assertTrue(belongs("Test Rival Sunscreen 50g (fictional)", RIVAL))
        assertFalse(belongs("Minimalistic Serum", "Minimalist"))
        assertFalse(belongs("Anything", ""))
        assertFalse(belongs("Brand Serum", "Brand (India)")) // only the "(fictional)" marker is ignored
        assertFalse(belongs("Fixture Co Sunscreen", FIX)) // "test fixture co" is not in the card name
    }

    @Test
    fun moneyAndCount() {
        assertEquals(1299.0, money("₹1,299")!!, 0.0)
        assertEquals(349.5, money("MRP ₹349.5")!!, 0.0)
        assertNull(money("free"))
        assertEquals(1234, count("(1,234)"))
        assertEquals(2500, count("2.5k"))
        assertNull(count(null))
    }

    private fun n(text: String = "", desc: String = "", id: String = "", l: Int, t: Int, r: Int, b: Int) =
        N(text, desc, if (id.isEmpty()) "" else "$BLINKIT:id/$id", l, t, r, b)

    @Test
    fun parseCardsReadsFieldsInReadingOrder() {
        val nodes = listOf(
            // Second row, read last.
            n(desc = "Test Rival Sunscreen is out of stock, 50 g", l = 0, t = 1000, r = 500, b = 1800),
            n(text = "Test Rival Sunscreen", id = "tv_name", l = 10, t = 1500, r = 490, b = 1550),
            // First row, right column, sponsored.
            n(desc = "Fixture Co Face Wash is available for ₹199, 100 ml", l = 540, t = 100, r = 1040, b = 900),
            n(text = "Ad", l = 560, t = 120, r = 600, b = 140),
            n(text = "₹199", id = "price", l = 560, t = 700, r = 700, b = 740),
            // First row, left column, with MRP and rating count; plus a stacked copy with the same bounds.
            n(desc = "Fixture Co Sunscreen SPF 50 is available for ₹299, 50 g", l = 0, t = 100, r = 500, b = 900),
            n(desc = "Fixture Co Sunscreen SPF 50 is available for ₹299, 50 g", l = 0, t = 100, r = 500, b = 900),
            n(text = "Fixture Co Sunscreen SPF 50", id = "tv_name", l = 10, t = 500, r = 490, b = 550),
            n(text = "50 g", id = "tv_uom_title", l = 10, t = 560, r = 200, b = 600),
            n(text = "₹299", id = "price", l = 10, t = 700, r = 150, b = 740),
            n(text = "₹349", id = "mrp", l = 160, t = 700, r = 300, b = 740),
            n(text = "(1,234)", id = "rating_start_view", l = 10, t = 620, r = 200, b = 660),
        )
        assertEquals(listOf(
            Card("Fixture Co Sunscreen SPF 50", "50 g", 299.0, 349.0, true, false, 1234),
            Card("Fixture Co Face Wash", "100 ml", 199.0, 199.0, true, true, null),
            Card("Test Rival Sunscreen", "50 g", null, null, false, false, null),
        ), parseCards(nodes))
    }

    @Test
    fun productPage() {
        val page = listOf(
            n(text = "₹299", id = "product_price", l = 0, t = 0, r = 1, b = 1),
            n(text = "MRP ₹349", id = "product_mrp", l = 0, t = 0, r = 1, b = 1),
            n(text = "Out of stock", id = "first_tag_view", l = 0, t = 0, r = 1, b = 1),
        )
        assertEquals(Card("", "", 299.0, 349.0, false, false, null), parseProductPage(page))
        assertNull(parseProductPage(listOf(n(text = "Home", l = 0, t = 0, r = 1, b = 1))))
        val named = page + listOf(n(text = "Fixture Co Sunscreen SPF 50", l = 0, t = 0, r = 1, b = 1),
            n(text = "50g", l = 0, t = 0, r = 1, b = 1), n(text = "Fixture Co", l = 0, t = 0, r = 1, b = 1))
        assertTrue(pageShows(HERO1, named))
        assertFalse(pageShows(HERO1, page + listOf(n(text = "Fixture Co", l = 0, t = 0, r = 1, b = 1)))) // brand label only
        assertFalse(pageShows(HERO1, page + listOf(n(text = "Fixture Co Sunscreen SPF 50", l = 0, t = 0, r = 1, b = 1),
            n(text = "100g", l = 0, t = 0, r = 1, b = 1)))) // other pack
    }

    @Test
    fun searchStatsCountsTopNOnly() {
        val cards = listOf(
            card("Test Rival Sunscreen", ad = true),
            card("Fixture Co Sunscreen", ad = true),
            card("Other Sunscreen"),
            card("Fixture Co Sunscreen Gel"),
            card("Fixture Co Lotion"), // 5th: outside top 4
        )
        assertEquals(Stats(2, 1, 1, 2, RIVAL, true), searchStats(cards, 4, "Fixture Co", listOf(RIVAL)))
        assertEquals(Stats(null, 0, 0, 0, "Other Sunscreen", false),
            searchStats(listOf(card("Other Sunscreen")), 10, "Fixture Co", listOf(RIVAL)))
    }
}
```


- [ ] **Step 3: Run them to see them fail**

Run: `cd android && ./gradlew -q testDebugUnitTest --tests '*PlannerTest' --tests '*MatcherTest'; cd ..`
Expected: compilation fails with `Unresolved reference` errors (`Pin`, `plan`, `matchSku`, ...).

- [ ] **Step 4: Write the model**

`android/app/src/main/java/com/shubhamkr/blowup/Model.kt`:

```kotlin
package com.shubhamkr.blowup

import org.json.JSONObject

const val BLINKIT = "com.grofers.customerapp"
const val PLATFORM = "Blinkit"

data class Prospect(
    val brand: String, val category: String, val regions: List<String>, val competitors: List<String>,
    // Five slots each, "" when blank, so Hero SKU i pairs with Competitor SKU i.
    val heroSkus: List<String>, val competitorSkus: List<String>,
    val heroLinks: List<String>, val competitorLinks: List<String>,
)

data class Pin(val region: String, val city: String, val pin: String, val area: String,
               val availability: Boolean, val search: Boolean)

data class Keyword(val category: String, val keyword: String, val type: String, val prospect: String, val tier: String)

data class Setup(val prospects: List<Prospect>, val pins: List<Pin>, val keywords: List<Keyword>,
                 val dailyCap: Int, val topN: Int, val today: Map<String, Int>)

/** The bridge's `setup` reply (objects keyed by the sheet's header names) as typed values. Inactive keywords are dropped. */
fun parseSetup(j: JSONObject): Setup {
    fun JSONObject.s(k: String) = optString(k, "").trim()
    fun JSONObject.five(prefix: String, suffix: String = "") = (1..5).map { s("$prefix $it$suffix") }
    fun list(k: String) = j.getJSONArray(k).let { a -> (0 until a.length()).map(a::getJSONObject) }
    val settings = j.getJSONObject("settings")
    val today = j.optJSONObject("today") ?: JSONObject()
    return Setup(
        prospects = list("prospects").map { p ->
            Prospect(p.s("Brand"), p.s("Category"),
                p.s("Regions to audit").split(";").map(String::trim).filter(String::isNotEmpty),
                (1..3).map { p.s("Competitor $it") }.filter(String::isNotEmpty),
                p.five("Hero SKU"), p.five("Competitor SKU"),
                p.five("Hero SKU", " Blinkit link"), p.five("Competitor SKU", " Blinkit link"))
        },
        pins = list("regions").map { r ->
            Pin(r.s("Region"), r.s("City"), r.s("PIN code"), r.s("Area"),
                r.s("Availability checks? (Y/N)") == "Y", r.s("Search checks? (Y/N)") == "Y")
        }.filter { it.pin.isNotEmpty() },
        keywords = list("keywords").filter { it.s("Active? (Y/N)") == "Y" }.map { k ->
            Keyword(k.s("Category"), k.s("Keyword"), k.s("Search type"),
                k.s("Prospect (blank = all in category)"), k.s("Search volume tier (High/Medium/Low)"))
        },
        dailyCap = settings.getInt("dailyCap"),
        topN = settings.getInt("topN"),
        today = today.keys().asSequence().associateWith { today.getInt(it) },
    )
}
```


- [ ] **Step 5: Write the matcher**

`android/app/src/main/java/com/shubhamkr/blowup/Matcher.kt`:

```kotlin
package com.shubhamkr.blowup

/** One on-screen node, reduced to what the parsers need. Bounds are screen pixels. */
data class N(val text: String, val desc: String, val id: String,
             val l: Int, val t: Int, val r: Int, val b: Int, val editable: Boolean = false) {
    val label get() = listOf(text, desc).filter(String::isNotEmpty).joinToString(" ")
    fun inside(o: N) = l >= o.l && t >= o.t && r <= o.r && b <= o.b
}

data class Card(val name: String, val size: String, val price: Double?, val mrp: Double?,
                val inStock: Boolean, val ad: Boolean, val ratingCount: Int?)

enum class Match { EXACT, NEAR, NONE }

/** Lower case, punctuation (except . and %) to spaces, single spaces. */
fun norm(s: String) = s.lowercase().replace(Regex("[^a-z0-9.% ]"), " ").replace(Regex("\\s+"), " ").trim()

/** True when [brand] appears in [text] as whole words, case and punctuation ignored. The sheet's test-data marker "(fictional)" is ignored. */
fun belongs(text: String, brand: String): Boolean {
    val b = norm(brand.replace("(fictional)", " ", ignoreCase = true))
    return b.isNotEmpty() && " ${norm(text)} ".contains(" $b ")
}

/** EXACT: the SKU equals the card's name, or name + pack size. NEAR: the SKU starts with the card's name (pack size differs). */
fun matchSku(sku: String, name: String, size: String): Match {
    val s = norm(sku)
    val n = norm(name)
    return when {
        n.isEmpty() -> Match.NONE
        s == n || s == norm("$name $size") -> Match.EXACT
        s.startsWith("$n ") -> Match.NEAR
        else -> Match.NONE
    }
}

fun money(s: String?): Double? =
    s?.let { Regex("\\d[\\d,]*(?:\\.\\d+)?").find(it)?.value?.replace(",", "")?.toDoubleOrNull() }

/** "(1,234)" → 1234, "2.5k" → 2500. */
fun count(s: String?): Int? {
    val m = s?.let { Regex("(\\d[\\d,]*(?:\\.\\d+)?)\\s*([kK])?").find(it) } ?: return null
    val v = m.groupValues[1].replace(",", "").toDoubleOrNull() ?: return null
    return (if (m.groupValues[2].isEmpty()) v else v * 1000).toInt()
}

private val CARD = Regex("^(.+?) is (?:available for ₹\\s?([\\d,.]+)|out of stock), (.+)$")

/** Blinkit result cards in reading order (top, then left). Stacked copies of a card (same bounds) count once. */
fun parseCards(nodes: List<N>): List<Card> = nodes
    .mapNotNull { root -> CARD.find(root.desc)?.let { root to it } }
    .distinctBy { (n, _) -> listOf(n.l, n.t, n.r, n.b) }
    .sortedWith(compareBy({ it.first.t }, { it.first.l }))
    .map { (root, m) ->
        val inner = nodes.filter { it !== root && it.inside(root) }
        fun id(s: String) = inner.firstOrNull { it.id.endsWith("/$s") }?.text?.takeIf(String::isNotEmpty)
        val price = money(id("price")) ?: money(m.groupValues[2])
        Card(name = id("tv_name") ?: m.groupValues[1], size = id("tv_uom_title") ?: m.groupValues[3],
            price = price, mrp = money(id("mrp")) ?: price, inStock = m.groupValues[2].isNotEmpty(),
            ad = inner.any { it.text == "Ad" || it.desc == "Ad" }, ratingCount = count(id("rating_start_view")))
    }

/** A Blinkit product page (opened from a saved link); null when the screen is not one. */
fun parseProductPage(nodes: List<N>): Card? {
    fun id(s: String) = nodes.firstOrNull { it.id.endsWith("/$s") }?.text?.takeIf(String::isNotEmpty)
    val price = money(id("product_price")) ?: return null
    val oos = nodes.any { it.label.contains("Out of stock", true) || it.label.contains("Notify me", true) }
    return Card("", "", price, money(id("product_mrp")) ?: price, !oos, false, count(id("second_tag_view")))
}

/** The product page shows [sku]: one text on it is the SKU, alone or with another text as its pack size. */
fun pageShows(sku: String, nodes: List<N>): Boolean {
    val texts = nodes.map { it.text }.filter(String::isNotEmpty)
    // ponytail: pairs every two texts (O(n²), ~200 nodes on a page); fine at this size.
    return texts.any { name -> (texts + "").any { size -> matchSku(sku, name, size) == Match.EXACT } }
}

data class Stats(val bestRank: Int?, val organic: Int, val sponsored: Int, val totalSponsored: Int,
                 val brandAt1: String, val firstAd: Boolean)

/** Search Log fields for one prospect from the cards read (spec 5, Search). [cards] must not be empty. */
fun searchStats(cards: List<Card>, topN: Int, prospect: String, competitors: List<String>): Stats {
    val top = cards.take(topN)
    val mine = top.withIndex().filter { belongs(it.value.name, prospect) }
    val first = top.first()
    return Stats(
        bestRank = mine.firstOrNull()?.index?.plus(1),
        organic = mine.count { !it.value.ad },
        sponsored = mine.count { it.value.ad },
        totalSponsored = top.count { it.ad },
        brandAt1 = (listOf(prospect) + competitors).firstOrNull { belongs(first.name, it) } ?: first.name,
        firstAd = first.ad,
    )
}
```


- [ ] **Step 6: Write the planner**

`android/app/src/main/java/com/shubhamkr/blowup/Planner.kt`:

```kotlin
package com.shubhamkr.blowup

enum class Kind { COMPETITOR_SKU, HERO_SKU, SEARCH }

data class Check(
    val kind: Kind, val pin: Pin, val item: String, val prospects: List<String>,
    val searchType: String = "", val tier: String = "",
    val skuIndex: Int = -1, val competitorBrand: String = "", val link: String = "",
) {
    /** Log rows this check writes: one per prospect for a search, one for a SKU check. */
    val rows get() = if (kind == Kind.SEARCH) prospects.size else 1
    val label get() = "${pin.pin} ${kind.name.lowercase()} $item"
}

data class Plan(val checks: List<Check>, val problems: List<String>, val remainingCap: Int, val minutes: Int) {
    val rows get() = checks.sumOf { it.rows }
    val canStart get() = problems.isEmpty()
}

/** The bridge's own rule: a Keywords row applies to a prospect of its category when its Prospect is blank or that prospect. */
fun applies(k: Keyword, p: Prospect) = k.category == p.category && (k.prospect.isEmpty() || k.prospect == p.brand)

/** Keyword texts the plan screen offers for these prospects. */
fun keywordChoices(setup: Setup, picked: List<Prospect>): List<String> =
    setup.keywords.filter { k -> picked.any { applies(k, it) } }.map { it.keyword }.distinct()

/** The competitor among Competitors 1-3 that a competitor SKU names; null when none or several do. */
fun competitorBrandOf(sku: String, p: Prospect): String? = p.competitors.filter { belongs(sku, it) }.singleOrNull()

/**
 * Checks in run order (spec 4.3): by PIN; at each PIN the SKU checks (competitor SKU before its hero SKU), then generic
 * searches shared by the prospects they apply to, then each prospect's own-brand and competitor-brand searches.
 */
fun plan(setup: Setup, picked: List<Prospect>, region: String, pins: Set<String>, keywords: Set<String>,
         secondsPerCheck: Int = 40): Plan {
    val problems = mutableListOf<String>()
    val checks = mutableListOf<Check>()
    for (p in picked) if (region !in p.regions) problems += "${p.brand} is not audited in $region"
    val rows = setup.keywords.filter { it.keyword in keywords }
    for (pin in setup.pins.filter { it.region == region && it.pin in pins }) {
        fun searches(type: String, forProspects: List<Prospect>) =
            rows.filter { it.type == type }.map { it.keyword }.distinct().mapNotNull { kw ->
                val matching = rows.filter { it.keyword == kw && it.type == type }
                val hits = forProspects.filter { p -> matching.any { applies(it, p) } }
                if (hits.isEmpty()) null
                else Check(Kind.SEARCH, pin, kw, hits.map { it.brand }, type,
                    matching.first { k -> hits.any { applies(k, it) } }.tier)
            }
        if (pin.availability) for (p in picked) for (i in 0 until 5) {
            val hero = p.heroSkus[i]
            if (hero.isEmpty()) continue
            val comp = p.competitorSkus[i]
            if (comp.isNotEmpty()) {
                val brand = competitorBrandOf(comp, p)
                if (brand == null) problems += "${p.brand}: competitor SKU \"$comp\" must name exactly one of its Competitors 1-3"
                else checks += Check(Kind.COMPETITOR_SKU, pin, comp, listOf(p.brand), skuIndex = i,
                    competitorBrand = brand, link = p.competitorLinks[i])
            }
            checks += Check(Kind.HERO_SKU, pin, hero, listOf(p.brand), skuIndex = i, link = p.heroLinks[i])
        }
        if (!pin.search) continue
        checks += searches("Generic", picked)
        for (p in picked) {
            val own = p.brand.lowercase()
            checks += Check(Kind.SEARCH, pin, own, listOf(p.brand), "Own brand")
            checks += searches("Own brand", listOf(p)).filter { it.item != own }
            val names = p.competitors.map(String::lowercase).distinct()
            names.forEach { checks += Check(Kind.SEARCH, pin, it, listOf(p.brand), "Competitor brand") }
            checks += searches("Competitor brand", listOf(p)).filter { it.item !in names }
        }
    }
    val remaining = setup.dailyCap - (setup.today[PLATFORM] ?: 0)
    val rowCount = checks.sumOf { it.rows }
    if (checks.isEmpty()) problems += "Nothing to check"
    if (rowCount > remaining) problems += "The plan writes $rowCount rows; Blinkit has $remaining left today"
    return Plan(checks, problems, remaining, (checks.size * secondsPerCheck + 59) / 60)
}
```


- [ ] **Step 7: Run the tests to see them pass**

Run: `cd android && ./gradlew -q testDebugUnitTest; cd ..`
Expected: exit 0; `android/app/build/test-results/testDebugUnitTest/` shows PlannerTest 7 tests, MatcherTest 6 tests, VerdictTest (spike) unchanged, 0 failures.

- [ ] **Step 8: Commit**

```bash
git add android/app/build.gradle.kts android/app/src/main/java/com/shubhamkr/blowup/{Model,Planner,Matcher}.kt android/app/src/test/java/com/shubhamkr/blowup/{Fixtures,PlannerTest,MatcherTest}.kt
git commit -m "App: setup model, run planner and Blinkit card matcher"
```

---

### Task 3: Rows and outbox, checked against the bridge

**Files:**
- Create: `android/app/src/main/java/com/shubhamkr/blowup/Rows.kt`, `Sender.kt`
- Create: `scripts/bridge/check_rows.js`
- Test: `android/app/src/test/java/com/shubhamkr/blowup/RowsTest.kt`, `SenderTest.kt`

**Interfaces:**
- Consumes (Task 2): `Check`, `Kind`, `Pin`, `Stats`, `PLATFORM`, `plan`, test fixtures `FIX`, `RIVAL`, `HERO1`, `COMP1`, `FIXTURE`, `setup()`.
- Consumes (bridge): `require("../../bridge/Lib.js")` exports `buildContext(prospectRows, regionRows, keywordRows)` and `validateRow(tab, row, ctx) -> string[]` (reasons; empty when valid).
- Produces (used by Task 4):
  - `data class SkuResult(listed: Boolean, inStock: Boolean?, price: Double?, mrp: Double?, ratingCount: Int?, notes: String, flagged: Boolean)`
  - `const val AVAILABILITY / COMPETITOR / SEARCH / RUNS` (tab names)
  - `fun runIdAt(millis): String`, `fun timestampAt(millis): String`, `fun checkKey(runId, pin, item, prospect): String`
  - `fun skuRow(ts, runId, c: Check, r: SkuResult, competitorPrice: Double?): Pair<String, List<Any>>`
  - `fun searchRow(ts, runId, c: Check, prospect: String, s: Stats, notes: String): List<Any>`
  - `fun runRow(runId, prospects: List<String>, region, planned, done, failed: Int): List<Any>`
  - `data class Pending(id: Long, checkId: Long, tab: String, row: List<Any>)` (checkId 0 = the Runs row)
  - `interface Queue { fun pending(): List<Pending>; fun sent(ids: Collection<Long>); fun refuse(checkIds: Collection<Long>, reason: String) }`
  - `sealed interface Reply { Ok; Invalid(badRows: Map<Int, String>); Retry(why); Fatal(error, details) }`; `fun interface Send { fun append(tab, rows: List<List<Any>>): Reply }`
  - `sealed interface Flush { Done; Later(why); Stop(why) }`; `fun flush(q: Queue, send: Send, batch: Int = 50): Flush`; `fun parseReply(j: JSONObject): Reply`

- [ ] **Step 1: Write the failing tests**

`android/app/src/test/java/com/shubhamkr/blowup/RowsTest.kt`:

```kotlin
package com.shubhamkr.blowup

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File

class RowsTest {
    private val runId = "2026-12-05 09:00"
    private val ts = "2026-12-05 09:01:02"
    private val checks = plan(setup(), listOf(FIXTURE), "Delhi NCR", setOf("110017"), setOf("sunscreen")).checks
    private val comp = checks[0]
    private val hero = checks[1]
    private val search = checks.first { it.item == "sunscreen" }

    @Test
    fun runIdAndTimestampAreAsiaKolkata() {
        val millis = 1_764_906_062_000L // 2025-12-05 03:41:02 UTC
        assertEquals("2025-12-05 09:11", runIdAt(millis))
        assertEquals("2025-12-05 09:11:02", timestampAt(millis))
    }

    @Test
    fun heroRowListedCarriesCompetitorPrice() {
        val (tab, row) = skuRow(ts, runId, hero, SkuResult(true, true, 299.0, 349.0, 120, "", false), 279.5)
        assertEquals(AVAILABILITY, tab)
        assertEquals(listOf<Any>(ts, "App", FIX, "Delhi NCR", "Delhi", "110017", "Blinkit", HERO1, "Y", "Y",
            299L, 349L, 279.5, "", "", 120L, runId, "$runId|Blinkit|110017|$HERO1|$FIX"), row)
    }

    @Test
    fun notListedBlanksStockPricesAndCount() {
        val (_, row) = skuRow(ts, runId, hero, SkuResult(false, null, null, null, null, "Not found in search; no Blinkit link", true), 279.0)
        assertEquals(listOf<Any>("N", "", "", "", "", "Not found in search; no Blinkit link", "", ""), row.subList(8, 16))
    }

    @Test
    fun competitorRowHasBrandBeforeRunId() {
        val (tab, row) = skuRow(ts, runId, comp, SkuResult(true, false, 250.0, 250.0, null, "", false), null)
        assertEquals(COMPETITOR, tab)
        assertEquals(19, row.size)
        assertEquals(listOf<Any>("", RIVAL, runId, "$runId|Blinkit|110017|$COMP1|$FIX"), row.subList(15, 19))
    }

    @Test
    fun searchAndRunsRows() {
        val row = searchRow(ts, runId, search, FIX, Stats(2, 1, 0, 3, RIVAL, true), "")
        assertEquals(listOf<Any>(ts, "App", FIX, "Delhi NCR", "Delhi", "110017", "Blinkit", "Generic", "sunscreen",
            2L, 1L, 0L, 3L, RIVAL, "Y", "", "Medium", runId, "$runId|Blinkit|110017|sunscreen|$FIX"), row)
        assertEquals(listOf<Any>(runId, FIX, "Delhi NCR", 6L, 5L, 0L, "Partial"), runRow(runId, listOf(FIX), "Delhi NCR", 6, 5, 0))
        assertEquals("Complete", runRow(runId, listOf(FIX), "Delhi NCR", 6, 5, 1)[6])
    }

    /** Written for scripts/bridge/check_rows.js, which runs them through the bridge's own validateRow. */
    @Test
    fun writeRowsForTheBridgeCheck() {
        val own = checks.first { it.searchType == "Own brand" }
        val rows = listOf(
            skuRow(ts, runId, hero, SkuResult(true, true, 299.0, 349.0, 120, "", false), 279.0),
            skuRow(ts, runId, hero, SkuResult(false, null, null, null, null, "Not found in search; no Blinkit link", true), null),
            skuRow(ts, runId, hero, SkuResult(true, false, 299.0, 299.0, null, "Read from product link", false), null),
            skuRow(ts, runId, comp, SkuResult(true, true, 250.0, 260.0, 40, "", false), null),
            SEARCH to searchRow(ts, runId, search, FIX, Stats(2, 1, 0, 3, RIVAL, true), ""),
            SEARCH to searchRow(ts, runId, search, FIX, Stats(null, 0, 0, 0, "Other Sunscreen", false), "Only 4 results"),
            SEARCH to searchRow(ts, runId, own, FIX, Stats(1, 2, 0, 1, FIX, false), ""),
        )
        val out = JSONArray(rows.map { (tab, row) -> JSONObject().put("tab", tab).put("row", JSONArray(row)) })
        File("build/rows-sample.json").apply { parentFile.mkdirs() }.writeText(out.toString(1))
    }
}
```

`android/app/src/test/java/com/shubhamkr/blowup/SenderTest.kt`:

```kotlin
package com.shubhamkr.blowup

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SenderTest {
    private class FakeQueue(rows: List<Pending>) : Queue {
        val rows = rows.toMutableList()
        val failed = mutableMapOf<Long, String>()
        override fun pending() = rows.toList()
        override fun sent(ids: Collection<Long>) { rows.removeAll { it.id in ids } }
        override fun refuse(checkIds: Collection<Long>, reason: String) {
            rows.removeAll { it.checkId in checkIds }
            checkIds.forEach { failed[it] = reason }
        }
    }

    private fun p(id: Long, tab: String = AVAILABILITY, check: Long = id) = Pending(id, check, tab, listOf("row$id"))

    @Test
    fun sendsTabByTabInBatches() {
        val q = FakeQueue((1L..5L).map { p(it) } + p(6, SEARCH) + p(7, RUNS, 0))
        val calls = mutableListOf<String>()
        val result = flush(q, { tab, rows -> calls += "$tab:${rows.size}"; Reply.Ok }, batch = 2)
        assertEquals(Flush.Done, result)
        assertEquals(listOf("$AVAILABILITY:2", "$AVAILABILITY:2", "$AVAILABILITY:1", "$SEARCH:1", "$RUNS:1"), calls)
        assertTrue(q.rows.isEmpty())
    }

    @Test
    fun retryLeavesRowsPending() {
        val q = FakeQueue(listOf(p(1)))
        assertEquals(Flush.Later("busy"), flush(q, { _, _ -> Reply.Retry("busy") }))
        assertEquals(1, q.rows.size)
    }

    @Test
    fun refusedRowsFailTheirChecksAndTheRestIsSent() {
        val q = FakeQueue(listOf(p(1), p(2), p(3)))
        var first = true
        val result = flush(q, { _, rows ->
            if (first) { first = false; Reply.Invalid(mapOf(1 to "Selling price above MRP")) }
            else { assertEquals(listOf(listOf("row1"), listOf("row3")), rows); Reply.Ok }
        })
        assertTrue(result is Flush.Stop)
        assertEquals(mapOf(2L to "Bridge refused: Selling price above MRP"), q.failed)
        assertTrue(q.rows.isEmpty())
    }

    @Test
    fun fatalStopsAndKeepsRows() {
        val q = FakeQueue(listOf(p(1)))
        assertEquals(Flush.Stop("headers_mismatch: {}"), flush(q, { _, _ -> Reply.Fatal("headers_mismatch", "{}") }))
        assertEquals(1, q.rows.size)
    }

    @Test
    fun invalidWithoutRowNumbersStops() {
        val q = FakeQueue(listOf(p(1)))
        assertTrue(flush(q, { _, _ -> Reply.Invalid(mapOf(9 to "x")) }) is Flush.Stop)
        assertEquals(1, q.rows.size)
    }

    @Test
    fun parseReplyMapsBridgeErrors() {
        assertEquals(Reply.Ok, parseReply(JSONObject("""{"ok":true,"written":["a"],"skipped":[]}""")))
        assertEquals(Reply.Invalid(mapOf(0 to "a; b")),
            parseReply(JSONObject("""{"ok":false,"error":"invalid_rows","details":[{"row":0,"reasons":["a","b"]}]}""")))
        assertEquals(Reply.Retry("incomplete_run"), parseReply(JSONObject("""{"ok":false,"error":"incomplete_run"}""")))
        assertEquals(Reply.Retry("busy"), parseReply(JSONObject("""{"ok":false,"error":"busy"}""")))
        assertEquals(Reply.Retry("target_not_empty"), parseReply(JSONObject("""{"ok":false,"error":"target_not_empty","details":3}""")))
        assertEquals(Reply.Fatal("over_cap", """{"platform":"Blinkit"}"""),
            parseReply(JSONObject("""{"ok":false,"error":"over_cap","details":{"platform":"Blinkit"}}""")))
        assertEquals(Reply.Fatal("unauthorized", ""), parseReply(JSONObject("""{"ok":false,"error":"unauthorized"}""")))
    }
}
```


- [ ] **Step 2: Run them to see them fail**

Run: `cd android && ./gradlew -q testDebugUnitTest --tests '*RowsTest' --tests '*SenderTest'; cd ..`
Expected: compilation fails with `Unresolved reference` (`skuRow`, `flush`, ...).

- [ ] **Step 3: Write the rows**

`android/app/src/main/java/com/shubhamkr/blowup/Rows.kt`:

```kotlin
package com.shubhamkr.blowup

import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/** Result of a hero or competitor SKU check. inStock is null only when not listed. */
data class SkuResult(val listed: Boolean, val inStock: Boolean?, val price: Double?, val mrp: Double?,
                     val ratingCount: Int?, val notes: String, val flagged: Boolean)

const val AVAILABILITY = "Availability Log"
const val COMPETITOR = "Competitor Availability Log"
const val SEARCH = "Search Log"
const val RUNS = "Runs"

fun stamp(millis: Long, pattern: String): String =
    SimpleDateFormat(pattern, Locale.US).apply { timeZone = TimeZone.getTimeZone("Asia/Kolkata") }.format(Date(millis))

fun runIdAt(millis: Long) = stamp(millis, "yyyy-MM-dd HH:mm")
fun timestampAt(millis: Long) = stamp(millis, "yyyy-MM-dd HH:mm:ss")

fun checkKey(runId: String, pin: String, item: String, prospect: String) =
    listOf(runId, PLATFORM, pin, item, prospect).joinToString("|")

private fun yn(b: Boolean?): String = when (b) { true -> "Y"; false -> "N"; null -> "" }

/** Whole numbers as integers (the bridge checks Number.isInteger for counts), blank when null. */
private fun num(d: Double?): Any = d?.let { if (it % 1.0 == 0.0) it.toLong() else it } ?: ""

private fun place(c: Check) = listOf(c.pin.region, c.pin.city, c.pin.pin, PLATFORM)

/** Tab and row for a SKU check: Availability Log (18 columns) or Competitor Availability Log (19). */
fun skuRow(ts: String, runId: String, c: Check, r: SkuResult, competitorPrice: Double?): Pair<String, List<Any>> {
    val prospect = c.prospects.single()
    val listed = r.listed
    val row = listOf<Any>(ts, "App", prospect) + place(c) + listOf(
        c.item, yn(listed),
        if (listed) yn(r.inStock) else "",
        if (listed) num(r.price) else "",
        if (listed) num(r.mrp) else "",
        if (listed && c.kind == Kind.HERO_SKU) num(competitorPrice) else "",
        r.notes, "",
        if (listed) r.ratingCount?.toLong() ?: "" else "")
    val key = checkKey(runId, c.pin.pin, c.item, prospect)
    return if (c.kind == Kind.COMPETITOR_SKU) COMPETITOR to row + listOf(c.competitorBrand, runId, key)
    else AVAILABILITY to row + listOf(runId, key)
}

/** Search Log row (19 columns: A-Q, then Run ID and Check key) for one prospect. */
fun searchRow(ts: String, runId: String, c: Check, prospect: String, s: Stats, notes: String): List<Any> =
    listOf<Any>(ts, "App", prospect) + place(c) + listOf(
        c.searchType, c.item, s.bestRank?.toLong() ?: "", s.organic.toLong(), s.sponsored.toLong(),
        s.totalSponsored.toLong(), s.brandAt1, yn(s.firstAd), notes, c.tier,
        runId, checkKey(runId, c.pin.pin, c.item, prospect))

/** Runs row (7 columns). */
fun runRow(runId: String, prospects: List<String>, region: String, planned: Int, done: Int, failed: Int): List<Any> =
    listOf(runId, prospects.joinToString("; "), region, planned.toLong(), done.toLong(), failed.toLong(),
        if (done + failed == planned) "Complete" else "Partial")
```


- [ ] **Step 4: Write the sender**

`android/app/src/main/java/com/shubhamkr/blowup/Sender.kt`:

```kotlin
package com.shubhamkr.blowup

import org.json.JSONObject

/** One outbox row. checkId 0 = the Runs row. */
data class Pending(val id: Long, val checkId: Long, val tab: String, val row: List<Any>)

interface Queue {
    /** Unsent rows, oldest first. */
    fun pending(): List<Pending>
    fun sent(ids: Collection<Long>)
    /** Drop these checks' unsent rows and mark the checks failed with [reason], in one transaction. */
    fun refuse(checkIds: Collection<Long>, reason: String)
}

sealed interface Reply {
    data object Ok : Reply
    /** invalid_rows: batch index → reasons. */
    data class Invalid(val badRows: Map<Int, String>) : Reply
    data class Retry(val why: String) : Reply
    data class Fatal(val error: String, val details: String) : Reply
}

fun interface Send {
    fun append(tab: String, rows: List<List<Any>>): Reply
}

sealed interface Flush {
    data object Done : Flush
    data class Later(val why: String) : Flush
    data class Stop(val why: String) : Flush
}

private val RETRY = setOf("busy", "internal", "target_not_empty", "incomplete_run")

fun parseReply(j: JSONObject): Reply {
    val error = j.optString("error", "")
    return when {
        j.optBoolean("ok") -> Reply.Ok
        error == "invalid_rows" -> j.getJSONArray("details").let { a ->
            Reply.Invalid((0 until a.length()).map(a::getJSONObject).associate { d ->
                val reasons = d.getJSONArray("reasons")
                d.getInt("row") to (0 until reasons.length()).joinToString("; ") { reasons.getString(it) }
            })
        }
        error in RETRY -> Reply.Retry(error)
        else -> Reply.Fatal(error.ifEmpty { "unknown" }, j.opt("details")?.toString().orEmpty())
    }
}

/**
 * Send every pending row, one tab at a time, up to [batch] per request (spec 6).
 * Refused rows fail their checks and the rest is still sent; the result is then Stop, so the run ends.
 */
fun flush(q: Queue, send: Send, batch: Int = 50): Flush {
    var refused: String? = null
    while (true) {
        val next = q.pending().groupBy { it.tab }.entries.firstOrNull()
            ?: return refused?.let { Flush.Stop(it) } ?: Flush.Done
        val rows = next.value.take(batch)
        when (val r = send.append(next.key, rows.map { it.row })) {
            Reply.Ok -> q.sent(rows.map { it.id })
            is Reply.Retry -> return Flush.Later(r.why)
            is Reply.Fatal -> return Flush.Stop("${r.error}: ${r.details}")
            is Reply.Invalid -> {
                val bad = r.badRows.filterKeys { it in rows.indices }
                if (bad.isEmpty()) return Flush.Stop("invalid_rows without row numbers")
                bad.forEach { (i, why) -> q.refuse(listOf(rows[i].checkId), "Bridge refused: $why") }
                refused = "The bridge refused ${bad.size} row(s); see failed checks"
            }
        }
    }
}
```


- [ ] **Step 5: Run the tests to see them pass**

Run: `cd android && ./gradlew -q testDebugUnitTest; cd ..`
Expected: exit 0; RowsTest 6, SenderTest 6, 0 failures. `android/app/build/rows-sample.json` now holds 7 rows.

- [ ] **Step 6: Write the bridge contract check**

`scripts/bridge/check_rows.js`:

```js
// Runs rows written by the Android unit tests (RowsTest) through the bridge's own validation.
// Usage: node scripts/bridge/check_rows.js android/app/build/rows-sample.json
const L = require("../../bridge/Lib.js");
const fs = require("fs");

const FIX = "Test: Fixture Co (fictional)";
const prospect = new Array(43).fill("");
prospect[0] = FIX; prospect[1] = "Beauty & personal care"; prospect[2] = "Delhi NCR; Bengaluru";
prospect[18] = "Test fixture"; prospect[19] = "Test Rival (fictional)";
prospect[22] = "Fixture Co Sunscreen SPF 50 50g"; prospect[23] = "Fixture Co Face Wash 100ml";
prospect[28] = "Test Rival Sunscreen 50g (fictional)";
const ctx = L.buildContext([prospect],
  [["Delhi NCR", "Delhi", "Tier 1", "110017", "Malviya Nagar / Saket", "Y", "Y", "", "", "", ""],
   ["Bengaluru", "Bengaluru", "Tier 1", "560034", "Koramangala", "Y", "Y", "", "", "", ""]],
  [["Beauty & personal care", "sunscreen", "Generic", "", "Y", "Medium"]]);

const rows = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
let bad = 0;
rows.forEach(({ tab, row }, i) => {
  const why = L.validateRow(tab, row, ctx);
  if (why.length) { bad++; console.log(`row ${i} (${tab}): ${why.join("; ")}`); }
});
console.log(`${rows.length} rows, ${bad} refused`);
process.exit(bad ? 1 : 0);
```


- [ ] **Step 7: Run the contract check**

Run: `node scripts/bridge/check_rows.js android/app/build/rows-sample.json`
Expected: `7 rows, 0 refused`, exit 0. If any row is refused, the Kotlin row builder is wrong (the bridge is the contract): fix `Rows.kt`, not the script.

- [ ] **Step 8: Commit**

```bash
git add android/app/src/main/java/com/shubhamkr/blowup/{Rows,Sender}.kt android/app/src/test/java/com/shubhamkr/blowup/{RowsTest,SenderTest}.kt scripts/bridge/check_rows.js
git commit -m "App: bridge rows and outbox sender, checked with the bridge's validation"
```

---

### Task 4: Device layer (reader, Blinkit steps, store, bridge client, run loop, screens)

**Files:**
- Replace: `android/app/src/main/java/com/shubhamkr/blowup/Verdict.kt`, `ShelfService.kt`, `MainActivity.kt`
- Replace: `android/app/src/test/java/com/shubhamkr/blowup/VerdictTest.kt`
- Create: `android/app/src/test/java/com/shubhamkr/blowup/BridgeTest.kt`
- Create: `Reader.kt`, `Blinkit.kt`, `Store.kt`, `Bridge.kt`, `Secrets.kt`, `Runner.kt` (same package directory)
- Replace: `android/app/src/main/AndroidManifest.xml`, `android/app/src/main/res/xml/shelf_service.xml`
- Modify: `docs/superpowers/specs/2026-12-06-blinkit-pilot-app-design.md` (status line; new section 13)

**Interfaces:**
- Consumes: everything Tasks 2–3 produce.
- Produces (used by Tasks 5–8, on the tablet):
  - `Verdict.kt`: `data class Win(pkg: String?, type: Int, layer: Int)`, `val OVERLAYS: Set<String>`, `fun blinkitAlone(wins, appType): Boolean`, `fun changedBeyondChurn(before: List<Set<String>>, after: Set<String>): Boolean`, `fun headerMatches(header, p: Pin): Boolean`, `fun blockReason(texts: Collection<String>): String?`
  - `Bridge.kt`: `fun bridgeUrlOk(u: String): Boolean`, `fun redirectOk(u: String): Boolean`; `Store.finish(...)` returns `Boolean` (false when the check was already finished)
  - `object BlinkitLabels` in `Blinkit.kt`: the only place Blinkit screen texts live (Task 6 calibrates it), plus `OVERLAYS` in `Verdict.kt`.
  - adb dump: `adb shell am broadcast -a com.shubhamkr.blowup.DUMP` writes `/sdcard/Android/data/com.shubhamkr.blowup/files/dump.json` (`windows` list and visible `nodes` of Blinkit's window).
  - Screenshots: `/sdcard/Android/data/com.shubhamkr.blowup/files/Pictures/<Run ID with non [0-9A-Za-z-] as _>/<check key with non [0-9A-Za-z.-] as _>.png`.

The spike's `Verdict.kt` functions (`outcome`, the 3-argument `changedBeyondChurn`) and its broadcast command interface go away in this task; the new `ShelfService.kt` no longer uses them.

- [ ] **Step 1: Replace the verdict test and add the bridge URL test (fail: new functions do not exist yet)**

`android/app/src/test/java/com/shubhamkr/blowup/VerdictTest.kt`:

```kotlin
package com.shubhamkr.blowup

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class VerdictTest {
    private val app = 1 // AccessibilityWindowInfo.TYPE_APPLICATION

    @Test
    fun blinkitMustBeTheOnlyAppOnScreen() {
        assertTrue(blinkitAlone(listOf(Win(BLINKIT, app, 1)), app))
        assertTrue(blinkitAlone(listOf(Win(BLINKIT, app, 1), Win(BLINKIT, app, 2)), app)) // stacked copies
        assertTrue(blinkitAlone(listOf(Win(BLINKIT, app, 1), Win("com.android.systemui", app, 9)), app))
        assertTrue(blinkitAlone(listOf(Win(BLINKIT, app, 1), Win("com.android.launcher", 3, 9)), app)) // not an app window
        assertFalse(blinkitAlone(listOf(Win(BLINKIT, app, 1), Win("com.whatsapp", app, 5)), app)) // floating window above
        assertFalse(blinkitAlone(listOf(Win("com.whatsapp", app, 1), Win(BLINKIT, app, 5)), app)) // split screen
        assertFalse(blinkitAlone(listOf(Win("com.android.systemui", app, 1)), app))
        assertFalse(blinkitAlone(emptyList(), app))
    }

    @Test
    fun rotatingTextIsNotAChange() {
        val before = listOf(setOf("Home", "Search \"milk\""), setOf("Home", "Search \"eggs\""), setOf("Home", "Search \"bread\""))
        assertFalse(changedBeyondChurn(before, setOf("Home", "Search \"rice\"")))
        assertTrue(changedBeyondChurn(before, setOf("Results", "Search \"rice\"")))
    }

    @Test
    fun headerCheck() {
        assertTrue(headerMatches("Delivery in 8 minutes · Saket, New Delhi 110017", DELHI))
        assertTrue(headerMatches("HOME - Malviya Nagar, Delhi", DELHI))
        assertFalse(headerMatches("Koramangala, Bengaluru 560034", DELHI))
    }

    @Test
    fun blockScreens() {
        assertEquals("captcha", blockReason(listOf("Please complete the CAPTCHA")))
        assertEquals("login wall", blockReason(listOf("Login", "Enter mobile number", "Continue")))
        assertNull(blockReason(listOf("Login", "Enter mobile number", "Skip login")))
        assertNull(blockReason(listOf("sunscreen", "ADD")))
    }
}
```

`android/app/src/test/java/com/shubhamkr/blowup/BridgeTest.kt`:

```kotlin
package com.shubhamkr.blowup

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BridgeTest {
    @Test
    fun secretGoesOnlyToAnAppsScriptWebApp() {
        assertTrue(bridgeUrlOk("https://script.google.com/macros/s/AKfyEXAMPLE/exec"))
        assertFalse(bridgeUrlOk("http://script.google.com/macros/s/AKfyEXAMPLE/exec"))
        assertFalse(bridgeUrlOk("https://script.google.com.evil.example/macros/s/x/exec"))
        assertFalse(bridgeUrlOk("https://evil.example/macros/s/x/exec"))
        assertFalse(bridgeUrlOk("https://script.google.com/home"))
        assertFalse(bridgeUrlOk("not a url"))
    }

    @Test
    fun redirectMustStayOnAppsScriptHosts() {
        assertTrue(redirectOk("https://script.googleusercontent.com/macros/echo?user_content_key=x"))
        assertFalse(redirectOk("https://evil.example/echo"))
        assertFalse(redirectOk("http://script.googleusercontent.com/macros/echo"))
    }
}
```


Run: `cd android && ./gradlew -q testDebugUnitTest --tests '*VerdictTest' --tests '*BridgeTest'; cd ..`
Expected: compilation fails with `Unresolved reference` (`Win`, `blinkitAlone`, `headerMatches`, `blockReason`, `bridgeUrlOk`, `redirectOk`).

- [ ] **Step 2: Replace `Verdict.kt`**

`android/app/src/main/java/com/shubhamkr/blowup/Verdict.kt`:

```kotlin
package com.shubhamkr.blowup

/** A window as the guard sees it. type uses AccessibilityWindowInfo's constants. */
data class Win(val pkg: String?, val type: Int, val layer: Int)

/** Windows drawn over apps that are not apps (HyperOS draws System UI as application windows). Calibrated on the tablet. */
val OVERLAYS = setOf("com.android.systemui")

/**
 * Safe to act only when every non-overlay application window on screen belongs to Blinkit (it may stack copies).
 * Another app in split screen or a floating window makes this false.
 */
fun blinkitAlone(wins: List<Win>, appType: Int): Boolean {
    val apps = wins.filter { it.type == appType && it.pkg !in OVERLAYS }
    return apps.isNotEmpty() && apps.all { it.pkg == BLINKIT }
}

/**
 * True when a text present in every "before" sample is gone after the action.
 * The samples span about 2 s, so texts that rotate on their own (banners, placeholders) are not in all of them.
 */
fun changedBeyondChurn(before: List<Set<String>>, after: Set<String>): Boolean =
    (before.reduce { a, b -> a intersect b } - after).isNotEmpty()

/** The header shows the PIN, or the first word of its Area (case ignored). */
fun headerMatches(header: String, p: Pin): Boolean {
    val h = " ${norm(header)} "
    val area = norm(p.area).split(" ").firstOrNull().orEmpty()
    return h.contains(p.pin) || (area.isNotEmpty() && h.contains(" $area "))
}

private val BLOCK_WORDS = listOf("captcha", "verify you are human", "are you a robot", "access denied", "unusual activity",
    "too many requests")

/** A reason to stop the run at once, or null. A login screen with a Skip button is not a wall. */
fun blockReason(texts: Collection<String>): String? {
    val all = texts.joinToString("\n").lowercase()
    BLOCK_WORDS.firstOrNull { it in all }?.let { return it }
    val login = "enter mobile number" in all || "enter your mobile" in all || ("login" in all && "otp" in all)
    return if (login && "skip" !in all) "login wall" else null
}
```


- [ ] **Step 3: Write the reader**

`android/app/src/main/java/com/shubhamkr/blowup/Reader.kt`:

```kotlin
package com.shubhamkr.blowup

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Path
import android.graphics.Rect
import android.net.Uri
import android.os.Bundle
import android.view.Display
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.random.Random

class Blocked(reason: String) : Exception(reason)
class NotInFront : Exception("Blinkit not in front")
class Unrecognised(what: String) : Exception("Screen not recognised: $what")

/** Reads and drives Blinkit's top window (spike reader, hardened per spec 8). Every driving action is paced and guarded. */
class Reader(
    private val svc: AccessibilityService, private val pace: Boolean = true,
    /** Called every few seconds while Blinkit is not alone on screen; return true to give up (owner pressed Stop). */
    private val waiting: () -> Boolean = { true },
) {
    private val app = AccessibilityWindowInfo.TYPE_APPLICATION

    fun windows(): List<Win> = svc.windows.map { Win(it.root?.packageName?.toString(), it.type, it.layer) }

    fun alone() = blinkitAlone(windows(), app)

    private fun root(): AccessibilityNodeInfo? = svc.windows.filter { it.type == app }
        .sortedByDescending { it.layer }.mapNotNull { it.root }
        .firstOrNull { it.packageName?.toString() == BLINKIT }

    private fun raw(): List<AccessibilityNodeInfo> {
        val out = mutableListOf<AccessibilityNodeInfo>()
        fun walk(n: AccessibilityNodeInfo?) {
            if (n == null) return
            out += n
            for (i in 0 until n.childCount) walk(n.getChild(i))
        }
        svc.clearCache() // read the live screen, not a cached copy
        walk(root())
        return out.filter { it.isVisibleToUser }
    }

    private fun toN(n: AccessibilityNodeInfo): N {
        val r = Rect().also(n::getBoundsInScreen)
        val secret = n.isPassword
        return N(if (secret) "" else n.text?.toString().orEmpty(), if (secret) "" else n.contentDescription?.toString().orEmpty(),
            n.viewIdResourceName.orEmpty(), r.left, r.top, r.right, r.bottom, n.isEditable)
    }

    fun snapshot(): List<N> = raw().map(::toN)

    fun texts(): Set<String> = snapshot().map { it.label }.filter(String::isNotEmpty).toSet()

    /** Polls [cond] for up to [ms]; a block screen seen meanwhile stops the run (Blocked), never waited out. */
    fun waitFor(ms: Long, cond: () -> Boolean): Boolean {
        val end = System.currentTimeMillis() + ms
        while (true) {
            blockReason(texts())?.let { throw Blocked(it) }
            if (cond()) return true
            if (System.currentTimeMillis() >= end) return false
            Thread.sleep(250)
        }
    }

    /** Human pace (3-8 s), then: Blinkit alone on screen (else wait for the owner), and no block screen. */
    private fun guard() {
        if (pace) Thread.sleep(3_000L + Random.nextLong(5_001))
        waitAlone()
        blockReason(texts())?.let { throw Blocked(it) }
    }

    private fun waitAlone() {
        while (!alone()) {
            if (waiting()) throw NotInFront()
            Thread.sleep(3_000)
        }
    }

    /** Four samples over about 2 s, so texts that rotate on their own are not in all of them. */
    private fun samples(read: () -> Set<String>): List<Set<String>> =
        (0 until 4).map { if (it > 0) Thread.sleep(500); read() }

    /** Clicks the first node matching [match] (never a password field); true when the screen then changed. */
    fun click(match: (N) -> Boolean): Boolean {
        guard()
        val node = raw().firstOrNull { n -> !n.isPassword && toN(n).let { it.r > it.l && it.b > it.t && match(it) } } ?: return false
        val before = samples(::texts)
        val target = clickableAncestor(node) ?: node
        // Some apps reject ACTION_CLICK on nodes marked clickable; a real tap still works.
        if (!target.performAction(AccessibilityNodeInfo.ACTION_CLICK)) tap(target)
        return waitFor(2_500) { changedBeyondChurn(before, texts()) }
    }

    fun clickLabel(vararg labels: String) =
        click { n -> labels.any { it.isNotEmpty() && n.label.contains(it, ignoreCase = true) } }

    /** Sets the text of the focused (else the only) editable, non-password field; true when the field holds it. */
    fun type(text: String): Boolean {
        guard()
        val fields = raw().filter { it.isEditable && !it.isPassword }
        val field = fields.firstOrNull { it.isFocused } ?: fields.singleOrNull() ?: return false // several, none focused: refuse
        field.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
        if (!field.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, Bundle().apply {
                putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text)
            })) return false
        return waitFor(2_000) { raw().any { it.isEditable && !it.isPassword && it.text?.toString() == text } }
    }

    /** Scrolls the largest scrollable list; true when texts inside that list changed (not the whole screen). */
    fun scroll(): Boolean {
        guard()
        val list = raw().filter { it.isScrollable }.maxByOrNull { Rect().also(it::getBoundsInScreen).let { r -> r.width() * r.height() } }
            ?: return false
        val box = toN(list)
        val inBox = { snapshot().filter { it.inside(box) }.map { it.label }.filter(String::isNotEmpty).toSet() }
        val before = samples(inBox)
        if (!list.performAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD) ||
            !waitFor(2_500) { changedBeyondChurn(before, inBox()) }) swipe(list)
        return waitFor(2_500) { changedBeyondChurn(before, inBox()) }
    }

    fun back() {
        guard()
        svc.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK)
        Thread.sleep(1_500)
    }

    /** Brings Blinkit to the front from its launcher entry (paced like every other action). */
    fun launch() {
        if (pace) Thread.sleep(3_000L + Random.nextLong(5_001))
        val i = svc.packageManager.getLaunchIntentForPackage(BLINKIT) ?: throw Unrecognised("Blinkit is not installed")
        svc.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        if (!waitFor(15_000) { alone() }) waitAlone()
    }

    /** Opens a saved Blinkit product link in the Blinkit app (shown at the location set in the app). */
    fun openLink(url: String) {
        guard()
        svc.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).setPackage(BLINKIT).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        Thread.sleep(3_000)
    }

    /** Saves the screen as PNG; false if Android refused. */
    fun screenshot(f: File): Boolean {
        val done = CountDownLatch(1)
        var ok = false
        svc.takeScreenshot(Display.DEFAULT_DISPLAY, svc.mainExecutor, object : AccessibilityService.TakeScreenshotCallback {
            override fun onSuccess(s: AccessibilityService.ScreenshotResult) {
                try {
                    Bitmap.wrapHardwareBuffer(s.hardwareBuffer, s.colorSpace)?.copy(Bitmap.Config.ARGB_8888, false)?.let { bmp ->
                        f.parentFile?.mkdirs()
                        f.outputStream().use { ok = bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
                    }
                } finally {
                    s.hardwareBuffer.close()
                    done.countDown()
                }
            }
            override fun onFailure(code: Int) = done.countDown()
        })
        done.await(10, TimeUnit.SECONDS)
        return ok
    }

    private tailrec fun clickableAncestor(n: AccessibilityNodeInfo?): AccessibilityNodeInfo? =
        if (n == null || n.isClickable) n else clickableAncestor(n.parent)

    private fun tap(n: AccessibilityNodeInfo): Boolean {
        val r = Rect().also(n::getBoundsInScreen)
        val path = Path().apply { moveTo(r.exactCenterX(), r.exactCenterY()) }
        return svc.dispatchGesture(GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0, 50)).build(), null, null)
    }

    private fun swipe(n: AccessibilityNodeInfo): Boolean {
        val r = Rect().also(n::getBoundsInScreen)
        val path = Path().apply {
            moveTo(r.exactCenterX(), r.top + r.height() * 0.7f)
            for (i in 1..10) lineTo(r.exactCenterX(), r.top + r.height() * (0.7f - 0.04f * i))
        }
        return svc.dispatchGesture(GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0, 600)).build(), null, null)
    }
}
```


- [ ] **Step 4: Write the Blinkit steps**

`android/app/src/main/java/com/shubhamkr/blowup/Blinkit.kt`:

```kotlin
package com.shubhamkr.blowup

/**
 * Blinkit screen texts the adapter looks for. From the spike (phone layout, guest); confirmed or corrected on the tablet
 * in the calibration task, which is the only place these should change.
 */
object BlinkitLabels {
    /** The home search bar shows a rotating placeholder that starts with: Search " */
    const val SEARCH_BAR = "Search \""
    /** Opens the location picker: shown after a cold start (location permission denied), else the header. */
    val PICKER_OPENERS = arrayOf("Select location manually", "Delivery in")
    val LOCATION_SEARCH = arrayOf("Search delivery location", "Search for area")
    val CONFIRM = arrayOf("Confirm location", "Confirm & proceed")
    val POPUPS = arrayOf("Skip login", "Ok, got it!", "Close")
    /** Nodes whose bottom edge is above this (px, phone layout 1080x2400) form the header. */
    const val HEADER_MAX_Y = 450
}

/** Blinkit steps (spec 5). Throws Blocked / NotInFront / Unrecognised; the runner decides what they mean for the run. */
class Blinkit(private val r: Reader, private val topN: Int) {
    private val L = BlinkitLabels

    /** Sets the delivery location to [p] through the picker and confirms it in the header; two tries. */
    fun setLocation(p: Pin): Boolean {
        r.launch()
        repeat(2) {
            dismissPopups()
            if (!r.clickLabel(*L.PICKER_OPENERS)) return@repeat
            r.clickLabel(*L.LOCATION_SEARCH) // the field may already have focus
            if (!r.type(p.pin)) return@repeat
            val area = p.area.split("/").first().trim()
            val suggestion = { n: N -> !n.editable && (n.label.contains(p.pin) || (area.isNotEmpty() && n.label.contains(area, true))) }
            r.waitFor(8_000) { r.snapshot().any(suggestion) }
            if (!r.click(suggestion)) return@repeat
            r.clickLabel(*L.CONFIRM)
            dismissPopups()
            if (r.waitFor(8_000) { headerMatches(header(), p) }) return true
        }
        return false
    }

    /** Types [q] and reads up to N cards in reading order; fewer means the list ended (three scrolls added nothing). */
    fun search(q: String): List<Card> {
        openSearch()
        if (!r.type(q)) throw Unrecognised("search field")
        if (!r.waitFor(10_000) { parseCards(r.snapshot()).isNotEmpty() }) {
            blockReason(r.texts())?.let { throw Blocked(it) }
            return emptyList()
        }
        val seen = LinkedHashMap<Triple<String, String, Boolean>, Card>()
        var stuck = 0
        while (true) {
            val added = parseCards(r.snapshot()).count { seen.putIfAbsent(Triple(it.name, it.size, it.ad), it) == null }
            if (seen.size >= topN) break
            stuck = if (added == 0) stuck + 1 else 0
            if (stuck >= 3) break
            r.scroll()
        }
        return seen.values.take(topN)
    }

    /** Hero or competitor SKU check (F7): exact match in search; near match (flagged); the saved link, if it shows this SKU; else not listed (flagged). */
    fun checkSku(sku: String, link: String): SkuResult {
        val cards = search(sku)
        cards.firstOrNull { matchSku(sku, it.name, it.size) == Match.EXACT }?.let {
            return SkuResult(true, it.inStock, it.price, it.mrp, it.ratingCount, if (it.inStock) "" else "Out of stock shown", false)
        }
        cards.firstOrNull { matchSku(sku, it.name, it.size) == Match.NEAR }?.let {
            return SkuResult(false, null, null, null, null, "Near match: ${it.size}", true)
        }
        if (link.isNotEmpty()) {
            r.openLink(link)
            var nodes = emptyList<N>()
            if (!r.waitFor(10_000) { nodes = r.snapshot(); parseProductPage(nodes) != null }) throw Unrecognised("product page")
            if (!pageShows(sku, nodes)) return SkuResult(false, null, null, null, null, "Saved link shows another product", true)
            val pg = parseProductPage(nodes)!!
            return SkuResult(true, pg.inStock, pg.price, pg.mrp, pg.ratingCount, "Read from product link", false)
        }
        return SkuResult(false, null, null, null, null, "Not found in search; no Blinkit link", true)
    }

    private fun header() = r.snapshot().filter { it.b <= L.HEADER_MAX_Y }.joinToString(" ") { it.label }

    private fun dismissPopups() {
        repeat(3) {
            if (r.texts().none { t -> L.POPUPS.any { t.contains(it, ignoreCase = true) } }) return
            r.clickLabel(*L.POPUPS)
        }
    }

    private fun openSearch() {
        repeat(4) {
            if (r.snapshot().any { it.editable }) return
            if (!r.clickLabel(L.SEARCH_BAR)) r.back()
        }
        if (r.snapshot().none { it.editable }) throw Unrecognised("search bar")
    }
}
```


- [ ] **Step 5: Write the store, bridge client and secrets**

`android/app/src/main/java/com/shubhamkr/blowup/Store.kt`:

```kotlin
package com.shubhamkr.blowup

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONArray

data class RunInfo(val id: String, val prospects: List<String>, val region: String, val planned: Int)
data class Counts(val done: Int, val failed: Int)

/** Runs, their checks, and the outbox of bridge rows (spec 6). A check's rows are saved with its state in one transaction. */
class Store(c: Context) : SQLiteOpenHelper(c, "runs.db", null, 1), Queue {
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE run(id TEXT PRIMARY KEY, prospects TEXT, region TEXT, planned INTEGER, ended INTEGER DEFAULT 0)")
        db.execSQL("CREATE TABLE chk(id INTEGER PRIMARY KEY AUTOINCREMENT, run TEXT, pos INTEGER, label TEXT, " +
            "state TEXT DEFAULT 'pending', reason TEXT DEFAULT '')")
        db.execSQL("CREATE TABLE outbox(id INTEGER PRIMARY KEY AUTOINCREMENT, chk INTEGER, tab TEXT, row TEXT, sent INTEGER DEFAULT 0)")
    }

    override fun onUpgrade(db: SQLiteDatabase, old: Int, new: Int) {}

    /** Saves the run and its planned checks; returns the check ids in plan order. */
    fun startRun(info: RunInfo, labels: List<String>): List<Long> = tx { db ->
        db.insertOrThrow("run", null, ContentValues().apply {
            put("id", info.id); put("prospects", info.prospects.joinToString("; ")); put("region", info.region)
            put("planned", info.planned)
        })
        labels.mapIndexed { i, label ->
            db.insertOrThrow("chk", null, ContentValues().apply { put("run", info.id); put("pos", i); put("label", label) })
        }
    }

    /** Marks a pending check done, flagged or failed and queues its rows, atomically. A finished check is never changed. */
    fun finish(checkId: Long, state: String, reason: String, rows: List<Pair<String, List<Any>>>): Boolean = tx { db ->
        val n = db.update("chk", ContentValues().apply { put("state", state); put("reason", reason) },
            "id=? AND state='pending'", arrayOf("$checkId"))
        if (n == 1) rows.forEach { (tab, row) -> queue(db, checkId, tab, row) }
        n == 1
    }

    fun queueRunRow(row: List<Any>) = tx { db -> queue(db, 0, RUNS, row) }

    fun runRowQueued(runId: String): Boolean = readableDatabase.rawQuery(
        "SELECT 1 FROM outbox WHERE tab=? AND row LIKE ?", arrayOf(RUNS, "[\"$runId\"%")).use { it.moveToFirst() }

    /** The newest run not yet closed, if any. */
    fun openRun(): RunInfo? = readableDatabase.rawQuery(
        "SELECT id, prospects, region, planned FROM run WHERE ended=0 ORDER BY id DESC LIMIT 1", null).use {
        if (!it.moveToFirst()) null
        else RunInfo(it.getString(0), it.getString(1).split("; "), it.getString(2), it.getInt(3))
    }

    fun endRun(runId: String) = tx { db -> db.update("run", ContentValues().apply { put("ended", 1) }, "id=?", arrayOf(runId)) }

    /** Done counts checks whose rows were accepted (done or flagged); failed counts failed checks. */
    fun counts(runId: String): Counts = readableDatabase.rawQuery(
        "SELECT SUM(state IN ('done','flagged')), SUM(state='failed') FROM chk WHERE run=?", arrayOf(runId)).use {
        it.moveToFirst(); Counts(it.getInt(0), it.getInt(1))
    }

    fun lastRun(): String? = readableDatabase.rawQuery("SELECT id FROM run ORDER BY id DESC LIMIT 1", null).use {
        if (it.moveToFirst()) it.getString(0) else null
    }

    /** "label: reason" for every flagged or failed check, in plan order. */
    fun problems(runId: String): List<String> = readableDatabase.rawQuery(
        "SELECT label, state, reason FROM chk WHERE run=? AND state IN ('flagged','failed') ORDER BY pos", arrayOf(runId)).use {
        generateSequence { if (it.moveToNext()) "${it.getString(1)} ${it.getString(0)}: ${it.getString(2)}" else null }.toList()
    }

    override fun pending(): List<Pending> = readableDatabase.rawQuery(
        "SELECT id, chk, tab, row FROM outbox WHERE sent=0 ORDER BY id", null).use {
        generateSequence {
            if (!it.moveToNext()) null
            else JSONArray(it.getString(3)).let { a ->
                Pending(it.getLong(0), it.getLong(1), it.getString(2), (0 until a.length()).map(a::get))
            }
        }.toList()
    }

    override fun sent(ids: Collection<Long>) = tx { db ->
        ids.forEach { db.update("outbox", ContentValues().apply { put("sent", 1) }, "id=?", arrayOf("$it")) }
    }

    override fun refuse(checkIds: Collection<Long>, reason: String) = tx { db ->
        checkIds.forEach { id ->
            db.delete("outbox", "chk=? AND sent=0", arrayOf("$id"))
            db.update("chk", ContentValues().apply { put("state", "failed"); put("reason", reason) }, "id=?", arrayOf("$id"))
        }
    }

    private fun queue(db: SQLiteDatabase, checkId: Long, tab: String, row: List<Any>) {
        db.insertOrThrow("outbox", null, ContentValues().apply {
            put("chk", checkId); put("tab", tab); put("row", JSONArray(row).toString())
        })
    }

    private fun <T> tx(block: (SQLiteDatabase) -> T): T {
        val db = writableDatabase
        db.beginTransaction()
        try {
            return block(db).also { db.setTransactionSuccessful() }
        } finally {
            db.endTransaction()
        }
    }
}
```

`android/app/src/main/java/com/shubhamkr/blowup/Bridge.kt`:

```kotlin
package com.shubhamkr.blowup

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/** Only an Apps Script web app gets the secret. */
fun bridgeUrlOk(u: String): Boolean = runCatching {
    val url = URL(u)
    url.protocol == "https" && url.host == "script.google.com" && url.path.startsWith("/macros/s/") && url.path.endsWith("/exec")
}.getOrDefault(false)

/** Apps Script answers from script.googleusercontent.com (or script.google.com); any other redirect is refused. */
fun redirectOk(u: String): Boolean = runCatching {
    val url = URL(u)
    url.protocol == "https" && url.host in setOf("script.googleusercontent.com", "script.google.com")
}.getOrDefault(false)

/** The sheet bridge (docs/superpowers/specs/2026-12-05-sheet-bridge-design.md). Call off the main thread. */
class Bridge(private val url: String, private val secret: String) : Send {
    fun setup(): JSONObject = call(JSONObject().put("op", "setup"))

    override fun append(tab: String, rows: List<List<Any>>): Reply = try {
        parseReply(call(JSONObject().put("op", "append").put("tab", tab).put("rows", JSONArray(rows.map(::JSONArray)))))
    } catch (e: IOException) {
        Reply.Retry("network: ${e.message}")
    } catch (e: JSONException) {
        Reply.Retry("unreadable reply")
    }

    private fun call(body: JSONObject): JSONObject {
        if (!bridgeUrlOk(url)) throw IOException("not an Apps Script web app URL")
        body.put("secret", secret)
        var c = open(url).apply {
            requestMethod = "POST"
            doOutput = true
            setRequestProperty("Content-Type", "application/json")
        }
        c.outputStream.use { it.write(body.toString().toByteArray()) }
        // Apps Script runs doPost, then answers 302 to a URL that serves the result to a plain GET.
        if (c.responseCode in 300..399) {
            val next = c.getHeaderField("Location") ?: throw IOException("redirect without Location")
            if (!redirectOk(next)) throw IOException("redirect to an unexpected host")
            c.disconnect()
            c = open(next)
        }
        try {
            return c.inputStream.bufferedReader().use { JSONObject(it.readText()) }
        } finally {
            c.disconnect()
        }
    }

    private fun open(u: String) = (URL(u).openConnection() as HttpURLConnection).apply {
        instanceFollowRedirects = false
        connectTimeout = 20_000
        readTimeout = 60_000
    }
}
```

`android/app/src/main/java/com/shubhamkr/blowup/Secrets.kt`:

```kotlin
package com.shubhamkr.blowup

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Bridge URL and secret; the secret is encrypted with an AES-GCM key that never leaves Android Keystore. */
object Secrets {
    private const val ALIAS = "bridge-secret"

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build())
        }.generateKey()
    }

    private fun prefs(c: Context) = c.getSharedPreferences("bridge", Context.MODE_PRIVATE)

    fun save(c: Context, url: String, secret: String) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
        val enc = cipher.doFinal(secret.toByteArray())
        val b64 = Base64.getEncoder()
        prefs(c).edit().putString("url", url).putString("iv", b64.encodeToString(cipher.iv))
            .putString("secret", b64.encodeToString(enc)).apply()
    }

    /** URL and secret, or null when not saved (or the key was lost, e.g. after clearing app data). */
    fun load(c: Context): Pair<String, String>? = runCatching {
        val p = prefs(c)
        val url = p.getString("url", null) ?: return null
        val b64 = Base64.getDecoder()
        val iv = b64.decode(p.getString("iv", null) ?: return null)
        val enc = b64.decode(p.getString("secret", null) ?: return null)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, iv)) }
        url to String(cipher.doFinal(enc))
    }.getOrNull()
}
```


- [ ] **Step 6: Write the run loop**

`android/app/src/main/java/com/shubhamkr/blowup/Runner.kt`:

```kotlin
package com.shubhamkr.blowup

import android.accessibilityservice.AccessibilityService
import android.os.Environment
import java.io.File

fun shotsDir(svc: android.content.Context, runId: String) =
    File(svc.getExternalFilesDir(Environment.DIRECTORY_PICTURES), runId.replace(Regex("[^0-9A-Za-z-]"), "_"))

/**
 * Sends what is left, then the Runs row (spec 4.7). Used at the end of a run and by "Close as Partial".
 * The Runs row is queued only once every log row is in the sheet, so its Done count matches what the bridge holds.
 */
fun closeRun(store: Store, send: Send, run: RunInfo): String {
    var f: Flush = Flush.Later("not tried")
    for (wait in listOf(0L, 5L, 15L, 60L)) { // spec 6: back off 5 s, 15 s, 60 s
        Thread.sleep(wait * 1_000)
        f = flush(store, send)
        if (f is Flush.Done && !store.runRowQueued(run.id)) {
            val (done, failed) = store.counts(run.id)
            store.queueRunRow(runRow(run.id, run.prospects, run.region, run.planned, done, failed))
            f = flush(store, send)
        }
        if (f !is Flush.Later) break
    }
    val (done, failed) = store.counts(run.id)
    return when (f) {
        Flush.Done -> { store.endRun(run.id); "Run ${run.id} closed: $done done, $failed failed of ${run.planned}" }
        is Flush.Later -> "Rows not all sent yet (${f.why}); press Close as Partial to retry"
        is Flush.Stop -> "Sheet refused rows (${f.why}); fix the sheet, then press Close as Partial"
    }
}

/** One run (spec 4): checks in plan order, each saved with its rows, rows sent as they come, Runs row at the end. */
class Runner(
    private val svc: AccessibilityService, private val store: Store, private val bridge: Bridge,
    private val setup: Setup, private val plan: Plan, private val picked: List<Prospect>, private val region: String,
) {
    @Volatile var stopRequested = false

    fun run(progress: (String) -> Unit): String {
        val run = RunInfo(runIdAt(System.currentTimeMillis()), picked.map { it.brand }, region, plan.checks.size)
        val ids = store.startRun(run, plan.checks.map { it.label })
        val samples = plan.checks.indices.shuffled().take(20).toSet()
        val reader = Reader(svc) {
            progress("Paused: Blinkit is not alone on screen. Bring it back, or press Stop")
            stopRequested
        }
        val blinkit = Blinkit(reader, setup.topN)
        val byBrand = picked.associateBy { it.brand }
        val competitorPrice = mutableMapOf<Triple<String, String, Int>, Double?>()
        var stop: String? = null
        var pin: String? = null
        var pinOk = false
        var resetFailed = false
        var shotsFailed = 0
        for ((i, c) in plan.checks.withIndex()) {
            if (stopRequested) { stop = "Stopped by you"; break }
            progress("${i + 1}/${plan.checks.size} · ${c.pin.pin} · ${c.kind.name.lowercase()} ${c.item}")
            try {
                if (c.pin.pin != pin) { pin = c.pin.pin; pinOk = blinkit.setLocation(c.pin) }
                if (!pinOk) {
                    store.finish(ids[i], "failed", "Location not confirmed", emptyList())
                    continue
                }
                if (c.kind == Kind.SEARCH) {
                    val cards = blinkit.search(c.item)
                    val ts = timestampAt(System.currentTimeMillis())
                    if (cards.isEmpty()) store.finish(ids[i], "failed", "No results read", emptyList())
                    else {
                        val short = cards.size < setup.topN
                        val notes = if (short) "Only ${cards.size} results" else ""
                        store.finish(ids[i], if (short) "flagged" else "done", notes, c.prospects.map { p ->
                            SEARCH to searchRow(ts, run.id, c, p, searchStats(cards, setup.topN, p, byBrand.getValue(p).competitors), notes)
                        })
                    }
                } else {
                    val r = blinkit.checkSku(c.item, c.link)
                    val ts = timestampAt(System.currentTimeMillis())
                    val slot = Triple(c.pin.pin, c.prospects.single(), c.skuIndex)
                    if (c.kind == Kind.COMPETITOR_SKU) competitorPrice[slot] = r.price.takeIf { r.listed }
                    store.finish(ids[i], if (r.flagged) "flagged" else "done", r.notes,
                        listOf(skuRow(ts, run.id, c, r, competitorPrice[slot])))
                }
                if (i in samples) { // the check is already saved; a failed screenshot only counts as missing
                    val name = checkKey(run.id, c.pin.pin, c.item, c.prospects.first()).replace(Regex("[^0-9A-Za-z.-]"), "_")
                    if (runCatching { reader.screenshot(File(shotsDir(svc, run.id), "$name.png")) }.getOrDefault(false) != true) shotsFailed++
                }
                resetFailed = false
            } catch (e: Blocked) {
                store.finish(ids[i], "failed", "Block screen: ${e.message}", emptyList())
                stop = "Block screen (${e.message}): run stopped, nothing was tried to get past it"
                break
            } catch (e: NotInFront) {
                store.finish(ids[i], "failed", e.message.orEmpty(), emptyList())
                stop = "Stopped by you while Blinkit was not in front"
                break
            } catch (e: Exception) {
                // A block screen behind the error stops the run; it is never reset past (spec 4.6).
                val block = runCatching { blockReason(reader.texts()) }.getOrNull()
                if (block != null) {
                    store.finish(ids[i], "failed", "Block screen: $block", emptyList())
                    stop = "Block screen ($block): run stopped, nothing was tried to get past it"
                    break
                }
                store.finish(ids[i], "failed", e.message ?: e.toString(), emptyList())
                // Reset: relaunch Blinkit and set the location again; a second failure in a row stops the run (spec 4.6).
                if (resetFailed) { stop = "Screen still not recognised after a reset: ${e.message}"; break }
                resetFailed = true
                pin = null
            }
            val f = flush(store, bridge)
            if (f is Flush.Stop) { stop = f.why; break }
        }
        val shots = if (shotsFailed > 0) "$shotsFailed sampled screenshot(s) could not be saved" else null
        return listOfNotNull(stop, shots, closeRun(store, bridge, run)).joinToString(". ")
    }
}
```


- [ ] **Step 7: Replace the service and the activity**

`android/app/src/main/java/com/shubhamkr/blowup/ShelfService.kt`:

```kotlin
package com.shubhamkr.blowup

import android.Manifest
import android.accessibilityservice.AccessibilityService
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.view.accessibility.AccessibilityEvent
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import kotlin.concurrent.thread

/** Hosts the run (only an Accessibility service can read and drive Blinkit) and the adb dump used for calibration. */
class ShelfService : AccessibilityService() {
    private var runner: Runner? = null

    // adb only (senders must hold DUMP): `adb shell am broadcast -a com.shubhamkr.blowup.DUMP`, then pull dump.json.
    private val dump = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            thread {
                val r = Reader(this@ShelfService, pace = false)
                val json = JSONObject()
                    .put("windows", JSONArray(r.windows().map { JSONObject().put("pkg", it.pkg).put("type", it.type).put("layer", it.layer) }))
                    .put("nodes", JSONArray(r.snapshot().map {
                        JSONObject().put("text", it.text).put("desc", it.desc).put("id", it.id).put("editable", it.editable)
                            .put("bounds", "${it.l},${it.t},${it.r},${it.b}")
                    }))
                File(getExternalFilesDir(null), "dump.json").writeText(json.toString(1))
            }
        }
    }

    private val stop = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) { runner?.stopRequested = true }
    }

    override fun onServiceConnected() {
        instance = this
        registerReceiver(dump, IntentFilter(DUMP), Manifest.permission.DUMP, null, RECEIVER_EXPORTED)
        registerReceiver(stop, IntentFilter(STOP), RECEIVER_NOT_EXPORTED)
        getSystemService(NotificationManager::class.java)
            .createNotificationChannel(NotificationChannel("run", "Audit run", NotificationManager.IMPORTANCE_LOW))
    }

    // HyperOS can unbind the service without destroying it, so stop on both.
    override fun onUnbind(intent: Intent?): Boolean { shutdown(); return super.onUnbind(intent) }
    override fun onDestroy() { shutdown(); super.onDestroy() }

    private fun shutdown() {
        runner?.stopRequested = true
        runCatching { unregisterReceiver(dump) }
        runCatching { unregisterReceiver(stop) }
        if (instance === this) instance = null
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {}
    override fun onInterrupt() {}

    /** Starts a run on a background thread; false if one is already running. */
    fun start(store: Store, bridge: Bridge, setup: Setup, plan: Plan, picked: List<Prospect>, region: String): Boolean {
        if (running) return false
        running = true
        val r = Runner(this, store, bridge, setup, plan, picked, region)
        runner = r
        thread {
            val result = try { r.run { notifyProgress(it, ongoing = true) } } catch (e: Exception) { "Run error: $e" }
            status = result
            notifyProgress(result, ongoing = false)
            runner = null
            running = false
        }
        return true
    }

    fun stopRun() { runner?.stopRequested = true }

    private fun notifyProgress(text: String, ongoing: Boolean) {
        status = text
        val b = Notification.Builder(this, "run").setSmallIcon(android.R.drawable.ic_menu_search)
            .setContentTitle("Shelf audit").setContentText(text).setOngoing(ongoing)
            .setStyle(Notification.BigTextStyle().bigText(text))
        if (ongoing) b.addAction(Notification.Action.Builder(null, "Stop",
            PendingIntent.getBroadcast(this, 0, Intent(STOP).setPackage(packageName), PendingIntent.FLAG_IMMUTABLE)).build())
        getSystemService(NotificationManager::class.java).notify(1, b.build())
    }

    companion object {
        const val DUMP = "com.shubhamkr.blowup.DUMP"
        const val STOP = "com.shubhamkr.blowup.STOP"
        @Volatile var instance: ShelfService? = null
        @Volatile var running = false
        @Volatile var status = ""
    }
}
```

`android/app/src/main/java/com/shubhamkr/blowup/MainActivity.kt`:

```kotlin
package com.shubhamkr.blowup

import android.Manifest
import android.accessibilityservice.AccessibilityServiceInfo
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.os.Environment
import android.provider.Settings
import android.text.InputType
import android.view.View
import android.view.accessibility.AccessibilityManager
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import kotlin.concurrent.thread

/** Setup checklist (F2), plan (F1) and run controls (F10). One scrolling page, rebuilt on every change. */
class MainActivity : Activity() {
    private val prefs by lazy { getSharedPreferences("ui", MODE_PRIVATE) }
    private val store by lazy { Store(this) }
    private lateinit var page: LinearLayout
    private var setup: Setup? = null
    private val picked = mutableSetOf<String>()
    private var region: String? = null
    private val pins = mutableSetOf<String>()
    private val keywords = mutableSetOf<String>()
    private var message = ""
    private var closing = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        page = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(40, 40, 40, 40) }
        setContentView(ScrollView(this).apply { fitsSystemWindows = true; addView(page) })
    }

    override fun onResume() {
        super.onResume()
        render()
    }

    private fun render() {
        page.removeAllViews()
        val ready = renderSetup()
        renderPlan(ready)
        renderRun()
        if (message.isNotEmpty()) line(message)
    }

    /** Returns whether every setup item is done. */
    private fun renderSetup(): Boolean {
        heading("1. Setup")
        val saved = Secrets.load(this) != null
        line("Bridge details: ${if (saved) "saved" else "not saved"}")
        val url = EditText(this).apply { hint = "Bridge web app URL"; inputType = InputType.TYPE_TEXT_VARIATION_URI }
        val secret = EditText(this).apply {
            hint = "Bridge secret"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
        }
        page.addView(url)
        page.addView(secret)
        button("Save bridge details") {
            val u = url.text.toString().trim()
            val s = secret.text.toString().trim()
            message = if (bridgeUrlOk(u) && s.length >= 32) { Secrets.save(this, u, s); "Bridge details saved" }
            else "Enter the Apps Script web app URL (https://script.google.com/macros/s/…/exec) and the 32+ character secret"
            render()
        }
        val access = getSystemService(AccessibilityManager::class.java)
            .getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_ALL_MASK)
            .any { it.resolveInfo.serviceInfo.packageName == packageName }
        line("Accessibility service: ${if (access) "on" else "off (first: App info › ⋮ › Allow restricted settings)"}")
        if (!access) button("Open Accessibility settings") { startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }
        val blinkit = packageManager.getLaunchIntentForPackage(BLINKIT) != null
        line("Blinkit installed: ${if (blinkit) "yes" else "no"}")
        val notify = checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        line("Notifications: ${if (notify) "allowed" else "not allowed"}")
        if (!notify) button("Allow notifications") { requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1) }
        line("Done once on the tablet (tick when done):")
        HYPEROS.forEach { item ->
            page.addView(CheckBox(this).apply {
                text = item
                isChecked = prefs.getBoolean(item, false)
                setOnCheckedChangeListener { _, on -> prefs.edit().putBoolean(item, on).apply(); render() }
            })
        }
        return saved && access && blinkit && notify && HYPEROS.all { prefs.getBoolean(it, false) }
    }

    private fun renderPlan(ready: Boolean) {
        heading("2. Plan")
        button("Load setup from the sheet") { load() }
        val s = setup ?: return
        line("Prospects (Status = Ready for audit):")
        s.prospects.forEach { p ->
            check(p.brand, p.brand in picked) { on ->
                if (on) picked += p.brand else picked -= p.brand
                region = null
            }
        }
        val chosen = s.prospects.filter { it.brand in picked }
        if (chosen.isEmpty()) return
        line("Region:")
        s.pins.map { it.region }.distinct().forEach { r ->
            check(r, r == region) { on ->
                region = if (on) r else null
                pins.clear(); keywords.clear()
                if (on) {
                    pins += s.pins.filter { it.region == r && (it.availability || it.search) }.map { it.pin }
                    keywords += keywordChoices(s, chosen)
                }
            }
        }
        val reg = region ?: return
        line("PINs:")
        s.pins.filter { it.region == reg && (it.availability || it.search) }.forEach { p ->
            check("${p.pin} ${p.area}", p.pin in pins) { on -> if (on) pins += p.pin else pins -= p.pin }
        }
        line("Keywords:")
        keywordChoices(s, chosen).forEach { k -> check(k, k in keywords) { on -> if (on) keywords += k else keywords -= k } }
        val plan = plan(s, chosen, reg, pins, keywords)
        line(plan.checks.groupBy { it.pin.pin }.entries.joinToString("\n") { (pin, cs) -> "$pin: ${cs.size} checks" })
        line("Total: ${plan.checks.size} checks, ${plan.rows} rows, about ${plan.minutes} min. Blinkit left today: ${plan.remainingCap} rows.")
        plan.problems.forEach { line("⚠ $it") }
        val svc = ShelfService.instance
        val creds = Secrets.load(this)
        // One run at a time in the outbox: an unfinished run must be closed first.
        val unfinished = store.openRun() != null
        if (unfinished) line("⚠ Close the unfinished run (section 3) before starting another")
        button("Start run", enabled = ready && plan.canStart && svc != null && creds != null && !ShelfService.running && !unfinished) {
            val ok = svc!!.start(store, Bridge(creds!!.first, creds.second), s, plan, chosen, reg)
            message = if (ok) "Run started; Blinkit takes over the screen" else "A run is already going"
            render()
        }
    }

    private fun renderRun() {
        heading("3. Run")
        line("Status: ${ShelfService.status.ifEmpty { "no run yet" }}")
        if (ShelfService.running) button("Stop run") { ShelfService.instance?.stopRun(); render() }
        button("Refresh") { render() }
        val open = store.openRun()
        if (open != null && !ShelfService.running) {
            line("Unfinished run ${open.id}")
            button(if (closing) "Closing…" else "Close as Partial", enabled = !closing) {
                val creds = Secrets.load(this) ?: return@button
                closing = true
                render()
                thread {
                    val result = closeRun(store, Bridge(creds.first, creds.second), open)
                    runOnUiThread { closing = false; message = result; render() }
                }
            }
        }
        val last = store.lastRun()
        if (last != null && !ShelfService.running) {
            val problems = store.problems(last)
            line("Run $last: ${problems.size} failed or flagged checks")
            problems.forEach { line("• $it") }
        }
        button("Delete screenshots") {
            getExternalFilesDir(Environment.DIRECTORY_PICTURES)?.deleteRecursively()
            message = "Screenshots deleted"
            render()
        }
    }

    private fun load() {
        val creds = Secrets.load(this) ?: run { message = "Save the bridge details first"; render(); return }
        message = "Loading…"
        render()
        thread {
            val result = runCatching {
                val j = Bridge(creds.first, creds.second).setup()
                if (!j.optBoolean("ok")) error("${j.optString("error")}: ${j.opt("details") ?: ""}")
                parseSetup(j)
            }
            runOnUiThread {
                result.onSuccess { setup = it; message = "Setup loaded" }.onFailure { message = "Setup failed: ${it.message}" }
                render()
            }
        }
    }

    private fun heading(t: String) = page.addView(TextView(this).apply { text = t; textSize = 22f; setPadding(0, 32, 0, 8) })
    private fun line(t: String) = page.addView(TextView(this).apply { text = t; textSize = 16f })

    private fun button(t: String, enabled: Boolean = true, onClick: () -> Unit) = page.addView(Button(this).apply {
        text = t
        isEnabled = enabled
        setOnClickListener { onClick() }
    })

    private fun check(t: String, on: Boolean, onChange: (Boolean) -> Unit) = page.addView(CheckBox(this).apply {
        text = t
        isChecked = on
        setOnCheckedChangeListener { _: View, v: Boolean -> onChange(v); render() }
    })

    companion object {
        val HYPEROS = listOf(
            "Autostart on for Shelf Audit",
            "Battery saver: No restrictions",
            "Shelf Audit locked in recents",
            "Phone layout set from the Mac (wm size 1080x2400, wm density 420)",
        )
    }
}
```


- [ ] **Step 8: Replace the manifest and the service config**

`android/app/src/main/AndroidManifest.xml`:

```xml
<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
    <!-- Lets the app see whether Blinkit is installed and open it (Android 11+ package visibility). -->
    <queries>
        <package android:name="com.grofers.customerapp" />
    </queries>
    <application android:label="Shelf Audit" android:allowBackup="false">
        <activity android:name=".MainActivity" android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
        <service
            android:name=".ShelfService"
            android:exported="true"
            android:label="Shelf Audit reader"
            android:permission="android.permission.BIND_ACCESSIBILITY_SERVICE">
            <intent-filter>
                <action android:name="android.accessibilityservice.AccessibilityService" />
            </intent-filter>
            <meta-data
                android:name="android.accessibilityservice"
                android:resource="@xml/shelf_service" />
        </service>
    </application>
</manifest>
```

`android/app/src/main/res/xml/shelf_service.xml`:

```xml
<?xml version="1.0" encoding="utf-8"?>
<accessibility-service xmlns:android="http://schemas.android.com/apk/res/android"
    android:accessibilityEventTypes="typeWindowStateChanged|typeWindowContentChanged"
    android:accessibilityFeedbackType="feedbackGeneric"
    android:accessibilityFlags="flagReportViewIds|flagIncludeNotImportantViews|flagRetrieveInteractiveWindows"
    android:canRetrieveWindowContent="true"
    android:canPerformGestures="true"
    android:canTakeScreenshot="true"
    android:notificationTimeout="100" />
```


- [ ] **Step 9: Build and run every test**

Run: `cd android && ./gradlew -q assembleDebug testDebugUnitTest 2>&1 | grep -E '^e:|^w:|FAILED'; cd ..`
Expected: no output (no errors, no warnings, no failures); `android/app/build/outputs/apk/debug/app-debug.apk` exists; test results show 31 tests (Planner 7, Matcher 6, Rows 6, Sender 6, Verdict 4, Bridge 2), 0 failures. Then rerun `node scripts/bridge/check_rows.js android/app/build/rows-sample.json`: `7 rows, 0 refused`.

- [ ] **Step 10: Record the deviations in the spec**

In `docs/superpowers/specs/2026-12-06-blinkit-pilot-app-design.md`, change line 3 to `Date: 2026-12-06. Status: approved 2026-12-06.` and append a section `## 13. Plan deviations (2026-12-06)` listing the six items of this plan's "Deviations from the spec" section, one bullet each, worded as there.

- [ ] **Step 11: Commit**

```bash
git add android/app/src/main android/app/src/test/java/com/shubhamkr/blowup/{VerdictTest,BridgeTest}.kt docs/superpowers/specs/2026-12-06-blinkit-pilot-app-design.md
git commit -m "App: guarded Blinkit reader, run loop, local outbox, bridge client and screens"
```

---

### Task 5 (owner hand-off): install and set up on the tablet

Claude prepares and verifies; the owner does every step on the tablet. Stop the session here and hand these steps over in one message.

- [ ] **Step 1 (Claude): copy the APK to the tablet**

Run: `adb devices` (expect one `device`), then `adb push android/app/build/outputs/apk/debug/app-debug.apk /sdcard/Download/shelf-audit.apk`.
Expected: `1 file pushed`.

- [ ] **Step 2 (owner): install and enable**
  1. Files app › Download › `shelf-audit.apk` › Update/Install (it replaces the spike app; same package).
  2. Settings › Apps › Shelf Audit › ⋮ › Allow restricted settings (needed again after reinstall).
  3. Settings › Accessibility › Shelf Audit reader › On.
  4. Open Shelf Audit: tap "Allow notifications"; paste the bridge web app URL (`https://script.google.com/macros/s/…/exec`) and the bridge secret, tap "Save bridge details" (Claude never sees or types these).
  5. Tick the four HyperOS items once they are done (Autostart; Battery saver No restrictions; locked in recents; phone layout: Claude runs `adb shell wm size 1080x2400 && adb shell wm density 420` when asked).

- [ ] **Step 3 (Claude): verify without reading the secret**

Run: `adb shell dumpsys accessibility | grep -c com.shubhamkr.blowup` (expect ≥ 1) and ask the owner for a screenshot of section 1 showing every item done. Then the owner taps "Load setup from the sheet": expect "Setup loaded" and no prospect listed yet (nothing has Status "Ready for audit"), or the prospects that do.

---

### Task 6 (owner + Claude): calibrate the Blinkit labels

The spike ran Blinkit in the phone layout as a guest. Confirm every label in `BlinkitLabels`, `OVERLAYS` and `HEADER_MAX_Y` on the tablet before any run. The owner drives Blinkit by hand; Claude only dumps and reads.

- [ ] **Step 1: Dump each screen**

For each screen below, the owner opens it in Blinkit by hand and says "ready"; Claude runs

```bash
adb shell am broadcast -a com.shubhamkr.blowup.DUMP && sleep 2 && adb pull /sdcard/Android/data/com.shubhamkr.blowup/files/dump.json "$CLAUDE_JOB_DIR/tmp/dump-<screen>.json"
```

Screens: (a) home after a cold start (force stop, then open); (b) location picker open; (c) picker with `110017` typed (suggestions shown); (d) home after a location is confirmed; (e) search field focused; (f) results for `sunscreen`; (g) a product page opened from a result; (h) home with a floating window of another app on top (HyperOS floating window), then (i) split screen with another app.

Dumps stay in the job's tmp folder (git-ignored `spike/dumps/` if they must persist); they are never committed.

- [ ] **Step 2: Compare and correct**

Check, and correct in `Blinkit.kt` / `Verdict.kt` only:
- (a)/(d): a node whose label contains one of `PICKER_OPENERS`; the header nodes (bottom ≤ `HEADER_MAX_Y`) contain the PIN or area after (d); `SEARCH_BAR` prefix present.
- (b)/(c): `LOCATION_SEARCH` matches the field or its hint; a suggestion's label contains `110017` or "Malviya Nagar"; `CONFIRM` matches the confirm button after picking.
- (f): `parseCards` on the dumped nodes yields cards (write the dump's nodes into a scratch JVM test locally if needed; do not commit real dumps).
- (g): `product_price`, `product_mrp` ids present.
- (h)/(i): `windows` lists the other app's window with type 1 (`TYPE_APPLICATION`) and its package. If the other app's window is missing from the list, stop and report: the guard cannot work on this device and the run must not start. A null package is safe (the guard treats it as not Blinkit). Any System UI-like package of type 1 that is always present on HyperOS goes into `OVERLAYS`.

- [ ] **Step 3: Rebuild, retest, reinstall, commit**

Run Task 4 Step 9 again, push the APK as in Task 5 Step 1, and have the owner update the app. Commit: `git add android/app/src/main && git commit -m "App: Blinkit labels calibrated on the tablet"` (skip if nothing changed).

---

### Task 7 (owner + Claude): dry run on the test prospect

One PIN, one generic keyword, the fixture prospect. Its SKUs are fictional, so expect Listed N rows flagged "Not found in search; no Blinkit link"; the point is to prove the whole loop writes correct rows.

- [ ] **Step 1 (Claude): make the fixture plannable**

With the Sheets connector, read Prospects S6 (expect `Test fixture`), show the change to the owner, then set S6 to `Ready for audit`.

- [ ] **Step 2 (owner): run**

In the app: Load setup; tick "Test: Fixture Co (fictional)"; region Delhi NCR; leave only PIN 110017 and keyword `sunscreen` ticked. Expect 6 checks (1 competitor SKU, 2 hero SKUs, `sunscreen`, own-brand, competitor-brand) and about 4 min. Start. Do not touch the tablet until the notification says the run is closed.

- [ ] **Step 3 (Claude): check the rows**

With the connector, read the new rows by Run ID in Availability Log, Competitor Availability Log, Search Log and Runs. Expect:
- 2 Availability rows and 1 Competitor row, Listed N, Notes "Not found in search; no Blinkit link".
- 1 `sunscreen` Search row with Best rank blank, tier Medium, and real Brand at #1.
- Own-brand and competitor-brand searches: a row each with Notes "Only k results", or failed with "No results read" (expected for fictional names).
- The Runs row: Planned 6, Done + Failed matching the app's summary, Status Complete.

Pull the screenshots: `adb pull /sdcard/Android/data/com.shubhamkr.blowup/files/Pictures "$CLAUDE_JOB_DIR/tmp/shots"` and compare one with its row.

- [ ] **Step 4 (Claude): clean up**

Delete exactly those rows (check each holds the dry run's Run ID first) with the connector's `deleteDimension`, set Prospects S6 back to `Test fixture`, and confirm the baseline: Runs I2:I6 Complete ×4 then Partial; Scorecard AE39 22 and D5 "Average"; Leaderboard B6 blank. Owner taps "Delete screenshots".

Fix anything wrong in a code task (with a failing unit test first when the fault is in a pure unit), then repeat this task.

---

### Task 8 (owner + Claude): pilot with the real brand (pass test)

- [ ] **Step 1: Brand and Prospects row**

Ask the owner (AskUserQuestion) for the pilot brand, its category, 2 hero SKUs exactly as Blinkit names them (name + pack), their paired competitor SKUs, Competitors 1–3, and Blinkit links if known. Show the full Prospects row values, then write them with the Sheets connector (Status `Ready for audit`, Regions `Delhi NCR`). Confirm each competitor SKU names exactly one of Competitors 1–3 (the plan screen refuses otherwise).

- [ ] **Step 2 (owner): run**

Load setup; tick the brand; Delhi NCR; tick 2 PINs and 3 generic keywords. Check the plan screen shows no ⚠ line and the rows fit Blinkit's remaining cap. Start; stay near the tablet; if Blinkit shows a login wall or CAPTCHA the run stops by itself; do not get past it.

- [ ] **Step 3 (owner, within the hour): manual check**

For every row, check each field in the Blinkit app by hand at the same PIN, using the 20 screenshots. Claude reads the rows and lists them per PIN as a checklist (field, value written) for the owner to tick.

- [ ] **Step 4: Scorecard**

Claude reads the Scorecard and Leaderboard rows for the brand and confirms the run shows. The pilot passes when every field matches and the Scorecard shows the run; otherwise list each mismatch with its cause, fix in a code task, and rerun.

- [ ] **Step 5: Record**

Append a "Pilot result" section to the spec (date, PINs, rows, mismatches found and fixed, pass or fail) and commit.
