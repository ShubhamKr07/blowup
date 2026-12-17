# Scheduled Blinkit sweep, set up from the local portal

Status: design for owner review, 2026-12-17; revised the same day for three Codex adversarial review findings (stale lock, no hard daily ceiling or circuit breaker, geocoding left out of the request budget), then for four findings of the Codex review of the plan (state write races, lost failed starts, run ID collisions, a half-written run log). Builds on the Blinkit portal (`blinkit_portal/portal.py`) and the API scraper (`scrape/blinkit_httpx.py`). Revised again after the final code review (owner, 2026-12-17): only 403/429 are blocks, only runs that sent a request reset the breaker, skipped times survive a Save, JSON-only POSTs, operating notes.

## 1. What and why

Search Blinkit's API for sweep keywords at every PIN of the sheet, on a schedule that does not look like a bot: random start times, random PIN order, random gaps. The owner sets everything up in the local portal. Results stay on this Mac as files; nothing is written to the sheet.

## 2. Decisions (owner, 2026-12-17)

- PINs come from the sheet's **Regions & PINs** tab (Search checks = Y), read through the bridge `setup` op.
- Keywords come from **Keywords** (Active = Y, Search type = Generic, Prospect blank): 72 today. 20 PINs today.
- Runs on **this Mac** (home IP gets HTTP 200 from Blinkit; system Python gets 403, so everything runs on `.venv/bin/python`).
- Output: **files only**, downloadable from the portal. No sheet writes.
- Set up from the **local portal**: on/off, Run now, keywords per run, run times and random delay, which PINs and keywords, downloads with a file-type choice.

## 3. Volume (recommended starting point)

One search = one Blinkit request (page 1 holds 15 results; the sheet's TOPN is 10, so rows are cut to slots 1–10).

| Keywords per run | Blinkit requests per run | Run length (30–120 s gaps) | 4 runs/day | Full pass of 72 keywords |
|---|---|---|---|---|
| 1 (default) | 20 | ~25 min | ~80 | ~18 days |
| 3 | 60 | ~75 min | ~240 | ~6 days |

Start at 1. Raise it in the portal after a week with no block.

**Daily ceiling (hard).** `daily_request_cap` (default 100, range 1–500) limits Blinkit requests per India calendar day, counted across scheduled runs and Run now. It is enforced in code (section 4.1), not by the schedule's arithmetic: at the defaults 4 runs use about 80, so the cap is never reached; at 3 keywords per run the cap stops the day's second run partway.

**Geocoding (Nominatim) is extra and mostly one-off.** Each PIN is geocoded once and cached in `scrape/pin_geocode_cache.json` with no expiry. A cold cache costs one Nominatim request per PIN: up to 20 on the first run (fewer if PINs are excluded), then 0 until a new PIN is added to the sheet. These requests do not count toward the Blinkit ceiling; they have their own limits (section 4.1, Geocoding).

## 4. Pieces

### 4.1 `scrape/scheduled_sweep.py` (new)

Reuses `search`, `coordinates_for_pin` from `blinkit_httpx.py` and `extract_rows`, `write_csv` from `raw_response_model.py`. One change to `blinkit_httpx.search`: it stops sending the hard-coded "atta" session context (section 6), which also affects the portal's manual searches.

- `load_sheet()`: bridge `setup` call (URL and secret from `bridge/.env`); returns the PIN rows with Search checks = Y, the sweep keywords and TOPN.
- `run(config, state)`: picks the next `keywords_per_run` keywords in rotation (skipping excluded ones; the cursor lives in state), geocodes the run's PINs first (Geocoding, below), then shuffles the (PIN, keyword) pairs, and for each one searches, keeps slots 1..TOPN, then sleeps a random 30–120 s. Labels each row with Region, City, PIN code, Area, Category from the sheet.
- **Geocoding:** before any Blinkit request, the run looks up every PIN missing from the cache, one at a time, at least 1.5 s apart (Nominatim's policy is at most 1 request per second), by City only (the sheet's Region, such as "Delhi NCR", is not a state, and passing it as one makes Nominatim find nothing). Each result is written to the cache as soon as it arrives, by writing a temporary file and renaming it over the cache, so a crash never leaves a half-written cache. A 403 or 429 from Nominatim stops geocoding for this run; PINs still without coordinates, and PINs Nominatim cannot find, are left out of the run and listed in its log line. They are retried on the next run. Geocoding problems never count as Blinkit blocks.
- **Daily ceiling:** before every Blinkit request the run reads today's count from state (keyed by India date). If the request would pass `daily_request_cap`, the run stops, saves what it has and is marked `capped`. The count is written to state after every request, so a crash cannot undercount. Run now obeys the ceiling too.
- **Block stop:** a 403 or a 429 ends the run at once. Rows already read are still saved, the run is marked `blocked`, and scheduled runs pause for 24 h (`pause_until` in state). Other errors on one search (timeout, connection error) are logged and that search is skipped. A response that is not JSON (for example a 502 or 503 HTML page), and a 200 response with zero product rows, count as an error for that search.
- **Circuit breaker:** a run *fails* if it is `blocked`, or if more than half of its searches errored. Each failed run adds 1 to `consecutive_failures` in state; a run that sent at least one Blinkit request and finishes `done` or `capped` with at most half its searches errored resets it to 0 (a run that sent none leaves it unchanged). When it reaches 2, the breaker trips: the schedule is switched off (`enabled` = false), `tripped` is set with the time and the last error, and Run now is refused. Only the owner clears it, with **Resume** in the portal, which also clears `pause_until`. Turning the schedule back on alone does not clear a trip.
- `tick()`: what launchd calls every 15 min (section 4.3). If the schedule is on, not paused, and no run is going:
  - The first tick of a day plans the day: for each base time, a random delay of 0 to `max_delay_min` minutes, and about 1 in 7 slots skipped. The plan is stored in state.
  - A planned slot runs at the first tick at or after its start. A slot more than 2 h late (Mac asleep) is marked `missed`, not run.
  - Planning and picking the due slot are one locked state step. A settings change in the portal re-plans today: times that already ran, are running, failed, were missed or were skipped keep their status, so a time never runs twice in a day; only new or still-planned times get fresh delays (owner, 2026-12-17, after the Task 5 review).
  - Slot statuses: `planned`, `skipped`, `missed`, `running` (set once the lock is taken), then `ran`, or `failed` if the run raised. A failed slot is not retried.
- **Failed start:** if a run cannot start (no sheet from the bridge and no saved copy) or crashes, a `runs.jsonl` record with status `error` and the reason is written, the lock is released, and the error is logged. An `error` run never counts toward the circuit breaker.
- `--now`: one run right away (Run now); ignores on/off and the 24 h pause, but obeys the lock, the daily ceiling and a tripped breaker.
- `--selftest`: offline asserts for rotation, day planning, late-slot handling, the block stop, the daily ceiling, the circuit breaker, cold-cache geocoding spacing and lock release (with a fake search and fake geocoder).
- **Lock:** `scrape/sweeps/run.lock` is held with an OS file lock (`fcntl.flock`, exclusive, non-blocking) for the whole run. The OS releases it when the process ends for any reason, including a crash or `kill -9`, so a stale lock cannot block later runs; the file's mere existence means nothing. While held, the file contains the run's PID, start time and run ID, which the portal shows as "running since …". A tick or Run now that cannot take the lock does nothing and logs "run already in progress". A process suspended by Mac sleep keeps its lock and carries on after wake, which is correct. Each search has a 30 s timeout, so a held lock always belongs to a run that is making progress.

Files, all under `scrape/sweeps/` (git-ignored):

- `config.json`: `enabled`, `keywords_per_run` (1–10), `run_times` (HH:MM, India time), `max_delay_min` (0–180), `daily_request_cap` (1–500, default 100), `exclude_pins`, `exclude_keywords`.
- `state.json`: keyword cursor, today's plan, `pause_until`, Blinkit requests per India date, `consecutive_failures`, `tripped`. Every change is one read-change-write step under `state.lock` (an OS file lock), written by a temporary file unique to the writer and a rename, so the portal and a run never lose each other's updates. The daily ceiling's check and count are one such step.
- `state.lock`: held only for the moment of a state change.
- `sheet.json`: the last sheet read, shown by the portal and used by a run if the bridge fails.
- `run.lock`: see Lock above.
- `runs/<YYYY-MM-DD_HHMMSS>.csv` and `.json` (the same rows; the run ID carries seconds so two runs in one minute never share files), plus `runs.jsonl`: one line per run (start, end, keywords, PINs done, rows, status `done` / `capped` / `blocked` / `partial` / `error`, Blinkit and Nominatim request counts, PINs left out, error). The portal skips a line that does not parse (half-written by a crash), so the Schedule section always loads.
- `sweep.log`: launchd's stdout and stderr.

### 4.2 Portal: Schedule section (`blinkit_portal/portal.py`)

New section under the existing search form, local use only (on Render it says the bridge is not configured):

- On/off switch, **Run now**, status line (next planned run, paused until, running since with PID, Blinkit requests today out of the ceiling).
- When the breaker has tripped: a red notice with the time and last error, and a **Resume** button (section 4.1).
- Keywords per run, run times (add or remove HH:MM rows), max random delay, daily request ceiling.
- PIN and keyword checklists loaded from the sheet (grouped by Region and by Category), with a Reload from sheet button; unticked items go to the exclude lists.
- Save button. Inputs are checked server-side with the same rules as section 4.1.
- The portal accepts POSTs only with `Content-Type: application/json` (415 otherwise), so another website open in the same browser cannot change settings or press Run now. The status line shows a pause only while it lasts, and the next planned run only when the schedule is on and today's plan exists.
- **Runs** table: start, keywords, PINs, rows, status, and a download per run with a file-type choice: CSV or JSON. A "Download all" combines every run's rows into one file of the chosen type.

Endpoints: `GET /schedule` (config, state, sheet lists, runs), `POST /schedule` (save config), `POST /schedule/run` (Run now, started detached), `POST /schedule/resume` (clear a trip and the pause), `GET /sweeps/<YYYY-MM-DD_HHMMSS>.<csv|json>` and `GET /sweeps/all.<csv|json>`.

### 4.3 launchd job

`~/Library/LaunchAgents/com.blowup.blinkit-sweep.plist`: `StartInterval` 900 s, runs `.venv/bin/python scrape/scheduled_sweep.py --tick`, output to `scrape/sweeps/sweep.log`. The plist is kept in the repo (`scrape/com.blowup.blinkit-sweep.plist`) and installed once with `launchctl bootstrap gui/$(id -u) <plist>`. The schedule starts **off**; the owner turns it on in the portal.

### 4.4 Operating notes

- **On and off:** the portal's Schedule switch. The launchd job keeps ticking either way and logs `off`.
- **Stop the job entirely:** `launchctl bootout gui/$(id -u)/com.blowup.blinkit-sweep`. Start it again:
  `cp scrape/com.blowup.blinkit-sweep.plist ~/Library/LaunchAgents/ && launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.blowup.blinkit-sweep.plist`.
  Check it: `launchctl print gui/$(id -u)/com.blowup.blinkit-sweep`.
- **Log:** `scrape/sweeps/sweep.log`, one line per tick; runs also go to `scrape/sweeps/runs.jsonl`.
- **When it runs:** only while the Mac is awake and you are logged in (it is a LaunchAgent).
- **Start the portal with the venv:** `.venv/bin/python blinkit_portal/portal.py`. Run now starts the sweep with the
  portal's own Python, and system Python gets HTTP 403 from Blinkit, which is a block.
- **Moving the repo:** the plist holds absolute paths under `/Users/shubhamkr/blowup`; edit them and reinstall.
- **Late slots:** a run time plus its random delay that passes midnight is dropped for that day.
- **Offline Mac:** every search fails, so two runs while offline trip the breaker; press Resume when back online.

## 5. Testing

1. `scrape/scheduled_sweep.py --selftest` passes.
2. Dry check: `GET /schedule` returns 20 PINs and 72 keywords from the live sheet.
3. One real run from the portal with 1 keyword and 3 PINs ticked (others excluded): status `done`, 3 × 10 rows, columns match the existing CSV, Region/City/PIN/Area/Category filled from the sheet, CSV and JSON downloads work.
4. `tick` with a run time set 1 minute ago and max delay 0 starts a run; with the schedule off it does nothing.
5. Lock: start a run, `kill -9` it, then Run now starts at once (no stale lock); two Run now clicks in a row start one run.
6. Ceiling: with `daily_request_cap` 2 and 1 keyword at 3 PINs, the run stops after 2 Blinkit requests as `capped`, and Run now then does nothing for the rest of the day.
7. Breaker (selftest, fake search): two failed runs trip it, switch the schedule off and refuse Run now; Resume clears it.
8. Cold cache (selftest, fake geocoder): Nominatim lookups are at least 1.5 s apart, a fake 429 stops geocoding and leaves those PINs out without marking the run blocked.
9. Existing portal checks from 2026-12-14 still pass (search, validation, auth, file traversal).

## 6. Limits

- ponytail: one IP and fixed app headers (`blinkit_httpx.py`); if blocks start, lower keywords per run or widen gaps before anything heavier.
- **"atta" session context removed (2026-12-17).** The original script told Blinkit every search followed a search for "atta" (keyterm 242). An A/B test ("dog food", PIN 110017, two requests each, interleaved) showed slots 1-9 and the ad slots (1, 5, 9) identical with and without it; only slot 10 varied, and it varied between repeats of the same variant too. No effect was seen, but the sample is small, so searches now send no session context (`should_send_session_context=false`), which matches a fresh shopper.
- Slot 10 (and probably lower slots generally) rotates between identical requests seconds apart. Single-run differences at the bottom of the top 10 are noise.
- Runs only while the Mac is awake; slots missed by more than 2 h are dropped, not queued.
