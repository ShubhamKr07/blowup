# Milestone 2: sheet runs, 30-day scoring and cleanup — design

Date: 2026-12-05. Target: the Google Sheet "QC Shelf Audit - Multi-Region" (owner's Drive; ID kept out of this public repo).
All changes are made through the Google Sheets connector. The repo holds only this spec and the plan.

## Decisions (from brainstorm)

- Cleanup: delete the 6 demo prospects and all their log rows; keep the GlowLab examples (Prospects row 5, row 2 of each log, the two GlowLab rows on Keywords).
- Instamart: keep every Instamart column and row as is (blank in v1, ready for v2).
- Scoring approach B: pool the checks of Complete runs inside the window, via helper columns on each log, instead of a per-run score tab. Runs weigh by check count, not equally; this differs only when checks fail. Needs a PRD wording edit (section 6).
- Test rows: a permanent fixture prospect, Status "Test fixture", hidden from the Leaderboard, pickable on the Scorecard.

## 1. Backup and cleanup

1. All work happens on a Drive copy, "QC Shelf Audit - Multi-Region (milestone 2 work)"; the original is never written. After the pass check, the titles swap: the copy becomes "QC Shelf Audit - Multi-Region" and the original becomes "QC Shelf Audit - Multi-Region (pre-milestone-2, 2026-12-05)", which is the rollback.
2. Prospects rows 6–11: clear the typed columns (A–E, G–M, S–AB). Keep the formula columns F and N–R. Clear, never delete rows: Leaderboard row N reads Prospects row N, so deleting rows would give #REF!.
3. Pre-clear inventory: read every Availability Log and Search Log row from 3 down; record the row count per prospect. If any row's Prospect is not one of the 6 demo prospects (Dewdrop Botanics, Kesar & Clay, FuelRoot Nutrition, Munchwise, Tinytoes Organics, Pawsome Pantry), stop and ask before clearing anything.
4. Availability Log: clear A3:P (all rows from 3 down). Search Log: clear A3:Q. Header array formulas (Search Log R1:U1) stay. Afterwards confirm both logs hold only row 2 below the header.
5. Availability Log row 2 prices: K2 "Rs 499" → 499, L2 "Rs 699" → 699, M2 "Rs 449" → 449.
6. Keywords, Categories, Regions & PINs, Start Here settings: unchanged except as listed in section 2.

## 2. New structure

All new columns go after the last existing column, so no current formula reference shifts.

| Tab | Column | Header | Filled by |
|---|---|---|---|
| Availability Log | Q | Run ID | App |
| Availability Log | R | Check key | App |
| Availability Log | S | Run status (auto) | Formula (header array) |
| Availability Log | T | In average (auto) | Formula (header array) |
| Search Log | V | Run ID | App |
| Search Log | W | Check key | App |
| Search Log | X | Run status (auto) | Formula (header array) |
| Search Log | Y | In average (auto) | Formula (header array) |
| Prospects | AC–AG | Competitor SKU 1–5 (paired with Hero SKU 1–5) | You / step 1 |
| Prospects | AH–AL | Hero SKU 1–5 Blinkit link | Step 1 |
| Prospects | AM–AQ | Competitor SKU 1–5 Blinkit link | Step 1 |

New tabs:

- **Runs**: A Run ID, B Prospects (names joined by "; "), C Region, D Planned checks, E Done, F Failed, G Status (Complete / Partial, written by the app), H Run date (auto, header array: `DATEVALUE(LEFT(A,10))`), I Status (auto): "Duplicate" when the Run ID appears more than once on Runs; "Invalid" when the Run ID is not text in `YYYY-MM-DD HH:MM` form or not a real date and time (H is then blank when the date does not parse) or when Planned, Done or Failed is blank or not a number, Planned ≤ 0, a count is negative, or Done + Failed > Planned; else "Complete" when Done + Failed = Planned; else "Partial"; J Check (auto): "Mismatch" when G differs from I, else blank. One row appended per finished run. The bridge skips a Runs row whose Run ID is already on Runs (same idempotency as Check keys). Failed checks do not stop a run being Complete (PRD: failed checks are left out of its scores, not counted as gaps).
- **Competitor Availability Log**: A–P with the Availability Log's exact headers (Hero SKU holds the competitor SKU), Q Competitor brand, R Run ID, S Check key. Not scored yet.

Formats and rules:

- Every Run ID column (both logs, Competitor Availability Log, Runs A) is formatted as plain text, so "2026-12-02 14:30" stays a string.
- Check key = Run ID, platform, PIN, item (SKU or keyword), prospect, joined with "|". Example: `2026-11-20 10:00|Blinkit|110017|Fixture Co Sunscreen SPF 50 50g|Test: Fixture Co (fictional)`.
- Prospects grid grows to at least 43 columns.

Start Here:

- Two new settings below the last existing setting, each with a named range: "Averaging window (days)" = 30 (`WINDOW`), "Daily cap per platform account (checks)" = 100 (`DAILY_CAP`). The sheet only stores DAILY_CAP; the app reads it and enforces it (milestone 3). Its note and Data Dictionary row say "Read by the app; the sheet does not enforce it."
- A15 → "Availability Log, columns A-P"; A16 → "Search Log, columns A-Q". B15/B16 gain: "Then Run ID and Check key in the columns after the last existing one (Availability Log Q–R, Search Log V–W)."

Data Dictionary: one row per new column, tab and setting, in the existing format (Tab, Column, Field, Filled by, Format, Meaning, Source).

## 3. Scoring

### Helper columns (each log)

- **Run status (auto)**: header array; for each row with a Run ID, Runs I (the derived status, not the app-written G; lookup by Run ID); "No run row" when absent (a run still in progress, or a manual row without a Runs row). Blank when Run ID is blank.
- **In average (auto)**: header array (MAP/LAMBDA); "Y" when all hold, else "N" (blank when Run ID is blank):
  - Run status = "Complete" (so Partial, Duplicate and missing runs never count);
  - run date (`DATEVALUE(LEFT(Run ID,10))`) ≥ anchor − `WINDOW`, where anchor = latest Run date on Runs with derived Status (I) "Complete", Region = this row's Region, and this row's Prospect among Runs B (match on `"; "&B&"; "` containing `"; "&Prospect&"; "`).
  - ponytail: one Runs scan per log row; fine for pilot sizes, move anchor to a per-prospect/region table if the logs get slow.

Effects: the window ends at each prospect-and-region's latest Complete run, so a prospect with no recent run keeps its last average; Partial and unfinished runs never count; rows without a Run ID (the row 2 examples, manual rows without a Runs row) never count.

### Leaderboard

- Every COUNTIFS / SUMIFS / AVERAGEIFS over a log gets one more criteria pair right after its Platform pair (`…'!$G:$G,"*"`): `'Availability Log'!$T:$T,"Y"` or `'Search Log'!$Y:$Y,"Y"`.
- AN "Last complete audit": latest Runs date with Status Complete for this prospect, Region = D3 (or any region when D3 is "*").
- AO "Freshness": `"Stale: last audit "&TEXT(AN,"yyyy-mm-dd")` when AN < TODAY() − WINDOW; blank otherwise or when AN is blank.
- B6:B55: blank when Prospects Status (S) = "Test fixture"; C–E switch their blank test from `Prospects!$A6=""` to `$B6=""` so the whole row blanks.
- Prospects R (ability to pay) is unchanged: it still looks at every audited search.

### Scorecard

- Row 5: A5 "Run", B5 dropdown, C5 "Run status", D5 status of the picked run ("Average", "Complete" or "Partial"), E5 the Leaderboard-style stale text for the prospect and region.
- B5 list (helper range in a spare column): "Last 30 days (average)" then the Run IDs on Runs whose Prospects contain B3 and whose Region = B4 (any region when B4 is "All"), newest first. Default "Last 30 days (average)".
- Two criteria cells (spare column): run criterion = "*" in average mode, else B5; average criterion = "Y" in average mode, else "*".
- Every log COUNTIFS / SUMIFS / AVERAGEIFS on the Scorecard gets two pairs after its Platform pair: Run ID column = run criterion, In average column = average criterion.
- The label "Last 30 days (average)" follows `WINDOW` (e.g. `"Last "&WINDOW&" days (average)"`).

## 4. Fixture and pass check

Prospects row 6: Brand "Test: Fixture Co (fictional)", Category "Beauty & personal care", Regions "Delhi NCR; Bengaluru", revenue 10 / 8, G/L/M "N", Status "Test fixture", Competitor 1 "Test Rival (fictional)", Hero SKU 1 "Fixture Co Sunscreen SPF 50 50g", Hero SKU 2 "Fixture Co Face Wash 100ml", Notes "Test fixture for sheet formulas; do not delete".

All fixture rows: Source App, Platform Blinkit, prices blank. Delhi NCR rows: City Delhi, PIN 110017. Bengaluru rows: City Bengaluru, PIN 560034. Search rows: Generic keyword "sunscreen" (tier Medium, weight 2); Own brand keyword "fixture co" (tier blank, weight 2).

Runs tab:

| Run ID | Region | Planned | Done | Failed | Status |
|---|---|---|---|---|---|
| 2026-10-01 10:00 | Delhi NCR | 4 | 4 | 0 | Complete |
| 2026-10-01 11:00 | Bengaluru | 4 | 4 | 0 | Complete |
| 2026-11-20 10:00 | Delhi NCR | 4 | 4 | 0 | Complete |
| 2026-12-01 10:00 | Delhi NCR | 4 | 4 | 0 | Complete |
| 2026-12-03 10:00 | Delhi NCR | 4 | 3 | 0 | Partial |

Log rows (Avail: SKU1 Listed/In stock, SKU2 Listed/In stock; Generic and Own brand: best rank, organic, prospect sponsored, total sponsored, #1 sponsored):

| Run | Avail SKU1 | Avail SKU2 | Generic | Own brand |
|---|---|---|---|---|
| 10-01 10:00 Delhi | N / – | N / – | –, 0, 0, 10, Y | –, 0, 0, 5, Y |
| 10-01 11:00 Bengaluru | Y / Y | Y / Y | 1, 2, 1, 3, N | 1, 4, 0, 0, N |
| 11-20 Delhi | Y / Y | Y / N | –, 0, 0, 4, Y | 1, 3, 0, 2, N |
| 12-01 Delhi | Y / Y | Y / N | 2, 1, 0, 2, Y | 1, 2, 0, 3, N |
| 12-03 Delhi (Partial) | N / – | N / – | –, 0, 0, 10, Y | (not run) |

Expected Scorecard values (prospect = fixture; weights 15/20/30/20/15; TOPN 10). Fixture data is chosen so no score lands on x.5 before rounding:

| Scope | Shelf checks | Distribution | In stock when listed | Search presence | Share of search | Paid share | Own brand #1 | Opportunity | Verdict | Biggest gap |
|---|---|---|---|---|---|---|---|---|---|---|
| Delhi NCR, run 11-20 | 2 | 100% | 50% | 0% | 0% | 40% | 100% | 48 | Pitch on biggest gap | Search visibility |
| Delhi NCR, run 12-01 | 2 | 100% | 50% | 100% | 10% | 20% | 100% | 14 | Healthy shelf | Replenishment |
| Delhi NCR, run 12-03 (Partial) | 2 | 0% | blank | 0% | 0% | 100% | blank | 100 | Strong pitch | Search visibility |
| Delhi NCR, average | 4 | 100% | 50% | 50% | 5% | 30% | 100% | 31 | Pitch on biggest gap | Search visibility |
| Bengaluru, average | 2 | 100% | 100% | 100% | 30% | 30% | 100% | 4 | Healthy shelf | Paid slots |
| All, average | 6 | 100% | 67% | 67% | 13% | 30% | 100% | 22 | Healthy shelf | Search visibility |

The Delhi average excludes 10-01 (before 2026-12-01 − 30 = 2026-11-01) and 12-03 (Partial). Stale text on 2026-12-05: Bengaluru "Stale: last audit 2026-10-01"; Delhi NCR blank (turns stale after 2026-12-31); All blank.

Pass check:

1. Scorecard matches every row of the table above (Run dropdown and region switched by hand), and D5 shows "Partial" for 12-03.
2. Set the fixture's Status to blank: Leaderboard shows it with opportunity 31 (Delhi NCR), 4 and the Bengaluru stale text (Bengaluru), 22 (All). Restore Status "Test fixture": the row disappears.
3. Leaderboard shows no GlowLab row and no demo prospects; Search Log R–U still compute for the fixture rows.
4. The bridge's header check strings (section 2 headers) match the sheet exactly.
5. Runs guards: temporarily add a copy of the 2026-11-20 Runs row: both show "Duplicate" and the Delhi NCR average drops to the 1 Dec run alone (score 14). Temporarily set the 1 Dec row's Done to 3 while G says Complete: I shows "Partial", J shows "Mismatch", and the Delhi average becomes the 20 Nov run alone (48). A Runs row with blank or impossible counters shows "Invalid" and leaves the Delhi average at 31. Remove or undo each, and the values in the table above come back.

## 5. Codex adversarial review (2026-12-05)

Four findings, all addressed above: derived run status with a mismatch flag (Codex's "reject Complete when Failed > 0" not taken: it contradicts the PRD); Run ID duplicates flagged and kept out of the average, bridge skips repeat Runs rows (a UUID not taken: one tablet, one run at a time, start time to the minute); pre-clear inventory before the log clear; DAILY_CAP marked as app-enforced.

Second Codex review (of the plan): blank or invalid run counters now give "Invalid", never Complete; all work moves to a copy with a title swap as the rollback; the formula checker inspects every log aggregate call.

## 6. Out of scope

Competitor Availability Log scoring and a side-by-side on-shelf row (later), Instamart changes, the Expo architecture diagram, any app or bridge code.

## 7. PRD suggestions (Claude Docs, as suggestions)

- Replace "each run weighted equally" with: the checks of every Complete run in the window are pooled, so runs weigh by check count.
- Window: the 30 days ending at the prospect-and-region's latest Complete run; stale when that run is older than 30 days.
- Manual rows count only with a Run ID and a Runs row.
- Prospects carries a permanent "Test fixture" prospect, hidden from the Leaderboard.
- Check key separator is "|".
- The sheet works out run status from Planned, Done and Failed (Complete when Done + Failed = Planned) and flags duplicate Run IDs; the bridge skips a Runs row whose Run ID already exists.
- DAILY_CAP is read and enforced by the app; the sheet only stores it.
