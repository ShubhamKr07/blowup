# Category sweep: find prospects from Blinkit search, per PIN

Status: design approved 2026-12-07; revised the same day after a Codex adversarial review (section 9). Builds on the Blinkit pilot app (`2026-12-06-blinkit-pilot-app-design.md`) and the sheet bridge (`2026-12-05-sheet-bridge-design.md`).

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

**Merging screens.** The reader takes the card sequence on each screen, scrolls by less than one screen, and joins the next screen onto the sequence where they overlap (the longest run of cards that ends the earlier screen and starts the later one, matched on name and size).

- A card seen on two screens is one slot. It counts as sponsored if the Ad badge showed on either sighting (a card cut off at the top loses its badge; calibration, spec 2026-12-06 section 14).
- If two screens share no cards (the scroll jumped too far), reading stops at the last certain slot. The PIN keeps the slots it has and its Runs note records "Read stopped: scroll overlap lost". No guessed slots are written.
- Reading stops at N slots, or when a scroll adds nothing new.

`ponytail:` overlap matching assumes the same product is not shown in two neighbouring slots across a screen edge; if that happens the two slots merge into one. Upgrade path: match on card position as well if this is ever seen.

**Guards unchanged:** Blinkit alone on screen before every action, block screens (login, CAPTCHA, "unusual activity") stop the run, human pacing. One screenshot per PIN, after the first screen of results.

**PIN outcome:** a PIN fails when the location is not confirmed or no cards are read; it writes no rows and counts as Failed. A PIN with fewer than N slots is Done, with "Only k results" in its notes.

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
| M | Selling price (Rs) | positive number |
| N | MRP (Rs) | positive number; equal to price when no MRP is shown |
| O | Sponsored? (Y/N) | Y if the Ad badge showed on any sighting |
| P | In stock? (Y/N) | from the card description |
| Q | Brand | resolved by the app at read time (section 6) |
| R | Notes | e.g. "Only 7 results", "Read stopped: scroll overlap lost" |
| S | Screenshot | screenshot file name for that PIN |
| T | Run ID | |
| U | Check key | Run ID + PIN + Slot |

Bridge changes, all in the existing append path:

- `Sweep Log` joins `LIB_TABS` (schema above, written columns A-U), `LIB_LOG_TABS` (so it counts toward the daily limit and toward a run's log rows) and `LIB_SHEET_RUN_COL` (Run ID column T).
- Validation: Source = `App`; Keyword is an active generic keyword in Keywords with this Category; Region exists and the PIN belongs to it with Search checks = Y; Slot is an integer 1 to TOPN (the bridge reads TOPN at append time); prices are positive numbers with MRP >= price; Y/N fields are Y or N; Product non-empty; Brand non-empty.
- Check key dedupe and idempotent retry work as for the other logs.
- `Brands` joins `LIB_READ_TABS` (headers `Alias`, `Brand`), and setup returns it as `brands` for the app's brand resolution (section 6).

### Runs

The Runs row is reused, with a typed subject instead of a prospect name: Prospects = `Sweep: <keyword>`.

- `validateRun` gets a sweep branch: a subject starting `Sweep: ` must name an active generic keyword, and the region must exist. The prospect checks are skipped for it.
- Prospect names starting `Sweep:` are refused, so the two can never collide.
- Units: Planned checks = PINs planned, Done = PINs read, Failed = PINs failed. The existing close check (Sweep Log rows for the run >= Done) holds because every Done PIN writes at least one row.
- The app's outbox, retry and "Close as Partial" work unchanged.

## 6. Sheet

### Brands tab and brand resolution

The Brands tab has two columns: `Alias` and `Brand` (e.g. `dot & key` -> Dot & Key, `dr sheth` -> Dr. Sheth's). Setup sends it to the app with the other tabs.

The app resolves the brand once, when it reads the slot, and writes it to Sweep Log column Q. So a run's brands never change when aliases change later.

Matching is unit-tested in Kotlin, not done by a sheet formula:

- Both product name and alias are normalised: lower case, `&` -> `and`, punctuation removed, spaces collapsed.
- An alias matches only on whole words, anywhere in the name, so leading text like "Combo of 2 -" does not hide the brand.
- The earliest match wins, then the longest.
- If two different brands tie on position and length, the slot gets `(ambiguous)`. With no match it gets `(unmapped)`.

The Brands tab lists the products in Sweep Log marked `(unmapped)` or `(ambiguous)`. After adding aliases, the owner or Claude may replace those two markers in old rows, and only those. A resolved brand is never rewritten.

Claude seeds Brands before the first sweep with the brands seen during calibration and common brands in the category.

### Sweep Board tab

Pick a Run ID from a dropdown of sweep runs. The board header states the keyword, N, the PINs read, and how many slots are `(unmapped)` or `(ambiguous)`. If any are, it shows: "Board incomplete: map these first".

For each resolved brand in that run:

- **Presence:** PINs where it was seen / PINs read; best slot; average slot.
- **Not seen in top N for this keyword:** the PINs read where it did not appear. This is not a distribution gap. The brand may be sold there, below slot N, under another keyword, or out of stock and hidden. "PINs read" means PINs that wrote at least one row in the run, so a failed PIN is never listed.
- **Ads:** sponsored slots / all its slots.

Rows are sorted by presence, then average slot. `(unmapped)` and `(ambiguous)` slots are left out of every brand's numbers and shown only in the header count.

## 7. Testing

**JVM unit tests:**
- sweep planner: PIN filter, keyword filter, cap reservation of PINs x N;
- screen merging: overlap join, badge from any sighting, ad + organic duplicate kept as two slots, lost overlap stops reading, stop at N;
- brand resolution: whole words, earliest then longest, ambiguous, unmapped, normalisation;
- sweep rows: columns, check key, MRP fallback, Y/N;
- per-PIN Done/Failed counting.

**Bridge `node --test`:**
- Sweep Log validation accepts a good row and refuses each bad field, including Slot above TOPN;
- `Sweep: ` Runs subject accepted, unknown keyword refused, `Sweep:` prospect name refused;
- an end-to-end append of sweep rows, a retry that skips them by check key, the daily limit counting them, and a Runs close that passes with the rows and fails without them.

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
| High: (name, size) dedupe corrupts rank and ad share | Section 4: the sweep records slots in reading order, joins screens on their overlap, takes the Ad badge from any sighting, keeps ad + organic duplicates as two slots, and stops instead of guessing when the overlap is lost. |
| High: one keyword and the top N turn into false distribution gaps | Sections 1 and 6: the column is "Not seen in top N for this keyword", the board header states the keyword and N, and backing up "not seen" is listed under future enhancements. |
| High: formula aliasing makes old results change, and prefix matching is biased | Section 6: the app resolves and writes the brand at read time with tested whole-word, earliest-then-longest matching and ambiguity detection; only `(unmapped)`/`(ambiguous)` cells may be filled later; those slots are left out of brand numbers and counted in the board header. |
