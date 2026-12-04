# Feasibility Spike Findings

Spec: docs/superpowers/specs/2026-12-04-feasibility-spike-design.md
Run date: 4–5 Dec 2026. Blinkit as guest; Zepto and Instamart logged in (both block search for guests); tablet in phone layout (1080x2400, density 420), location permission denied, delivery location set through each app's own picker to a Delhi NCR PIN.

## Device

| Item | Value |
| --- | --- |
| Model | Redmi Pad 2 (2505DRP06I, `koto_in_global`) |
| HyperOS version | OS3.0 (OS3.0.303.0.WOWINXM) |
| Android version | 16 |
| SIM | none (radio present, `gsm.sim.state` ABSENT) |
| "Install via USB" / "USB debugging (Security settings)" | cannot be enabled: HyperOS's Security Center checks (`AdbInstallVerifyActivity`, `AdbInputApplyActivity`) require a SIM |
| Install path used | APK pushed to Downloads, installed from File Manager |
| "Allow restricted settings" needed | yes (sideloaded from File Manager) |
| Service enabled via | Settings › Accessibility, or `adb shell settings put secure enabled_accessibility_services com.shubhamkr.blowup/com.shubhamkr.blowup.ShelfService` (works without Security settings; an APK update clears the setting, so re-run it after each install) |
| adb features that still work | broadcasts, `screencap`, file read/pull, `input keyevent`, `input tap` (into third-party apps; not into Settings), `wm size`/`wm density`, `pm grant`/`revoke`, `settings put secure`, `monkey` app launch, `am start` deep links |

## Reading (Accessibility tree vs screenshot)

Each cell: yes / no, plus where it is. States: in stock (IS), out of stock (OOS), sponsored (AD).

| Field | Blinkit | Zepto | Instamart |
| --- | --- | --- | --- |
| Product name | yes: `tv_name` text; card content description "<name> is available for ₹<price>, <size>" | yes (category listing): name node; card description "₹<MRP>, ₹<x> OFF, <name>, <pack>, <rating>, (<count>)" | yes (home listing): name node |
| Pack size | yes: `tv_uom_title` | yes | yes, plus price per 100 g/ml |
| Selling price | yes: `price` (results), `product_price` (product page) | yes ("₹ 200") | yes |
| MRP (struck-through) | yes: `mrp` (results), `product_mrp` "MRP ₹…" (product page) | yes | yes |
| Stock state (IS / OOS) | yes. IS: "ADD" button (`tv_title`), "Add to cart" on the product page. OOS: card description "<name> is out of stock, <size>", an "Out of stock" label and "Notify" (`tv_notify_me`). OOS items are rare in generic searches; found via a brand search. **Caveat (5 Dec)**: an exact-name search for a product known to be OOS ("Lakme 9 to 5 Sun Expert Dry Matte Fluid Sunscreen", Delhi PIN) did not list it at all, across 4 screens of results (all other cards in stock). So Blinkit hides some OOS products from search: "not listed" cannot be reported as "not stocked" or as OOS, only as "not found in search". A brand search ("lakme", 14 screens) did not show it either. **Fallback that works**: the product's Blinkit link (`https://blinkit.com/prn/<slug>/prid/<id>`, read once from blinkit.com in a normal browser; automated fetches get HTTP 403) opened with `am start -a android.intent.action.VIEW -d <link> com.grofers.customerapp` shows the product page in the app at the set location, and the reader reads "Out of stock" (`first_tag_view`), the title, `product_price`, `product_mrp` and "Notify me". Not yet seen: what the page shows for a product the local store does not carry at all (pilot check). | IS yes ("ADD", "Add to Cart"). OOS yes (5 Dec, "lakme sunscreen"): OOS products are pulled out of the ranked grid into a "Few items are out of stock / We're restocking soon" block after the in-stock results, showing only a thumbnail and the name (full name in the tree, no price, no ADD). So an OOS product has no rank position, and a run must read past the grid to this block | IS yes ("add button"); OOS not yet seen |
| Rating and count | count yes (`rating_start_view` in results, `second_tag_view` on the product page); star value **no**: drawn as icons, no number on screen or in the tree (PRD: optional) | yes: value "4.7" and count "(7k)" | yes: value "4.5" and count "2.5k" |
| "Ad" / "Sponsored" tag | yes: a separate "Ad" node inside the card's bounds (1–5 per screen of "sunscreen" results) | yes (logged in): a "Sponsored" node inside the card, plus "Sponsored by <brand>" block headings | yes (logged in): an "Ad" node in the card (2 on the first screen) |

## Driving

Each cell: ok / inconclusive / error, plus the workaround and its result.

| Command | Blinkit | Zepto | Instamart |
| --- | --- | --- | --- |
| click search bar | ok (`click "Search \""`, the rotating placeholder) | ok (`click "Search"`) | **not possible**: the header and search bar are hidden from the reader (see below); search opened with the deep link `https://www.swiggy.com/stores/instamart/search?custom_back=true&query=<keyword>` |
| type keyword | ok; results load as you type | guest: **search fails** ("Oops! Something went wrong", every keyword, both layouts, real keystrokes too). Logged in: ok; suggestions, then `click "Show all results for"` | guest: **search asks for login**. Logged in: the deep link opens results directly |
| click suggestion | error when the typed text equals the suggestion (field + suggestion both match); results were already loaded by typing, or click a longer suggestion | ok: `click "Show all results for"` after typing (logged in) | not needed: the deep link opens results |
| scroll results | ok on the results GridView, 8 screens in a row | ok: ACTION_SCROLL_FORWARD on the results ScrollView, 4 screens | **fails**: no node is scrollable, and the reader's swipe gesture completes but the list does not move (layout-independent); an adb `input swipe` over the same spot scrolls. The same swipe-only scroll (`cmd.sh scroll gesture`) works on Zepto's list, so the reader's swipe is fine and Instamart ignores accessibility gestures in this list. One read gives about 6 products, short of the PRD's top 10. **Partial**: the standard SHOW_ON_SCREEN action (what TalkBack uses; diagnostic `cmd.sh act 16908342`) on the lowest, partly off-screen card moves the list about one row (about 330 px). It stalls when no card is partly off screen (e.g. above the "Filter by" strip between rows 2 and 3), so it cannot page the whole list on its own. Also, the first column of the 3-column grid is never in the reader's tree (about a third of the products, including Ad and Bestseller cards), so even a full scroll would miss products and their positions |
| open product card | ok (`click "<name> is available"`) | not tested: every field is on the result card, so the run never needs the product page | not tested |
| location: open picker, type PIN, pick suggestion, confirm, header updated | ok **in phone layout only**. Tablet layout: picker sheet is empty (Blinkit stacks two copies of the sheet; the visible one draws nothing). Clicking the search field reports inconclusive (focus removes no text); `type` then works. As guest the location is lost after a cold start; the recent-locations list in the picker sets it again | ok as guest (4 Dec) and logged in (5 Dec: `click "Search your Location"`, `type <PIN>`, click the suggestion, `click "Confirm & Continue"`, header shows the area). Zepto rejects ACTION_CLICK on most buttons; the reader's tap fallback works | ok as guest; its Compose buttons and rows are not marked clickable, the reader taps the matched node |

Instamart hides parts of its UI from the reader: the login and notification onboarding screens (`LoginActivityV2`), the home screen's header (address, search bar, banners, categories) and the search screen show only empty layout nodes, while `uiautomator` (a declared accessibility tool) sees them in full. Clearing the node cache does not change it. This fits Android 14+'s `accessibilityDataSensitive`, which hides marked views from services that are not accessibility tools. Product cards, the location search and the location confirm screen are visible. The reader is not declared an accessibility tool, deliberately: that would misrepresent it to get past a protection the app chose.

Logins: Zepto and Instamart block search for guests, so both were logged in with OTP (per the 4 Dec rule "log in only if a platform blocks or limits guests"). A logged-in Instamart lists the account's saved addresses in its location picker; those stay in git-ignored dumps only.

Guest mode (Blinkit): location set per session works; the chosen location is not kept after a cold start (the app asks again), so a run sets it at each PIN.

More reader fixes from the Instamart run: `scroll` swipes the whole window when no node is scrollable (22c503b); the reader reads the top target-app window instead of the "active" window, which was null (no focused window) or a stale stacked copy of Instamart's search screen, and HyperOS draws System UI overlays as app windows (e421ae8 and later); a fresh command thread per connection, because re-enabling the service reconnects the same instance (e421ae8); swipe gestures are now slower multi-point strokes with completion logging.

## Survival (3 h)

| Item | Value |
| --- | --- |
| Settings on | Stay awake, charging, Autostart, No restrictions, locked in recents |
| Run | 5 Dec, 00:06–03:08 tablet time; Zepto search results in the foreground; tablet on USB power (battery 29% → 40%+) |
| survival.sh check output | `178 lines, 0 gaps>120s, 1 instances, 0 stale: PASS` (largest gap 62 s; 420 nodes read each minute) |

## Decision per app

| App | Read pass | Drive pass | Decision |
| --- | --- | --- | --- |
| Blinkit | yes, except the star value (drawn as icons). Waived rather than failed: the PRD's Data captured table marks rating "Optional" (spec pass rule 1 would otherwise call for a milestone 1b). Waiver confirmed by the user, 5 Dec. OOS: some OOS products are left out of search | yes, in phone layout (guest; location re-set after each cold start) | go (survival passed) |
| Zepto | yes, all fields incl. star value; OOS in a separate block after the grid | yes (logged in; tap fallback for clicks) | go (survival passed) |
| Instamart | partial: first grid column never in the tree | partial: search by deep link; paging stalls | **dropped from v1** (5 Dec, user decision) |

## Known limits for the pilot

Found in the final review (5 Dec). Results in this spike are sound because every command's result was checked against its screenshot, but a pilot that reuses the reader must fix these first:

- **Churn filter too short.** The two "before" snapshots are 500 ms apart, so text that rotates every few seconds (carousels, Blinkit's rotating search placeholder) is usually in both and can make a click or scroll that did nothing report `ok`. Fix: sample the before state over the same ~2 s as the after window, keep only texts present in every sample; for scroll, compare only texts inside the scrolled node. `Verdict.kt`'s comment and `bannerChurnAloneIsNotAChange` share the wrong assumption.
- **Foreground guard.** `activeRoot()` takes the top window of any target app even when a non-target window (split screen, HyperOS floating window) sits above it, so the tap and swipe fallbacks could land in that other app, and the "foreground changed" check would not notice. Fix: accept a target window only if it is the top application window after skipping known System UI overlays.
- Smaller: `describe()` redacts a password node's text but not its description; `type` can pick a password field; `click ""` matches every node; `cmd.sh` waits 10 s, shorter than the worst-case scroll; `survival.sh` would count a half-written last line as a second instance (add `NF<4 {next}`); the spike diagnostics (`act`, `scroll gesture`, gesture logging) should not ship.

## Reader fixes found during the run

- `cmd.sh` pulled `dump.json` after a refused dump and exited before the screenshot (fixed b344f23).
- Apps stack identical copies of a screen, so one button matched twice; click targets with the same bounds now count as one (ab2b37f).
- Zepto rejects ACTION_CLICK on clickable nodes: `click` now falls back to a tap gesture at the node's centre and reports `method` (f53c878).
- Instamart's Compose nodes are not marked clickable: `click` targets the matched node itself, tapped by gesture (f999369).
- The heartbeat read a null `serviceInfo` right after a reinstall and crashed the service, which Android then stopped binding; the reader now clears the node cache before each read and treats a null `serviceInfo` as no targets (6e5eb14).
- HyperOS unbound the service without destroying it after a toggle, leaving a second instance answering commands; the reader now stops on unbind too (d253317). The survival check's one-instance rule would have caught this.
- A command that finished mid-transition saw no active window and reported inconclusive; the reader now waits for the window to settle (40704cf).

## PRD edits needed

- Decision table: "Expo development build (EAS), sideloaded APK" becomes "Plain Kotlin Android app, Gradle debug APK, installed from the tablet's File Manager (no SIM: adb install is blocked)".
- Architecture: "Native module … Expo Modules API … EAS" paragraph rewritten for a single Kotlin app.
- Accounts: "One separate account per platform" becomes "Blinkit as a guest; Zepto on a separate audit account" (Zepto's search fails for guests). F2 keeps the login check for Zepto only. F3: Blinkit as guest forgets the location after a cold start, so the location is set through the app's picker at every PIN instead of saved as named addresses.
- F2: device is a Redmi Pad 2 on HyperOS 3 / Android 16 without a SIM; setup is File Manager install, Allow restricted settings, Accessibility on; the tablet runs in phone layout during a run, set once from a Mac over adb.
- Open questions: remove the Galaxy A71 line.
- Stock state: on Blinkit, when the exact search finds nothing, F7 opens the SKU's saved Blinkit product link in the app; "Out of stock" / "Notify me" there means listed, not in stock. Prospects gains a Blinkit link column per hero and competitor SKU, filled by step 1 from blinkit.com through a real browser profile. Zepto's OOS products sit in a block after the ranked grid and have no rank.
- Scope: v1 audits Blinkit and Zepto only. Instamart moves to open questions: its app hides the first grid column and search header from non-tool accessibility services and ignores accessibility swipes. Routes looked at and rejected: declaring the reader an accessibility tool (misrepresentation; Play Protect blocks non-tools that do it); Swiggy's official Instamart MCP (`search_products` has price, MRP, stock, rating and an `isPromoted` flag, but it is invite-only, "Third-party app development is not permitted at this time", lists "scraping … bulk catalogue export" as grounds for revoking access, takes no PIN and promises no app rank order); third-party web scrapers (no-website rule, terms risk); screenshot + OCR (possible, but paging still stalls). Revisit if Swiggy opens MCP access for this use.
