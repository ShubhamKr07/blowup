# Category sweep: find prospects from Blinkit search, per PIN

Status: design approved 2026-12-07. Builds on the Blinkit pilot app (`2026-12-06-blinkit-pilot-app-design.md`) and the sheet bridge (`2026-12-05-sheet-bridge-design.md`).

## 1. Why

The pilot app audits brands already named in Prospects. The owner wants to start from the category instead: search a category keyword at every PIN, see which brands hold the shelf, and pick prospects from that. This pilot proves the sweep only; whether and how the per-brand audit continues is decided after it.

## 2. Decisions (owner, 2026-12-07)

- A "top prospect" is read three ways, side by side: presence (where a brand shows up and how high), gaps (PINs where it is missing), and ad use (share of its results that are ads).
- Pilot scope: the sweep only.
- Brand comes from the product name through a Brands alias tab in the sheet (no Blinkit filter reading, no first-word guess).
- One sweep = one keyword at every PIN of one region.
- Built as a sweep mode in the existing app, writing rows through the bridge (not packed into Search Log, not driven by Claude over adb).

## 3. Planning (app)

- The Plan section gets a mode switch: "Brand audit" (existing) or "Category sweep".
- Category sweep: pick a region, then one keyword from Keywords rows with Active = Y, Search type = generic and Prospect blank, shown grouped by Category.
- The plan is one search per PIN of that region with Search checks = Y. Delhi NCR today: 8 searches, up to 80 rows, about 10 minutes.
- Rows count against the existing Blinkit daily limit (setup `dailyCap`, 100); the planner refuses a sweep that would pass it, as it does for audits.
- The existing "one unfinished run at a time" rule applies.

## 4. The run

Per PIN, reusing the tested Blinkit adapter: set location and check the header, search the keyword, close the keyboard, then read and scroll until 10 distinct cards (TOPN from setup) or the list stops changing.

- A product is counted once, by (name, size), at its first sighting (calibration finding, spec 2026-12-06 section 14).
- Rank is the on-screen position a shopper sees, ads included, 1 to 10.
- Guards unchanged: Blinkit alone on screen before every action, block screens (login, CAPTCHA, "unusual activity") stop the run, human pacing.
- One screenshot per PIN, after the first read of results.
- A PIN fails when the location is not confirmed or no cards are read. It writes no Sweep Log rows and counts as Failed in Runs. A PIN with fewer than 10 cards is not a failure.

## 5. Rows (bridge)

New tab **Sweep Log**, one row per card, appended through the bridge's existing append path (validation, check key, idempotent retry, outbox).

| Column | Value |
|---|---|
| Timestamp | when the card was read |
| Source | `app` |
| Region, City, PIN code, Area | from Regions & PINs |
| Platform | `Blinkit` |
| Category, Keyword | from Keywords |
| Rank | 1-10 |
| Product | card name as shown |
| Size | card size text |
| Selling price (Rs), MRP (Rs) | numbers; MRP = price when no MRP is shown |
| Sponsored? (Y/N) | `Ad` badge |
| In stock? (Y/N) | from the card description |
| Screenshot | screenshot file name for that PIN |
| Run ID, Check key | check key = Run ID + PIN + Rank |
| Brand (auto) | sheet formula, never written by the app |

Bridge validation for the tab: PIN is 6 digits, Rank is an integer 1-10, prices are positive numbers, Y/N fields are Y or N, Keyword is non-empty, Run ID matches the Runs format. The Runs row is reused: Prospects = `Category sweep: <keyword>`, Planned checks = number of PINs, Done/Failed counted per PIN.

## 6. Sheet

- **Brands** tab: two columns, `Name starts with` and `Brand` (e.g. `Dot & Key` -> Dot & Key, `Dr. Sheth's` -> Dr. Sheth's). Sweep Log's Brand (auto) takes the longest matching start, case ignored; no match shows `(unmapped)`. A list of unmapped product names sits on the Brands tab so the owner or Claude can add starts.
- **Sweep Board** tab: pick a Run ID (dropdown of sweep runs). For each brand in that run:
  - Presence: PINs where it appears / PINs swept; best rank; average rank.
  - Gaps: swept PINs where it is absent, listed. "Swept" means the PIN wrote at least one row in that run, so a failed PIN never counts as a gap.
  - Ads: sponsored results / all its results.
  - Sorted by presence, then average rank.

## 7. Testing

- JVM unit tests: sweep planner (PIN filter, keyword filter, cap refusal), sweep rows (columns, check key, MRP fallback, Y/N), per-PIN failure counting.
- Bridge `node --test`: Sweep Log validation accepts a good row and refuses each bad field.
- Tablet: one sweep of `sunscreen` across Delhi NCR. Claude checks Sweep Log rows against a screenshot, fills Brands, and reads the Sweep Board. Pilot rows stay (they are real data); the test fixture is not used.

## 8. Future enhancements (after the pilot)

Not in this pilot; to consider once the single-keyword sweep proves useful:

- Multi-keyword and whole-category sweeps in one run.
- Top 5 instead of top 10, to halve rows and time.
- A separate, higher daily limit for sweep rows.
- Reading brands from Blinkit's own Brand filter instead of the alias tab.
- Turning Sweep Board results into Prospects rows automatically.
- Decide the per-brand audit's future, including the open "Listed N" question: with product pages not loading, Listed N means "not found in search", not "not sold" (spec 2026-12-06 section 14). Retry saved product links before relying on Listed N.
