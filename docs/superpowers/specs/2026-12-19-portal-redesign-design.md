# Blinkit portal redesign

Status: approved by the owner 2026-12-19, with Codex review findings 1-3 applied (finding 4 declined by the owner).

- **Design source:** the approved prototype `.lavish/portal-prototype.html` (git-ignored; copied into the repo by the plan).
- **Why:** the critique `.impeccable/critique/2026-12-18T17-24-48Z__blinkit-portal-portal-py.md` (13/40, 22 findings).

## 1. What and why

The owner runs `blinkit_portal/portal.py` on their Mac to operate the scheduled Blinkit sweep. Today it is one long developer page:
- The rarely used one-off search sits first.
- Status is one grey sentence.
- Starting a run has no cost preview or way to stop.
- Capped and unsent runs look like successes.
- The PIN and keyword lists are 92 checkboxes where unticking means "exclude".

The redesign makes the page answer, at a glance, "is the sweep healthy, did it reach the dashboard, what do I do next?" It also makes every risky action show its cost first.

Out of scope:
- phone layout (the portal is Mac only, owner decision 2026-12-18);
- notifications;
- changes to how the sweep searches Blinkit;
- the online dashboard.

## 2. Decisions (owner, 2026-12-18/19)

| Decision | Choice |
|---|---|
| Look and layout | The prototype as approved: calm operations look; status strip, then runs, then settings; quick check in its own tab |
| Phone | Mac only |
| Status strip | On/off switch with the state in words, plus the request meter; no "Last run" card. A red banner only when something needs the owner, with one fix button |
| Runs | Grouped by day in India time; each day collapsible (today open); status badge with icon and words; details expand |
| Active run | Progress plus time remaining ("About 18 min left · finishes around 13:05 IST") |
| Settings estimate | Live as anything changes; three lines (each run, per day, rotation). It counts searches per keyword per day when more than one, warns over the daily limit and on overlapping runs, and shows how many searches fit |
| Delay setting | Labelled for what it does: "Start each run up to N minutes late" (random 0..N delay; about 1 run in 7 skipped) |
| Remaining open decisions | Section 7 |

## 3. Architecture

- **Page:** `portal.py` keeps serving on 127.0.0.1:8787 with no password. The page moves out of the Python string into `blinkit_portal/static/index.html`, a static file adapted from the prototype: same markup, CSS and JS, with the fake data and preview bar removed. `portal.py` serves it at `/`.
- **Data:** the page reads `GET /schedule`, which already returns config, lists, runs and today's state, plus the new fields below. It writes through the existing POST endpoints (`/schedule`, `/schedule/run`, `/schedule/resume`, `/schedule/reload`, `/schedule/push`) and the new `/schedule/stop` and `/quick` endpoints (section 4). `POST /run` stays exactly as it is (blocking, same response); the new page no longer calls it.
- **Data shapes:** existing endpoint shapes stay as they are, with fields only added. Old behaviour and tests keep passing.
- **Kept:** the current safety model stays unchanged: daily request cap, breaker and Resume, run lock, Retry push.

## 4. Backend additions

1. **Progress.** While a run holds `run.lock`, the sweep keeps the lock file's JSON updated:
   - fields `pins_done`, `pins_total`, `requests_used` and `started_at`, written atomically after each PIN;
   - `GET /schedule` returns them as `running`.
2. **Pace.**
   - `GET /schedule` returns `pace_min_per_request`: the median of (run minutes ÷ Blinkit requests) over the last 20 runs with status `done` and at least 5 requests.
   - Until there are 3 such runs, it returns the 1.25 default.
   - The page's estimate uses it.
3. **Stop** (section 7, question 1). `POST /schedule/stop` asks the running sweep to stop, through a stop-request file the sweep checks between PINs.
   - **Bound to one run (Codex finding 3):** the request file holds the `run_id` read from `run.lock` and its creation time; `POST /schedule/stop` returns 409 when no run holds the lock. The sweep acts only on a request whose `run_id` is its own and ignores any other. The file is deleted when a run starts, when it ends in any way (done, capped, blocked, stopped, error, crash path), and when the portal starts.
   - The sweep then:
   - finishes the PIN in hand;
   - records the run with status `stopped`;
   - pushes what it collected, as for any other run.
   
   The page shows "Stopped by you" on that run.
4. **Plan preview.** A pure function, `estimate(config, lists, pace)`, in Python. It mirrors the page's JS estimate and is used by `POST /schedule/run`'s confirmation response, so the server and page agree. Both have tests for the same cases.
5. **Quick check in the background** (Codex findings 1 and 2). New endpoints; `POST /run` is unchanged.
   - `POST /quick` starts the one-off search (same inputs and validation as `/run`) as a child process in its own process group (`start_new_session=True`) and returns at once with a job id. `GET /quick/<id>` returns its state (running with elapsed time, done with the same result shape `/run` returns, failed, cancelled). `POST /quick/<id>/cancel` terminates the whole process group (SIGTERM, then SIGKILL after a short grace) and reaps it.
   - **Durable record:** the job is written to `scrape/sweeps/quick_job.json` (id, pid, process group, start time, args, state, output file paths) and updated on every state change; output goes to files, not memory.
   - **One at a time:** a new `POST /quick` is refused (409) while the recorded process is alive.
   - **Portal restarts:** on start, the portal reads the record; a job whose process is still alive is shown as running and can be cancelled; a job whose process is gone is marked done or failed from its output files.
   - **Daily limit (owner decision 2026-12-19, replaces "count against nothing new"):** a quick check reserves its results pages against the daily Blinkit limit. `POST /quick` calls `reserve_requests(day, cap, max_pages)` (all or nothing, one locked state update, India date) after input validation and the one-at-a-time check, so a refused or invalid request never costs budget. Not enough left is a 409: "Not enough of today's Blinkit requests left: this quick check needs N, M left." A cancelled or failed check keeps its reservation, since it may already have sent requests. The page says so, and disables Run quick check, with the reason, when fewer requests are left than the chosen pages. `POST /run` is unchanged.

## 5. Page behaviour (from the prototype)

- **Status strip.**
  - States: Off; On – next run HH:MM IST; Running (progress, time left); Stopped for today – daily limit reached; Paused after repeated failures (with Resume).
  - The meter shows requests used of the limit, with the cost of one more run shown lighter.
  - The banner appears for runs not sent to the dashboard ("Send now", which calls Retry push for each) and for Paused.
- **Start sweep now.**
  - An inline confirmation shows the requests, the time, and the requests left today.
  - It is disabled, with the reason written beside it, when capped, running or paused.
  - While a run is going, the page polls `GET /schedule` every 5 s and shows progress and time left. When the run ends it says "Finished" or "Stopped early" with the reason.
- **Runs.**
  - Grouped by India day, newest first, each day collapsible (today open).
  - Badges: Sent to dashboard / Not sent – Retry / Stopped early: daily limit / Stopped by you / Failed / Files missing.
  - Details: duplicates dropped, PINs skipped, requests used.
  - Download and Retry sit on the row, with feedback on the row itself.
- **Settings.**
  - Plain-word labels, and the live estimate (section 2).
  - PIN and keyword lists collapsed behind counts, with group toggles, select all/none and search.
  - Editable run times.
  - A sticky Save bar appears only when something has changed, with Discard and a summary of what Save will change.
  - Saving keeps today's re-plan behaviour, and the page says so ("Today's remaining runs re-planned").
- **Quick check tab.**
  - Pick a keyword and PIN from the lists, or type free text; Advanced for lat/lon.
  - Labelled "Not sent to the dashboard".
  - Shows a results summary first; technical output is collapsed.
  - Runs in the background (section 4, item 5): shows elapsed time and a Cancel button, and the rest of the page stays usable.
- **Accessibility.**
  - One `aria-live` region for messages, with the message also shown beside the action.
  - Status shown as icon plus words, never colour alone.
  - Text contrast of at least 4.5:1.
  - Real buttons for sortable headers, keyboard-usable `<details>`, and visible focus.

## 6. Testing

- **Python** (`blinkit_portal` and `scheduled_sweep` selftests):
  - progress fields written and read;
  - pace median, including the fallback;
  - stop request (a stopped run records `stopped` and pushes what it has);
  - quick-check job: start, status, cancel (whole process group), only one at a time, and pickup after a portal restart (live and dead process);
  - quick-check budget: `reserve_requests` (exact fit allowed, over refused with no change, n=1 same as `reserve_request`); `/quick` raises today's count by exactly max_pages, is refused with 409 and no change when too few are left, and invalid input or a second concurrent check never consumes budget;
  - stop request: ignored for another run, cleared at run start and end, 409 with no run;
  - `POST /run` unchanged (existing behaviour and tests);
  - `estimate` cases: 1 term × 20 PINs; 36 terms × 20 PINs over the limit; overlap; 0 PINs; no run times.
- **JS:** `node --test` on the page's pure helpers, which are exported the same way as in the dashboard: estimate, day grouping in IST, badge mapping, time remaining and the quick-check disabled reason. The cases match the Python `estimate` tests.
- **Browser:**
  - Open the real portal with the sweep off; start nothing.
  - Drive the settings estimate.
  - Run the design detector; it must be clean.
  - A real run end to end, done once with the owner watching: start, progress, Stop, then "Stopped by you" pushed.

## 7. Decisions on the open questions (owner, 2026-12-19)

1. **Stop.** Stop after the current PIN, record `stopped`, and push what was collected.
2. **Pace.** Learned from recent runs (section 4, item 2).
3. **Quick check.** A background job with Cancel (section 4, item 5).
