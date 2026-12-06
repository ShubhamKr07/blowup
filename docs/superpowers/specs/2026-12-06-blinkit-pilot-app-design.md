# Milestone 3b: Blinkit pilot app (design)

Date: 2026-12-06. Status: approved 2026-12-06.
PRD: Claude Docs 5xhmAEymLCBQkBwyUBG7BY, milestone "Pilot: one app, one region" (all PRD suggestions approved 2026-12-06).
Builds on: `docs/spike/2026-12-04-feasibility-findings.md` (reader, Blinkit findings, known limits) and the live sheet bridge (`docs/superpowers/specs/2026-12-05-sheet-bridge-design.md`).

## 1. Goal and pass test

The tablet app runs a supervised Blinkit audit of one prospect in Delhi NCR at 2 PINs and appends its rows to the live sheet through the bridge, with no laptop during the run.

Pilot scope (PRD): Blinkit only, Delhi NCR, 2 PIN codes, 3 generic keywords plus the own-brand and competitor-brand searches, 2 hero SKUs and their paired competitor SKUs.

Pass (PRD): every field matches a manual check done within the hour, and the rows show up correctly on the Scorecard.

## 2. Decisions

| Topic | Decision | Why |
|---|---|---|
| Where the run logic lives | All on the tablet, one Kotlin app (owner choice) | The PRD architecture; nothing to throw away when Zepto is added. |
| Narrowing a run | The plan screen lists the region's PINs and the category's active keywords with checkboxes, all ticked; untick to shrink (owner choice) | Pilot needs 2 PINs and 3 keywords without editing the shared sheet; also keeps a run under the daily cap. |
| Pilot prospect | A real brand the owner names before the run; Claude fills its Prospects row through the connector after showing the values (owner choice) | Fictional fixture SKUs cannot be matched against a manual check. The design does not depend on the brand. |
| Dependencies | None beyond the Android SDK and Kotlin stdlib (JUnit for tests). SQLite via `android.database.sqlite`, HTTP via `HttpURLConnection`, JSON via `org.json`, secrets via Android Keystore, UI from plain Views built in code | PRD: "no third-party dependencies". |
| In scope from the PRD | F1, F2, F3 and F4 for Blinkit, F6, F7, F8, F10, F11, F12, F16; F9's "save locally first, then append; Runs row at the end" | What the pilot run needs. |
| Out of scope (next milestone "Both apps") | Zepto adapter; F5 serviceability and filling "serves" cells; F9 resume after a crash; F13–F15 | PRD milestone order. A crashed pilot run is closed as Partial by hand (section 8). |

## 3. Architecture

One app, package `com.shubhamkr.blowup`, built from the spike app. The Accessibility service hosts the run (it is the only component that can read and drive other apps); the activity is the setup and plan UI.

| Unit | Responsibility | Depends on |
|---|---|---|
| `Reader` | Hardened spike reader: snapshot nodes of the top Blinkit window, find by text or view id, click (action, then tap fallback), type, scroll, wait-for-change verdicts, screenshot | Accessibility service |
| `BlinkitAdapter` | Blinkit steps only: set location for a PIN, read the header, open search, type a query, read result cards in reading order, scroll, open a product link, read a product page, detect block screens | `Reader` |
| `Planner` (pure) | Setup + choices → ordered check list (section 4) and estimated duration; refuses plans above today's remaining cap | — |
| `Matcher` (pure) | Hero/competitor SKU name and pack matching; card-to-brand attribution | — |
| `Rows` (pure) | Check results → bridge rows for Availability Log, Competitor Availability Log, Search Log, Runs; Check keys; timestamps | — |
| `Store` | SQLite: run, planned checks, results, outbox of bridge rows and their sync state | `android.database.sqlite` |
| `Bridge` | `setup` and `append` calls (JSON POST, follow the 302 as GET), timeouts, error mapping | `HttpURLConnection`, `Secrets` |
| `Secrets` | Bridge URL and secret encrypted with an AES-GCM key held in Android Keystore, kept in app-private preferences | Keystore |
| `Runner` | The run loop on a background thread in the service: pacing, per-check execution, local save, sync, screenshots, progress notification, stop | all above |
| `MainActivity` | Setup checklist (F2) and plan screen (F1); starts and stops a run | `Bridge`, `Planner`, `Secrets` |

Pure units (`Planner`, `Matcher`, `Rows`) hold every decision that can be tested off-device; `BlinkitAdapter` and `Reader` are proven on the tablet.

## 4. Run flow

1. **Setup (F2)**, one checklist screen; each item shows done / not done:
   - Bridge URL and secret entered (stored by `Secrets`; the secret is never shown again, logged or written anywhere else). Entry by paste; the screen also accepts `adb shell input text` typed into the focused field.
   - The Accessibility service is on (the screen explains "Allow restricted settings" first for the sideloaded APK).
   - Blinkit is installed.
   - HyperOS items the app cannot check (Autostart, battery No restrictions, locked in recents, phone layout via `wm size 1080x2400` and `wm density 420`): shown as a list the owner ticks once.
   - Notifications allowed (for progress).
2. **Plan (F1)**: the app calls `setup`, then shows prospects with Status "Ready for audit" (pick one or more) and one region. For the pick it lists PINs of that region with "Availability checks" or "Search checks" = Y, and the active keywords of the prospects' categories, all ticked. It shows checks per PIN, total checks, estimated duration (checks × average seconds per check, start value 40 s), and Blinkit's remaining daily cap (`dailyCap − today.Blinkit`). Start is disabled if the plan exceeds the remaining cap or has no checks.
3. **Plan order (F6)**: by PIN, then (pilot: Blinkit only) for each PIN: set location, check header, then each hero SKU's paired competitor SKU and the hero SKU (competitor first, so the hero row carries the competitor's price), then each search: generic keywords (once per keyword, shared by the picked prospects it applies to: same category, and the Keywords row's Prospect is blank or that prospect, the bridge's own rule), then each prospect's own-brand search, then its competitor-brand searches (Competitors 1–3, one search per distinct name).
4. **Run ID**: the start time `YYYY-MM-DD HH:MM` in Asia/Kolkata, created when Start is pressed; shared by every row.
5. **Per check**: wait a random 3–8 s before each driving action (F12); run the check; save its result to `Store`; build its rows; put them in the outbox; try to send the outbox (section 6). A sampled check (F11) saves one screenshot after reading.
6. **Stop conditions**: a block screen (login wall, CAPTCHA, "verify you are human", "access denied" or any screen the adapter cannot recognise after a reset) stops the run at once and never tries to get past it (F12). The owner can stop from the notification. Both end the run as Partial.
7. **End (F9)**: when every check is done or failed, or the run stops, the app sends any rows left in the outbox, then appends the Runs row (`Done` = checks finished, `Failed` = checks given up, `Status` Complete when Done + Failed = Planned, else Partial). The bridge refuses the Runs row with `incomplete_run` until the logs hold at least Done rows; the app retries until the outbox is empty.
8. **Summary (F10)**: the notification shows "checks done / total, current PIN and step" during the run; at the end the activity lists failed and flagged checks with reasons.

## 5. Reading and deriving fields (Blinkit)

**Location (F3, F4)**: open the location picker, type the PIN, pick the first suggestion whose text contains the PIN or the PIN's Area, confirm; read the header. The header passes when it contains the PIN or the first word of the Area (case ignored). If it fails twice, every check at that PIN is failed with reason "location not confirmed" and the run moves to the next PIN.

**Result cards**: one card = a node whose content description matches `<name> is available for ₹<price>, <size>` or `<name> is out of stock, <size>`, plus child nodes `tv_name`, `tv_uom_title`, `price`, `mrp`, `rating_start_view` and an "Ad" node inside the card's bounds. Reading order: top, then left. Scrolling continues until N distinct cards are read (N = `TOPN` from `setup`). When a scroll adds no new card, the adapter waits and scrolls again, up to 3 tries; only then is the list taken as ended. Cards are told apart across scrolls by (name, size, Ad); a repeated organic card of the same product is a known limit.

**Hero and competitor SKU check (F7, F16)**: search the SKU's exact sheet name. Match rule: lower-case, collapse spaces, drop punctuation except `.` and `%`; a card matches when `name + " " + size` equals the SKU, or `name` equals the SKU. A card whose name matches but whose size differs is a near match: Listed = N, Notes "Near match: <card size>", flagged.
- Found: Listed Y; In stock Y if the card shows ADD, N if it shows out of stock / Notify; Selling price and MRP from the card (MRP = selling price when no struck price); Rating blank (Blinkit draws stars as icons); Rating count from `rating_start_view` when shown.
- Not found and the SKU has a Blinkit link (Prospects AH–AQ): open the link in the Blinkit app and read the product page (`product_price`, `product_mrp`, "Out of stock"/"Notify me"); same fields; Notes "Read from product link".
- Not found and no link: Listed N, prices blank, Notes "Not found in search; no Blinkit link", flagged (Blinkit hides some out-of-stock products from search, so this is not proof of absence).
- Pairing: Competitor SKU i (AC–AG) pairs with Hero SKU i (W–AA). A blank competitor SKU means no competitor check for that hero.
- Competitor Availability Log column Q (Competitor brand): the competitor among Competitors 1–3 whose name the competitor SKU contains (whole words, case ignored). If none or more than one matches, the plan screen lists the SKU as a setup problem and Start stays disabled until Prospects is fixed.
- Hero row column M (competitor comparable price) = the paired competitor SKU's selling price from the same PIN and app when found, else blank.

**Search (F8)**: type the keyword, wait for results, read the top N cards. Per prospect the search applies to (generic: every picked prospect the keyword applies to, as in the plan order above; own-brand and competitor-brand: that prospect):
- A card belongs to a brand when the card name, lower-cased, contains the brand name lower-cased as whole words.
- Best rank: position (1-based, sponsored included) of the prospect's first card in the top N, else blank.
- Organic / sponsored slots: the prospect's cards in the top N without / with "Ad". Total sponsored: all "Ad" cards in the top N (0 when none).
- Brand at #1: the prospect or competitor name the first card belongs to, else the first card's full name. Is #1 sponsored: Y/N.
- Search volume tier: from Keywords for generic searches; blank for own-brand and competitor-brand searches (counts as Medium).
- Keyword: the generic keyword as on Keywords; own-brand searches type the Brand name lower-cased; competitor-brand searches type the competitor name lower-cased. Both pass the bridge's name-match rule.
- Fewer than N cards after the retries: the row is written with what was read, Notes "Only <k> results", and the check is flagged so the owner checks it by hand. Zero cards, or a results screen that cannot be recognised, fails the check (no row).

**Rows**: values are copied from `setup` data (names, region, city, PIN), never typed. Timestamp `YYYY-MM-DD HH:MM:SS` Asia/Kolkata at the moment the check was read. Source `App`. Check keys as the bridge expects.

## 6. Local queue and sync

`Store` tables: `run` (Run ID, prospects, region, planned, done, failed, status, ended), `check` (plan position, kind, PIN, item, prospect(s), state pending/done/failed/flagged, reason, result JSON), `outbox` (tab, row JSON, check key, state pending/sent).

Each check's rows go to the outbox in the same transaction that marks the check done. The sender posts pending rows grouped by tab (up to 50 per request); on `ok` it marks every written and skipped key sent; on `busy` or a network error it backs off (5 s, 15 s, 60 s) and retries without blocking the run; on `invalid_rows` it removes the refused rows' checks from the outbox in one transaction, marks those checks failed with the bridge's reasons, resends the rest, and stops the run (a bug or a changed sheet); on `headers_mismatch` or `schema_broken` it stops the run and leaves the outbox as is (nothing in it can be written until the sheet is fixed; "Close as Partial" then retries). `Done` in the Runs row counts only checks whose rows the bridge accepted, so the bridge's `incomplete_run` guard is always satisfiable. Re-sending is safe: the bridge skips Check keys already written.

## 7. Bridge change

`setup` adds `topN` (named range `TOPN`, 'Start Here'!B31, a positive whole number) to `settings`, and the schema check adds `TOPN` like `WINDOW` and `DAILY_CAP`. The smoke test's setup check expects `{window: 30, dailyCap: 100, topN: 10}`. Redeploy on the same deployment ID. This is the plan's first task, done and smoke-tested before any app code relies on `topN`.

## 8. Reader hardening (from the spike's known limits)

- Churn filter: sample the "before" state over the same ~2 s as the "after" window and keep only texts present in every sample; for scroll, compare only texts inside the scrolled node.
- Foreground guard: before every action, the top application window (skipping only System UI overlay windows, package `com.android.systemui` and HyperOS's listed overlay packages) must belong to exactly `com.grofers.customerapp`; any other app on top, split screen or a floating window fails the check with "Blinkit not in front" and the run waits for the owner. The window choice is a pure function over (package, type, layer) tuples, unit-tested with floating-window and split-screen cases.
- `type` never targets a password field; a click target must be non-empty; descriptions of password nodes are redacted.
- Spike diagnostics (`act`, gesture logging, the broadcast command interface) are removed from the shipped service.

A crashed or killed pilot run is not resumed in this milestone: the owner reopens the app, which shows the unfinished run and offers "Close as Partial" (sends the outbox, then the Runs row with the counts so far).

## 9. Screenshots (F11)

Per run, 20 checks (or all, if fewer) are sampled at random when the plan is built. After reading such a check the service saves one screenshot (`takeScreenshot`) to app-specific external storage `Pictures/<Run ID>/<check key with | replaced by _>.png`. The owner pulls them over adb or the Files app, reviews them, and deletes the folder from the summary screen. No other screenshots are kept.

## 10. Testing

- Unit (JVM, `./gradlew test`): `Planner` (ordering, generic sharing, unticked PINs/keywords, cap refusal, duration), `Matcher` (exact, near match, punctuation, whole-word brand attribution), `Rows` (every column for each tab against the bridge's validation; Check keys; Runs status), card parsing from saved node snapshots (fictional fixtures written for the tests, not real dumps), the outbox state machine with a fake bridge (ok, skipped, busy, network error, invalid_rows).
- Bridge: `node --test bridge/test/lib.test.js` unchanged; smoke test updated for `topN`.
- On the tablet, before the pilot: a dry run on the test prospect's region with one PIN and one generic keyword, rows checked in the sheet, then deleted by Run ID as in the bridge smoke test.
- Pilot (pass test): the real prospect, 2 Delhi NCR PINs, 3 generic keywords, own and competitor brand searches, 2 hero SKUs. Within the hour the owner checks every field by hand in the Blinkit app against the written rows and the 20 screenshots; then the Scorecard shows the run.

## 11. Known limits

- Blinkit's star value is not readable; Rating stays blank.
- A product Blinkit hides from search and that has no saved link is reported Listed N with a flag, not as absent.
- Two organic cards of the same product and size in one search count once.
- No crash resume (next milestone); "Close as Partial" instead.
- The app trusts the sheet's names; a renamed prospect between `setup` and the end of the run makes the bridge refuse rows (`invalid_rows`), which stops the run.

## 12. Codex design review (2026-12-06)

- Accepted:
  - Generic keywords are scoped per prospect with the bridge's own rule.
  - A short read is flagged after retries, and zero cards fails the check.
  - Rows the bridge refuses (`invalid_rows`) make their checks failed, so the Runs row can always close.
  - The foreground guard requires Blinkit's exact package on top, with unit tests.
  - The Top N bridge change is ordered first.

## 13. Plan deviations (2026-12-06)

- **Calibration dump kept** (spec 8 says the broadcast command interface is removed). The shipped service keeps one read-only op, `com.shubhamkr.blowup.DUMP`, that writes the current Blinkit screen and window list to the app's files folder. Only senders holding `android.permission.DUMP` (adb) can trigger it; it cannot click, type or scroll. Task 6 needs it to calibrate the Blinkit labels. The spike's `act`, `type`, `click` and `scroll` broadcast ops and gesture logging are removed.
- **Test-data marker ignored in brand matching**: `belongs()` ignores the literal text "(fictional)" in a brand name (the sheet's marker for test data), so the fixture's "Test Rival (fictional)" matches its competitor SKU "Test Rival Sunscreen 50g (fictional)". Any other bracketed text is matched as written.
- **Saved link must show the SKU** (an addition, not in the spec): the product page opened from a saved link counts only when one of its texts is the SKU (alone, or with another text as its pack size); otherwise Listed N, Notes "Saved link shows another product", flagged.
- **Screenshot names**: every character other than letters, digits, `.` and `-` becomes `_` (the spec replaces only `|`), because the Run ID's space and colon are unsafe in some Android storage paths.
- **Store tables are leaner** than spec 6 lists: `run(id, prospects, region, planned, ended)`, `chk(id, run, pos, label, state, reason)`, `outbox(id, chk, tab, row, sent)`. Counts and status are computed when the Runs row is built; nothing in the spec reads the extra columns.
- **One unfinished run at a time** (an addition): Start stays disabled while a run is not closed; the owner closes it with "Close as Partial" first. The outbox therefore only ever holds one run's rows.

## 14. Tablet calibration (2026-12-07, Blinkit 18.43.0, phone layout)

- Card values (`price`, `mrp`, `tv_uom_title`) are in the node's content description with empty text; parsers read text or description. `tv_name` is absent; the name comes from the card description.
- The header after a confirmed location can be cut short with no PIN ("Press Enclave, Saket, Delhi Division, New"): the header check accepts the PIN or the first word of any "/"-separated part of the Area. The header is the band above y 300 (the search bar starts at y 316).
- The picker opens from the cold-start popup ("Select location manually") or, otherwise, from the header's address line.
- "Confirm location" is both the screen title and the bottom button; only the button (below the header) is clicked.
- Typing a search leaves the keyboard over half the results; the adapter presses Back once to close it (the results stay).
- After a scroll, a card cut off under the header loses its "Ad" badge, so cards are told apart by (name, size) and the first sighting is kept. Known limit (replaces the one in section 11): a product shown both as an ad and organically in the top N counts once.
- The accessibility window list can be stale on its first read; the reader clears the cache before reading windows.
- A product page opened from search stayed on a placeholder screen in two tries, so the product-page fields could not be checked. The pilot leaves the Blinkit link columns blank (SKUs are matched by search only) until a saved link is tested.
- None of the 33 captured Blinkit screens tripped the block-screen check.
- Foreground guard on HyperOS: split screen (Blinkit + Play Store) and a floating Play Store window over Blinkit both list the other app as an application window, so the guard pauses the run. Settings refuses split screen and floating windows. Blinkit alone passes.
