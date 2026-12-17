# Part 1 of 4: scheduled-sweep data in Supabase

Status: design for owner review, 2026-12-18; revised the same day with owner decisions (Top N as a schedule setting, keyword rotation by category rank, duplicate rows dropped). Builds on the scheduled sweep (`2026-12-17-scheduled-sweep-design.md`).

## 1. What and why

The owner wants a pipeline: the scheduled Blinkit sweep on this Mac pulls results, a hosted database stores them, and a private web dashboard reads them from anywhere, even with the Mac asleep. The Google Sheet is retired from this flow.

The work is four parts, each with its own spec and plan, built in order:

1. **This spec: data.** A Supabase database; the sweep reads its PIN and keyword lists from it and pushes every run's results to it.
2. Market dashboard: a private web app (Supabase login) with brand share of the top N, coverage by PIN and region, ads vs organic, and price and discounts, with filters.
3. Prospects: add and edit prospects in the web app; brands found by sweeps added automatically.
4. Leaderboard and Scorecard: the sheet's scoring rebuilt on the database.

## 2. Decisions (owner, 2026-12-18)

- The sweep keeps running on this Mac. Blinkit's Cloudflare blocked a search from Render (Singapore) with "Sorry, you have been blocked"; Indian cloud servers were considered and set aside for now.
- Stack: Supabase (Postgres) plus our own web app (parts 2 to 4).
- Source: scheduled-sweep runs only. The Android app's data is out of scope.
- History: start fresh. The sheet's past logs are not imported; the database starts with the sweep's own runs (the 4 local runs from 2026-12-17 on).
- The PIN and keyword lists move from the sheet into Supabase, seeded once from the sheet.
- A new Supabase project in the Mumbai region (`ap-south-1`), free plan to start.

## 3. Database

One new Supabase project, `blinkit-data`, Mumbai. The schema is kept in the repo as SQL migrations (`supabase/migrations/0001_init.sql`), applied through the Supabase connector, so the project can be rebuilt.

Tables (schema `public`):

- `pins`: `pin text primary key`, `region text`, `city text`, `area text`, `search boolean not null default true`.
- `keywords`: `keyword text primary key`, `category text`, `category_rank int` (the category's place in the rotation order; section 4), `active boolean not null default true`.
- `runs`: `run_id text primary key` (`YYYY-MM-DD_HHMMSS`), `started_at timestamptz`, `ended_at timestamptz`, `keywords text[]`, `pins int`, `rows int`, `status text check (status in ('done','capped','blocked','partial','error'))`, `blinkit_requests int`, `nominatim_requests int`, `errors int`, `left_out jsonb`, `error text`, `duplicates_dropped int not null default 0` (section 4), `files_missing boolean not null default false` (the run is known from `runs.jsonl` but its rows file is gone; section 4), `pushed_at timestamptz` (set only by `push_run`, when the run and all its rows are in).
- `results`: one row per product slot. `run_id text not null references runs on delete cascade`, then one column per entry of `raw_response_model.COLUMNS` in snake_case (`pin_code`, `slot`, `selling_price_rs`, `sponsored`, …). Types: `observed_at timestamptz` (from "Timestamp", which the extractor writes without a zone; the push sends it with an explicit `+05:30` offset, so the database never guesses a zone), `slot int`, prices, discounts, rating and inventory as `numeric`/`int`, the Y/N columns as `boolean`, everything else `text`. Empty strings become null. Primary key `(run_id, pin_code, keyword, slot)`.
- Function `push_run(run jsonb, rows jsonb) returns int`: in one transaction, refuses the whole call before any write if any row's `run_id` is not the run's (a missing one counts as different), then upserts the `runs` row, deletes that run's `results`, inserts the given rows, sets `pushed_at = now()`, and returns the row count. Either the run and all its rows are in, or nothing changed: Supabase never shows a half-pushed run. `execute` is revoked from `anon` and `authenticated`; only the secret key can call it. A run at the defaults is at most about 2,000 rows (20 PINs × 10 keywords × 10 slots), one request.
- Indexes: `results (keyword, observed_at)`, `results (brand)`, `results (pin_code)` for the dashboard's filters.

The column mapping (sheet header to column name and type) lives in one dict in code, next to `COLUMNS`, so the CSV, the JSON and the database never drift.

**Access.** Row level security is on for every table with no policies, so the public (anon) key reads and writes nothing. The Mac uses the project's secret (service role) key, which bypasses row level security. Part 2 adds read policies for the owner's login. **Key custody.** The secret key can read, change and delete everything, so it stays on this Mac only:

- It lives in `scrape/supabase.env` with the project URL: git-ignored, file mode `600` (readable by the owner's account only). The sweep refuses to start a push if the file is readable by others, with a message saying how to fix it.
- It never appears in portal pages or replies, logs, `runs.jsonl`, error messages or the repo. Errors name the file, never its contents.
- The web app (parts 2 to 4) never holds it. The web app uses the owner's Supabase login and the public key, limited by row level security policies added in part 2 (read only for the owner's account).
- If it leaks: create a new secret key in the Supabase dashboard (API keys), put it in `supabase.env`, then delete the old key there. Nothing else changes.

**Volume.** About 800 rows a day at the default settings, roughly 300 MB a year with every column: about 1.5 years on the free 500 MB. Watch it from the Supabase dashboard; trim columns or upgrade before it fills.

**Free plan pause.** Supabase pauses a free project after a week without activity. While the schedule is on, daily pushes keep it awake. If it pauses, pushes and list reads fail and are handled as in section 4; the owner restores it from the Supabase dashboard.

## 4. Sweep changes (`scrape/scheduled_sweep.py`)

**Lists from Supabase.** `get_lists(fresh)` replaces `get_sheet(fresh)` and returns the same shape (`pins`, `keywords`, `top_n`, `loaded`): pins with `search = true`, keywords with `active = true` in rotation order (`order=category_rank,keyword`: by category in the portal's current order, then A to Z inside each category), and `top_n` from the schedule settings in `scrape/sweeps/config.json` (not from Supabase; section 5). The keyword cursor keeps counting from where it is, so the first run after the switch picks up at the same index in the new order. Read over Supabase's REST API with `httpx` (no new dependency). The result is saved as `scrape/sweeps/lists.json`; any failure (network, paused project, bad reply) falls back to that saved copy, and with no copy the run fails to start as today (an `error` record). `load_sheet`, `bridge_env` and `sheet.json` leave the sweep.

**Duplicate rows.** If a run has more than one row for the same PIN code, keyword and slot, `run()` keeps the first and drops the rest before it writes any file, so the CSV, the JSON and the database agree. The `runs.jsonl` record gets `duplicates_dropped` (0 normally; an older line without it counts as 0), and `sweep.log` gets one line "Run <id>: dropped N duplicate rows" only when N > 0. The count goes to `runs.duplicates_dropped`.

**Push after every run.** After a run writes its files and its `runs.jsonl` line, it makes one call to `push_run` (Supabase REST, `/rest/v1/rpc/push_run`) with the run record and all its rows. A repeat push replaces the run's rows with the same rows, so it changes nothing.

A failed push is logged and never changes the run's status, the breaker or the daily ceiling.

**What still needs pushing.** There is no waiting list. `runs.jsonl` is the source of truth: a run needs pushing when its ID is in `runs.jsonl` but not in `pushed` in state (a list of run IDs, changed under the state lock, added to only after `push_run` succeeds). So a crash at any moment, even between saving a run's files and pushing it, leaves the run findable: the next tick sends it. The 4 runs from before this change are found the same way, with no special first-start step.

**Retry.** Every tick, after its own decision, pushes up to 5 unpushed runs, oldest first, reading each run's record from `runs.jsonl` and its rows from `runs/<run_id>.json`. `--push` does the same by hand, with no limit, and prints one line per run.

Runs with status `error` (failed to start) have no rows file by design; they are pushed with their record and no rows, never flagged.

**Missing files: dropped, but shown.** If any other run's `runs/<run_id>.json` is gone or unreadable, its rows are dropped (no automatic retry) and the run is marked as having had missing files everywhere the owner looks:

- Supabase: `push_run` is called with the run record, no rows and `files_missing = true`, so the run exists in `runs` and the part 2 dashboard can show it as "data missing". The run counts as pushed and the ticks never send it again; its ID is also kept in `files_missing` in state for the portal.
- `sweep.log`: one line when the problem is first found ("Run <id>: rows file missing; pushed as files_missing"), not every tick.
- Portal runs table: the run shows "files missing" in red instead of a download link.
- Manual retry, from the portal or the command line: the **Retry push** button next to the red mark, or `scheduled_sweep.py --push --run <run_id>`, sends that one run again. If its rows file is back (restored from a backup), `push_run` replaces the run's rows, clears `files_missing` in Supabase and in state, and the red mark goes; if the file is still missing, it prints that and changes nothing.

**Seeding.** `scripts/supabase/seed_lists.py` reads today's lists from the sheet once (through the bridge, as `load_sheet` does now) and upserts them into `pins` and `keywords`. Each keyword's `category_rank` is the order in which its category first appears in the sheet's sweep keyword list (today: Beauty & personal care 1, Health & supplements 2, Healthy & premium food 3, Functional beverages 4, Baby care 5, Pet care 6, Home & cleaning 7, Electronics accessories 8, Sexual wellness 9). Top N is not seeded: it is a schedule setting (section 5). Run once by hand; it prints counts only. After it, nothing reads the sheet.

## 5. Portal changes (`blinkit_portal/portal.py`)

- The Schedule section's PIN and keyword checklists come from `get_lists`; keyword groups follow the rotation order (`category_rank`). "Reload from sheet" becomes "Reload lists" (`POST /schedule/reload` reads Supabase and saves `lists.json`).
- **Top N** (products kept per search, 1 to 50, default 10) is a number field in the Schedule settings, saved in `config.json` next to `keywords_per_run`.
- Ticking a PIN or keyword off in the portal still writes the local exclude lists in `config.json`. Switching one off for good (`search` / `active` false) is done in Supabase's table editor until part 3 adds edit screens.
- The runs table marks each run: "not pushed" (grey) while it waits, "files missing" (red, no download) when its rows file is gone (section 4), and a small note "N duplicates dropped" when `duplicates_dropped` > 0.
- A run marked "files missing" has a **Retry push** button. It calls `POST /schedule/push` with `{"run_id": …}` (JSON, behind the portal's password like every POST). The portal checks the ID against the run ID pattern and `runs.jsonl`, then calls the same push function as `--push --run` and shows its result: "Pushed: N rows", or "Rows file still missing; nothing changed", or the push error. One push at a time: a second click while one is going gets "push already in progress".

## 6. Failure handling

- Supabase down or paused: runs still happen and save files; lists come from `lists.json`; unpushed runs go out on the first tick after it is back.
- Crash between saving a run and pushing it: the run is in `runs.jsonl` and not in `pushed`, so the next tick sends it.
- A push sending rows that break a column type (e.g. a price that is not a number): the mapping turns unparseable numbers into null and logs once per run, so one bad cell never blocks a run's push.
- A push that fails partway (timeout, crash): `push_run` is one transaction, so nothing of that run is saved and the whole run is sent again later.
- Key missing or wrong (HTTP 401/403 from Supabase): logged with a plain message ("Supabase key missing or rejected: check scrape/supabase.env"); runs continue.

## 7. Testing

1. `--selftest` (offline, fake Supabase replies): Top N setting (default 10, 1 to 50); lists read in rotation order with `top_n` from config, and fallback to `lists.json`; duplicate rows dropped before the files are written (first kept, counted in the record, logged once); push of a run (one `push_run` call carrying the run and all its rows); a repeated push sends the same payload; a failed push leaves the run unpushed and the next tick retries it; a run saved to `runs.jsonl` but never pushed (simulated crash) is found and sent by the next tick; a run whose rows file is missing is pushed once with `files_missing` and no rows, logged once, and not sent again by ticks; `--push --run` re-sends it in full once the file is back, and changes nothing while it is still missing; `POST /schedule/push` rejects an unknown or malformed run ID with 400; the retry sends at most 5 per tick, oldest first; type mapping (Y/N to boolean, empty to null, bad number to null, "Timestamp" sent as `…+05:30`); the push refuses a `supabase.env` readable by others.
2. Live: create the project; apply the migration; run `seed_lists.py` (20 PINs and 72 keywords in Supabase, categories ranked 1 to 9); `GET /schedule` shows the same counts from Supabase and Top N 10 from the settings.
3. Live: the 4 existing runs are pushed (`runs` has 4 rows, `results` has 80 = 30 + 20 + 0 + 30).
4. Live: one real run (1 keyword, 3 PINs) lands in `results` once; pushing it again leaves the count unchanged.
5. Live: with a wrong key in `supabase.env`, a run still finishes `done`, stays unpushed, and goes out after the key is fixed.
6. From the anon key, `select` on every table returns no rows and calling `push_run` is refused (row level security and the revoked `execute` hold).
7. Live: a run's `observed_at` values read back as the India time shown in its CSV (e.g. `21:26:47` in the CSV is `2026-12-17 21:26:47+05:30`).
8. Database checks: `supabase/tests/push_run_checks.sql`, a rerunnable script run through the Supabase connector right after the migration (and again with real data in), using a test-only run ID that it deletes at the start and the end; any failed check stops it with an error; no Blinkit requests. It proves: a normal push stores the run and its rows and sets `pushed_at`; a repeat push replaces the rows (same count, new values in); a push whose rows include a duplicate primary key fails as a whole and leaves the run's `runs` row, `results` and `pushed_at` unchanged; a push with a row for another run (or with no run ID) is refused and changes nothing; a push with `files_missing` and no rows leaves 0 results with `files_missing` and `pushed_at` set, and a later full push clears `files_missing`.

## 8. Limits

- The Supabase project's free plan has 500 MB and pauses after a week idle (section 3).
- Free plan: at most 2 active free projects per organization. If the owner's organization is already at that limit, the owner chooses: a new organization, pausing another project, or a paid plan.
- The dashboard, prospects and scoring are parts 2 to 4; until then the data is visible in Supabase's table editor and the portal.
