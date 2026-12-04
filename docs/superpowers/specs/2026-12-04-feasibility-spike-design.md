# Feasibility Spike (Milestone 1) — Design

**Date:** 2026-12-04
**PRD:** [Quick-Commerce Shelf Audit App](https://claude.ai/artifact/5xhmAEymLCBQkBwyUBG7BY), "Milestones and pilot plan", item 1
**Sub-project:** Step 2 (tablet app). Step 1 enrichment and the sheet changes get their own specs.

> **Superseded in places by the findings** (`docs/spike/2026-12-04-feasibility-findings.md`, 5 Dec): Blinkit runs as a guest, Zepto and Instamart logged in; Instamart is out of v1; `settings put secure` does enable the service without Security settings; commands run on a background `HandlerThread`, not the main thread; the reader gained the `act` op, `scroll gesture`, and `method`/`actions` fields in results. The code blocks match the committed code; where prose here disagrees, the findings win.

## Goal

Prove, on the Redmi Pad 2, that an Accessibility Service can:

1. **Read** product name, selling price, MRP, stock state, rating and the "Ad" tag in Blinkit, Zepto and Instamart.
2. **Drive** each app: type into a field, tap a node by its text, scroll results, change the delivery location.
3. **Survive** 3 hours on HyperOS in the supported run setup.

## Decisions (made in brainstorming, 4 Dec)

| Decision | Choice | Why |
| --- | --- | --- |
| Device | Redmi Pad 2 (HyperOS) | The Galaxy A71 references in the PRD and screen canvas are stale. |
| App stack | Plain Kotlin Android app, Gradle debug APK, installed with `adb install` | The app ships only as a sideloaded APK, so Expo's store, iOS and OTA benefits don't apply. The run loop has to live in the Kotlin service anyway, because a backgrounded JS runtime gets throttled. One language, one build, no bridge. Replaces the PRD's "Expo development build (EAS)" row. |
| Spike approach | Kotlin app only, no separate adb-dump stage | The app is needed whatever the result (the OCR fallback needs it too). |
| Scope | Read **and** drive | Catches apps that ignore `ACTION_SET_TEXT` or gestures before the pilot is built. |
| Evidence | Dumps and screenshots read by hand against each other; results in a markdown findings doc | About 20 one-off yes/no calls. A parser would be thrown away, and the real field extraction belongs to the Kotlin adapters in the pilot. |
| Repo | Public | Dumps and screenshots stay git-ignored; the findings doc is scrubbed. |
| Install path (found 4 Dec) | APK copied to the tablet's Downloads and installed from File Manager | HyperOS gates "Install via USB" and "USB debugging (Security settings)" behind a SIM card; the tablet has none. `adb install` and `adb shell settings put secure …` are unavailable; broadcasts, screenshots, file reads and key events still work. |
| Accounts (decided 4 Dec) | Guest mode in all three apps, no logins | Location can be set per PIN without an account; removes the account-blocking risk. Login only if a platform blocks or limits guests. Supersedes the separate-audit-account rule for the spike. |
| Display (found 4 Dec) | Tablet runs in phone layout (`adb shell wm size 1080x2400`, `wm density 420`) during runs; `wm size reset`/`wm density reset` after | Blinkit's tablet-layout address picker draws an empty sheet (two stacked copies); its phone layout works. |

## Step 0 — Tablet setup (manual, once)

1. Turn on Developer options and USB debugging on the Redmi Pad 2. Record the HyperOS and Android versions.
2. Install Blinkit, Zepto and Instamart from the Play Store.
3. Create one audit account per platform on the second phone number (one number for all three). Never use the account used for real orders.
4. Set a Delhi NCR delivery address in each app.

## Architecture

Gradle project at `android/`, package `com.shubhamkr.blowup`, minSdk 33, Kotlin, Android Studio "Empty Activity" template (Compose). No libraries beyond the template.

| Path | Responsibility |
| --- | --- |
| `android/app/src/main/java/com/shubhamkr/blowup/ShelfService.kt` | Accessibility Service: takes commands, writes dumps, command results and the heartbeat. |
| `android/app/src/main/res/xml/shelf_service.xml` | Service config: `packageNames` = the three apps' packages; `canPerformGestures`; flags `flagReportViewIds`, `flagIncludeNotImportantViews`, `flagRetrieveInteractiveWindows`. |
| `android/app/src/main/java/com/shubhamkr/blowup/MainActivity.kt` | One screen: service on or off, time of last heartbeat, "Open Accessibility settings" button. Exists so the app can be locked in recents. |
| `scripts/spike/cmd.sh` | Mac side: sends a command, waits for its result, pulls the dump and a screenshot. |
| `scripts/spike/survival.sh` | Mac side: `start` resets the heartbeat log and records T0; `check` validates the 3-hour run. |
| `.gitignore` | Adds `spike/dumps/`. |
| `docs/spike/2026-12-04-feasibility-findings.md` | Results (template below). The date in the name is the day the spike runs. |

### Commands

The Mac sends commands by adb broadcast to a receiver the service registers at runtime. Shell broadcasts can't reach a not-exported receiver, so it is registered `RECEIVER_EXPORTED` with `broadcastPermission = android.permission.DUMP`: the adb shell holds that permission and ordinary apps can't, so no other app on the tablet can send commands. The first build step confirms the shell broadcast is delivered.

```
adb shell am broadcast -a com.shubhamkr.blowup.CMD \
  --es op <dump|type|click|scroll> --es arg "<text>" --es id <requestId>
```

An action returning `true` is never enough on its own. Every command picks exactly one target node, reports which one, and checks a postcondition before it reports `ok`:

| op | Target (must be exactly one) | Postcondition for `ok` |
| --- | --- | --- |
| `dump` | The active window | n/a. Writes `dump.json`: `{"requestId", "package", "nodes": [{text, desc, viewId, class, clickable, enabled, scrollable, editable, bounds}]}` covering every node. |
| `type` | The focused editable node; if none is focused, the only editable node on screen | Re-read (`refresh()`) the node: its text equals `arg`. |
| `click` | The node whose text or content description contains `arg` (case-insensitive), lifted to its nearest clickable parent | Within 2 s the window content changes: the set of visible node texts differs from before the click, or a new window opens. |
| `scroll` | The scrollable node with the largest on-screen area | Within 2 s the set of visible node texts differs from before. `ACTION_SCROLL_FORWARD` first; if the postcondition fails, one vertical swipe (`dispatchGesture`) over that node's bounds, then check again. |

For every op, the active package after the action must still be the same target app.

Outcomes, written as `result.json` = `{"requestId", "op", "arg", "status", "reason", "package", "node": {text, desc, viewId, class, bounds}}`:
- `ok`: exactly one target, the action ran, the postcondition held.
- `error`: no target, or more than one match (`reason` lists the candidates so `arg` can be made more specific), or the foreground app isn't allowed.
- `inconclusive`: the action returned `true` but the postcondition failed. It counts as a failure in the findings.

**Request isolation.** `cmd.sh <op> [arg]`:
1. Takes a lock (`mkdir spike/dumps/.lock`) and refuses to run if another command is in flight.
2. Uses a fresh `uuidgen` request ID and sends the broadcast.
3. The service writes everything for that request under `files/req/<id>/` and refuses an ID whose folder already exists (`error: duplicate id`). Commands run one at a time on the service's main thread.
4. `cmd.sh` waits up to 10 s for `req/<id>/result.json`, prints it, pulls `dump.json` (for `dump`) and saves `adb exec-out screencap -p` as `spike/dumps/<id>.png`.
5. It exits 0 only on `ok`, else 1, then releases the lock. A timed-out ID is abandoned; a retry always uses a new ID, so a late result can never be read as the answer to another command.

### Guards

- Every command is refused (`error: foreground <pkg> not allowed`) unless the active window's package is one of the three target apps.
- Nodes with `isPassword` are dumped with text replaced by `"<redacted>"`.
- No network permission. Nothing leaves the tablet except over adb.

### Heartbeat

On `onServiceConnected` the service picks `instanceId` = a new UUID and starts a main-looper `Handler` that appends one line every 60 s to `heartbeat.log` in the same folder:

```
<epochSec> <instanceId> <nodeCount of active window> <active package>
```

The file is opened in append mode on each write, so deleting it from the Mac starts a fresh log without restarting the service.

## Procedure

### Reading and driving, per app (Blinkit, then Zepto, then Instamart)

1. Open the app by hand. `cmd.sh dump` on the home screen confirms the tree can be read.
2. Search: `cmd.sh click "<search bar label>"`, `cmd.sh type sunscreen`, then `click` a suggestion. `cmd.sh dump` on the results page.
3. `cmd.sh scroll` twice, dumping after each.
4. Open one in-stock product card and dump it. Repeat for an out-of-stock card ("Notify me" or similar) and a sponsored card.
5. Location: `click` the address header, `type <Delhi NCR PIN>`, `click` a suggestion, then dump the page to confirm the header shows the new area.
6. For each dump, compare against its screenshot and record per field whether it was found and in which property (`text` or `desc`).

If an app shows a login wall, CAPTCHA or block screen, stop and log it. Never try to get past it.

### 3-hour survival

Setup: tablet charging, Stay awake on, Autostart on for the app, battery set to No restrictions, app locked in recents, service on, one target app open on a results page.

`scripts/spike/survival.sh` bounds each run so old heartbeats can never count. Both times come from the tablet's clock, so Mac clock skew doesn't matter.

- `survival.sh start`: deletes `heartbeat.log` on the tablet and saves the tablet's `date +%s` as `T0` in `spike/dumps/survival-t0`.
- `survival.sh check` (after at least 3 h): reads `NOW` from the tablet, pulls the log to `spike/dumps/heartbeat-<T0>.log`, and runs:

```
awk -v t0="$T0" -v now="$NOW" '
  BEGIN { p = t0 }
  $1 < t0 { stale++ }
  { if ($1 - p > 120) g++; p = $1; ids[$2] }
  END {
    if (now - p > 120) g++
    n = 0; for (i in ids) n++
    ok = (now - t0 >= 10800 && g == 0 && n == 1 && stale == 0)
    print NR " lines, " g+0 " gaps>120s, " n " instances, " stale+0 " stale: " (ok ? "PASS" : "FAIL")
  }' "spike/dumps/heartbeat-$T0.log"
```

How this rules out stale or partial data:
- The gap check starts at `T0` and ends at `NOW`. A missing first heartbeat, or a service that died before the end, shows as a gap.
- At least 3 h must have passed since `T0`.
- There must be exactly one service instance and no lines older than `T0`.

If it fails, record which settings were on, change one HyperOS setting, and run `start` again. Each run gets its own log file.

## Pass criteria (milestone 1)

1. **Read:** name, selling price, MRP, stock state, rating and "Ad" tag are read from the Accessibility tree in all three apps, on an in-stock, an out-of-stock and a sponsored card, and match the screenshot. If any field is missing in any app, milestone 1 **fails** for that app. Choosing a fallback does not count as passing; it triggers milestone 1b below.
2. **Drive:** `type`, `click` and `scroll` return `ok` (postcondition held) in all three apps, and the location change shows the new area in the header dump. An `inconclusive` or `error` result counts as a failure unless a workaround is then run through `cmd.sh` and returns `ok`.
3. **Survive:** `survival.sh check` prints PASS.

### Milestone 1b — OCR fallback proof (only if criterion 1 fails for some app)

Runs before the pilot, only for the apps and fields that failed. Nothing OCR-related is built otherwise.

- Capture: `AccessibilityService.takeScreenshot` (API 30+) of the card region, taken from the card node's bounds in the tree.
- Recognition: ML Kit on-device text recognition (Latin).
- Test set: at least 10 cards per state (in stock, out of stock, sponsored) per affected app, every field compared with a hand reading of the screenshot.
- Pass: at least 95% of the affected fields match (the PRD's accuracy bar), and each state reaches 95% on its own. Below that, the app is dropped from v1 or reconsidered with the user.

## Verification during the build

Checked on the device, no unit tests (the service is Android API glue; the pilot's adapters get real tests). Each build step ends with its check:

- App installs with `adb install`, the status screen opens.
- Service can be switched on in Accessibility settings. Note whether HyperOS asked for "Allow restricted settings" after an adb install.
- `cmd.sh dump` with a target app in front returns JSON with non-zero nodes. With the status screen in front it returns the foreground error.
- `type`, `click` and `scroll` each return `ok` with the expected `node` on a known field or list in one app; `click` on a text that appears twice returns `error` listing both candidates.
- `heartbeat.log` gains a line each minute; `survival.sh start` empties it and the next minute adds one line.
- Running `cmd.sh` twice at once: the second refuses (lock). Sending the same ID twice: the service returns `error: duplicate id`.

## Findings doc template

`docs/spike/<date>-feasibility-findings.md`, committed. Must not contain PIN codes, addresses, account names, phone numbers, emails or order details. Device and OS versions, field names, node property names, and public catalogue product names and prices are fine.

- Device: model, HyperOS version, Android version. Whether "Allow restricted settings" was needed.
- Reading: table of field × app, with yes or no plus property (`text` or `desc`) and a note.
- Driving: table of command (type, click, scroll, location) × app, with ok or failed plus the workaround used.
- Survival: lines, gaps, instances; HyperOS settings used.
- Decision per app: go, or milestone 1b needed for which fields (and its result, if run).
- PRD edits needed: stack decision row (Expo replaced by plain Kotlin), architecture "Native module" paragraph, F2 device wording, removal of the Galaxy A71 open-question line.

## Out of scope

Sheet bridge, SQLite queue, run planner, real platform adapters, the 8-screen UI, screenshots for F11, pace randomisation. All come in the pilot (milestone 3) or later.
