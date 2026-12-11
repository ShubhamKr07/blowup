# Sweep Search (Part 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Leaderboard and Scorecard category-search numbers come from complete sweeps, through a new hidden All Searches tab, with a health cell, a never-seen list and updated docs.

**Architecture:** One array formula in `'All Searches'!A1` (committed as `scripts/sheet/all_searches.formula`, prototyped on a Drive copy on 2026-12-11) stacks the audit brand-name rows of Search Log and one row per complete sweep search and Prospects brand. Leaderboard and Scorecard switch `'Search Log'!` to `'All Searches'!` with one `findReplace` each. Every sheet step is a Google Sheets connector call; it is first run and tested on a Drive copy holding the fixture, then repeated on the live sheet. The only repo code change is `scripts/sheet/check_criteria.py`.

**Tech Stack:** Google Sheets formulas (LET, MAP, LAMBDA, FILTER, CHOOSEROWS, VSTACK), Google Sheets and Drive connectors (`mcp__claude_ai_Google_Sheets__*`, `mcp__claude_ai_Google_Drive__*`), Python 3 stdlib.

**Spec:** `docs/superpowers/specs/2026-12-11-sweep-search-design.md` (approved 2026-12-11; Codex fixes in c38f2f1). Read it once before Task 1.

## Global Constraints

- `LIVE_ID`: the live sheet "QC Shelf Audit - Multi-Region". `SCRATCH_ID`: the Drive copy Task 2 makes. The controller passes both IDs in the dispatch. **Never write either ID, a URL, an email or a PIN other than 110017, 560034 or a fictional one into any repo file.** The live Sweep Log holds other PINs: plans, reports and commits name those reads by area, never by PIN.
- Nothing is written to `LIVE_ID` before Task 4.
- The All Searches formula is exactly the text of `scripts/sheet/all_searches.formula`. Do not retype it: load it with `python3 -c 'import json,sys;print(json.dumps([[open(sys.argv[1]).read().strip()]]))' scripts/sheet/all_searches.formula` and pass that JSON as `formulas` to `update_formulas`. If it must change, change the file first and commit it.
- All Searches: hidden tab, placed right after Sweep Brands, 20,000 rows × 26 columns (A–Z). Nobody types in it.
- Health cell: `'Start Here'!B73`, label `A73` `All Searches`, section label `A72` `Sweep search`. Values exactly `OK` or `Error: All Searches`. Leaderboard title-row warning in `Leaderboard!C1`.
- Never-seen list: `'Sweep Board'!Q12` header `Prospects never seen in sweeps of their category`, list from `Q13`, one brand per line, `None` when empty.
- Speed gate: a write-then-read of `'Start Here'!B73` after a change to Sweep Log must return within 10 s (scratch at 10× load, and live). Over 10 s: stop, roll back (Task 4 "Rollback"), and report; moving the sweep block to a bridge-written tab is then a new spec for the owner, not part of this plan.
- Tab sheetIds (a Drive copy keeps them): Leaderboard `1543502750`, Scorecard `2040237286`.
- Fixture prospect `Test: Fixture Co (fictional)`, Status `Test fixture`. Its expected values are the table in spec 2026-12-05 section 4 (copied into Task 2 Step 5 below).
- No step may change an expected value to match the sheet. A failed check: stop, report the cell, the expected and the actual value.
- Every task ends by appending one line to `.superpowers/sdd/progress.md` (git-ignored ledger): `P2 Task N: complete (<one-line result>)`.

## Files

- Create: `scripts/sheet/all_searches.formula` (committed with this plan; prototyped and verified on a Drive copy).
- Modify: `scripts/sheet/check_criteria.py` (Task 1).
- Sheet (connector): All Searches tab, Leaderboard, Scorecard, Start Here B72:C73, Leaderboard C1, Sweep Board Q12:Q13, Data Dictionary.

## How to read formulas back

`get_values` returns computed values. To see formulas, call `mcp__claude_ai_Google_Sheets__get_spreadsheet` with `includeGridData: true`, `ranges: ["Leaderboard!A1:AO60"]` (or `Scorecard!A1:AJ80`), `fields: ["sheets.properties.title","sheets.data.startRow","sheets.data.startColumn","sheets.data.rowData.values.userEnteredValue"]`. Large results are saved to a file whose path the tool prints; pass that path to `check_criteria.py`.

## Prototype results (2026-12-11, Drive copy of the live sheet; copy trashed)

- Lessons built into the formula: the whole LET is wrapped in `ARRAYFORMULA` (without it `&`, `MOD` and similar collapse to one value); vector row picks use `CHOOSEROWS`, not `INDEX`; LET names never look like cell references (`grp`, `gz`, `pz`, not `G`, `g0`, `p0`); an empty block (no audit brand-name rows, or no complete sweep) adds no row, while any other failure puts its error in A1.
- Live data gave 40 sweep rows (8 sweep searches × 5 brands) and the hand-worked values in Task 3 Step 3.
- Load: with 10× the sweep rows (800 Sweep Log rows, 20 runs) the tab held 400 sweep rows and read back in 2.5 s including tool latency, under the spec's 10 s limit. No bridge fallback needed.
- Edge cases passed: a run with Failed = 1 gave no rows; a group with one slot blank gave no rows; Prospects `dot and key` matched Sweep Log `Dot & Key`; a brand never seen got Z = `N` on all its rows and appeared on the Sweep Board list; runs 32–40 days before the latest sweep were In average `N`; typing in `'All Searches'!B1` turned A1 to `#REF!`, the health cell to `Error: All Searches` and Leaderboard C1 to the same text.
- `findReplace` `'Search Log'!` to `'All Searches'!` changed 600 Leaderboard formulas and 216 Scorecard formulas.
- Final review (2026-12-11), owner decisions: the window anchor counts only the complete sweep runs that are used (a sweep with a failed PIN no longer moves it; checked on a Drive copy: newer run with Failed = 1 kept Y = 40, the same run clean gave N = 40); Sweep Log size warning and bigger timing left for later.
- Timing method: the connector's read waits for recalculation, so the gap between the write returning and the read returning is an upper bound on recalculation time.
- Changed after the prototype (Codex plan review, 2026-12-11): audit rows get an explicit blank Z instead of relying on the outer `IFNA`. Codex also asked for Z per region; the owner decided (2026-12-11) to keep **one verdict per brand**: Z = `Y` on all of a brand's rows when it holds a slot in any used sweep of its category in any of its regions, so the list stays a misspelling check. Task 3 tests both.

---

### Task 1: check_criteria.py reads All Searches and rejects any Search Log reference

**Files:**
- Modify: `scripts/sheet/check_criteria.py`

**Interfaces:**
- Produces: `python3 scripts/sheet/check_criteria.py DUMP.json "Leaderboard" leaderboard` (and `"Scorecard" scorecard`) exits 0 only when every log aggregate carries the criteria after its Platform pair, for `'Availability Log'` and `'All Searches'`, and no formula on the tab contains `'Search Log'!`. `--selftest` prints `selftest ok`.

- [ ] **Step 1: Write the failing self-test.** Replace the whole `selftest()` function with:

```python
def selftest():
    ok = "=COUNTIFS('Availability Log'!$C:$C,$B6,'Availability Log'!$G:$G,\"*\",'Availability Log'!$T:$T,\"Y\",'Availability Log'!$I:$I,\"Y\")"
    missing = "=COUNTIFS('All Searches'!$C:$C,$B6,'All Searches'!$G:$G,\"*\",'All Searches'!$H:$H,\"Generic\")"
    doubled = "=COUNTIFS('Availability Log'!$G:$G,$A43,'Availability Log'!$T:$T,\"Y\",'Availability Log'!$T:$T,\"Y\")"
    no_platform = "=COUNTIFS('Availability Log'!$C:$C,$B6,'Availability Log'!$T:$T,\"Y\")"
    bounded = "=COUNTIFS('Availability Log'!$G$2:$G$5000,\"*\",'Availability Log'!$T:$T,\"Y\")"
    half = ok + "+COUNTIFS('Availability Log'!$C:$C,$B6,'Availability Log'!$G:$G,\"*\")"
    search_ok = "=COUNTIFS('All Searches'!$C:$C,$B6,'All Searches'!$G:$G,\"*\",'All Searches'!$Y:$Y,\"Y\",'All Searches'!$H:$H,\"Generic\")"
    old_log = "=COUNTIFS('Search Log'!$C:$C,$B6,'Search Log'!$G:$G,\"*\",'Search Log'!$Y:$Y,\"Y\",'Search Log'!$H:$H,\"Generic\")"
    old_ref = "=IF($B6=\"\",\"\",INDEX('Search Log'!$A:$A,2))"
    res = dict(bad_cells({"A1": ok, "A2": missing, "A3": doubled, "A4": no_platform,
                          "A5": bounded, "A6": half, "A7": search_ok, "A8": old_log,
                          "A9": old_ref}, "leaderboard"))
    for a in ("A1", "A7"):
        assert a not in res, (a, res)
    for a in ("A2", "A3", "A4", "A5", "A6", "A8", "A9"):
        assert a in res, (a, res)
    assert "Search Log" in res["A9"], res["A9"]
    sc = "=SUMIFS('All Searches'!$R:$R,'All Searches'!$G:$G,$A43,'All Searches'!$V:$V,RUNSEL,'All Searches'!$Y:$Y,AVGSEL)"
    assert bad_cells({"B43": sc}, "scorecard") == []
    sc_old = sc.replace("All Searches", "Search Log")
    assert [a for a, _ in bad_cells({"B43": sc_old}, "scorecard")] == ["B43"]
    print("selftest ok")
```

- [ ] **Step 2: Run it and see it fail.**

Run: `python3 scripts/sheet/check_criteria.py --selftest`
Expected: `AssertionError` (A7 is flagged or A9 is not: the checker still knows only `Search Log`).

- [ ] **Step 3: Implement.** In `scripts/sheet/check_criteria.py`:

Replace `PLATFORM` and `SUFFIX` with:

```python
PLATFORM = {
    "Availability Log": r"'Availability Log'!\$G:\$G,(?:\"[^\"]*\"|\$?[A-Z]+\$?[0-9]+)",
    "All Searches": r"'All Searches'!\$G:\$G,(?:\"[^\"]*\"|\$?[A-Z]+\$?[0-9]+)",
}
SUFFIX = {
    "leaderboard": {"Availability Log": ",'Availability Log'!$T:$T,\"Y\"",
                    "All Searches": ",'All Searches'!$Y:$Y,\"Y\""},
    "scorecard": {"Availability Log": ",'Availability Log'!$Q:$Q,RUNSEL,'Availability Log'!$T:$T,AVGSEL",
                  "All Searches": ",'All Searches'!$V:$V,RUNSEL,'All Searches'!$Y:$Y,AVGSEL"},
}
```

In `bad_cells`, as the first statement inside `for addr, f in formulas.items():`, add:

```python
        if "'Search Log'!" in f:
            out.append((addr, "still reads 'Search Log'! (category searches now come from 'All Searches')"))
```

Update the module docstring's first sentence to: `Check that every log COUNTIFS/SUMIFS/AVERAGEIFS on a sheet tab carries the milestone 2 criteria right after its Platform pair (Availability Log and All Searches), and that no formula still reads 'Search Log'!.`

- [ ] **Step 4: Run the self-test and see it pass.**

Run: `python3 scripts/sheet/check_criteria.py --selftest`
Expected: `selftest ok`, exit 0.

- [ ] **Step 5: Commit.**

```bash
git add scripts/sheet/check_criteria.py
git commit -m "check_criteria: read All Searches, fail on any 'Search Log'! reference (part 2)"
```

- [ ] **Step 6: Ledger.** `P2 Task 1: complete (selftest ok; commit <sha7>)`.

---

### Task 2: Scratch copy with the fixture, and its baseline

**Files:** none in the repo. Sheet: `SCRATCH_ID` only.

**Interfaces:**
- Consumes: `LIVE_ID` (read only).
- Produces: `SCRATCH_ID` holding the live data, the fixture's Runs and log rows, and only the two sunscreen sweep runs; baseline values recorded in the report file.

- [ ] **Step 1: Copy.** `mcp__claude_ai_Google_Drive__copy_file` of `LIVE_ID`, title `QC Shelf Audit - part 2 scratch (delete after)`. Record the new ID as `SCRATCH_ID` in the report file only.

- [ ] **Step 2: Freeze the sweep data.** `get_values` `Runs!A1:I50` on `SCRATCH_ID`. Keep only Runs rows with Run ID `2026-12-07 02:54` and `2026-12-11 14:56` among rows whose Prospects starts `Sweep: `: for any other sweep row, write its Planned/Done/Failed `D:F` as `1`,`0`,`1` on the scratch copy (it then never counts). This keeps Task 3's hand-worked values valid even if more sweeps have run since 2026-12-11. List what you changed in the report.

- [ ] **Step 3: Check the target rows are empty.** `get_values` `'Availability Log'!A3:R12`, `'Search Log'!A3:W11`: all blank (the live logs hold only row 2 examples today). Find the first empty Runs row `R` (after Step 2's rows). If any target is not empty, STOP and report.

- [ ] **Step 4: Write the fixture.** Exactly the values of `docs/superpowers/plans/2026-12-05-sheet-runs-and-cleanup.md` Task 4, with these ranges on `SCRATCH_ID`:
  - Step 1 there (Prospects row 6): the same four `update_values` calls (row 6 already holds the fixture; this rewrites the same values).
  - Step 2 there (Runs, 5 rows): range `Runs!A{R}:G{R+4}` instead of `Runs!A2:G6`.
  - Step 3 there (Availability Log): range `'Availability Log'!A3:R12`.
  - Step 4 there (Search Log A–Q): range `'Search Log'!A3:Q11`.
  - Step 5 there (Search Log V–W): range `'Search Log'!V3:W11`.

- [ ] **Step 5: Baseline (before the change).** On `SCRATCH_ID`, Scorecard `B3` = `Test: Fixture Co (fictional)`. For each row set `B4` and `B5` with `update_values`, then `get_values` `Scorecard!A39:AG39` and `Scorecard!D5:E5`. Column map: B shelf checks, C distribution, D in stock when listed, K search presence, L share of search, M paid share, Q own brand holds #1, AE opportunity, AF verdict, AG biggest gap. Compare percentages as whole percents.

  | B4 | B5 | B | C | D | K | L | M | Q | AE | AF | AG | D5 | E5 |
  |---|---|---|---|---|---|---|---|---|---|---|---|---|---|
  | Delhi NCR | 2026-11-20 10:00 | 2 | 100% | 50% | 0% | 0% | 40% | 100% | 48 | Pitch on biggest gap | Search visibility | Complete | blank |
  | Delhi NCR | 2026-12-01 10:00 | 2 | 100% | 50% | 100% | 10% | 20% | 100% | 14 | Healthy shelf | Replenishment | Complete | blank |
  | Delhi NCR | 2026-12-03 10:00 | 2 | 0% | blank | 0% | 0% | 100% | blank | 100 | Strong pitch | Search visibility | Partial | blank |
  | Delhi NCR | Last 30 days (average) | 4 | 100% | 50% | 50% | 5% | 30% | 100% | 31 | Pitch on biggest gap | Search visibility | Average | Stale text or blank |
  | Bengaluru | Last 30 days (average) | 2 | 100% | 100% | 100% | 30% | 30% | 100% | 4 | Healthy shelf | Paid slots | Average | Stale: last audit 2026-10-01 |
  | All | Last 30 days (average) | 6 | 100% | 67% | 67% | 13% | 30% | 100% | 22 | Healthy shelf | Search visibility | Average | Stale text or blank |

  E5 depends on today's date (stale after WINDOW days): record it, do not fail on it. Then Leaderboard: set `Prospects!S6` to `""`; for `Leaderboard!B3` = `Delhi NCR`, `Bengaluru`, `All` read `Leaderboard!B6:AO6`: AK6 `31`, `4`, `22`. Restore `Prospects!S6` = `Test fixture` and `Leaderboard!B3` = `All`. Also record `Leaderboard!O6:Z11` and `Scorecard!I39:T39` with B3 = `Minimalist`, B4 = `Delhi NCR`, B5 = `Last 30 days (average)` (before values; brands added from sweeps show 0 category searches).
  Any mismatch in the fixture table: STOP (the seed is wrong, not the change).

- [ ] **Step 6: Ledger.** `P2 Task 2: complete (scratch made; fixture baseline matches 31/4/22 and 6 Scorecard rows)`.

---

### Task 3: Build and test on the scratch copy

**Files:** none in the repo (reads `scripts/sheet/all_searches.formula`, runs `scripts/sheet/check_criteria.py`). Sheet: `SCRATCH_ID` only.

**Interfaces:**
- Consumes: Task 1's checker; Task 2's `SCRATCH_ID` and baseline.
- Produces: the exact call sequence (Steps 1–4) that Task 4 repeats on `LIVE_ID`, proven on the copy.

- [ ] **Step 1: Add the tab.** `get_spreadsheet` (fields `sheets.properties`) to find Sweep Brands' `index`. `update_spreadsheet` request `{"addSheet": {"properties": {"title": "All Searches", "index": <Sweep Brands index + 1>, "hidden": true, "gridProperties": {"rowCount": 20000, "columnCount": 26}}}}`. Then `update_formulas` range `'All Searches'!A1` with the JSON from the Global Constraints command.

- [ ] **Step 2: Swap the references.** `update_spreadsheet` with two requests:
  `{"findReplace": {"find": "'Search Log'!", "replacement": "'All Searches'!", "sheetId": 1543502750, "includeFormulas": true, "matchCase": true}}` and the same with `"sheetId": 2040237286`.
  Expected reply: Leaderboard about 600 formulas changed, Scorecard about 216 (prototype counts); record the actual counts.

- [ ] **Step 3: Health cell, title warning, never-seen list.** `update_formulas`:
  - `'Start Here'!A72:C73` → `[["Sweep search","",""],["All Searches","=IF(OR(ISERROR('All Searches'!A1),ISERROR('All Searches'!A2)),\"Error: All Searches\",\"OK\")","OK, or Error: All Searches when that tab's formula fails; the Leaderboard and Scorecard search columns then read nothing. Common cause: someone typed in All Searches, or it ran out of rows."]]`
  - `Leaderboard!C1` → `[["=IF('Start Here'!B73=\"OK\",\"\",'Start Here'!B73)"]]`
  - `'Sweep Board'!Q12:Q13` → `[["Prospects never seen in sweeps of their category"],["=IFERROR(SORT(UNIQUE(FILTER('All Searches'!C2:C,'All Searches'!Z2:Z=\"N\"))),\"None\")"]]`
  First `get_values` those ranges: they must be empty; if not, STOP.

- [ ] **Step 4: Health OK.** `get_values` `'Start Here'!B73` → `OK`; `Leaderboard!C1` → blank.

- [ ] **Step 5: Spec test 2, sweep rows by hand.** `get_values` `'All Searches'!A1:Z200`. Expected sweep rows: Source `Sweep`, Search type `Generic`, Keyword `sunscreen`, Platform `Blinkit`, R `2`, X `Complete`, Y `Y`, Z `Y` for both brands below. J–O per sweep search (area from Sweep Log I; PINs other than 110017 are not written here):

  | Run | Area | Minimalist J, K, L | WishCare J, K, L | M | N | O |
  |---|---|---|---|---|---|---|
  | 2026-12-07 02:54 | Malviya Nagar / Saket (110017) | 4, 1, 1 | blank, 0, 0 | 5 | Hyphen | Y |
  | 2026-12-07 02:54 | DLF Phase 2-3 (Gurugram) | 4, 1, 1 | blank, 0, 0 | 5 | Hyphen | Y |
  | 2026-12-11 14:56 | Malviya Nagar / Saket (110017) | 4, 1, 0 | 7, 2, 0 | 3 | Biluma | Y |
  | 2026-12-11 14:56 | Greater Kailash | 4, 1, 0 | 7, 2, 0 | 3 | Biluma | Y |
  | 2026-12-11 14:56 | Dwarka | 2, 1, 0 | 7, 2, 0 | 3 | Dot & Key | Y |
  | 2026-12-11 14:56 | DLF Phase 2-3 (Gurugram) | 2, 1, 0 | 8, 2, 0 | 3 | Dot & Key | Y |
  | 2026-12-11 14:56 | Sohna Road sectors | 2, 1, 0 | 8, 2, 0 | 3 | Dot & Key | Y |
  | 2026-12-11 14:56 | Central Noida sectors | 6, 1, 0 | 7, 2, 0 | 3 | Dot & Key | Y |

  S = 2 × K, T = 2 × L, U = 2 × M. W = `Run ID|Blinkit|PIN|sunscreen|Brand`.
  Then `get_values` `Leaderboard!B6:U11` (B3 = `All`) and find the two brands' rows:
  - Minimalist: O `8`, P `16`, Q `100%`, R `13%` (20 / 160 = 12.5%), S `35%` (56 / 160), T `7%` (4 / 56), U `100%`.
  - WishCare: O `8`, P `16`, Q `75%` (12 / 16), R `15%` (24 / 160), S `35%`, T `0%`, U `100%`.

- [ ] **Step 6: Spec tests 3 and 4.** From the Step 5 read: no row has B `App` or `Manual`, H `Generic` and C not starting `Test:`. Count sweep rows per (V, F, I): each is 5 (Dot & Key, Hyphen, Minimalist, The Derma Co, WishCare: the Prospects brands of Beauty & personal care in Delhi NCR, `Test:` excluded); 40 sweep rows in all. The fixture's 9 Search Log rows are present unchanged (with their own R–U, X, Y) and their Z cells are blank (not `#N/A`, not `N`).

- [ ] **Step 7: Spec test 1, fixture unchanged.** Repeat Task 2 Step 5 (all six Scorecard rows and the Leaderboard 31/4/22 check with Status cleared, then restored). Every value equals the baseline.

- [ ] **Step 8: Spec test 6, Scorecard both modes.** Scorecard B3 `Minimalist`, B4 `Delhi NCR`, B5 `Last 30 days (average)`: `get_values` `Scorecard!I39:O39` → `8`, `16`, `100%`, `13%`, `35%`, `7%`, `100%`. Then add a scratch audit run for Minimalist: first empty Runs row `R2`: `Runs!A{R2}:G{R2}` → `[["2026-12-10 10:00","Minimalist","Delhi NCR",2,2,0,"Complete"]]`; `'Search Log'!A12:Q13` → `[["2026-12-10 10:01","App","Minimalist","Delhi NCR","Delhi","110017","Blinkit","Generic","sunscreen",3,1,0,2,"Test Rival (fictional)","Y","part 2 scratch","Medium"],["2026-12-10 10:02","App","Minimalist","Delhi NCR","Delhi","110017","Blinkit","Own brand","minimalist",1,2,0,1,"Minimalist","N","part 2 scratch",""]]`; `'Search Log'!V12:W13` → `[["2026-12-10 10:00","2026-12-10 10:00|Blinkit|110017|sunscreen|Minimalist"],["2026-12-10 10:00","2026-12-10 10:00|Blinkit|110017|minimalist|Minimalist"]]`.
  - Average mode: `Scorecard!I39:Q39` → I `8` (the audit Generic row is not counted: spec test 3), P `1`, Q `100%`.
  - B5 = `2026-12-10 10:00`: I `0`, J `0`, K–O blank, P `1`, Q `100%`.
  - `'All Searches'!C:H` has the Own brand row for Minimalist and no Generic row with B `App`.
  Set B5 back to `Last 30 days (average)`. Leave the scratch rows (the copy is trashed in Task 5).

- [ ] **Step 9: Spec test 5, edge cases** (scratch rows; all on `SCRATCH_ID`). Record counts with one helper cell: `update_formulas` `'Start Here'!Z100` → `[["=COUNTA('All Searches'!A:A)&\" Y=\"&COUNTIF('All Searches'!Y:Y,\"Y\")&\" N=\"&COUNTIF('All Searches'!Y:Y,\"N\")"]]`; read it after each change.
  1. Failed = 1: add Runs row `2026-11-05 09:00`, `Sweep: sunscreen`, `Delhi NCR`, 2, 1, 1, `Complete`, and 20 Sweep Log rows copying the 2026-12-07 02:54 run's 20 rows with V = `2026-11-05 09:00` (as values: `copyPaste` `PASTE_VALUES` of those 20 rows to the first empty Sweep Log rows, then a range `findReplace` of the Run ID in the pasted V cells). COUNTA unchanged (no rows for this run). Then set that Runs row's Done/Failed to 2/0: COUNTA rises by 10 and N by 10 (the run is 36 days before the 2026-12-11 sweep: In average `N`, the 40-day case of the spec).
  2. Bad groups: on the Central Noida sectors search of run `2026-12-11 14:56` (10 original Sweep Log rows), each change below alone makes COUNTA drop by 5 (that search gives no rows); restore the row after each:
     a. clear the slot-10 row's Slot (J) (TOPN − 1 slots);
     b. set the slot-10 row's Slot to `9` (duplicate slot);
     c. set the slot-10 row's Slot to `x` (non-numeric slot);
     d. append one extra Sweep Log row copying the slot-10 row with Slot `11` (11 rows), then delete that row's values.
  3. `dot and key`: set `Prospects!A7` to `dot and key`: COUNTA unchanged; its rows keep Z `Y` and the same J–L as `Dot & Key` had. Restore `Dot & Key`.
  4. Never seen: add `Prospects!A12:C12` → `Zeta Never (fictional)`, `Beauty & personal care`, `Delhi NCR`: every Zeta row has Z `N` and K = L = 0; `'Sweep Board'!Q13` shows `Zeta Never (fictional)` while the fixture's audit rows are present (their Z blank). Clear A12:C12: Q13 shows `None`.
  5. One verdict per brand (owner decision): add Runs row `2026-12-09 09:00`, `Sweep: sunscreen`, `Bengaluru`, 2, 2, 0, `Complete`, and a Bengaluru copy of the 2026-12-07 02:54 run (WishCare holds no slot in it): paste the run's 20 rows as values (`copyPaste` `PASTE_VALUES` to the first empty Sweep Log rows), then range `findReplace` in the pasted rows: Region (D) `Delhi NCR` to `Bengaluru`, Run ID (V) to `2026-12-09 09:00`. Set `Prospects!C11` (WishCare) to `Delhi NCR; Bengaluru`. Expected: WishCare gets 2 Bengaluru rows (K = L = 0) and **all** its rows, Delhi NCR and Bengaluru, keep Z `Y`; Q13 does not list WishCare; the other brands have no Bengaluru rows (their Regions are Delhi NCR only). Restore `Prospects!C11` to `Delhi NCR` and set that Runs row's D:F to `1`,`0`,`1`.
  6. Speed gate at 10× load: paste the 80 rows of both runs as values 9 times (`copyPaste` `PASTE_VALUES`), each copy's Run IDs changed by range `findReplace` to `2026-10-01` … `2026-10-09` (same times), and add the 18 matching Runs rows (`2026-10-01 02:54` … `2026-10-09 14:56`; Planned = Done = 2 for `02:54`, 6 for `14:56`; Failed 0; `Complete`). Note the time, read `'Start Here'!Z100`, note the time again: under 10 s, and N rose by 360. Then clear the pasted Sweep Log rows and set the 18 Runs rows' D:F to `1`,`0`,`1`.
  5. Error path: `update_values` `'All Searches'!B1` → `x`: `'Start Here'!B73` and `Leaderboard!C1` show `Error: All Searches`. Clear B1: both back to `OK` / blank.
  Never put a formula inside Sweep Log that reads Sweep Log: it is a circular reference (`#REF!`, no rows). Clear `'Start Here'!Z100`.

- [ ] **Step 10: Spec test 7, checker.** Dump formulas (see "How to read formulas back") for `Leaderboard!A1:AO60` and `Scorecard!A1:AJ80`, then:
  `python3 scripts/sheet/check_criteria.py --selftest` → `selftest ok`;
  `python3 scripts/sheet/check_criteria.py <leaderboard dump> Leaderboard leaderboard` → `0 wrong`, exit 0;
  `python3 scripts/sheet/check_criteria.py <scorecard dump> Scorecard scorecard` → `0 wrong`, exit 0.

- [ ] **Step 11: Ledger.** `P2 Task 3: complete (scratch: hand values, fixture, both modes, 5 edge cases, checker 0 wrong; findReplace counts <L>/<S>)`.

---

### Task 4: Roll out to the live sheet and document

**Files:** none in the repo. Sheet: `LIVE_ID`.

**Interfaces:**
- Consumes: Task 3's call sequence, proven on the copy.
- Produces: the live sheet with All Searches, the swap, health cell, warning, list and Data Dictionary rows.

- [ ] **Step 0: Preflight and restore point.**
  - `get_spreadsheet` (fields `sheets.properties`) on `LIVE_ID`: no tab titled `All Searches`; Sweep Brands exists. `get_values` `'Start Here'!A72:C73`, `Leaderboard!C1`, `'Sweep Board'!Q12:Q13`: all empty. Dump Leaderboard and Scorecard formulas (see "How to read formulas back") and save both dump paths in the report: they must contain no `'All Searches'!`, and the count of `'Search Log'!` formulas should match the scratch findReplace counts. Any difference: STOP and report.
  - Record the current time in the report as the restore point: Google Sheets version history (File > Version history) can restore the whole sheet to it by hand if the rollback below is not enough.

- [ ] **Step 1: Roll out in stages, checking each.** On `LIVE_ID`:
  1. Task 3 Step 1 (tab and formula). Then `'All Searches'!A1` must be `Timestamp` and `A2` not an error. If not: Rollback step c, STOP.
  2. Task 3 Step 2, with both `findReplace` requests in **one** `update_spreadsheet` call (one batchUpdate: both apply or neither). Counts must equal the scratch counts. If not: Rollback steps b–c, STOP. A rerun after a stop is safe: a second findReplace finds nothing to change.
  3. Task 3 Steps 3–4.
  4. Speed gate: change any Sweep Log cell to its own value with `update_values` (forces a recalculation), note the time, read `'Start Here'!B73`, note the time: under 10 s. Over 10 s: Rollback, STOP and report.

- [ ] **Rollback (only when a step above says so).** Undo in reverse order, each step only if it was done:
  a. clear `'Start Here'!A72:C73`, `Leaderboard!C1`, `'Sweep Board'!Q12:Q13`;
  b. one `update_spreadsheet` with two `findReplace` requests `'All Searches'!` to `'Search Log'!` (`includeFormulas: true`, `matchCase: true`, sheetIds `1543502750` and `2040237286`); the counts must equal the forward counts;
  c. `deleteSheet` the All Searches tab (sheetId from the addSheet reply).
  Then dump Leaderboard and Scorecard formulas again and compare with the Step 0 dumps: identical. Report what was rolled back.

- [ ] **Step 2: Live checks.**
  - `'Start Here'!B73` = `OK`; `Leaderboard!C1` blank.
  - Speed gate passed (Step 1.4).
  - Spec test 4 on live: for each (Run ID, PIN, Keyword) in All Searches sweep rows, the row count equals the number of Prospects brands (rows 6+, not `Test:`, not blank) of that keyword's category whose Regions include the run's region.
  - If Runs still has only the two sweep runs of Task 2 Step 2: Leaderboard Minimalist and WishCare O–U equal Task 3 Step 5. Otherwise record their values in the report.
  - Dump Leaderboard and Scorecard formulas from `LIVE_ID` and run the checker on both: `0 wrong`.

- [ ] **Step 3: Data Dictionary.** `get_values` `'Data Dictionary'!A1:G400` on `LIVE_ID`.
  1. Edit in place (`update_values` per cell): every row with A `Leaderboard` or `Scorecard` whose F or G contains `Search Log`: replace `Search Log` with `All Searches` in F and G. Expect 15 rows (Leaderboard O–Z, 12; Scorecard Headline block, Digital shelf metrics block, Detail / By platform / By region tables, 3). Report the actual count and rows.
  2. Leaderboard `O` row, F: append ` Category searches come from complete sweeps (All Searches sweep rows); audit Generic searches are not counted.`
  3. Section row `Search Log: one row per search per prospect; row 2 is an example`: append `. Generic rows are kept but no longer scored; category numbers come from sweeps (see All Searches).`
  4. Prospects `A` row, F: append ` For sweep search numbers the name must match the Brands tab name (case, '&' vs 'and' and punctuation ignored); a brand never matched is listed on Sweep Board Q.`
  5. Append after the last non-empty row (one blank row, then):

```json
[["All Searches (part 2): the search rows Leaderboard and Scorecard read. Built by one formula in A1; never type here. Hidden."],
 ["All Searches","A–Y","As Search Log A–Y","Formula","As Search Log","Audit rows: Search Log rows with Search type Own brand or Competitor brand, and every row whose Prospect starts 'Test:', as they are. Sweep rows: one per sweep search (Run ID, PIN, keyword of a complete sweep run with slots 1 to TOPN each once) and Prospects brand of the keyword's category whose Regions include the run's region. Source 'Sweep', Search type 'Generic', Notes blank.","Search Log; Sweep Log; Runs; Prospects A–C; Keywords; Start Here TOPN"],
 ["All Searches","J–O (sweep rows)","Best rank, organic, sponsored, total sponsored, Brand at #1, #1 sponsored","Formula","As Search Log","J the brand's lowest slot (blank if absent); K its slots with Sponsored N; L with Sponsored Y; M all sponsored slots; N Brand of slot 1; O Sponsored of slot 1. Brand names compared in lower case, '&' as 'and', punctuation and spaces removed. An ad and an organic card of the same product are two slots.","Sweep Log J, O, Q"],
 ["All Searches","Q–U (sweep rows)","Tier, weight, weighted slots","Formula","As Search Log","Q the Keywords tier of the Generic, Prospect-blank row for the category and keyword (blank = Medium); R–U as Search Log.","Keywords A–D, F; Start Here KW_HIGH, KW_MED, KW_LOW"],
 ["All Searches","V–Y (sweep rows)","Run ID, Check key, Run status, In average","Formula","Text; Complete; Y/N","V the sweep Run ID; W Run ID|Platform|PIN|Keyword|Prospect; X Complete; Y = Y when the run date is on or after the latest Complete sweep of that keyword in that region minus WINDOW days.","Sweep Log V; Runs B, C, H, I; Start Here WINDOW"],
 ["All Searches","Z","Brand seen in sweeps?","Formula","Y/N (sweep rows only)","Y when the brand holds a slot in any sweep row of its category in any of its regions (one verdict per brand, the same on all its rows); N usually means the Prospects name differs from the Brands tab name.","Sweep Log Q; Prospects A"],
 ["Start Here","B73","All Searches health","Formula","OK / Error: All Searches","Error when All Searches A1 or A2 is an error (someone typed in the tab, or it ran out of rows); Leaderboard C1 then shows the same text and the search columns read nothing.","All Searches A1:A2"],
 ["Sweep Board","Q12 and below","Prospects never seen in sweeps of their category","Formula","Brand names, or None","Prospects brands with All Searches Z = N (never seen in any of their regions).","All Searches C, Z"]]
```

  Format the section row like the other grey section rows (copy the format of the `Sweep to Prospects (part 1)` section row with `copyPaste` `PASTE_FORMAT`).

- [ ] **Step 4: Ledger.** `P2 Task 4: complete (live: health OK, checker 0 wrong, rows per search ok, Data Dictionary <n> edits + 8 rows)`.

---

### Task 5: Clean up and report

**Files:** `.superpowers/sdd/progress.md` (ledger only).

- [ ] **Step 1: Trash the scratch copy.** `get_file_metadata` for `SCRATCH_ID`; if `canTrash`, `mcp__claude_ai_Google_Drive__trash_file`. Otherwise report the link for the owner to delete.
- [ ] **Step 2: Repo check.** List the distinct PIN codes of the live Sweep Log (`get_values` `'Sweep Log'!F2:F`) other than 110017 and 560034, and grep the files changed on this branch (`git diff --name-only main...HEAD`) for each of them and for `docs.google.com` and `@`-email addresses: no hits. Do not write that PIN list into any file.
- [ ] **Step 3: Ledger.** `P2 Task 5: complete (scratch trashed; repo clean)`.
