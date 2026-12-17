# Scheduled Blinkit sweep, set up from the local portal

Status: design for owner review, 2026-12-17. Builds on the Blinkit portal (`blinkit_portal/portal.py`) and the API scraper (`scrape/blinkit_httpx.py`).

## 1. What and why

Search Blinkit's API for sweep keywords at every PIN of the sheet, on a schedule that does not look like a bot: random start times, random PIN order, random gaps. The owner sets everything up in the local portal. Results stay on this Mac as files; nothing is written to the sheet.

## 2. Decisions (owner, 2026-12-17)

- PINs come from the sheet's **Regions & PINs** tab (Search checks = Y), read through the bridge `setup` op.
- Keywords come from **Keywords** (Active = Y, Search type = Generic, Prospect blank): 72 today. 19 PINs today.
- Runs on **this Mac** (home IP gets HTTP 200 from Blinkit; system Python gets 403, so everything runs on `.venv/bin/python`).
- Output: **files only**, downloadable from the portal. No sheet writes.
- Set up from the **local portal**: on/off, Run now, keywords per run, run times and random delay, which PINs and keywords, downloads with a file-type choice.

## 3. Volume (recommended starting point)

One search = one request (page 1 holds 15 results; the sheet's TOPN is 10, so rows are cut to slots 1–10).

| Keywords per run | Requests per run | Run length (30–120 s gaps) | 4 runs/day | Full pass of 72 keywords |
|---|---|---|---|---|
| 1 (default) | 19 | ~25 min | ~76 | ~18 days |
| 3 | 57 | ~75 min | ~228 | ~6 days |

Start at 1. Raise it in the portal after a week with no block.

## 4. Pieces

### 4.1 `scrape/scheduled_sweep.py` (new)

Reuses `search`, `coordinates_for_pin` from `blinkit_httpx.py` and `extract_rows`, `write_csv` from `raw_response_model.py`. One change to `blinkit_httpx.search`: it stops sending the hard-coded "atta" session context (section 6), which also affects the portal's manual searches.

- `load_sheet()`: bridge `setup` call (URL and secret from `bridge/.env`); returns the PIN rows with Search checks = Y, the sweep keywords and TOPN.
- `run(config, state)`: picks the next `keywords_per_run` keywords in rotation (skipping excluded ones; the cursor lives in state), shuffles the (PIN, keyword) pairs, and for each one geocodes the PIN with its City only (cached; the sheet's Region, such as "Delhi NCR", is not a state, and passing it as one makes Nominatim find nothing), searches, keeps slots 1..TOPN, then sleeps a random 30–120 s. Labels each row with Region, City, PIN code, Area, Category from the sheet.
- **Block stop:** a 403, a 429, or a response that is not JSON ends the run at once. Rows already read are still saved, the run is marked `blocked`, and scheduled runs pause for 24 h (`pause_until` in state). Other errors on one PIN (geocoding failure, timeout) are logged and that PIN is skipped.
- `tick()`: what launchd calls every 15 min (section 4.3). If the schedule is on, not paused, and no run is going:
  - The first tick of a day plans the day: for each base time, a random delay of 0 to `max_delay_min` minutes, and about 1 in 7 slots skipped. The plan is stored in state.
  - A planned slot runs at the first tick at or after its start. A slot more than 2 h late (Mac asleep) is marked `missed`, not run.
- `--now`: one run right away (Run now); ignores on/off and the pause, still respects the lock.
- `--selftest`: offline asserts for rotation, day planning, late-slot handling and the block stop (with a fake search).
- A lock file stops two runs overlapping.

Files, all under `scrape/sweeps/` (git-ignored):

- `config.json`: `enabled`, `keywords_per_run` (1–10), `run_times` (HH:MM, India time), `max_delay_min` (0–180), `exclude_pins`, `exclude_keywords`.
- `state.json`: keyword cursor, today's plan, `pause_until`, current run.
- `runs/<YYYY-MM-DD_HHMM>.csv` and `.json` (the same rows), plus `runs.jsonl`: one line per run (start, end, keywords, PINs done, rows, status `done` / `blocked` / `partial`, error).
- `sweep.log`: launchd's stdout and stderr.

### 4.2 Portal: Schedule section (`blinkit_portal/portal.py`)

New section under the existing search form, local use only (on Render it says the bridge is not configured):

- On/off switch, **Run now**, status line (next planned run, paused until, running now).
- Keywords per run, run times (add or remove HH:MM rows), max random delay.
- PIN and keyword checklists loaded from the sheet (grouped by Region and by Category), with a Reload from sheet button; unticked items go to the exclude lists.
- Save button. Inputs are checked server-side with the same rules as section 4.1.
- **Runs** table: start, keywords, PINs, rows, status, and a download per run with a file-type choice: CSV or JSON. A "Download all" combines every run's rows into one file of the chosen type.

Endpoints: `GET /schedule` (config, state, sheet lists, runs), `POST /schedule` (save config), `POST /schedule/run` (Run now, started detached), `GET /sweeps/<run>.<csv|json>` and `GET /sweeps/all.<csv|json>`.

### 4.3 launchd job

`~/Library/LaunchAgents/com.blowup.blinkit-sweep.plist`: `StartInterval` 900 s, runs `.venv/bin/python scrape/scheduled_sweep.py --tick`, output to `scrape/sweeps/sweep.log`. The plist is kept in the repo (`scrape/com.blowup.blinkit-sweep.plist`) and installed once with `launchctl bootstrap gui/$(id -u) <plist>`. The schedule starts **off**; the owner turns it on in the portal.

## 5. Testing

1. `scrape/scheduled_sweep.py --selftest` passes.
2. Dry check: `GET /schedule` returns 19 PINs and 72 keywords from the live sheet.
3. One real run from the portal with 1 keyword and 3 PINs ticked (others excluded): status `done`, 3 × 10 rows, columns match the existing CSV, Region/City/PIN/Area/Category filled from the sheet, CSV and JSON downloads work.
4. `tick` with a run time set 1 minute ago and max delay 0 starts a run; with the schedule off it does nothing.
5. Existing portal checks from 2026-12-14 still pass (search, validation, auth, file traversal).

## 6. Limits

- ponytail: one IP and fixed app headers (`blinkit_httpx.py`); if blocks start, lower keywords per run or widen gaps before anything heavier.
- **"atta" session context removed (2026-12-17).** The original script told Blinkit every search followed a search for "atta" (keyterm 242). An A/B test ("dog food", PIN 110017, two requests each, interleaved) showed slots 1-9 and the ad slots (1, 5, 9) identical with and without it; only slot 10 varied, and it varied between repeats of the same variant too. No effect was seen, but the sample is small, so searches now send no session context (`should_send_session_context=false`), which matches a fresh shopper.
- Slot 10 (and probably lower slots generally) rotates between identical requests seconds apart. Single-run differences at the bottom of the top 10 are noise.
- Runs only while the Mac is awake; slots missed by more than 2 h are dropped, not queued.
