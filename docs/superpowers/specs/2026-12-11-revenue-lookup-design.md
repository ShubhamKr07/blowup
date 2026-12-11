# Revenue lookup: fill revenue for Prospects from allowed public pages

Part 3 of 4 (owner, 2026-12-11). Build order: 1 sweep to Prospects (done); 3 this spec; 2 sweep numbers into Leaderboard and Scorecard; 4 Established-track scoring.

## 1. Purpose

Part 1 adds brands to Prospects from category sweeps, but leaves revenue blank. Without Latest annual revenue (D), Decision shows `Add revenue`, Meets revenue bar and Ability to pay (R) stay blank, and the brand cannot be ranked. This part adds a command, run on this Mac, that looks each such brand up on public pages that allow automated reading, and writes what it finds into Prospects marked unconfirmed. The owner confirms or corrects it.

## 2. Sources and rules

Only these pages are read, in this order:

1. **Inc42 company page** `https://inc42.com/company/<slug>/`. One page carries the latest revenue with its financial year, the previous year's revenue or the growth, and the last funding date.
2. **Entrackr tag page** `https://entrackr.com/tags/<slug>`, then at most 2 of the brand's articles listed there (paths under `/fintrackr/`, `/news/`, `/snippets/`, `/exclusive/`, `/report/` or `/YYYY/MM/`) whose address mentions revenue, income, FY, profit or loss, in the page's order (newest first). Entrackr is also used when Inc42 cannot be reached.

Rules for every request:

- **robots.txt is obeyed.** It is fetched once per site per run by the script itself, with the user agent below (not `RobotFileParser.read()`, which would send Python's default agent), and given to `urllib.robotparser` to decide. A disallowed address is not requested. If robots.txt cannot be read (any answer other than the file, 404 and redirects included), nothing on that site is requested in that run.
- **Redirects** are not followed automatically. One redirect is followed only if it stays on the same site and robots.txt allows the new address; any other redirect counts as no page. A redirect to the site's home page (Inc42's answer for an unknown company) counts as a 404 (owner, 2026-12-11).
- **Honest user agent** `BlowUpRevenueResearch/0.1`. No browser imitation, no stealth, no rotating agents or addresses, no cookies, no logins.
- **At least 10 seconds between any two requests,** including robots.txt. At most 5 page requests per brand, redirect hops included.
- **No search pages.** Inc42 disallows addresses with `?`, Tofler disallows its search pages, so the brand's page is reached only by its slug (section 3).
- **Stop on refusal.** HTTP 403 or 429 from a site stops all further requests to that site in the run, and the run's summary says so.
- **Not used:** Tofler (its search is disallowed, and its basic pages cannot be found without a CIN from that search), Tracxn (disallows custom crawlers), any paywalled page, any LLM.

Built with Python's standard library only (`urllib.request`, `urllib.robotparser`, `re`, `html`, `json`). The pages are plain HTML; if a site ever needs JavaScript to show the figures, the script reports a miss rather than adding a browser.

## 3. Finding a brand's page

**Slug** from the Prospects Brand: lower case, `&` becomes `and`, every run of other characters that are not letters or digits becomes `-`, trimmed of `-` (`Dot & Key` gives `dot-and-key`, `The Derma Co` gives `the-derma-co`). If that page does not exist (HTTP 404, or a redirect to the home page), one second slug is tried: the first without a leading `the-`, or with `-` removed if there was no `the-`.

**Right company check:** a page counts only if its title (the HTML `<title>`, before the first ` — `, ` - ` or ` | `) equals the Brand, compared case-insensitively ignoring `&`/`and` and punctuation. Any other page is a miss. This stops a page for a different company with a similar name from being used. It cannot tell apart two companies with exactly the same name; that rare case is left to the owner's confirmation (section 5), which every figure needs anyway.

## 4. Reading the figures

All amounts are Rs crore. Lakh or million figures are ignored (miss).

Every match on the page is collected, not just the first. Only matches for the newest FY found on the page are kept; older years never fill Latest.

**Inc42 company page**, text with tags removed:

- Figures come only from the sentence `revenue of ₹<A> Cr in FY<yy>, an increase|a decrease of <g>% from FY<yy'> (₹<B> Cr)`. Latest = A, FY = yy; last year = B only if yy' = yy − 1, else last year is left blank.
- The summary line `Revenue: ₹<A> Cr+ (FY<yy>) ...` never fills revenue: on the live Minimalist page it showed Rs 448.3 Cr while the sentence and Entrackr's operating revenue showed about Rs 515 Cr, a different measure. When it differs from the sentence for the same FY it is noted in the source (section 5) so the owner is told. A page with only the summary gives nothing from Inc42.
- Two sentences for the same FY with different figures are a conflict and the page is a miss, unless one figure is the other rounded (515 and 514.8 agree; 517.6 and 517.4 do not); agreeing figures give the one with a previous year, then the more precise.

**Funding:** `Last funding: dd/mm/yyyy` gives Raised funding in last 24 months = `Y` if that date is within 730 days of today, else `N`. No date, no value.

**Entrackr article**, text with tags removed. An article counts only if its title contains the Brand (compared as in section 3). Matching sentences have the form
`<Brand> ... revenue ... Rs <A> crore in FY<yy> ... from Rs <B> crore in FY<yy'>` (the `from` part optional): the Brand must appear in the same sentence before `revenue`, and `revenue` and the first amount are at most 120 characters apart. This keeps out sentences about another company in a roundup article. Latest = A; last year = B only if yy' = yy − 1. `FY2025` and `FY25` are both read as FY25. Newest FY wins; two different figures for it in one article are a conflict and the article is a miss, unless one is the other rounded (a headline's `Rs 515 Cr` and the body's `Rs 514.8 crore`), as for Inc42. Funding is not read from Entrackr.

A figure is accepted only if Latest > 0, and last year > 0 when present, and the FY is between FY18 and the current FY.

## 5. Writing

Through the existing bridge (the Mac script holds `BRIDGE_URL` and `BRIDGE_SECRET` from `bridge/.env`, as the smoke test does), with one new op under the script lock:

- `{"op":"revenue"}` returns `todo`: brands on Prospects whose Latest annual revenue (D) and Revenue source (H) are both blank. The example row (row 5) and rows whose Brand starts with `Test:` are never listed.
- `{"op":"revenue","found":[...]}` writes each entry. Immediately before writing, under the lock, the bridge reads the brand's D, E, G and H again: if D or H is no longer blank (someone typed meanwhile), the whole entry is skipped as `changed`; otherwise only E and G cells that are still blank are filled. The lock does not stop a person typing in the fraction of a second between that read and the write; that window is accepted, as for the part 1 refresh. An entry is `{brand, latest, last, fy, funding, source}`; the bridge checks types (numbers above 0, funding `Y`/`N` or blank, source text) and that the brand is on Prospects, and returns `written` and `skipped` with reasons. Writes are RAW, in one batch.

What lands on the brand's row:

| Column | Value |
|---|---|
| D Latest annual revenue (Rs Cr) | Latest |
| E Last year's revenue (Rs Cr) | Last year, if found |
| G Raised funding in last 24 months? | Y / N, Inc42 only |
| H Revenue source | `Unconfirmed: Inc42 FY25 <page address>` or `Unconfirmed: Entrackr FY25 <article address>`, plus `; page also shows Rs <x> Cr` when section 4 saw two figures |

Growth (F), Meets revenue bar (O), Decision (Q) and Ability to pay (R) are formulas and update by themselves.

**A miss** writes only H: `Not found: Inc42, Entrackr (<date>)`. A miss means every source answered (a page, or HTTP 404) and none gave a valid figure. If the brand used up its 5 pages before every page was read, H reads `Not found: Inc42, Entrackr (<date>; page budget)` so the owner can tell it apart (owner, 2026-12-11). The command's MISS line lists what each address gave. Since todo lists only rows with H blank, a missed brand is not looked up again until the owner clears H.

**A retryable failure** (network error, timeout, HTTP 5xx, 403/429, robots.txt unreadable) writes nothing for the brand unless a figure was still found: if Inc42 cannot be reached, the Entrackr figure is used and its article is the link in H (owner, 2026-12-11). With no figure, a brand that hit a retryable failure stays in todo and is tried on the next run; it is never marked `Not found`. The command lists these brands separately. The same holds after a found figure: the owner confirms it by deleting `Unconfirmed: ` from H, or corrects D/E and H by hand.

The command prints one line per brand (found with figures and source, or missed with the reason) and a summary.

## 6. Errors

- A retryable failure for one brand (section 5) leaves that brand untouched; the run goes on.
- A refusal (403/429) also stops that site for the rest of the run (section 2); brands that still needed it are left untouched, so the next run tries them again.
- The bridge refusing the write (header changed, bad entry) prints the bridge's reason; nothing is written for the refused entries.

## 7. Sheet changes

- Data Dictionary rows for Prospects D, E, G and H: Filled by `You, or the revenue lookup (unconfirmed)`; Data source adds `Inc42 company page or Entrackr article (revenue lookup, unconfirmed until H no longer starts with 'Unconfirmed')`.
- No new columns.

## 8. Testing

Python `unittest` for the pure parts, on short made-up page snippets in the test file (no copied articles):

- slug rules and the second slug; the right-company title check (match, near-miss name, `&` vs `and`);
- Inc42 sentence form, summary line alone (no figure), both with different figures (noted), decrease, an older FY sentence before the newest one, two conflicting sentences for one FY, rounding agreement, a previous year that is not FY − 1, lakh ignored, no revenue;
- funding inside and outside 730 days, missing;
- Entrackr sentence with and without the `from` part, `FY2025`, amount too far from `revenue`, a roundup sentence about another company, an article whose title lacks the Brand;
- robots: a disallowed address is never requested, robots.txt is fetched with the script's user agent, robots unreadable means no requests; a redirect to another site or to a disallowed address is not followed;
- miss vs retry: all sources answered with no figure gives `Not found`; Inc42 unreachable with an Entrackr figure gives that figure; Inc42 unreachable without one, or Entrackr unreachable, writes nothing; redirect hops count toward the page budget;
- pacing: requests are at least 10 s apart (clock and sleep injected).

Node tests in `bridge/test/lib.test.js` for the bridge's pure part: todo excludes rows with D or H filled, the example row and `Test:` rows; an entry whose row gained D or H since todo is skipped as `changed`; E and G fill only when blank; a bad entry (not a number, unknown brand, duplicate brand in one call, FY outside FY18 to now) is refused with a reason; a miss writes only H.

Then a live run on today's five added brands (Dot & Key, Hyphen, Minimalist, The Derma Co, WishCare), with the result reported to the owner.

## 9. Out of scope

- Confirming figures automatically, or reconciling two sources.
- Parent companies: a brand whose filings are under a parent (for example a brand bought by a larger group) will often miss; the owner fills it.
- Scheduling: the command is run by hand (by the owner or Claude), for example after a sweep adds brands.
- Meta ads (M) and other screening fields.
