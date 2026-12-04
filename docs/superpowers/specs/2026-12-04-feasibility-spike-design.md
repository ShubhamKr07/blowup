# Feasibility Spike (Milestone 1) — Design

**Date:** 2026-12-04
**PRD:** [Quick-Commerce Shelf Audit App](https://claude.ai/artifact/5xhmAEymLCBQkBwyUBG7BY), "Milestones and pilot plan", item 1
**Sub-project:** Step 2 (tablet app). Step 1 enrichment and the sheet changes get their own specs.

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
| `.gitignore` | Adds `spike/dumps/`. |
| `docs/spike/2026-12-04-feasibility-findings.md` | Results (template below). The date in the name is the day the spike runs. |

### Commands

The Mac sends commands by adb broadcast to a receiver the service registers at runtime. Shell broadcasts can't reach a not-exported receiver, so it is registered `RECEIVER_EXPORTED` with `broadcastPermission = android.permission.DUMP`: the adb shell holds that permission and ordinary apps can't, so no other app on the tablet can send commands. The first build step confirms the shell broadcast is delivered.

```
adb shell am broadcast -a com.shubhamkr.blowup.CMD \
  --es op <dump|type|click|scroll> --es arg "<text>" --es id <requestId>
```

| op | Behaviour |
| --- | --- |
| `dump` | Writes `<id>.json`: `{"requestId", "package", "nodes": [{text, desc, viewId, class, clickable, enabled, scrollable, editable, bounds}]}` covering every node of the active window. |
| `type` | `ACTION_SET_TEXT` with `arg` on the focused editable node; else on the first editable node. |
| `click` | Finds the first node whose text or content description contains `arg` (case-insensitive), goes up to the nearest clickable parent, `ACTION_CLICK`. |
| `scroll` | `ACTION_SCROLL_FORWARD` on the first scrollable node; if that fails, a vertical swipe gesture (`dispatchGesture`) over the middle of the screen. |

Each command writes `<id>.result` holding `ok` or `error: <reason>` to the app's external files folder (`/sdcard/Android/data/com.shubhamkr.blowup/files/`).

`cmd.sh <op> [arg]`: makes a request ID (`date +%s`), sends the broadcast, waits up to 10 s for `<id>.result`, prints it, and exits 1 on `error` or timeout. On `ok` it pulls `<id>.json` (for `dump`) and saves `adb exec-out screencap -p` as `spike/dumps/<id>.png`.

### Guards

- Every command is refused (`error: foreground <pkg> not allowed`) unless the active window's package is one of the three target apps.
- Nodes with `isPassword` are dumped with text replaced by `"<redacted>"`.
- No network permission. Nothing leaves the tablet except over adb.

### Heartbeat

On `onServiceConnected` the service picks `instanceId` = a new UUID and starts a main-looper `Handler` that appends one line every 60 s to `heartbeat.log` in the same folder:

```
<epochSec> <instanceId> <nodeCount of active window> <active package>
```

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

Setup: tablet charging, Stay awake on, Autostart on for the app, battery set to No restrictions, app locked in recents, service on, one target app open on a results page. Leave it for 3 h, then:

```
adb pull /sdcard/Android/data/com.shubhamkr.blowup/files/heartbeat.log spike/dumps/
awk 'NR>1 && $1-p>120 {g++} {p=$1; ids[$2]} END {n=0; for (i in ids) n++; print NR" lines, "g+0" gaps>120s, "n" instances"}' spike/dumps/heartbeat.log
```

Pass: at least 180 lines, 0 gaps, 1 instance.

If it fails, record which setting was on, change one HyperOS setting, and run it again.

## Pass criteria (milestone 1)

1. **Read:** name, selling price, MRP, stock state, rating and "Ad" tag are readable in all three apps, or an OCR fallback (screen capture plus on-device text recognition) is chosen for each app where any of them isn't.
2. **Drive:** `type`, `click` and `scroll`, plus the location change, work in all three apps, or each failure is recorded with a workaround that was tried and worked.
3. **Survive:** the 3-hour check passes.

## Verification during the build

Checked on the device, no unit tests (the service is Android API glue; the pilot's adapters get real tests). Each build step ends with its check:

- App installs with `adb install`, the status screen opens.
- Service can be switched on in Accessibility settings. Note whether HyperOS asked for "Allow restricted settings" after an adb install.
- `cmd.sh dump` with a target app in front returns JSON with non-zero nodes. With the status screen in front it returns the foreground error.
- `type`, `click` and `scroll` each return `ok` on a known field or list in one app.
- `heartbeat.log` gains a line each minute.

## Findings doc template

`docs/spike/<date>-feasibility-findings.md`, committed. Must not contain PIN codes, addresses, account names, phone numbers, emails or order details. Device and OS versions, field names, node property names, and public catalogue product names and prices are fine.

- Device: model, HyperOS version, Android version. Whether "Allow restricted settings" was needed.
- Reading: table of field × app, with yes or no plus property (`text` or `desc`) and a note.
- Driving: table of command (type, click, scroll, location) × app, with ok or failed plus the workaround used.
- Survival: lines, gaps, instances; HyperOS settings used.
- Decision per app: go, or OCR fallback for which fields.
- PRD edits needed: stack decision row (Expo replaced by plain Kotlin), architecture "Native module" paragraph, F2 device wording, removal of the Galaxy A71 open-question line.

## Out of scope

Sheet bridge, SQLite queue, run planner, real platform adapters, the 8-screen UI, screenshots for F11, pace randomisation. All come in the pilot (milestone 3) or later.
