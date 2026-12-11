# Category sweep: find prospects from Blinkit search, per PIN

Status: design approved 2026-12-07; revised the same day after two Codex adversarial reviews (section 9). Builds on the Blinkit pilot app (`2026-12-06-blinkit-pilot-app-design.md`) and the sheet bridge (`2026-12-05-sheet-bridge-design.md`).

## 1. Why

The pilot app audits brands already named in Prospects. The owner wants to start from the category instead: search a category keyword at every PIN, see which brands hold the top of the results, and pick prospects from that. This pilot proves the sweep only; whether and how the per-brand audit continues is decided after it.

The sweep is a shortlisting tool. It says where a brand was seen in the top N results for one keyword. It does not prove where a brand is or is not sold (section 6).

## 2. Decisions (owner, 2026-12-07)

- A "top prospect" is read three ways, side by side: presence (where a brand shows up and how high), not-seen PINs (where it did not show up), and ad use (share of its results that are ads).
- Pilot scope: the sweep only.
- Brand comes from the product name through a Brands alias tab in the sheet (no Blinkit filter reading, no first-word guess).
- One sweep = one keyword at every PIN of one region.
- Built as a sweep mode in the existing app, writing rows through the bridge (not packed into Search Log, not driven by Claude over adb).

## 3. Planning (app)

- The Plan section gets a mode switch: "Brand audit" (existing) or "Category sweep".
- Category sweep: pick a region, then one keyword from Keywords rows with Active = Y, Search type = generic and Prospect blank, shown grouped by Category.
- The plan is one search per PIN of that region with Search checks = Y. N is the sheet's TOPN (setup `topN`, today 10). Delhi NCR today: 8 searches, up to 8 x N = 80 rows, about 10 minutes.
- The planner reserves PINs x N rows against the Blinkit daily limit (setup `dailyCap`, 100) and refuses a sweep that would pass it. Sweep rows count toward the same limit as audit rows (section 5).
- The existing "one unfinished run at a time" rule applies.

## 4. The run: reading slots

Per PIN, reusing the tested Blinkit steps: set location and check the header, search the keyword, close the keyboard, then read the results.

**Slots, not unique products.** The sweep records every card position a shopper sees, in reading order (left to right, top to bottom), up to N. A product shown twice (once as an ad, once organically) fills two slots. This replaces the audit's (name, size) first-sighting dedupe for the sweep only; the audit keeps its own.

**Cut cards (revised after calibration and the plan review).** On the tablet a screen often holds only one whole row, so whole cards alone cannot link two screens. Cards cut to a sliver (under 300 px visible) are ignored. Other cut cards take part in row matching. A slot's name, size and price come from the card description, which is complete even when the card is cut. Its Ad badge always comes from a sighting with the card's top in view: only a screen's first row can be cut at the top, and it is always part of the overlap. A first screen that starts cut stops the read.

**Merging screens by rows.** Blinkit lays results out in rows (3 cards a row on the tablet's phone layout). On each screen the reader groups whole cards into rows by their top edge. Rows are compared card by card: name and size, and the Ad badge whenever both sightings show the card's top (a top-cut card may have lost its badge). After a scroll of less than one screen, it joins the new screen's rows onto the sequence where they overlap.

- **Overlap rule:** the last k rows of the sequence equal the first k rows of the new screen, with k >= 1.
- **One alignment only:** if more than one k fits (repeated rows), or none fits, the alignment is ambiguous or lost. Reading stops and the sweep attempt halts (section 4, all or nothing). Duplicates are never merged or split by guesswork.
- An ad and an organic copy of one product sit in different rows with different neighbours and sponsored flags, so they stay two slots.
- Reading stops at N slots, or when a scroll adds no new rows.

**Guards unchanged:** Blinkit alone on screen before every action, block screens (login, CAPTCHA, "unusual activity") stop the run, human pacing. One screenshot per PIN, after the first screen of results.

**PIN outcome:** each PIN ends Complete or the sweep attempt halts.

- **Complete:** location confirmed and N slots read with certain alignment. Also Complete: fewer than N because the list ended, meaning a scroll moved nothing while a "no more results" state was seen. Calibration found no such state for a generic keyword (Blinkit keeps filling with related products), so today a short list halts the attempt.
- **Halt:** anything else (location not confirmed, no cards read, alignment lost or ambiguous, list end not confirmed, an unrecognised screen, a block screen, Stop).

**All or nothing (owner, 2026-12-11):** no incomplete sweep feeds the sheet. Rows are held on the tablet until every PIN is Complete; only then is the run saved, its Sweep Log rows sent and its Runs row written. A halted attempt is discarded with its screenshots and restarts once from the first PIN with a new Run ID. A second halt, a block screen or Stop ends the sweep with nothing written, and the app says why. Discarded reads do not count toward DAILY_CAP; only rows in the sheet do. The Sweep Board counts only runs whose Done equals Planned with 0 Failed.

Runs: Done = Planned, Failed = 0 for every sweep run the app writes.

## 5. Rows (bridge)

### Sweep Log

New tab, one row per slot. Platform is column G, as in the other logs, so the daily limit counts sweep rows with the same code.

| Col | Header | Value |
|---|---|---|
| A | Timestamp | when the slot was read |
| B | Source | `App` (the bridge's existing rule) |
| C | Keyword | from Keywords |
| D | Region | from Regions & PINs |
| E | City | from Regions & PINs |
| F | PIN code | 6 digits |
| G | Platform | `Blinkit` |
| H | Category | from Keywords |
| I | Area | from Regions & PINs |
| J | Slot | 1 to N |
| K | Product | card name as shown |
| L | Size | card size text |
| M | Selling price (Rs) | positive number; blank only when In stock = N and no price is shown |
| N | MRP (Rs) | positive number, equal to price when no MRP is shown or when the MRP read is below the price (a misread; Notes then says "MRP read as Rs X, below price"); blank only when price is blank |
| O | Sponsored? (Y/N) | Ad badge on the whole card |
| P | In stock? (Y/N) | from the card description |
| Q | Brand | resolved by the app at read time (section 6), or a marker: `(unmapped)`, `(ambiguous)`, `(check)` |
| R | Matched alias | the alias that gave the brand; blank for `(unmapped)` |
| S | Read | `Complete` or `Partial` (section 4), the same on every row of the PIN |
| T | Notes | e.g. "Read stopped: row alignment lost"; a row-level MRP misread note is added after it, joined with "; " |
| U | Screenshot | screenshot file name for that PIN |
| V | Run ID | |
| W | Check key | Run ID + PIN + Slot |

Bridge changes, all in the existing append path:

- `Sweep Log` joins `LIB_TABS` (schema above, written columns A-W), `LIB_LOG_TABS` (so it counts toward the daily limit and toward a run's log rows) and `LIB_SHEET_RUN_COL` (Run ID column V).
- Validation: Source = `App`; Keyword is an active generic keyword in Keywords with this Category; Region exists and the PIN belongs to it with Search checks = Y; Slot is an integer 1 to TOPN (the bridge reads TOPN at append time). Prices are positive numbers with MRP >= price; both may be blank only when In stock = N. Y/N fields are Y or N. Product and Brand are non-empty. Read is `Complete` or `Partial`.
- Check key dedupe and idempotent retry work as for the other logs.
- The app builds each sweep row with the same rules before queueing it, so a refusal means a bug, not a normal card. If the bridge still refuses a PIN's rows, the outbox drops that PIN's unsent rows as it does today, and the PIN becomes Failed. A PIN is never kept with some of its slots missing.
- `Brands` joins `LIB_READ_TABS` (headers `Alias`, `Brand`, `Category`), and setup returns it as `brands` for the app's brand resolution (section 6).

### Runs

The Runs row is reused, with a typed subject instead of a prospect name: Prospects = `Sweep: <keyword>`.

- `validateRun` gets a sweep branch: a subject starting `Sweep: ` must name an active generic keyword, and the region must exist. The prospect checks are skipped for it.
- Prospect names starting `Sweep:` are refused, so the two can never collide.
- Units: Planned checks = PINs planned, Done = Complete PINs (= Planned), Failed = 0. The existing close check (Sweep Log rows for the run >= Done) holds because every Done PIN writes at least one row.
- The app's outbox and retry work unchanged. A sweep run is saved only once complete, so it never needs "Close as Partial".

## 6. Sheet

### Brands tab: aliases and the candidate roster

The Brands tab has three columns: `Alias`, `Brand`, `Category`. For example, `dot & key` maps to Dot & Key in Beauty & personal care, and `dr sheth` maps to Dr. Sheth's. A brand can have several aliases.

The tab is also the category's **candidate roster**. Every brand listed for the sweep's category gets a board row, even if it was never seen, so a 0-of-N brand shows up. Setup sends the tab to the app.

### Brand resolution (app, at read time)

The app resolves the brand once, when it reads the slot, and writes the brand and the matched alias to Sweep Log. A run's brands never change when aliases change later. Matching is unit-tested in Kotlin, not done by a sheet formula:

- Both product name and alias are normalised: lower case, `&` -> `and`, punctuation removed, spaces collapsed.
- Aliases match on whole words only.
- If exactly one brand matches, at the start of the name, that brand is used (longest alias if several of its aliases match).
- If aliases of two or more different brands match anywhere in the name (bundles, collaborations, "compatible with"), the slot gets `(ambiguous)`.
- If one brand matches but not at the start (leading text such as "Combo of 2"), the slot gets `(check)` and Matched alias records it.
- With no match, the slot gets `(unmapped)`.

The Brands tab lists the Sweep Log products marked `(unmapped)`, `(ambiguous)` or `(check)`. The owner or Claude may replace those three markers in old rows after a look, and only those. A resolved brand is never rewritten.

Before the first sweep, Claude seeds Brands with the calibration brands and common brands in the category.

### Sweep Board tab

Controls (owner change, 2026-12-11):

- **Keyword:** a dropdown of the keywords swept. The board covers one keyword at a time.
- **Sweep run:** `All` (the default) or one Run ID of that keyword.
- **From / To:** date pickers. With `All`, only runs whose Run ID date is on or between them are included; blank means no limit. A single Run ID ignores them.
- **List not-seen PINs at or below:** a limit, default 25%.

A **read** is one PIN in one run. With `All`, a PIN swept twice counts twice, so the numbers are shares of reads.

The board header states:

- N and the number of runs included;
- the PIN reads: planned, Complete, Partial, Failed;
- the slots marked `(unmapped)`, `(ambiguous)` or `(check)`. If there are any, it adds "Board incomplete: resolve these first".

Only **Complete reads** count toward presence, not-seen and discounts. Partial reads are listed in the header but kept out of those numbers, because a cut-short read cannot show that a brand is absent.

One row for each brand in the roster for the keyword's category, plus any other resolved brand seen in the included runs:

- **Presence:** Complete reads where it was seen / Complete reads; best slot; average slot.
- **Organic presence:** Complete reads where it holds at least one unpaid slot / Complete reads; best organic slot. Slots are still counted the way a shopper sees them, ads included.
- **Not seen in top N for this keyword:** the % of Complete reads where it did not appear. The PIN codes are listed only when that % is at or below the limit. This is not a distribution gap: the brand may be sold there, below slot N, under another keyword, or out of stock and hidden.
- **Ads:** sponsored slots / all its slots, over Complete and Partial reads. A slot's ad flag is reliable even when the read was cut short.
- **Avg % off MRP:** the average of 1 - selling price / MRP over its slots with both prices. A card with no MRP counts as 0% off.
- **Discounted in:** Complete reads where at least one of its products sells below MRP / Complete reads.

Rows are sorted by organic presence, then presence, then average slot. Ads can fill about half of the top slots (6 of the first 11 for `sunscreen` at 110017 on 2026-12-07), so a brand seen only through ads sinks, but it stays listed with its ad share. Marked slots are left out of every brand's numbers.

## 7. Testing

**JVM unit tests:**
- sweep planner: PIN filter, keyword filter, cap reservation of PINs x N;
- screen merging:
  - whole cards only;
  - row signatures and the overlap join;
  - ad + organic copies of one product kept as two slots, including across a screen edge;
  - repeated rows give an ambiguous alignment, which stops reading as Partial;
  - lost overlap gives Partial;
  - stop at N;
- brand resolution: whole words, leading single brand, `(check)`, `(ambiguous)`, `(unmapped)`, normalisation;
- sweep rows:
  - columns and check key;
  - MRP fallback;
  - out-of-stock rows with blank prices;
  - Y/N fields;
  - Read the same on every row of a PIN;
- per-PIN outcome: Complete, Partial and Failed, and Done/Failed counting.

**Bridge `node --test`:**
- Sweep Log validation:
  - accepts a good row;
  - accepts an out-of-stock row with blank prices;
  - refuses each bad field, including Slot above TOPN and a blank price on an in-stock row;
- `Sweep: ` Runs subject accepted, unknown keyword refused, `Sweep:` prospect name refused;
- an end-to-end append of sweep rows, a retry that skips them by check key, the daily limit counting them, and a Runs close that passes with the rows and fails without them.

**Calibration:** before the sweep, Claude records on the tablet what Blinkit shows at the end of a short results list, and the row layout across two scrolls. The merge tests use these real screens.

**Tablet:** one sweep of `sunscreen` across Delhi NCR. Claude checks the Sweep Log slots against a screenshot, maps any unmapped names, and reads the Sweep Board. The pilot rows are kept as real data; the test fixture is not used.

## 8. Future enhancements (after the pilot)

Not in this pilot; to consider once the single-keyword sweep proves useful:

- Multi-keyword and whole-category sweeps in one run. These are also the first way to back up a "not seen" PIN.
- Backing up "not seen" with Blinkit's Brand filter or the product page before calling it a gap.
- Top 5 instead of top 10, to halve rows and time.
- A separate, higher daily limit for sweep rows.
- Reading brands from Blinkit's own Brand filter instead of the alias tab.
- Turning Sweep Board results into Prospects rows automatically.
- Deciding the per-brand audit's future, including the open "Listed N" question. With product pages not loading, Listed N means "not found in search", not "not sold" (spec 2026-12-06 section 14). Retry saved product links before relying on Listed N.

## 9. Codex adversarial review (2026-12-07) and what changed

| Finding | Change |
|---|---|
| Critical: sweep rows and Runs rows cannot pass the bridge (unknown tab, Source `app` vs `App`, sweep subject rejected as an unknown prospect, log counting misses the tab) | Section 5: Sweep Log is added to the bridge's tab, log-tab and run-column lists, Source = `App`, Runs gets a typed `Sweep: <keyword>` subject with its own validation, and an end-to-end append/retry/cap/close test. |
| High: TOPN is configurable but the contract hard-coded 10 | N = TOPN everywhere: planner reservation, Slot validation (the bridge reads TOPN), short-read rule, board header. |
| High: (name, size) dedupe corrupts rank and ad share | Section 4: the sweep records slots in reading order, joins screens on their overlap, keeps ad + organic duplicates as two slots, and stops instead of guessing when the overlap is lost (refined in the second review: whole cards, row signatures). |
| High: one keyword and the top N turn into false distribution gaps | Sections 1 and 6: the column is "Not seen in top N for this keyword", the board header states the keyword and N, and backing up "not seen" is listed under future enhancements. |
| High: formula aliasing makes old results change, and prefix matching is biased | Section 6: the app resolves and writes the brand at read time with tested whole-word, earliest-then-longest matching and ambiguity detection; only `(unmapped)`/`(ambiguous)` cells may be filled later; those slots are left out of brand numbers and counted in the board header. |

### Second review (2026-12-07)

| Finding | Change |
|---|---|
| High: out-of-stock cards fail price validation, and one refused row drops the PIN's other rows | Section 5: blank prices are allowed when In stock = N; the app checks rows with the same rules before queueing; a refused PIN becomes Failed as a whole, never kept with missing slots. |
| High: PIN outcome rules bias the board | Section 4: every PIN is Complete, Partial or Failed, and the Read column carries it on every row. Section 6: only Complete PINs count toward presence and not-seen; Partial and Failed are counted in the header. A short list counts as Complete only once the end-of-list screen is calibrated. |
| High: a brand absent from every PIN cannot appear | Section 6: Brands gets a Category column and acts as the category's candidate roster; every roster brand gets a board row, 0 of N included. |
| High: name/size overlap still merges the ad + organic duplicate | Section 4: only whole cards are read; screens join on whole-row signatures (name, size, sponsored); any ambiguous or lost alignment stops reading and marks the PIN Partial. |
| High: matching anywhere in the name can give the wrong brand | Section 6: a brand is resolved only by a single brand matched at the start. A non-leading match is `(check)`, several brands are `(ambiguous)`, and the matched alias is recorded. Markers stay out of the numbers until someone reviews them. |

### Owner decision after calibration (2026-12-07)

About half the top `sunscreen` results at 110017 were ads, so total presence partly measures ad spend. The board adds organic presence and the best organic slot, and sorts by organic presence first (section 6). The rows did not change.
