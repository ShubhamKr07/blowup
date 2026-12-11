# Revenue lookup: fill revenue for Prospects from allowed public pages

Part 3 of 4 (owner, 2026-12-11). Build order: 1 sweep to Prospects (done); 3 this spec; 2 sweep numbers into Leaderboard and Scorecard; 4 Established-track scoring.

## 1. Purpose

Part 1 adds brands to Prospects from category sweeps, but leaves revenue blank. Without Latest annual revenue (D), Decision shows `Add revenue`, Meets revenue bar and Ability to pay (R) stay blank, and the brand cannot be ranked. This part adds a command, run on this Mac, that looks each such brand up on public pages that allow automated reading, and writes what it finds into Prospects marked unconfirmed. The owner confirms or corrects it.

## 2. Sources and rules

Only these pages are read, in this order:

1. **Inc42 company page** `https://inc42.com/company/<slug>/`. One page carries the latest revenue with its financial year, the previous year's revenue or the growth, and the last funding date.
2. **Entrackr tag page** `https://entrackr.com/tags/<slug>`, then at most 2 of the brand's articles listed there whose address mentions revenue, FY, profit or loss (newest first).

Rules for every request:

- **robots.txt is obeyed.** It is read once per site per run with Python's `urllib.robotparser`. A disallowed address is not requested. If robots.txt cannot be read, nothing on that site is requested in that run.
- **Honest user agent** `BlowUpRevenueResearch/0.1`. No browser imitation, no stealth, no rotating agents or addresses, no cookies, no logins.
- **At least 10 seconds between any two requests,** including robots.txt. At most 5 page requests per brand.
- **No search pages.** Inc42 disallows addresses with `?`, Tofler disallows its search pages, so the brand's page is reached only by its slug (section 3).
- **Stop on refusal.** HTTP 403 or 429 from a site stops all further requests to that site in the run, and the run's summary says so.
- **Not used:** Tofler (its search is disallowed, and its basic pages cannot be found without a CIN from that search), Tracxn (disallows custom crawlers), any paywalled page, any LLM.

Built with Python's standard library only (`urllib.request`, `urllib.robotparser`, `re`, `html`, `json`). The pages are plain HTML; if a site ever needs JavaScript to show the figures, the script reports a miss rather than adding a browser.

## 3. Finding a brand's page

**Slug** from the Prospects Brand: lower case, `&` becomes `and`, every run of other characters that are not letters or digits becomes `-`, trimmed of `-` (`Dot & Key` gives `dot-and-key`, `The Derma Co` gives `the-derma-co`). If that page does not exist (HTTP 404), one second slug is tried: the first without a leading `the-`, or with `-` removed if there was no `the-`.

**Right company check:** a page counts only if its title (the HTML `<title>`, before the first ` — `, ` - ` or ` | `) equals the Brand, compared case-insensitively ignoring `&`/`and` and punctuation. Any other page is a miss. This stops a page for a different company with a similar name from being used.

## 4. Reading the figures

All amounts are Rs crore. Lakh or million figures are ignored (miss).

**Inc42 company page**, text with tags removed, first match wins:

1. Sentence form: `revenue of ₹<A> Cr in FY<yy>, an increase|a decrease of <g>% from FY<yy'> (₹<B> Cr)`. Latest = A, FY = yy, last year = B.
2. Summary form: `Revenue: ₹<A> Cr+ (FY<yy>) <+|->g% Prev. FY`. Latest = A, FY = yy, last year = A / (1 + g/100), rounded to 0.1.

When both are present and Latest differs, form 1 is used and the form 2 figure is noted in the source (section 5): Inc42 pages have been seen to show two different FY25 figures (for example operating revenue and total income), so the owner is told.

**Funding:** `Last funding: dd/mm/yyyy` gives Raised funding in last 24 months = `Y` if that date is within 730 days of today, else `N`. No date, no value.

**Entrackr article**, text with tags removed, first sentence matching:
`revenue ... Rs <A> crore in FY<yy> ... from Rs <B> crore in FY<yy'>` (the `from` part optional), where `revenue` and the first amount are at most 120 characters apart within one sentence. Latest = A, last year = B if present. `FY2025` and `FY25` are both read as FY25. Funding is not read from Entrackr.

A figure is accepted only if Latest > 0, and last year > 0 when present, and the FY is between FY18 and the current FY.

## 5. Writing

Through the existing bridge (the Mac script holds `BRIDGE_URL` and `BRIDGE_SECRET` from `bridge/.env`, as the smoke test does), with one new op under the script lock:

- `{"op":"revenue"}` returns `todo`: brands on Prospects whose Latest annual revenue (D) and Revenue source (H) are both blank. The example row (row 5) and rows whose Brand starts with `Test:` are never listed.
- `{"op":"revenue","found":[...]}` writes each entry, filling only cells that are still blank when written (a value someone typed meanwhile is kept). An entry is `{brand, latest, last, fy, funding, source}`; the bridge checks types (numbers above 0, funding `Y`/`N` or blank, source text) and that the brand is on Prospects, and returns `written` and `skipped` with reasons. Writes are RAW, in one batch.

What lands on the brand's row:

| Column | Value |
|---|---|
| D Latest annual revenue (Rs Cr) | Latest |
| E Last year's revenue (Rs Cr) | Last year, if found |
| G Raised funding in last 24 months? | Y / N, Inc42 only |
| H Revenue source | `Unconfirmed: Inc42 FY25 <page address>` or `Unconfirmed: Entrackr FY25 <article address>`, plus `; page also shows Rs <x> Cr` when section 4 saw two figures |

Growth (F), Meets revenue bar (O), Decision (Q) and Ability to pay (R) are formulas and update by themselves.

**A miss** writes only H: `Not found: Inc42, Entrackr (<date>)`. Since todo lists only rows with H blank, a missed brand is not looked up again until the owner clears H. The same holds after a found figure: the owner confirms it by deleting `Unconfirmed: ` from H, or corrects D/E and H by hand.

The command prints one line per brand (found with figures and source, or missed with the reason) and a summary.

## 6. Errors

- A network error, timeout or unexpected page for one brand is a miss for that brand only; the run goes on.
- A refusal (403/429) stops that site for the run (section 2); remaining brands are tried on the other site, and brands that got no answer at all are left untouched (no `Not found`), so the next run tries them again.
- The bridge refusing the write (header changed, bad entry) prints the bridge's reason; nothing is written for the refused entries.

## 7. Sheet changes

- Data Dictionary rows for Prospects D, E, G and H: Filled by `You, or the revenue lookup (unconfirmed)`; Data source adds `Inc42 company page or Entrackr article (revenue lookup, unconfirmed until H no longer starts with 'Unconfirmed')`.
- No new columns.

## 8. Testing

Python `unittest` for the pure parts, on short made-up page snippets in the test file (no copied articles):

- slug rules and the second slug; the right-company title check (match, near-miss name, `&` vs `and`);
- Inc42 sentence form, summary form, both with different figures, decrease, lakh ignored, no revenue;
- funding inside and outside 730 days, missing;
- Entrackr sentence with and without the `from` part, `FY2025`, amount too far from `revenue`;
- robots: a disallowed address is never requested (robotparser given a rules text), robots unreadable means no requests;
- pacing: requests are at least 10 s apart (clock and sleep injected).

Node tests in `bridge/test/lib.test.js` for the bridge's pure part: todo excludes rows with D or H filled, the example row and `Test:` rows; writes fill blanks only; a bad entry is refused with a reason; a miss writes only H.

Then a live run on today's five added brands (Dot & Key, Hyphen, Minimalist, The Derma Co, WishCare), with the result reported to the owner.

## 9. Out of scope

- Confirming figures automatically, or reconciling two sources.
- Parent companies: a brand whose filings are under a parent (for example a brand bought by a larger group) will often miss; the owner fills it.
- Scheduling: the command is run by hand (by the owner or Claude), for example after a sweep adds brands.
- Meta ads (M) and other screening fields.
