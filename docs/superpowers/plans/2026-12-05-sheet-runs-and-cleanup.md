# Milestone 2: sheet runs, 30-day scoring and cleanup — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Clean the demo data out of the "QC Shelf Audit - Multi-Region" Google Sheet and add Run IDs, a Runs tab, pooled 30-day scoring, a stale flag, a Scorecard run picker and a permanent test prospect, exactly as the approved spec says.

**Architecture:** Every change is a Google Sheets connector call (`mcp__claude_ai_Google_Sheets__*`) or a Drive copy; there is no app code. New helper columns are header-row array formulas (`={"Header";MAP(...)}`), the same pattern the Search Log already uses in R1:U1. Existing Leaderboard and Scorecard formulas get their new conditions through one regex `findReplace` per tab, checked by `scripts/sheet/check_criteria.py`. A fixture prospect with hand-worked expected scores is the test suite.

**Tech Stack:** Google Sheets formulas (MAP, LAMBDA, FILTER, LET, COUNTIFS), Google Sheets API batchUpdate through the connector, Claude Docs connector for the PRD suggestions, Python 3 stdlib for the formula checker.

**Spec:** `docs/superpowers/specs/2026-12-05-sheet-runs-and-cleanup-design.md` (read it once before Task 1).

## Global Constraints

- Original sheet: Drive file titled exactly "QC Shelf Audit - Multi-Region" (owner's Drive), `ORIG_ID`. **Nothing is ever written to it** until the Task 11 title swap.
- Working sheet: Task 1 copies the original to "QC Shelf Audit - Multi-Region (milestone 2 work)", `SHEET_ID`. Tasks 2–10 write only to `SHEET_ID`. If any task fails, the original is untouched: report, and either fix forward on the copy or trash the copy and restart from Task 1. Never write the IDs, PIN codes beyond the fixture's public ones, names or emails into this public repo.
- Tab sheetIds (gid) — a Drive copy keeps them; Task 1 confirms: Start Here 2130157984, Data Dictionary 900100200, Leaderboard 1543502750, Scorecard 2040237286, Prospects 482572750, Keywords 138953574, Categories 756734721, Regions & PINs 520205120, Availability Log 1879325327, Search Log 682444334. New tabs get their ids from the addSheet reply.
- Never delete rows or columns on Prospects, Leaderboard or Scorecard: Leaderboard row N reads Prospects row N.
- Never write into Search Log R:U, Availability Log S:T, Search Log X:Y, Runs H:J, or any other array-formula column below its header.
- Instamart columns and rows stay exactly as they are.
- Row 2 of each log and Prospects row 5 (GlowLab examples) stay.
- Fixture prospect name, exactly: `Test: Fixture Co (fictional)`. Status exactly: `Test fixture`.
- Run ID format `YYYY-MM-DD HH:MM`, stored as text. Check key = Run ID, platform, PIN, item, prospect joined with `|`.
- Named ranges added by this plan: `WINDOW`, `DAILY_CAP`, `RUNSEL`, `AVGSEL` (single cells only). Log columns are referenced as whole columns (`'Availability Log'!$Q:$Q`, `$T:$T`; `'Search Log'!$V:$V`, `$Y:$Y`), never as named ranges: a named range set through the Sheets API is fixed to the grid's row count when it is set and does not grow when the app appends rows, so rows past it would silently drop out of every score.
- LAMBDA parameter names must not look like cell references or be `r`/`c`: use the names given in this plan.
- No step may "fix" an expected value to match the sheet. If a check fails, stop and report the cell, the expected value and the actual value.
- Every task ends by appending one line to `.superpowers/sdd/progress.md` (git-ignored ledger): `M2 Task N: complete (<one-line result>)`.

## Files

- `scripts/sheet/check_criteria.py` — already written and committed with this plan; `--selftest` passes. Checks that every log COUNTIFS/SUMIFS/AVERAGEIFS on a tab has the new criteria right after its Platform pair.
- `.superpowers/sdd/progress.md` — ledger (git-ignored).
- No other repo file changes. The sheet and the PRD (Claude Docs doc `5xhmAEymLCBQkBwyUBG7BY`) are the deliverables.

## How to read formulas back

`get_values` returns computed values. To see formulas, call `mcp__claude_ai_Google_Sheets__get_spreadsheet` with `includeGridData: true`, `ranges: [...]`, `fields: ["sheets.properties.title","sheets.data.startRow","sheets.data.startColumn","sheets.data.rowData.values.userEnteredValue"]`. Large results are saved to a file whose path the tool prints; pass that path to `check_criteria.py`.

---

### Task 1: Working copy and pre-clear inventory

**Files:** none in the repo. Drive: one copy. Sheets: read-only.

**Interfaces:**
- Produces: `ORIG_ID`, `SHEET_ID` (keep both in the ledger line, not in the repo) and the recorded row counts.

- [ ] **Step 1: Find the original.** `search_files` with `title = 'QC Shelf Audit - Multi-Region' and mimeType = 'application/vnd.google-apps.spreadsheet'`. Expected: exactly one file with that exact title. Note its ID as `ORIG_ID`.

- [ ] **Step 2: Make the working copy.** `mcp__claude_ai_Google_Drive__copy_file` with `fileId: ORIG_ID`, `title: "QC Shelf Audit - Multi-Region (milestone 2 work)"`. The returned ID is `SHEET_ID`.

- [ ] **Step 3: Verify the copy.** `get_spreadsheet` on `SHEET_ID` with `fields: ["sheets.properties.title","sheets.properties.sheetId"]`. Expected: the 10 tabs with exactly the gids listed in Global Constraints. If any gid differs, use the copy's gids everywhere and note them in the ledger. `get_values` `'Availability Log'!A1:C3` on `SHEET_ID`: headers `Timestamp, Source, Prospect`; row 3 prospect `Dewdrop Botanics`.

- [ ] **Step 4: Inventory the logs.** `get_values` on `SHEET_ID` for `'Availability Log'!C3:C1000` and `'Search Log'!C3:C1000`. Count rows per distinct prospect. Allowed names: `Dewdrop Botanics`, `Kesar & Clay`, `FuelRoot Nutrition`, `Munchwise`, `Tinytoes Organics`, `Pawsome Pantry`. Expected: every non-blank row is one of these six; blank rows only after the last filled row.
  - If any other name appears: STOP, report the names and their counts, change nothing.

- [ ] **Step 5: Inventory Prospects.** `get_values` `Prospects!A5:A12`. Expected: A5 `Example: GlowLab (fictional)`, A6:A11 the six demo names, A12 blank.

- [ ] **Step 6: Ledger.** Append `M2 Task 1: complete (ORIG_ID=<id>; SHEET_ID=<id>; Availability Log rows per prospect {...}; Search Log rows per prospect {...})`.

---

### Task 2: Clear the demo data

**Files:** none in the repo. Sheet: Prospects, Availability Log, Search Log, Scorecard B3.

**Interfaces:**
- Consumes: Task 1 inventory passed.
- Produces: empty logs below row 2, Prospects rows 6–11 typed cells empty.

- [ ] **Step 1: Clear.** `batch_clear_values` with ranges:
  `["Prospects!A6:E11","Prospects!G6:M11","Prospects!S6:AB11","'Availability Log'!A3:P1000","'Search Log'!A3:Q1000"]`.
  (Column F and N–R on Prospects are formulas: not in the list. Search Log R:U are the header array formulas: not in the list.)

- [ ] **Step 2: Fix the example prices.** `update_values` range `'Availability Log'!K2:M2`, values `[[499, 699, 449]]`.

- [ ] **Step 3: Verify.**
  - `get_values` `'Availability Log'!A2:P4`: row 2 is the GlowLab example with K2:M2 = 499, 699, 449 as numbers; rows 3–4 empty.
  - `get_values` `'Search Log'!A2:U4`: row 2 is the GlowLab example; rows 3–4 empty (R–U may be blank, not errors).
  - `get_values` `Prospects!A5:R11`: row 5 unchanged; rows 6–11 A–E, G–M empty; F and N–R show blank (their formulas return "" for a blank brand).
  - `get_spreadsheet` formulas for `Prospects!F6:F11` and `Prospects!N6:R6`: formulas still present.
  - `get_values` `Leaderboard!A6:AM11`: no #REF!; cells blank.
  - All reads and writes in this task and later ones use `SHEET_ID`, never `ORIG_ID`.

- [ ] **Step 4: Ledger.** `M2 Task 2: complete (demo cleared, example prices numeric)`.

---

### Task 3: Settings, structure, new tabs and named ranges

**Files:** none in the repo. Sheet: Start Here, Prospects, Availability Log, Search Log, new Runs tab, new Competitor Availability Log tab.

**Interfaces:**
- Produces: named ranges `WINDOW` ('Start Here'!B61), `DAILY_CAP` ('Start Here'!B62); tabs `Runs` and `Competitor Availability Log` with ids `RUNS_ID`, `CAL_ID` (from the addSheet reply).

- [ ] **Step 1: Start Here settings.** `update_values` range `'Start Here'!A60:C62`:
  ```json
  [["Runs and averaging", "", ""],
   ["Averaging window (days)", 30, "Scores pool the checks of every Complete run in the WINDOW days ending at each prospect and region's latest Complete run."],
   ["Daily cap per platform account (checks)", 100, "Read by the app; the sheet does not enforce it."]]
  ```

- [ ] **Step 2: Start Here row-format labels.** First read `'Start Here'!B15:B16` with `get_values`. Then `update_values` range `'Start Here'!A15:B16` with:
  - A15 `Availability Log, columns A-P`; B15 = the current B15 text + ` Then Run ID (Q) and Check key (R). Columns S-T fill in automatically; don't write to them.`
  - A16 `Search Log, columns A-Q`; B16 = the current B16 text + ` Then Run ID (V) and Check key (W). Columns X-Y fill in automatically; don't write to them.`

- [ ] **Step 3: Add tabs, columns, formats, named ranges.** One `update_spreadsheet` call with these requests in order:
  ```json
  [
   {"addSheet":{"properties":{"title":"Runs","index":10,"gridProperties":{"rowCount":1000,"columnCount":10,"frozenRowCount":1}}}},
   {"addSheet":{"properties":{"title":"Competitor Availability Log","index":11,"gridProperties":{"rowCount":1000,"columnCount":19,"frozenRowCount":1}}}},
   {"appendDimension":{"sheetId":482572750,"dimension":"COLUMNS","length":13}},
   {"repeatCell":{"range":{"sheetId":1879325327,"startRowIndex":1,"endRowIndex":1000,"startColumnIndex":16,"endColumnIndex":17},"cell":{"userEnteredFormat":{"numberFormat":{"type":"TEXT"}}},"fields":"userEnteredFormat.numberFormat"}},
   {"repeatCell":{"range":{"sheetId":682444334,"startRowIndex":1,"endRowIndex":1000,"startColumnIndex":21,"endColumnIndex":22},"cell":{"userEnteredFormat":{"numberFormat":{"type":"TEXT"}}},"fields":"userEnteredFormat.numberFormat"}},
   {"addNamedRange":{"namedRange":{"name":"WINDOW","range":{"sheetId":2130157984,"startRowIndex":60,"endRowIndex":61,"startColumnIndex":1,"endColumnIndex":2}}}},
   {"addNamedRange":{"namedRange":{"name":"DAILY_CAP","range":{"sheetId":2130157984,"startRowIndex":61,"endRowIndex":62,"startColumnIndex":1,"endColumnIndex":2}}}}
  ]
  ```
  Expected: success; the reply carries the two new sheetIds. Record them as `RUNS_ID` and `CAL_ID`.

- [ ] **Step 4: Text format for the new tabs' Run ID columns.** `update_spreadsheet`:
  ```json
  [
   {"repeatCell":{"range":{"sheetId":RUNS_ID,"startRowIndex":1,"endRowIndex":1000,"startColumnIndex":0,"endColumnIndex":1},"cell":{"userEnteredFormat":{"numberFormat":{"type":"TEXT"}}},"fields":"userEnteredFormat.numberFormat"}},
   {"repeatCell":{"range":{"sheetId":RUNS_ID,"startRowIndex":1,"endRowIndex":1000,"startColumnIndex":7,"endColumnIndex":8},"cell":{"userEnteredFormat":{"numberFormat":{"type":"DATE","pattern":"yyyy-mm-dd"}}},"fields":"userEnteredFormat.numberFormat"}},
   {"repeatCell":{"range":{"sheetId":CAL_ID,"startRowIndex":1,"endRowIndex":1000,"startColumnIndex":17,"endColumnIndex":18},"cell":{"userEnteredFormat":{"numberFormat":{"type":"TEXT"}}},"fields":"userEnteredFormat.numberFormat"}}
  ]
  ```

- [ ] **Step 5: Headers.** `update_values` calls:
  - `'Availability Log'!Q1:R1` → `[["Run ID","Check key"]]`
  - `'Search Log'!V1:W1` → `[["Run ID","Check key"]]`
  - `Runs!A1:G1` → `[["Run ID","Prospects","Region","Planned checks","Done","Failed","Status"]]`
  - `'Competitor Availability Log'!A1:S1` → `[["Timestamp","Source","Prospect","Region","City","PIN code","Platform","Hero SKU","Listed? (Y/N)","In stock? (Y/N)","Selling price (Rs)","MRP (Rs)","Competitor comparable price (Rs)","Notes","Rating (out of 5, optional)","Rating count (optional)","Competitor brand","Run ID","Check key"]]`
  - `Prospects!AC4:AQ4` → `[["Competitor SKU 1","Competitor SKU 2","Competitor SKU 3","Competitor SKU 4","Competitor SKU 5","Hero SKU 1 Blinkit link","Hero SKU 2 Blinkit link","Hero SKU 3 Blinkit link","Hero SKU 4 Blinkit link","Hero SKU 5 Blinkit link","Competitor SKU 1 Blinkit link","Competitor SKU 2 Blinkit link","Competitor SKU 3 Blinkit link","Competitor SKU 4 Blinkit link","Competitor SKU 5 Blinkit link"]]`

  Before writing the Competitor Availability Log headers, read `'Availability Log'!A1:P1` and confirm it equals the first 16 strings above, character for character; if not, use the Availability Log's actual strings.

- [ ] **Step 6: Verify.**
  - `get_values` `'Start Here'!A60:C62` and a scratch check: `update_formulas` `'Start Here'!D61` → `[["=WINDOW+DAILY_CAP"]]`, then `get_values` `'Start Here'!D61` expects `130`, then `batch_clear_values` `["'Start Here'!D61"]`.
  - `get_spreadsheet` (fields `sheets.properties`) lists `Runs` and `Competitor Availability Log`; Prospects `columnCount` is 43.
  - `get_values` `Prospects!A4:AQ4`: AB4 `Notes`, AC4…AQ4 as written.
  - `get_values` `Leaderboard!A6:AM6` still blank, no errors.

- [ ] **Step 7: Ledger.** `M2 Task 3: complete (RUNS_ID=<id>, CAL_ID=<id>, 2 named ranges added, RUNSEL/AVGSEL pending in Task 7 for 4 in all)`.

---

### Task 4: Fixture data (the test suite)

**Files:** none in the repo. Sheet: Prospects row 6, Runs, Availability Log, Search Log.

**Interfaces:**
- Consumes: Task 3 columns and text formats.
- Produces: 5 Runs rows, 10 Availability Log rows (3–12), 9 Search Log rows (3–11), Prospects row 6.

- [ ] **Step 1: Prospects row 6.** `update_values` range `Prospects!A6:E6` → `[["Test: Fixture Co (fictional)","Beauty & personal care","Delhi NCR; Bengaluru",10,8]]`; `Prospects!G6:M6` → `[["N","Test fixture","Y","N","N","N","N"]]`; `Prospects!S6:X6` → `[["Test fixture","Test Rival (fictional)","","","Fixture Co Sunscreen SPF 50 50g","Fixture Co Face Wash 100ml"]]`; `Prospects!AB6` → `[["Test fixture for sheet formulas; do not delete"]]`.

- [ ] **Step 2: Runs.** `update_values` range `Runs!A2:G6`:
  ```json
  [["2026-10-01 10:00","Test: Fixture Co (fictional)","Delhi NCR",4,4,0,"Complete"],
   ["2026-10-01 11:00","Test: Fixture Co (fictional)","Bengaluru",4,4,0,"Complete"],
   ["2026-11-20 10:00","Test: Fixture Co (fictional)","Delhi NCR",4,4,0,"Complete"],
   ["2026-12-01 10:00","Test: Fixture Co (fictional)","Delhi NCR",4,4,0,"Complete"],
   ["2026-12-03 10:00","Test: Fixture Co (fictional)","Delhi NCR",4,3,0,"Partial"]]
  ```

- [ ] **Step 3: Availability Log.** `update_values` range `'Availability Log'!A3:R12` (N, the Notes column, holds "Test fixture"; prices K–M and ratings O–P stay blank):
  ```json
  [["2026-10-01 10:01","App","Test: Fixture Co (fictional)","Delhi NCR","Delhi","110017","Blinkit","Fixture Co Sunscreen SPF 50 50g","N","","","","","Test fixture","","","2026-10-01 10:00","2026-10-01 10:00|Blinkit|110017|Fixture Co Sunscreen SPF 50 50g|Test: Fixture Co (fictional)"],
   ["2026-10-01 10:02","App","Test: Fixture Co (fictional)","Delhi NCR","Delhi","110017","Blinkit","Fixture Co Face Wash 100ml","N","","","","","Test fixture","","","2026-10-01 10:00","2026-10-01 10:00|Blinkit|110017|Fixture Co Face Wash 100ml|Test: Fixture Co (fictional)"],
   ["2026-10-01 11:01","App","Test: Fixture Co (fictional)","Bengaluru","Bengaluru","560034","Blinkit","Fixture Co Sunscreen SPF 50 50g","Y","Y","","","","Test fixture","","","2026-10-01 11:00","2026-10-01 11:00|Blinkit|560034|Fixture Co Sunscreen SPF 50 50g|Test: Fixture Co (fictional)"],
   ["2026-10-01 11:02","App","Test: Fixture Co (fictional)","Bengaluru","Bengaluru","560034","Blinkit","Fixture Co Face Wash 100ml","Y","Y","","","","Test fixture","","","2026-10-01 11:00","2026-10-01 11:00|Blinkit|560034|Fixture Co Face Wash 100ml|Test: Fixture Co (fictional)"],
   ["2026-11-20 10:01","App","Test: Fixture Co (fictional)","Delhi NCR","Delhi","110017","Blinkit","Fixture Co Sunscreen SPF 50 50g","Y","Y","","","","Test fixture","","","2026-11-20 10:00","2026-11-20 10:00|Blinkit|110017|Fixture Co Sunscreen SPF 50 50g|Test: Fixture Co (fictional)"],
   ["2026-11-20 10:02","App","Test: Fixture Co (fictional)","Delhi NCR","Delhi","110017","Blinkit","Fixture Co Face Wash 100ml","Y","N","","","","Test fixture","","","2026-11-20 10:00","2026-11-20 10:00|Blinkit|110017|Fixture Co Face Wash 100ml|Test: Fixture Co (fictional)"],
   ["2026-12-01 10:01","App","Test: Fixture Co (fictional)","Delhi NCR","Delhi","110017","Blinkit","Fixture Co Sunscreen SPF 50 50g","Y","Y","","","","Test fixture","","","2026-12-01 10:00","2026-12-01 10:00|Blinkit|110017|Fixture Co Sunscreen SPF 50 50g|Test: Fixture Co (fictional)"],
   ["2026-12-01 10:02","App","Test: Fixture Co (fictional)","Delhi NCR","Delhi","110017","Blinkit","Fixture Co Face Wash 100ml","Y","N","","","","Test fixture","","","2026-12-01 10:00","2026-12-01 10:00|Blinkit|110017|Fixture Co Face Wash 100ml|Test: Fixture Co (fictional)"],
   ["2026-12-03 10:01","App","Test: Fixture Co (fictional)","Delhi NCR","Delhi","110017","Blinkit","Fixture Co Sunscreen SPF 50 50g","N","","","","","Test fixture","","","2026-12-03 10:00","2026-12-03 10:00|Blinkit|110017|Fixture Co Sunscreen SPF 50 50g|Test: Fixture Co (fictional)"],
   ["2026-12-03 10:02","App","Test: Fixture Co (fictional)","Delhi NCR","Delhi","110017","Blinkit","Fixture Co Face Wash 100ml","N","","","","","Test fixture","","","2026-12-03 10:00","2026-12-03 10:00|Blinkit|110017|Fixture Co Face Wash 100ml|Test: Fixture Co (fictional)"]]
  ```

- [ ] **Step 4: Search Log A–Q.** `update_values` range `'Search Log'!A3:Q11` (columns: Timestamp, Source, Prospect, Region, City, PIN, Platform, Search type, Keyword, best rank, organic, prospect sponsored, total sponsored, Brand at #1, Is #1 sponsored, Notes, tier):
  ```json
  [["2026-10-01 10:03","App","Test: Fixture Co (fictional)","Delhi NCR","Delhi","110017","Blinkit","Generic","sunscreen","",0,0,10,"Test Rival (fictional)","Y","Test fixture","Medium"],
   ["2026-10-01 10:04","App","Test: Fixture Co (fictional)","Delhi NCR","Delhi","110017","Blinkit","Own brand","fixture co","",0,0,5,"Test Rival (fictional)","Y","Test fixture",""],
   ["2026-10-01 11:03","App","Test: Fixture Co (fictional)","Bengaluru","Bengaluru","560034","Blinkit","Generic","sunscreen",1,2,1,3,"Fixture Co","N","Test fixture","Medium"],
   ["2026-10-01 11:04","App","Test: Fixture Co (fictional)","Bengaluru","Bengaluru","560034","Blinkit","Own brand","fixture co",1,4,0,0,"Fixture Co","N","Test fixture",""],
   ["2026-11-20 10:03","App","Test: Fixture Co (fictional)","Delhi NCR","Delhi","110017","Blinkit","Generic","sunscreen","",0,0,4,"Test Rival (fictional)","Y","Test fixture","Medium"],
   ["2026-11-20 10:04","App","Test: Fixture Co (fictional)","Delhi NCR","Delhi","110017","Blinkit","Own brand","fixture co",1,3,0,2,"Fixture Co","N","Test fixture",""],
   ["2026-12-01 10:03","App","Test: Fixture Co (fictional)","Delhi NCR","Delhi","110017","Blinkit","Generic","sunscreen",2,1,0,2,"Test Rival (fictional)","Y","Test fixture","Medium"],
   ["2026-12-01 10:04","App","Test: Fixture Co (fictional)","Delhi NCR","Delhi","110017","Blinkit","Own brand","fixture co",1,2,0,3,"Fixture Co","N","Test fixture",""],
   ["2026-12-03 10:03","App","Test: Fixture Co (fictional)","Delhi NCR","Delhi","110017","Blinkit","Generic","sunscreen","",0,0,10,"Test Rival (fictional)","Y","Test fixture","Medium"]]
  ```

- [ ] **Step 5: Search Log V–W.** `update_values` range `'Search Log'!V3:W11`:
  ```json
  [["2026-10-01 10:00","2026-10-01 10:00|Blinkit|110017|sunscreen|Test: Fixture Co (fictional)"],
   ["2026-10-01 10:00","2026-10-01 10:00|Blinkit|110017|fixture co|Test: Fixture Co (fictional)"],
   ["2026-10-01 11:00","2026-10-01 11:00|Blinkit|560034|sunscreen|Test: Fixture Co (fictional)"],
   ["2026-10-01 11:00","2026-10-01 11:00|Blinkit|560034|fixture co|Test: Fixture Co (fictional)"],
   ["2026-11-20 10:00","2026-11-20 10:00|Blinkit|110017|sunscreen|Test: Fixture Co (fictional)"],
   ["2026-11-20 10:00","2026-11-20 10:00|Blinkit|110017|fixture co|Test: Fixture Co (fictional)"],
   ["2026-12-01 10:00","2026-12-01 10:00|Blinkit|110017|sunscreen|Test: Fixture Co (fictional)"],
   ["2026-12-01 10:00","2026-12-01 10:00|Blinkit|110017|fixture co|Test: Fixture Co (fictional)"],
   ["2026-12-03 10:00","2026-12-03 10:00|Blinkit|110017|sunscreen|Test: Fixture Co (fictional)"]]
  ```

- [ ] **Step 6: Run the failing test.** `get_values` `Leaderboard!B6:AM6` with the Leaderboard region `B3` = `All`. Expected now (before Tasks 5–6): B6 `Test: Fixture Co (fictional)` and AK6 is NOT 22 (all 5 runs are pooled with no filtering). Record the actual AK6. This proves the fixture data is live and the filtering is not there yet.
  Also `get_values` `Runs!A2:A6` and `'Availability Log'!Q3:Q4`: the Run IDs read back as `2026-10-01 10:00` text, not a date serial. If they show a number, STOP: the TEXT format did not apply.

- [ ] **Step 7: Ledger.** `M2 Task 4: complete (fixture written; unfiltered AK6=<value>)`.

---

### Task 5: Helper columns (Runs H–J, logs S–T and X–Y)

**Files:** none in the repo. Sheet: Runs, Availability Log, Search Log.

**Interfaces:**
- Consumes: Runs A–G, `WINDOW`.
- Produces: Runs H `Run date (auto)`, I `Status (auto)`, J `Check (auto)`; Availability Log S `Run status (auto)`, T `In average (auto)`; Search Log X `Run status (auto)`, Y `In average (auto)`.

- [ ] **Step 1: Runs formulas.** `update_formulas` range `Runs!H1:J1`:
  ```json
  [["={\"Run date (auto)\";MAP(A2:A,LAMBDA(rid,IF(rid=\"\",\"\",IFERROR(DATEVALUE(LEFT(rid,10)),\"\"))))}",
    "={\"Status (auto)\";MAP(A2:A,D2:D,E2:E,F2:F,LAMBDA(rid,planned,done,failed,IF(rid=\"\",\"\",IF(SUMPRODUCT(--($A$2:$A=rid))>1,\"Duplicate\",IF(OR(NOT(REGEXMATCH(TO_TEXT(rid),\"^\\d{4}-\\d{2}-\\d{2} ([01]\\d|2[0-3]):[0-5]\\d$\")),IFERROR(TEXT(DATEVALUE(LEFT(TO_TEXT(rid),10)),\"yyyy-mm-dd\")<>LEFT(TO_TEXT(rid),10),TRUE)),\"Invalid\",IF(NOT(AND(ISNUMBER(planned),ISNUMBER(done),ISNUMBER(failed))),\"Invalid\",IF(OR(planned<=0,done<0,failed<0,done+failed>planned),\"Invalid\",IF(done+failed=planned,\"Complete\",\"Partial\"))))))))}",
    "={\"Check (auto)\";MAP(A2:A,G2:G,I2:I,LAMBDA(rid,app,own,IF(rid=\"\",\"\",IF(app=own,\"\",\"Mismatch\"))))}"]]
  ```
  (SUMPRODUCT equality is used on purpose: COUNTIF would read a criterion like `2026-11-20 10:00` as a date and miss the text cells. The counters are tested with ISNUMBER first, in a separate IF, so blank or text counters give "Invalid" instead of coercing to 0, and arithmetic never runs on text. A Run ID that is not text in `YYYY-MM-DD HH:MM` form or not a real date and time (the date must round-trip through DATEVALUE, so 2026-02-30 fails; TIMEVALUE accepts 25:99, so the hour and minute ranges are in the regex), including one stored as a date number, gives "Invalid" and a blank Run date, so it cannot clear a prospect's window anchor; added after the final review.)

- [ ] **Step 2: Availability Log formulas.** `update_formulas` range `'Availability Log'!S1:T1`:
  ```json
  [["={\"Run status (auto)\";MAP(Q2:Q,LAMBDA(rid,IF(rid=\"\",\"\",IFERROR(INDEX(FILTER(Runs!$I$2:$I,Runs!$A$2:$A=rid),1),\"No run row\"))))}",
    "={\"In average (auto)\";MAP(C2:C,D2:D,Q2:Q,S2:S,LAMBDA(pro,reg,rid,sta,IF(rid=\"\",\"\",IF(sta<>\"Complete\",\"N\",IF(DATEVALUE(LEFT(rid,10))>=IFERROR(MAX(FILTER(Runs!$H$2:$H,Runs!$I$2:$I=\"Complete\",Runs!$C$2:$C=reg,ISNUMBER(SEARCH(\"; \"&pro&\"; \",\"; \"&Runs!$B$2:$B&\"; \")))),0)-WINDOW,\"Y\",\"N\")))))}"]]
  ```

- [ ] **Step 3: Search Log formulas.** `update_formulas` range `'Search Log'!X1:Y1`:
  ```json
  [["={\"Run status (auto)\";MAP(V2:V,LAMBDA(rid,IF(rid=\"\",\"\",IFERROR(INDEX(FILTER(Runs!$I$2:$I,Runs!$A$2:$A=rid),1),\"No run row\"))))}",
    "={\"In average (auto)\";MAP(C2:C,D2:D,V2:V,X2:X,LAMBDA(pro,reg,rid,sta,IF(rid=\"\",\"\",IF(sta<>\"Complete\",\"N\",IF(DATEVALUE(LEFT(rid,10))>=IFERROR(MAX(FILTER(Runs!$H$2:$H,Runs!$I$2:$I=\"Complete\",Runs!$C$2:$C=reg,ISNUMBER(SEARCH(\"; \"&pro&\"; \",\"; \"&Runs!$B$2:$B&\"; \")))),0)-WINDOW,\"Y\",\"N\")))))}"]]
  ```

- [ ] **Step 4: Verify Runs.** `get_values` `Runs!A1:J6`. Expected H2:H6 dates 2026-10-01, 2026-10-01, 2026-11-20, 2026-12-01, 2026-12-03; I2:I6 `Complete, Complete, Complete, Complete, Partial`; J2:J6 all blank.

- [ ] **Step 5: Verify the logs.** `get_values` `'Availability Log'!S1:T12` and `'Search Log'!X1:Y11`. Expected:

  | Availability rows | Search rows | Run | Run status | In average |
  |---|---|---|---|---|
  | 2 | 2 | (GlowLab example, no Run ID) | blank | blank |
  | 3–4 | 3–4 | 2026-10-01 10:00 Delhi NCR | Complete | N |
  | 5–6 | 5–6 | 2026-10-01 11:00 Bengaluru | Complete | Y |
  | 7–8 | 7–8 | 2026-11-20 10:00 | Complete | Y |
  | 9–10 | 9–10 | 2026-12-01 10:00 | Complete | Y |
  | 11–12 | 11 | 2026-12-03 10:00 | Partial | N |

  If a cell shows `#NAME?`, the named range or a LAMBDA name is wrong; if `#REF!`, a write landed under an array formula. Fix the formula, never the expected value.

- [ ] **Step 6: Ledger.** `M2 Task 5: complete (helpers match expected table)`.

---

### Task 6: Leaderboard

**Files:** none in the repo (uses `scripts/sheet/check_criteria.py`). Sheet: Leaderboard.

**Interfaces:**
- Consumes: Availability Log T, Search Log Y, Runs H–I, `WINDOW`, Prospects S.
- Produces: every Leaderboard log formula filtered by `In average = "Y"`; AN `Last complete audit`; AO `Freshness`; fixture hidden.

- [ ] **Step 1: Prove the replacement syntax on one cell.** `update_spreadsheet`:
  ```json
  [{"findReplace":{"find":"('Availability Log'!\\$G:\\$G,(\"[^\"]*\"|\\$?[A-Z]+\\$?[0-9]+))","replacement":"$1,'Availability Log'!$$T:$$T,\"Y\"","range":{"sheetId":1543502750,"startRowIndex":5,"endRowIndex":6,"startColumnIndex":7,"endColumnIndex":8},"searchByRegex":true,"includeFormulas":true,"matchCase":true}}]
  ```
  Read the H6 formula back (get_spreadsheet, fields userEnteredValue). Expected: both COUNTIFS now read `…'Availability Log'!$G:$G,"*",'Availability Log'!$T:$T,"Y",'Availability Log'!$I:$I,…`. If H6 instead contains a literal `$1`, restore H6 from row 7's formula with the row number changed (`update_formulas`) and use the fallback in Step 2b. Sheets findReplace reads `$` followed by a letter as a group reference and returns "Internal error encountered" for `$T:$T` (also for `\$T`); write every literal `$` in a replacement as `$$` (verified: `$1,'Availability Log'!$$T:$$T,"Y"`). Group references `$1`/`$3` stay single.

- [ ] **Step 2a: Replace across the tab.** `update_spreadsheet` with two requests, scope `"sheetId":1543502750`. The `find`/`replacement` strings below are the raw regex text; JSON-escape them (`\` → `\\`, `"` → `\"`) as in Step 1. Any Platform pair not followed by another range of the same log is left untouched by this guard, and the Step 3 checker will list it:
  - Availability: the same `find` as Step 1 but with a negative guard so H6 is not done twice: `find` = `('Availability Log'!\$G:\$G,("[^"]*"|\$?[A-Z]+\$?[0-9]+))(,'Availability Log'!\$[A-P])` and `replacement` = `$1,'Availability Log'!$$T:$$T,"Y"$3`. (Every Platform pair on this tab is followed by another `'Availability Log'!` range in columns A–P, or, in H6 after Step 1, by `$T:$T`; the trailing group's `[A-P]` skips the already-done ones. Sheets regex has no lookahead.)
  - Search: `find` = `('Search Log'!\$G:\$G,("[^"]*"|\$?[A-Z]+\$?[0-9]+))(,'Search Log'!\$[A-U])`, `replacement` = `$1,'Search Log'!$$Y:$$Y,"Y"$3`.
  All with `searchByRegex:true, includeFormulas:true, matchCase:true`.

- [ ] **Step 2b (fallback only if Step 1 showed a literal `$1`):** fetch `Leaderboard!A6:AM6` formulas, apply in Python `re.sub(r"('Availability Log'!\$G:\$G,(?:\"[^\"]*\"|\$?[A-Z]+\$?[0-9]+))", r"\1,'Availability Log'!$T:$T,\"Y\"", f)` and the Search equivalent with `'Search Log'!$Y:$Y`, write row 6 back with `update_formulas`, then copy row 6 to rows 7–55 with `{"copyPaste":{"source":{"sheetId":1543502750,"startRowIndex":5,"endRowIndex":6,"startColumnIndex":0,"endColumnIndex":39},"destination":{"sheetId":1543502750,"startRowIndex":6,"endRowIndex":55,"startColumnIndex":0,"endColumnIndex":39},"pasteType":"PASTE_FORMULA"}}` (rows 7–55 were verified to follow row 6 exactly).

- [ ] **Step 3: Run the checker.** Fetch formulas for `Leaderboard!A6:AM55` into the saved-file path, then:
  `python3 scripts/sheet/check_criteria.py <path> Leaderboard leaderboard`
  Expected: `Leaderboard: 950 cells with log aggregates, 0 wrong`, exit 0. (Before the replacement it reports 1700 wrong calls: that is the failing state.)

- [ ] **Step 4: Hide the fixture and add AN/AO.** `update_formulas` range `Leaderboard!B6:E6`:
  ```json
  [["=IF(OR(Prospects!$A6=\"\",Prospects!$S6=\"Test fixture\"),\"\",Prospects!$A6)","=IF($B6=\"\",\"\",Prospects!$B6)","=IF($B6=\"\",\"\",Prospects!$Q6)","=IF($B6=\"\",\"\",Prospects!$R6)"]]
  ```
  `update_values` `Leaderboard!AN5:AO5` → `[["Last complete audit","Freshness"]]`.
  `update_formulas` range `Leaderboard!AN6:AO6`:
  ```json
  [["=IF($B6=\"\",\"\",LET(last,IFERROR(MAX(FILTER(Runs!$H$2:$H,Runs!$I$2:$I=\"Complete\",ISNUMBER(SEARCH(\"; \"&$B6&\"; \",\"; \"&Runs!$B$2:$B&\"; \")),(($D$3=\"*\")+(Runs!$C$2:$C=$D$3))>0)),0),IF(last=0,\"\",last)))","=IF(OR($B6=\"\",$AN6=\"\"),\"\",IF($AN6<TODAY()-WINDOW,\"Stale: last audit \"&TEXT($AN6,\"yyyy-mm-dd\"),\"\"))"]]
  ```
  Then `update_spreadsheet`: copy B6:E6 and AN6:AO6 down to rows 7–55 (`copyPaste`, `PASTE_FORMULA`, source rows 5–6 index, destination rows 6–55 index, columns 1–5 and 39–41), and `repeatCell` number format `DATE` pattern `yyyy-mm-dd` on AN6:AN55.

- [ ] **Step 5: Verify.**
  - `get_values` `Leaderboard!A6:AO8`: all blank (fixture hidden, no other prospects).
  - Set `Prospects!S6` to `""` (update_values). Then for each region set `Leaderboard!B3` and read `Leaderboard!B6:AO6`:
    - `Delhi NCR`: AK6 `31`, AL6 `Pitch on biggest gap`, AM6 `Search visibility`, AN6 `2026-12-01`, AO6 blank (until 2026-12-31).
    - `Bengaluru`: AK6 `4`, AL6 `Healthy shelf`, AM6 `Paid slots`, AN6 `2026-10-01`, AO6 `Stale: last audit 2026-10-01`.
    - `All`: AK6 `22`, AL6 `Healthy shelf`, AM6 `Search visibility`, AN6 `2026-12-01`, AO6 blank.
  - Restore: `Prospects!S6` = `Test fixture`, `Leaderboard!B3` = `All`; `Leaderboard!B6` blank again.

- [ ] **Step 6: Ledger.** `M2 Task 6: complete (checker 0 wrong; 31/4/22 with fixture shown; hidden again)`.

---

### Task 7: Scorecard run picker

**Files:** none in the repo (uses `scripts/sheet/check_criteria.py`). Sheet: Scorecard.

**Interfaces:**
- Consumes: Availability Log Q and T, Search Log V and Y, Runs, `WINDOW`.
- Produces: named ranges `RUNSEL` (Scorecard!AI2), `AVGSEL` (Scorecard!AI3); row 5 picker; all Scorecard log formulas switchable.

- [ ] **Step 1: Helper cells.** `update_values` `Scorecard!A5` → `[["Run"]]`, `Scorecard!C5` → `[["Run status"]]`, `Scorecard!AI1` → `[["Run criteria (helper)"]]`.
  `update_formulas`:
  - `Scorecard!AJ1` → `[["=\"Last \"&WINDOW&\" days (average)\""]]`
  - `Scorecard!AJ2` → `[["=IFERROR(SORT(FILTER(Runs!$A$2:$A,Runs!$A$2:$A<>\"\",ISNUMBER(SEARCH(\"; \"&$B$3&\"; \",\"; \"&Runs!$B$2:$B&\"; \")),(($B$4=\"\")+($B$4=\"All\")+(Runs!$C$2:$C=$B$4))>0),1,FALSE),\"\")"]]`
  - `Scorecard!D5` → `[["=IF(OR($B$5=\"\",LEFT($B$5,5)=\"Last \"),\"Average\",IFERROR(INDEX(FILTER(Runs!$I$2:$I,Runs!$A$2:$A=$B$5),1),\"Unknown run\"))"]]`
  - `Scorecard!E5` → `[["=IF($B$3=\"\",\"\",LET(last,IFERROR(MAX(FILTER(Runs!$H$2:$H,Runs!$I$2:$I=\"Complete\",ISNUMBER(SEARCH(\"; \"&$B$3&\"; \",\"; \"&Runs!$B$2:$B&\"; \")),(($B$4=\"\")+($B$4=\"All\")+(Runs!$C$2:$C=$B$4))>0)),0),IF(AND(last>0,last<TODAY()-WINDOW),\"Stale: last audit \"&TEXT(last,\"yyyy-mm-dd\"),\"\")))"]]`
  - `Scorecard!AI2` → `[["=IF($D$5=\"Average\",\"*\",$B$5&\"*\")"]]` (the trailing `*` makes COUNTIFS match the Run ID as text, not as a date)
  - `Scorecard!AI3` → `[["=IF($D$5=\"Average\",\"Y\",\"*\")"]]`
  `update_values` `Scorecard!B3` → `[["Test: Fixture Co (fictional)"]]`, `Scorecard!B4` → `[["All"]]`, `Scorecard!B5` → `[["Last 30 days (average)"]]`.
  `update_spreadsheet`:
  ```json
  [{"addNamedRange":{"namedRange":{"name":"RUNSEL","range":{"sheetId":2040237286,"startRowIndex":1,"endRowIndex":2,"startColumnIndex":34,"endColumnIndex":35}}}},
   {"addNamedRange":{"namedRange":{"name":"AVGSEL","range":{"sheetId":2040237286,"startRowIndex":2,"endRowIndex":3,"startColumnIndex":34,"endColumnIndex":35}}}},
   {"setDataValidation":{"range":{"sheetId":2040237286,"startRowIndex":4,"endRowIndex":5,"startColumnIndex":1,"endColumnIndex":2},"rule":{"condition":{"type":"ONE_OF_RANGE","values":[{"userEnteredValue":"=Scorecard!$AJ$1:$AJ$200"}]},"strict":true,"showCustomUi":true}}},
   {"updateDimensionProperties":{"range":{"sheetId":2040237286,"dimension":"COLUMNS","startIndex":34,"endIndex":36},"properties":{"hiddenByUser":true},"fields":"hiddenByUser"}}]
  ```

- [ ] **Step 2: Replace across the tab.** `update_spreadsheet`, scope `"sheetId":2040237286`, `searchByRegex:true, includeFormulas:true, matchCase:true`:
  - `find` `('Availability Log'!\$G:\$G,("[^"]*"|\$?[A-Z]+\$?[0-9]+))(,'Availability Log'!\$[A-P])`, `replacement` `$1,'Availability Log'!$$Q:$$Q,RUNSEL,'Availability Log'!$$T:$$T,AVGSEL$3`
  - `find` `('Search Log'!\$G:\$G,("[^"]*"|\$?[A-Z]+\$?[0-9]+))(,'Search Log'!\$[A-U])`, `replacement` `$1,'Search Log'!$$V:$$V,RUNSEL,'Search Log'!$$Y:$$Y,AVGSEL$3`
  (If Task 6 needed the fallback, use the same Python `re.sub` per cell here, with these suffixes, over rows 39, 43–45 and 49–62.)

- [ ] **Step 3: Run the checker.** Fetch formulas for `Scorecard!A1:AJ80`, then `python3 scripts/sheet/check_criteria.py <path> Scorecard scorecard`. Expected: `Scorecard: 342 cells with log aggregates, 0 wrong`, exit 0. (Before: 612 wrong calls.)

- [ ] **Step 4: Verify every expected row.** For each case set `B4` and `B5` with `update_values`, then `get_values` `Scorecard!A39:AG39` and `Scorecard!D5:E5`. Column map: B shelf checks, C distribution, D in stock when listed, K search presence, L share of search, M paid share, Q own brand holds #1, AE opportunity, AF verdict, AG biggest gap. Percentages may read as 1, 0.5 etc.; compare as numbers rounded to whole percent.

  | B4 | B5 | B | C | D | K | L | M | Q | AE | AF | AG | D5 | E5 |
  |---|---|---|---|---|---|---|---|---|---|---|---|---|---|
  | Delhi NCR | 2026-11-20 10:00 | 2 | 100% | 50% | 0% | 0% | 40% | 100% | 48 | Pitch on biggest gap | Search visibility | Complete | blank |
  | Delhi NCR | 2026-12-01 10:00 | 2 | 100% | 50% | 100% | 10% | 20% | 100% | 14 | Healthy shelf | Replenishment | Complete | blank |
  | Delhi NCR | 2026-12-03 10:00 | 2 | 0% | blank | 0% | 0% | 100% | blank | 100 | Strong pitch | Search visibility | Partial | blank |
  | Delhi NCR | Last 30 days (average) | 4 | 100% | 50% | 50% | 5% | 30% | 100% | 31 | Pitch on biggest gap | Search visibility | Average | blank |
  | Bengaluru | Last 30 days (average) | 2 | 100% | 100% | 100% | 30% | 30% | 100% | 4 | Healthy shelf | Paid slots | Average | Stale: last audit 2026-10-01 |
  | All | Last 30 days (average) | 6 | 100% | 67% | 67% | 13% | 30% | 100% | 22 | Healthy shelf | Search visibility | Average | blank |

  Also check the dropdown list: with B4 `Delhi NCR`, `get_values` `Scorecard!AJ1:AJ6` → `Last 30 days (average)`, `2026-12-03 10:00`, `2026-12-01 10:00`, `2026-11-20 10:00`, `2026-10-01 10:00`, blank.
  And the by-platform row in average mode, B4 `Delhi NCR`: `Scorecard!B43` (Blinkit shelf checks) `4`, `B44` (Zepto) `0`.

- [ ] **Step 5: Leave the Scorecard on the default.** B3 `Test: Fixture Co (fictional)`, B4 `All`, B5 `Last 30 days (average)`.

- [ ] **Step 6: Ledger.** `M2 Task 7: complete (checker 0 wrong; all 6 expected rows match)`.

---

### Task 8: Runs guards (pass check step 5)

**Files:** none in the repo. Sheet: Runs, Scorecard (read).

- [ ] **Step 1: Duplicate.** `update_values` `Runs!A7:G7` → `[["2026-11-20 10:00","Test: Fixture Co (fictional)","Delhi NCR",4,4,0,"Complete"]]`. Set `Scorecard!B4` `Delhi NCR`, `B5` `Last 30 days (average)`. Expected: `Runs!I4` and `Runs!I7` both `Duplicate`, `J4`/`J7` `Mismatch`; `Scorecard!AE39` `14`.

- [ ] **Step 2: Undo.** `batch_clear_values` `["Runs!A7:G7"]`. Expected: `Runs!I4` `Complete`; `Scorecard!AE39` `31`.

- [ ] **Step 3: Mismatch.** `update_values` `Runs!E5` → `[[3]]`. Expected: `Runs!I5` `Partial`, `J5` `Mismatch`; `Scorecard!AE39` `48`; with B5 `2026-12-01 10:00`, `D5` `Partial`.

- [ ] **Step 4: Undo.** `update_values` `Runs!E5` → `[[4]]`; `Scorecard!B4` `All`, `B5` `Last 30 days (average)`. Expected: `Runs!I5` `Complete`, `J5` blank, `Scorecard!AE39` `22`.

- [ ] **Step 5: Invalid counters.** `update_values` `Runs!A7:G7` → `[["2026-12-04 10:00","Test: Fixture Co (fictional)","Delhi NCR","","","","Complete"]]`. Set `Scorecard!B4` `Delhi NCR`. Expected: `Runs!I7` `Invalid`, `J7` `Mismatch`; `Scorecard!AE39` still `31`; `Scorecard!E5` blank. Then `update_values` `Runs!D7:F7` → `[["four",4,0]]`: `I7` still `Invalid`. Then `[[0,0,0]]`: `Invalid`. Then `[[4,5,0]]`: `Invalid`.

- [ ] **Step 6: Undo.** `batch_clear_values` `["Runs!A7:G7"]`; `Scorecard!B4` `All`. Expected: `Runs!I7` blank, `Scorecard!AE39` `22`.

- [ ] **Step 7: Ledger.** `M2 Task 8: complete (duplicate 14, mismatch 48, invalid kept out 31, restored 22)`.

---

### Task 9: Data Dictionary

**Files:** none in the repo. Sheet: Data Dictionary.

- [ ] **Step 1: Confirm the last row.** `get_values` `'Data Dictionary'!A160:G170`. Expected: last filled row 162 (Scorecard rows). If different, append after the actual last row.

- [ ] **Step 2: Append.** `update_values` range `'Data Dictionary'!A164:G191`:
  ```json
  [["Runs and averaging (milestone 2)","","","","","",""],
   ["Start Here","B61 (WINDOW)","Averaging window (days)","Setting","Whole number, default 30","Scores pool the checks of every Complete run in the WINDOW days ending at each prospect and region's latest Complete run.","Agency judgment"],
   ["Start Here","B62 (DAILY_CAP)","Daily cap per platform account (checks)","Setting","Whole number, default 100","Read by the app; the sheet does not enforce it.","Account-safety limit for the audit accounts"],
   ["Availability Log","Q","Run ID","App","Text YYYY-MM-DD HH:MM","Start date and time of the run that wrote the row; shared by every prospect in a run, kept across resumes.","Tablet app"],
   ["Availability Log","R","Check key","App","Text","Run ID|platform|PIN|SKU|prospect. The bridge skips a row whose key is already in the log.","Tablet app"],
   ["Availability Log","S","Run status (auto)","Formula","Complete / Partial / Duplicate / Invalid / No run row","The run's status from Runs › Status (auto).","Calculated from Runs A, I"],
   ["Availability Log","T","In average (auto)","Formula","Y / N","Y when the run is Complete and started within WINDOW days of the latest Complete run for this prospect and region.","Calculated from this tab C, D, Q, S; Runs B, C, H, I; WINDOW"],
   ["Search Log","V","Run ID","App","Text YYYY-MM-DD HH:MM","As Availability Log Q.","Tablet app"],
   ["Search Log","W","Check key","App","Text","Run ID|platform|PIN|keyword|prospect.","Tablet app"],
   ["Search Log","X","Run status (auto)","Formula","As Availability Log S","As Availability Log S.","Calculated from Runs A, I"],
   ["Search Log","Y","In average (auto)","Formula","Y / N","As Availability Log T.","Calculated from this tab C, D, V, X; Runs; WINDOW"],
   ["Runs","A","Run ID","App","Text YYYY-MM-DD HH:MM","One row per finished run. The bridge skips a row whose Run ID is already here.","Tablet app"],
   ["Runs","B","Prospects","App","Names separated by '; '","Every prospect the run covered, spelled as on Prospects.","Tablet app"],
   ["Runs","C","Region","App","Region name","The run's region, spelled as on Regions & PINs.","Tablet app"],
   ["Runs","D–F","Planned checks, Done, Failed","App","Whole numbers","Checks the run planned, finished and gave up on.","Tablet app"],
   ["Runs","G","Status","App","Complete / Partial","The app's own view; compared with I.","Tablet app"],
   ["Runs","H","Run date (auto)","Formula","Date","Date part of the Run ID.","Calculated from Runs A"],
   ["Runs","I","Status (auto)","Formula","Complete / Partial / Duplicate / Invalid","Duplicate when the Run ID appears more than once; Invalid when Planned, Done or Failed is blank or not a number, Planned is 0 or less, a count is negative, or Done + Failed is more than Planned; else Complete when Done + Failed = Planned; else Partial. Only Complete counts.","Calculated from Runs A, D, E, F"],
   ["Runs","J","Check (auto)","Formula","Mismatch or blank","Mismatch when G differs from I.","Calculated from Runs G, I"],
   ["Competitor Availability Log","A–P","As Availability Log A–P","App","As Availability Log","One row per competitor SKU check; Hero SKU holds the competitor SKU. Not scored yet.","Tablet app"],
   ["Competitor Availability Log","Q","Competitor brand","App","Text","Competitor brand as on Prospects T–V.","Tablet app"],
   ["Competitor Availability Log","R–S","Run ID, Check key","App","As Availability Log Q–R","As Availability Log Q–R.","Tablet app"],
   ["Prospects","AC–AG","Competitor SKU 1–5","You or step 1 script","Text, exact app name","Competitor SKU paired with Hero SKU 1–5.","Step 1 script, confirmed by you"],
   ["Prospects","AH–AL","Hero SKU 1–5 Blinkit link","Step 1 script","URL blinkit.com/prn/<name>/prid/<id>","Opened in the Blinkit app when a search hides the product.","Step 1 script via Chrome"],
   ["Prospects","AM–AQ","Competitor SKU 1–5 Blinkit link","Step 1 script","URL","As AH–AL, for competitor SKUs.","Step 1 script via Chrome"],
   ["Leaderboard","AN","Last complete audit","Formula","Date","Latest Complete run for the prospect in the selected region.","Calculated from Runs"],
   ["Leaderboard","AO","Freshness","Formula","Text or blank","'Stale: last audit <date>' when the last Complete run is older than WINDOW days.","Calculated from Leaderboard AN, WINDOW"],
   ["Scorecard","B5, D5, E5","Run, Run status, stale flag","You / Formula","Dropdown; text","Pick 'Last 30 days (average)' or one Run ID; D5 shows Average, Complete or Partial; E5 the stale flag. Hidden AI2:AI3 (RUNSEL, AVGSEL) switch every Scorecard formula.","Runs; Scorecard B3, B4"]]
  ```

- [ ] **Step 3: Verify.** `get_values` `'Data Dictionary'!A164:C191`: 28 rows as written, no overwritten earlier rows (`A162` still `Scorecard`).

- [ ] **Step 4: Ledger.** `M2 Task 9: complete (28 dictionary rows)`.

---

### Task 10: PRD suggestions

**Files:** none in the repo. Claude Docs doc `5xhmAEymLCBQkBwyUBG7BY` (body node `0df864de-41ca`).

- [ ] **Step 1: Load the docs guide.** `mcp__claude_ai_Claude_Docs__guide` with `items: ["topic.index","topic.suggestions"]`; follow it for laying suggestions.

- [ ] **Step 2: Find the blocks.** Read the section "Scoring and Google Sheet output" and the milestone 2 lines (search for "Claude makes the sheet changes" and "Pass: sample rows for two runs"). Note each block id.

- [ ] **Step 3: Lay these suggestions** (`"suggest": true`), each replacing exactly the quoted sentence:
  1. "Scores are computed per run, then averaged over the runs in the last 30 days for each prospect and region, each run weighted equally." → "Scores are computed per run; the 30-day figure pools the checks of every Complete run in the window for each prospect and region, so a run weighs by its number of checks."
  2. "Only runs marked Complete on the Runs tab count toward the average." → "Only runs the sheet itself marks Complete count toward the average: the Runs tab works out the status from Planned, Done and Failed (Complete when Done + Failed = Planned), marks a Run ID that appears twice as Duplicate and keeps it out, and flags a mismatch with the Status the app wrote. Log rows without a Run ID and a Runs row, manual rows included, never count."
  3. "A prospect with no run in the last 30 days keeps its last average and is marked "Stale: last audit <date>"." → "The window is the 30 days ending at the prospect and region's latest Complete run, so a prospect with no run in the last 30 days keeps its last average and is marked "Stale: last audit <date>"."
  4. In the Check key rule, "joined into one string." → "joined into one string with "|" between the parts." and append to that paragraph: " The bridge also skips a Runs row whose Run ID is already on the Runs tab."
  5. "Start Here gets the averaging window (30 days) and the daily cap (100 checks per platform account)." → "Start Here gets the averaging window (30 days) and the daily cap (100 checks per platform account); the app reads the cap and enforces it, the sheet only stores it."
  6. After "Existing formulas stay as they are;" sentence's paragraph, append: " Prospects carries a permanent test prospect, "Test: Fixture Co (fictional)", with Status "Test fixture": it is hidden from the Leaderboard, and its known runs let any later formula change be re-checked on the Scorecard."
  7. Milestone 2 line: after "the cap and window settings on Start Here" insert ", and the cleanup of the demo prospects and their log rows". Pass line: append " The test prospect stays in the sheet as a permanent fixture."

- [ ] **Step 4: Verify.** Read the doc's suggestions list: 7 (or 8, if item 4 needed two) pending suggestions by Claude, none applied.

- [ ] **Step 5: Ledger.** `M2 Task 10: complete (N PRD suggestions pending the user's review)`.

---

### Task 11: Final pass check and report

**Files:** `.superpowers/sdd/progress.md` (ledger).

- [ ] **Step 1: Re-run both checkers** (fresh formula fetches): Leaderboard and Scorecard, both `0 wrong`.

- [ ] **Step 2: Spot-check untouched parts.**
  - `get_values` `Prospects!N5:R6`: row 5 (GlowLab) still computes; row 6 F shows `+25%`.
  - `get_values` `'Search Log'!R3:U4`: weights `2`, `2` and weighted values computed for the fixture rows (R3 `2`, U3 `20`).
  - Leaderboard `B6:AO55` blank (only the hidden fixture exists).
  - `get_spreadsheet` sheet list: 12 tabs, Instamart columns untouched (`Prospects!K4` `On Instamart? (Y/N)`, `'Regions & PINs'!J3` `Instamart serves? (Y/N)`).

- [ ] **Step 3: Header names for the bridge.** `get_values` row 1 of Availability Log (A1:T1), Search Log (A1:Y1), Runs (A1:J1), Competitor Availability Log (A1:S1) and `Prospects!A4:AQ4`. Save them (no data rows) to the ledger line for milestone 3's header check.

- [ ] **Step 4: Swap titles (promotion).** Only after Steps 1–3 pass.
  1. `get_file_metadata` on `ORIG_ID`; if `capabilities.canEdit` is true, `update_file` its title to `QC Shelf Audit - Multi-Region (pre-milestone-2, 2026-12-05)`. If it is false or Drive refuses: STOP and ask the user to rename the original in Drive to that exact title; continue only after they confirm.
  2. `update_file` on `SHEET_ID`: title `QC Shelf Audit - Multi-Region`.
  3. `search_files` `title contains 'QC Shelf Audit - Multi-Region'`: exactly one file with the exact main title (`SHEET_ID`) and one with the pre-milestone-2 title (`ORIG_ID`).
  The original is the rollback: swapping the two titles back restores the old sheet.

- [ ] **Step 5: Ledger and report.** `M2 Task 11: complete (pass check 1–5 green; titles swapped)`. Report to the user: what changed, that the live sheet now has a new file ID (their old bookmark opens the pre-milestone-2 original), the PRD suggestions waiting for review, and that milestone 3 (pilot) can start.
