# Milestone 3a: Sheet bridge (Apps Script web app)

Date: 2026-12-05. Status: design approved in chat (parts 1 and 2); pending Codex adversarial review and final approval.

Milestone 3 (Blinkit pilot) is split in two: **3a, this spec, the sheet bridge**, then 3b, the Android pilot app, which builds on a working bridge. The PRD's bridge section ("Technical approach and architecture", "Write rules", "Bridge contract (milestone 3)") is the source; this spec narrows it to what the pilot needs.

## 1. Decisions

| Topic | Decision |
|---|---|
| Operations | `setup` and `append` only. Filling blank "serves" cells (milestone 4) and step-1 fills (laptop) are added in the milestone that uses them. |
| Deploy | clasp from the repo, script bound to the live sheet. |
| Runs row | Written once, when a run is finished or ended by the user. The bridge skips a Run ID already on Runs; it never updates a Runs row. A resumed run (milestone 4) therefore writes its Runs row only when it is final. |
| Test target | The live sheet, using the test prospect only; test rows are deleted afterwards. |
| Write method | Sheets advanced service, `values.batchUpdate` with `valueInputOption: RAW`, one call per append. RAW keeps Run IDs, PINs and timestamps as text; one batch call is all-or-nothing. |
| Rejected | Plain `setValues` on text-formatted cells (milestone 2 showed Sheets can still turn a typed Run ID into a date number); a service-account key on the tablet (contradicts the PRD's no-Google-sign-in design). |

## 2. Contract

One endpoint: the web app URL. Every request is `POST` with a JSON body `{"secret": "...", "op": "...", ...}`. Every response is HTTP 200 (Apps Script cannot set status codes) with a JSON body `{"ok": true, ...}` or `{"ok": false, "error": "<code>", "details": ...}`.

Error codes: `unauthorized` (missing or wrong secret, or the secret property is unset or shorter than 32 characters), `bad_request` (malformed JSON, unknown op or tab, more than 200 rows), `headers_mismatch` (details list each tab and column that differs), `schema_broken` (a setting or formula column the scores rely on is missing; details say which), `invalid_rows` (details list row index and reasons), `incomplete_run` (a Runs row whose log rows are not all written yet), `conflict` (a Runs row whose Run ID exists with different values), `over_cap` (the append would take a platform past DAILY_CAP today), `target_not_empty` (the rows chosen for writing were filled by someone else meanwhile; retry), `busy` (lock not obtained in 30 s; retry), `internal` (unexpected exception; nothing written).

The secret is compared before anything is read. It lives in Script Properties as `BRIDGE_SECRET`, set by the owner; changing it revokes the old one at once. It is never logged or returned.

### 2.1 `setup`

Request: `{"secret", "op": "setup"}`. Response:

- `headers`: per tab, `ok` or the differences. Checked tabs: Availability Log, Search Log, Competitor Availability Log, Runs, Prospects (row 4), Keywords, Regions & PINs. Expected names live in `Lib.js` (section 3), copied from the sheet as it stands after milestone 2.
- `settings`: `window` (Start Here B61, named range WINDOW), `dailyCap` (B62, DAILY_CAP) and `topN` (B31, TOPN; added in milestone 3b).
- `prospects`: Prospects rows whose Status (column S) is exactly `Ready for audit`, as objects keyed by header name. The test prospect (Status `Test fixture`) is never returned.
- `keywords`, `regions`: all data rows of Keywords and Regions & PINs, keyed by header name.
- `today`: checks already logged today (Asia/Kolkata date of the Run ID) per platform, counting rows of the three logs. The app uses it to enforce DAILY_CAP; the bridge does not enforce the cap.

- Schema integrity: named ranges WINDOW, DAILY_CAP and TOPN exist, point to 'Start Here'!B61, B62 and B31, and hold positive numbers (TOPN a whole number); the header cells of the formula columns still hold formulas (Availability Log S1:T1, Search Log R1:U1 and X1:Y1, Runs H1:J1). Otherwise `error: schema_broken`.

If any header differs, `ok` is false with `error: headers_mismatch`; the app must refuse to start a run. `append` runs the same header and schema checks for its tab.

### 2.2 `append`

Request: `{"secret", "op": "append", "tab": "<tab>", "rows": [[...], ...]}`. Allowed tabs and the columns a row carries, in sheet order:

| Tab | Row width | Written to | Key (dedupe) |
|---|---|---|---|
| Availability Log | 18 (A–R) | A:R | Check key (R) |
| Competitor Availability Log | 19 (A–S) | A:S | Check key (S) |
| Search Log | 19 (A–Q then V–W) | A:Q and V:W on the same rows | Check key (W) |
| Runs | 7 (A–G) | A:G | Run ID (A) |

Formula columns (Availability S:T, Search R:U and X:Y, Runs H:J) are never written.

Steps, inside a script lock:

1. Refuse with `headers_mismatch` or `schema_broken` if the tab's header row or formula header cells are wrong.
2. Validate every row (section 2.3). If any row fails, write nothing and return `invalid_rows` with every failing row's index and reasons.
3. Drop rows whose key is already in the tab's key column, and repeats within the batch (first one kept). For Runs, a repeated Run ID whose existing row differs in B:G returns `conflict` instead of a silent skip.
4. Log tabs: refuse with `over_cap` if today's rows for a platform (all three logs, Run ID date in Asia/Kolkata) plus the new rows for it would exceed DAILY_CAP. The app plans runs within the cap (PRD F1), so a legitimate run never hits this; it contains a leaked secret.
5. Runs: refuse with `incomplete_run` unless the three logs together already hold at least Done rows carrying that Run ID. The app sends the Runs row last, after every check of the run is confirmed; this check makes the order binding, so a Runs row (which is what makes rows count) can never precede its log rows.
6. Target rows start after the last row with a value in any writable column of the tab (not only column A), and never above row 3 on the logs (row 2 is the example row) or row 2 on Runs (no example row). If the grid is too short, add rows first. Immediately before writing, re-read the target rows' writable cells; if any is non-empty, return `target_not_empty` and write nothing.
7. Write the remaining rows with one `values.batchUpdate`, RAW.
6. Return `{"ok": true, "written": [keys], "skipped": [keys]}`. The app marks a check synced only when its key appears in either list.

### 2.3 Row validation

All log tabs:

- Row width exactly as in the table above; every cell a string, number or empty string.
- Run ID matches `^\d{4}-\d{2}-\d{2} ([01]\d|2[0-3]):[0-5]\d$` and is a real date (the same rule as Runs I).
- Check key equals `Run ID|Platform|PIN code|item|Prospect`, where item is the Hero SKU (Availability logs) or the Keyword (Search Log), built from the row's own cells.
- Prospect is a Brand on Prospects whose Regions to audit include the row's Region; Region is a region on Regions & PINs; PIN code is a PIN listed for that Region on Regions & PINs; City matches that PIN's city; Platform is `Blinkit` or `Zepto`.
- Y/N columns hold `Y`, `N` or empty.
- Prices (Selling price, MRP, Competitor comparable price) are numbers ≥ 0 or empty, never text such as "Rs 499"; Selling price ≤ MRP when both are given.
- Availability Log: Hero SKU is one of the prospect's Hero SKU 1–5. Competitor Availability Log: Hero SKU is one of the prospect's Competitor SKU 1–5, and Competitor brand is one of its Competitors 1–3. Listed = N requires In stock and prices empty; Listed = Y requires In stock Y or N.
- Rating, when given, is between 0 and 5; Rating count is a whole number ≥ 0.
- Timestamp matches `YYYY-MM-DD HH:MM` with optional `:SS` (the sheet's own rows use minutes); Source is `App`.

Search Log in addition: Total sponsored slots is a whole number ≥ 0 (0 when none); rank and slot columns are whole numbers ≥ 0 or empty, rank ≥ 1, prospect sponsored slots ≤ total sponsored slots; Search type and Search volume tier are values the sheet's own rows use (exact lists read from the sheet during implementation and written into `Lib.js`); a generic search's Keyword is a Keywords row for the prospect's category, an own-brand or competitor-brand search's Keyword must be an active Keywords row of that search type for the prospect, or appear (case ignored) inside the prospect's Brand name or inside one of its Competitors 1–3 respectively, because the sheet searches those names automatically without Keywords rows (so `fixture co` passes for `Test: Fixture Co (fictional)`; a typo is refused). Owner decision 2026-12-05, replacing the earlier non-empty-only rule.

Runs: Prospects (B) are Brands joined with `; `, each existing on Prospects and none containing `;`, `*`, `?` or `~`; Region exists; Planned, Done, Failed are whole numbers with Planned > 0 and Done + Failed ≤ Planned; Status (G) is `Complete` when Done + Failed = Planned, else `Partial`, and must agree.

## 3. Code layout

New folder `bridge/`:

- `appsscript.json`: timezone `Asia/Kolkata`, Sheets advanced service enabled, web app executing as the owner with access "Anyone" (the secret is the gate).
- `Lib.js`: pure logic, no Apps Script calls. Expected headers per tab, writable ranges, row validation, Check-key and in-batch dedupe, target-row calculation, header comparison. Ends with `if (typeof module !== "undefined") module.exports = {...}` so Node can load it.
- `Code.js`: `doPost`, secret check, sheet reads, lock, grid growth, the one RAW `batchUpdate`, JSON responses. Kept thin.
- `test/lib.test.js`: `node --test`; no npm dependencies.
- `.clasp.json` holds the script ID and is git-ignored (public repo: no file IDs); `bridge/README.md` says how to recreate it with `clasp create`/`clasp clone`.
- `bridge/.env` (git-ignored) holds the web app URL and the secret for the smoke test, written by the owner.

## 4. Deploy

| Step | Who | What |
|---|---|---|
| 1 | Owner | Turn on the Apps Script API (script.google.com/home/usersettings); run `clasp login`. Claude installs clasp. |
| 2 | Claude | `clasp create --type sheets --parentId <sheet>` (bound to the live sheet), then `clasp push`. |
| 3 | Owner | Open the script editor once and approve the Google permission prompt; add Script property `BRIDGE_SECRET` (32+ random characters). |
| 4 | Claude | `clasp deploy`, record the web app URL in the git-ignored `.env` template; later changes go out with `clasp push` and a redeploy to the same deployment ID, so the URL stays. |
| 5 | Owner | Put the secret in `bridge/.env`. |

## 5. Tests

Unit (Node, `node --test bridge/test/lib.test.js`):

- a valid row of each tab passes;
- each rule rejects with its reason (width, Run ID format and impossible date, Check key mismatch, unknown prospect/region/platform, prospect not audited in that region, PIN not in the region, SKU or keyword not the prospect's, Listed/In stock combination, negative or out-of-range numbers, sponsored > total, Y/N, text price, timestamp, Runs status disagreeing with counters, prospect name with a banned character);
- `over_cap`, `incomplete_run` and `conflict` decisions from counts and existing rows passed in as plain data;
- the target row uses the last filled row across all writable columns;
- one bad row in a batch means nothing is written;
- keys already in the sheet, and repeats within a batch, are skipped;
- Search Log rows split into A:Q and V:W ranges on the same rows;
- the target row is last used + 1, never below 3, and grid growth is requested past the last grid row;
- header comparison reports the exact differing column.

Live smoke (`scripts/bridge/smoke.sh`, reads `bridge/.env`), on the live sheet with the test prospect:

1. Wrong secret → `unauthorized`.
2. `setup` → headers ok, settings 30, 100 and 10, today's counts, test prospect absent from `prospects`.
3. `append` 2 Availability, 1 Competitor Availability, 2 Search rows and 1 Runs row for `Test: Fixture Co (fictional)` under a test Run ID → all `written`.
4. Through the connector: rows sit below row 12 (logs) / row 6 (Runs); Run ID, PIN and timestamp stored as text; Search R:U and the helper columns compute without errors.
5. Re-send the same batches → all keys `skipped`, no new rows.
6. A batch with one bad row → `invalid_rows`, no new rows.
7. A Runs row for a second test Run ID with no log rows → `incomplete_run`; the first Runs row re-sent with a changed Done → `conflict`.
8. Cleanup through the connector: delete the test rows by key; confirm the fixture baseline (Leaderboard Delhi NCR 31 / Bengaluru 4 / All 22 with S6 shown, then hidden again; Scorecard AE39 22).

## 6. Out of scope

Fill-serves and step-1 operations; updating Runs rows; a delete operation; rate limiting; logging beyond Apps Script's own execution log; enforcing DAILY_CAP (the app does it, PRD F1). The Android app (3b) is a separate spec.

## 7. Known limits

- The web app URL plus the secret is write access to the four log tabs, bounded by validation and DAILY_CAP. The secret is typed in at tablet setup and kept in Android Keystore (PRD F2), never in the APK, the repo or logs; rotating `BRIDGE_SECRET` revokes it at once. A relay with per-device credentials was considered and rejected as overkill for one owner and one tablet (Codex review, section 8).
- The script lock serializes bridge calls only. Manual or connector edits on the log tabs during a run can still race an append; the re-check before writing turns that into `target_not_empty`. Rule: no manual edits on log tabs while a run is syncing.
- Dedupe reads the whole key column on each append: fine at pilot scale (hundreds of rows), revisit past ~50k rows.
- Real rows store Timestamp, PIN and Run ID as text; the fixture's were typed and are numbers. No formula depends on the difference (milestone 2 final review).

## 8. Codex adversarial review (2026-12-05)

| Finding | Decision |
|---|---|
| Critical: per-tab writes can leave a Complete Runs row with missing log rows | Fixed: `incomplete_run` check makes "Runs row last" binding (2.2 step 5). Log rows without a Runs row never count, so an interrupted sync cannot score partial data. A cross-tab transaction was not needed. |
| High: Run ID dedupe accepts collisions | Partly fixed: a repeated Run ID with different values returns `conflict`. A UUID Run ID rejected: one tablet, minute resolution, runs last hours, and the PRD's Run ID format is what the sheet keys on. |
| High: no cross-field validation | Fixed: prospect–region, PIN–region, City, SKU and keyword membership, numeric ranges, Listed/In stock and sponsored-slot consistency (2.3). |
| High: static full-write secret | Rejected relay/device-bound credentials as overkill for one owner and one tablet; the secret is not in the APK (Codex assumed it was). Added server-side DAILY_CAP enforcement (`over_cap`) as containment. |
| High: lock does not cover external writers | Fixed: last row across all writable columns, re-check of target rows before writing (`target_not_empty`), and an operating rule (section 7). Sheet protection rejected as overkill. |
| Medium: header check does not prove schema | Fixed: named ranges, setting values and formula header cells checked (`schema_broken`). |

Final branch review (Codex, 2026-12-06):
- Fixed: append checks the headers and schema of every tab, because the counts read all three logs by column position.
- Fixed: `|` is refused in Prospect and item, because it separates the Check key parts.
- Fixed: a repeated Run ID inside one Runs request with different values returns `conflict`.
- Kept as a known limit (section 7): a hand edit landing between the re-check and the write. Apps Script has no atomic conditional write, and a protected range would lock the owner out too.
