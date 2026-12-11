# Sweep search: category-search numbers on the Leaderboard and Scorecard come from sweeps

Part 2 of 4 (owner, 2026-12-11). Build order: 1 sweep to Prospects (done); 3 revenue lookup (done); 2 this spec; 4 Established-track scoring.

## 1. Purpose

The Leaderboard and Scorecard search columns read Search Log, which only audits fill. A brand added from a sweep (part 1) therefore shows no search numbers until it is audited, although the sweep already read the same results pages.

A sweep and an audit's category-keyword search read the same top N results for a keyword at a PIN. The sweep keeps every slot (Sweep Log); the audit keeps one summary line per picked brand (Search Log). So the sweep can supply that summary line for every brand on Prospects.

Owner decision (2026-12-11): **category-search numbers come only from sweeps.** Audit category-keyword rows stay in Search Log but no longer feed the scores. A later app change (out of scope here) stops audits searching category keywords, saving daily cap. Audits still supply the hero SKU checks and the own-brand and competitor-brand searches, so a brand gets a full score only after an audit.

## 2. All Searches tab

A new hidden tab, **All Searches**, built by formulas only (no one types in it). Its columns A–Y are exactly Search Log's A–Y, with the same headers:

A Timestamp, B Source, C Prospect, D Region, E City, F PIN code, G Platform, H Search type, I Keyword, J Prospect best rank (blank if absent), K Prospect organic slots in top N, L Prospect sponsored slots in top N, M Total sponsored slots in top N, N Brand at #1, O Is #1 sponsored? (Y/N), P Notes, Q Search volume tier, R Keyword weight (auto), S Weighted organic slots (auto), T Weighted prospect sponsored slots (auto), U Weighted total sponsored slots (auto), V Run ID, W Check key, X Run status (auto), Y In average (auto).

It holds two blocks, one after the other:

1. **Audit rows:** every Search Log row whose Search type (H) is `Own brand` or `Competitor brand`, plus every Search Log row whose Prospect (C) starts with `Test:` (any search type). All 25 columns as they are on Search Log, including its computed R–U, X and Y. The `Test:` exception keeps the fixture's pass-check values unchanged.
2. **Sweep rows:** one row per sweep search and Prospects brand, as section 3.

Row 1 is the header. Search Log is not changed and keeps every row.

## 3. Sweep rows

**Sweep search:** one (Run ID, PIN code, Keyword) group of Sweep Log rows. A group is used only if its Run ID's derived status on Runs (column I) is `Complete`. Sweep writes are all-or-nothing per PIN (spec 2026-12-07), so a used group holds all N slots.

**Brands:** for each sweep search, every Prospects brand (rows 6 onward) where:

- Brand (A) is not blank and does not start with `Test:`;
- Category (B) equals the group's Category (Sweep Log H);
- the group's Region is one of Regions (C), split on `;` and trimmed.

A brand that holds no slot in that search still gets a row (0 slots, best rank blank): being absent is the visibility gap the score measures.

**Brand match:** a Sweep Log slot belongs to the brand when Sweep Log Brand (Q) equals Prospects Brand (A), trimmed, case ignored. Brands added by part 1 carry the sweep's brand name, so they match; a hand-typed Prospects name must match the Brands tab name.

**Values** (slots 1 to TOPN only):

| Column | Value |
|---|---|
| A Timestamp | the group's first Sweep Log Timestamp |
| B Source | `Sweep` |
| C Prospect | Prospects Brand (A) |
| D Region, E City, F PIN code, G Platform, I Keyword | from the group |
| H Search type | `Generic` |
| J best rank | lowest Slot where the brand appears; blank if none |
| K organic slots | the brand's slots with Sponsored = `N` |
| L sponsored slots | the brand's slots with Sponsored = `Y` |
| M total sponsored | all slots with Sponsored = `Y` |
| N Brand at #1 | Brand of Slot 1 |
| O Is #1 sponsored | Sponsored of Slot 1 |
| P Notes | blank |
| Q tier | Keywords Search volume tier (F) for this Category and Keyword with Search type `Generic` and Prospect blank; blank if none |
| R weight | `KW_HIGH` for High, `KW_LOW` for Low, else `KW_MED` (blank counts as Medium), as on Search Log |
| S, T, U | K × R, L × R, M × R |
| V Run ID | the group's Run ID |
| W Check key | `Run ID|Platform|PIN|Keyword|Prospect` |
| X Run status | `Complete` (only Complete groups are used) |
| Y In average | section 4 |

Slots are counted the way the sweep records them: an ad and an organic card of the same product are two slots (spec 2026-12-07). The audit counted that product once. Accepted.

## 4. Window (In average)

A sweep row's In average is `Y` when its run date (`DATEVALUE(LEFT(Run ID,10))`) is on or after anchor − `WINDOW`, where anchor = the latest Run date (Runs H) among Runs rows with derived Status (I) `Complete`, Region (C) = the row's Region and Prospects (B) = `Sweep: <keyword>`. Otherwise `N`.

So each keyword in each region averages the Complete sweeps in the `WINDOW` days ending at its latest Complete sweep; a keyword not swept lately keeps its last average, as audits do. Audit rows keep Search Log's own In average.

## 5. Leaderboard and Scorecard

- Every `'Search Log'!` reference in Leaderboard and Scorecard formulas becomes `'All Searches'!`. Nothing else in those formulas changes, including the criteria pairs from spec 2026-12-05 (Leaderboard `Y = "Y"`; Scorecard `V = RUNSEL`, `Y = AVGSEL`).
- Effect: Category searches, Weighted category searches, Search presence, Share of search, Paid share of top-N, Prospect share of paid slots and #1 result is paid come from sweeps. Own-brand and competitor-brand columns still come from audits.
- A brand with sweep rows but no shelf checks keeps Opportunity score `Incomplete` and Action `Audit to decide` (unchanged rule: shelf checks and category searches are both required).
- Scorecard run picker is unchanged. In average mode it shows sweeps and audits together. Picking one audit run shows that run's shelf checks and brand-name searches; its category columns are blank, because sweeps are separate runs.
- Prospects R (Ability to pay) keeps reading Search Log for "already buys quick-commerce ads". Not changed here.

## 6. Sheet changes

- New hidden tab All Searches (section 2), placed after Sweep Brands.
- Leaderboard and Scorecard: the reference swap (section 5).
- Data Dictionary: a section for All Searches (purpose; each column's source for audit and sweep rows; "built by formulas, do not type here"); the Leaderboard and Scorecard search rows say they read All Searches, with category searches from sweeps.
- `scripts/sheet/check_criteria.py`: reads `'All Searches'` in place of `'Search Log'`, and its self-test is updated to match.

## 7. Errors and limits

- A Prospects brand whose name differs from the sweep's brand name gets rows with 0 slots. The Data Dictionary says the name must match the Brands tab.
- A sweep run that is not Complete gives no rows; when Runs later shows it Complete, its rows appear.
- ponytail: one formula rebuilds every sweep row on each change; fine at today's sizes (2 sweep runs, about 10 brands). If All Searches gets slow, move the sweep block to a bridge-written tab refreshed after each sweep.

## 8. Testing

Before and after the change, through the Sheets connector:

1. **Fixture unchanged:** Scorecard values for the fixture (spec 2026-12-05 section 4 table, each region and run choice) and the Leaderboard fixture check (Status cleared: Delhi NCR 31, Bengaluru 4 and the stale text, All 22; Status restored: row hidden) match exactly.
2. **Sweep rows by hand:** for Minimalist and WishCare in Delhi NCR, work out from the live Sweep Log (sweep `sunscreen`, runs 2026-12-07 02:54 and 2026-12-11 14:56) each sweep row's J–O and the Leaderboard's Category searches, Weighted category searches, Search presence, Share of search, Paid share of top-N, Prospect share of paid slots and #1 result is paid. All Searches and the Leaderboard match.
3. **No audit category rows:** All Searches has no row with Source `App` or `Manual`, Search type `Generic` and a Prospect not starting with `Test:`.
4. **Rows per search:** for one sweep search, the number of sweep rows equals the number of Prospects brands in that category and region.
5. `python3 scripts/sheet/check_criteria.py --selftest`, then the dump checks for Leaderboard and Scorecard, pass.

## 9. Out of scope

- The app change that stops audits searching category keywords (later, its own spec).
- Using sweep ads in Ability to pay.
- Own-brand and competitor-brand numbers from sweeps (sweeps search category keywords only).
- Established-track scoring (part 4).
