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

Error codes: `unauthorized` (missing or wrong secret, or the secret property is unset or shorter than 32 characters), `bad_request` (malformed JSON, unknown op or tab, more than 200 rows), `headers_mismatch` (details list each tab and column that differs), `invalid_rows` (details list row index and reasons), `busy` (lock not obtained in 30 s; retry), `internal` (unexpected exception; nothing written).

The secret is compared before anything is read. It lives in Script Properties as `BRIDGE_SECRET`, set by the owner; changing it revokes the old one at once. It is never logged or returned.

### 2.1 `setup`

Request: `{"secret", "op": "setup"}`. Response:

- `headers`: per tab, `ok` or the differences. Checked tabs: Availability Log, Search Log, Competitor Availability Log, Runs, Prospects (row 4), Keywords, Regions & PINs. Expected names live in `Lib.js` (section 3), copied from the sheet as it stands after milestone 2.
- `settings`: `window` (Start Here B61, named range WINDOW) and `dailyCap` (B62, DAILY_CAP).
- `prospects`: Prospects rows whose Status (column S) is exactly `Ready for audit`, as objects keyed by header name. The test prospect (Status `Test fixture`) is never returned.
- `keywords`, `regions`: all data rows of Keywords and Regions & PINs, keyed by header name.
- `today`: checks already logged today (Asia/Kolkata date of the Run ID) per platform, counting rows of the three logs. The app uses it to enforce DAILY_CAP; the bridge does not enforce the cap.

If any header differs, `ok` is false with `error: headers_mismatch`; the app must refuse to start a run.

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

1. Refuse with `headers_mismatch` if the tab's header row differs from the expected names.
2. Validate every row (section 2.3). If any row fails, write nothing and return `invalid_rows` with every failing row's index and reasons.
3. Drop rows whose key is already in the tab's key column, and repeats within the batch (first one kept).
4. Target rows start at the last row with a value in column A plus one, and never above row 3 (row 2 is the example row). If the grid is too short, add rows first.
5. Write the remaining rows with one `values.batchUpdate`, RAW.
6. Return `{"ok": true, "written": [keys], "skipped": [keys]}`. The app marks a check synced only when its key appears in either list.

### 2.3 Row validation

All log tabs:

- Row width exactly as in the table above; every cell a string, number or empty string.
- Run ID matches `^\d{4}-\d{2}-\d{2} ([01]\d|2[0-3]):[0-5]\d$` and is a real date (the same rule as Runs I).
- Check key equals `Run ID|Platform|PIN code|item|Prospect`, where item is the Hero SKU (Availability logs) or the Keyword (Search Log), built from the row's own cells.
- Prospect is a Brand on Prospects; Region is a region on Regions & PINs; Platform is `Blinkit` or `Zepto`; PIN code is six digits.
- Y/N columns hold `Y`, `N` or empty.
- Prices (Selling price, MRP, Competitor comparable price) are numbers or empty, never text such as "Rs 499".
- Timestamp matches `YYYY-MM-DD HH:MM:SS`.

Search Log in addition: Total sponsored slots is a number (0 when none); the rank and slot columns are numbers or empty; Search type and Search volume tier are values the sheet's own rows use (exact lists read from the sheet during implementation and written into `Lib.js`).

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

Unit (Node, `node --test bridge/test`):

- a valid row of each tab passes;
- each rule rejects with its reason (width, Run ID format and impossible date, Check key mismatch, unknown prospect/region/platform, bad PIN, Y/N, text price, timestamp, Runs status disagreeing with counters, prospect name with a banned character);
- one bad row in a batch means nothing is written;
- keys already in the sheet, and repeats within a batch, are skipped;
- Search Log rows split into A:Q and V:W ranges on the same rows;
- the target row is last used + 1, never below 3, and grid growth is requested past the last grid row;
- header comparison reports the exact differing column.

Live smoke (`scripts/bridge/smoke.sh`, reads `bridge/.env`), on the live sheet with the test prospect:

1. Wrong secret → `unauthorized`.
2. `setup` → headers ok, settings 30 and 100, today's counts, test prospect absent from `prospects`.
3. `append` 2 Availability, 1 Competitor Availability, 2 Search rows and 1 Runs row for `Test: Fixture Co (fictional)` under a test Run ID → all `written`.
4. Through the connector: rows sit below row 12 (logs) / row 6 (Runs); Run ID, PIN and timestamp stored as text; Search R:U and the helper columns compute without errors.
5. Re-send the same batches → all keys `skipped`, no new rows.
6. A batch with one bad row → `invalid_rows`, no new rows.
7. Cleanup through the connector: delete the test rows by key; confirm the fixture baseline (Leaderboard Delhi NCR 31 / Bengaluru 4 / All 22 with S6 shown, then hidden again; Scorecard AE39 22).

## 6. Out of scope

Fill-serves and step-1 operations; updating Runs rows; a delete operation; rate limiting; logging beyond Apps Script's own execution log; enforcing DAILY_CAP (the app does it, PRD F1). The Android app (3b) is a separate spec.

## 7. Known limits

- The web app URL plus the secret is full write access to the four log tabs; the secret must stay off the repo and out of logs.
- Dedupe reads the whole key column on each append: fine at pilot scale (hundreds of rows), revisit past ~50k rows.
- Real rows store Timestamp, PIN and Run ID as text; the fixture's were typed and are numbers. No formula depends on the difference (milestone 2 final review).
