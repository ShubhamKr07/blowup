# Sweep search: category-search numbers on the Leaderboard and Scorecard come from sweeps

Part 2 of 4 (owner, 2026-12-11). Build order: 1 sweep to Prospects (done); 3 revenue lookup (done); 2 this spec; 4 Established-track scoring.

## 1. Purpose

The Leaderboard and Scorecard search columns read Search Log, which only audits fill. A brand added from a sweep (part 1) therefore shows no search numbers until it is audited, although the sweep already read the same results pages.

A sweep and an audit's category-keyword search read the same top N results for a keyword at a PIN. The sweep keeps every slot (Sweep Log); the audit keeps one summary line per picked brand (Search Log). So the sweep can supply that summary line for every brand on Prospects.

Owner decision (2026-12-11): **category-search numbers come only from sweeps.** Audit category-keyword rows stay in Search Log but no longer feed the scores. A later app change (out of scope here) stops audits searching category keywords, saving daily cap. Audits still supply the hero SKU checks and the own-brand and competitor-brand searches, so a brand gets a full score only after an audit.

## 2. All Searches tab

A new hidden tab, **All Searches**, built by formulas only (no one types in it). Its columns A–Y are exactly Search Log's A–Y, with the same headers, plus Z for sweep rows (section 3):

A Timestamp, B Source, C Prospect, D Region, E City, F PIN code, G Platform, H Search type, I Keyword, J Prospect best rank (blank if absent), K Prospect organic slots in top N, L Prospect sponsored slots in top N, M Total sponsored slots in top N, N Brand at #1, O Is #1 sponsored? (Y/N), P Notes, Q Search volume tier, R Keyword weight (auto), S Weighted organic slots (auto), T Weighted prospect sponsored slots (auto), U Weighted total sponsored slots (auto), V Run ID, W Check key, X Run status (auto), Y In average (auto).

It holds two blocks, one after the other:

1. **Audit rows:** every Search Log row whose Search type (H) is `Own brand` or `Competitor brand`, plus every Search Log row whose Prospect (C) starts with `Test:` (any search type). All 25 columns as they are on Search Log, including its computed R–U, X and Y. The `Test:` exception keeps the fixture's pass-check values unchanged.
2. **Sweep rows:** one row per sweep search and Prospects brand, as section 3.

Row 1 is the header. Search Log is not changed and keeps every row.

## 3. Sweep rows

**Sweep search:** one (Run ID, PIN code, Keyword) group of Sweep Log rows. A group is used only if:

- its run is a complete sweep, by part 1's rule (`isCompleteSweepRun`): on Runs, Prospects (B) starts with `Sweep: `, Planned (D) > 0, Done (E) = Planned, Failed (F) = 0, and the derived Status (I) is `Complete`; and
- the group holds exactly `TOPN` rows, with Slots 1 to `TOPN` each once.

The sweep spec allows a Complete PIN with fewer than N slots when the list ends (none seen so far). Such a group is left out here, because the paid-share and presence denominators assume `TOPN` slots per search.

**Brands:** for each sweep search, every Prospects brand (rows 6 onward) where:

- Brand (A) is not blank and does not start with `Test:`;
- Category (B) equals the group's Category (Sweep Log H);
- the group's Region is one of Regions (C), split on `;` and trimmed.

A brand that holds no slot in that search still gets a row (0 slots, best rank blank): being absent is the visibility gap the score measures.

**Brand match:** a Sweep Log slot belongs to the brand when the two names are equal after the sweep's own normalisation (spec 2026-12-07 section 6): lower case, `&` -> `and`, punctuation removed, spaces collapsed. So `Dot & Key`, `dot and key` and `Dot&Key` match. Brands added by part 1 carry the sweep's brand name; a hand-typed Prospects name must otherwise be the Brands tab name.

**Unmatched brands are shown, not hidden:** All Searches column Z `Brand seen in sweeps?` (sweep rows only) is `Y` when the brand holds a slot in any used sweep of its category in any of its regions, else `N`: one verdict per brand, the same on all its rows (owner decision 2026-12-11, after the Codex plan review asked for a per-region verdict: the list is a misspelling check, and a brand missing from one region already shows as low presence there). The Leaderboard does not read Z; section 6 adds a check that lists `N` brands, so a misspelt name shows up as a brand never seen rather than silently scoring as absent.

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

A sweep row's In average is `Y` when its run date (`DATEVALUE(LEFT(Run ID,10))`) is on or after anchor − `WINDOW`, where anchor = the latest Run date (Runs H) among the complete sweep runs used in section 3 (so a sweep with a failed PIN never moves the window; owner decision 2026-12-11 after the final review), with Region (C) = the row's Region and Prospects (B) = `Sweep: <keyword>`. Otherwise `N`.

So each keyword in each region averages the Complete sweeps in the `WINDOW` days ending at its latest Complete sweep; a keyword not swept lately keeps its last average, as audits do. Audit rows keep Search Log's own In average.

The averages therefore pool keywords of different ages: a keyword last swept months ago still counts with its old numbers next to one swept today. Owner decision (2026-12-11, after Codex review): keep the per-keyword window; every keyword ever swept stays in the average.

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
- `scripts/sheet/check_criteria.py`: reads `'All Searches'` in place of `'Search Log'`; it also fails if any Leaderboard or Scorecard formula still contains `'Search Log'!` (any function, not only COUNTIFS/SUMIFS/AVERAGEIFS). Its self-test covers both.
- Start Here: the All Searches health cell (section 7).
- Brands with no sweep slot: a short list on Sweep Board (`Prospects never seen in sweeps of their category`), from All Searches Z = `N`.

## 7. Errors and limits

- A Prospects brand whose name differs from the sweep's brand name gets rows with 0 slots. The Data Dictionary says the name must match the Brands tab.
- A sweep run that is not Complete gives no rows; when Runs later shows it Complete, its rows appear.
- **Formula failure is visible:** if the All Searches formula returns an error, the Leaderboard and Scorecard search columns would read nothing. Start Here gets a health cell `All Searches` showing `OK`, or `Error: All Searches` when 'All Searches'!A1 or A2 is an error, and the Leaderboard title row shows the same text when not OK.
- **Size:** the sweep block is bounded to Sweep Log rows 2 to 20,000 and Prospects rows 6 to 1,000. The plan prototypes the formula on the live sheet and times a recalculation with a scratch copy holding 10x today's sweep rows before rollout.
- Owner decision (2026-12-11, final review): no warning for Sweep Log past row 20,001 and no timing beyond 800 rows for now (about 330 six-PIN sweeps fill the bound); revisit as Sweep Log nears 20,000 rows.
- ponytail: one formula rebuilds every sweep row on each change. If the timed recalculation exceeds 10 s, or All Searches gets slow later, move the sweep block to a bridge-written tab refreshed after each sweep.

## 8. Testing

Before and after the change, through the Sheets connector:

1. **Fixture unchanged:** Scorecard values for the fixture (spec 2026-12-05 section 4 table, each region and run choice) and the Leaderboard fixture check (Status cleared: Delhi NCR 31, Bengaluru 4 and the stale text, All 22; Status restored: row hidden) match exactly.
2. **Sweep rows by hand:** for Minimalist and WishCare in Delhi NCR, work out from the live Sweep Log (sweep `sunscreen`, runs 2026-12-07 02:54 and 2026-12-11 14:56) each sweep row's J–O and the Leaderboard's Category searches, Weighted category searches, Search presence, Share of search, Paid share of top-N, Prospect share of paid slots and #1 result is paid. All Searches and the Leaderboard match.
3. **No audit category rows:** All Searches has no row with Source `App` or `Manual`, Search type `Generic` and a Prospect not starting with `Test:`.
4. **Rows per search:** for one sweep search, the number of sweep rows equals the number of Prospects brands in that category and region.
5. **Edge cases with scratch rows** (added through the connector, deleted after): a sweep run with Failed = 1 gives no rows; a group with TOPN − 1 slots gives no rows; a brand typed `dot and key` matches `Dot & Key`; a Prospects brand never seen shows Z = `N` and appears on the Sweep Board list; a second sweep of the same keyword 40 days earlier is In average `N`.
6. **Scorecard both modes:** for Minimalist, the category columns in average mode match the hand-worked values, and with one audit run picked they are blank.
7. `python3 scripts/sheet/check_criteria.py --selftest`, then the dump checks for Leaderboard and Scorecard (including no `'Search Log'!` left), pass.
8. Start Here health cell shows `OK`.

## 9. Out of scope

- The app change that stops audits searching category keywords (later, its own spec).
- Using sweep ads in Ability to pay.
- Own-brand and competitor-brand numbers from sweeps (sweeps search category keywords only).
- Established-track scoring (part 4).
