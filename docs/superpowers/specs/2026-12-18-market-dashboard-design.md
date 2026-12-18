# Part 2 of 4: market dashboard

Status: approved by the owner, 2026-12-18, after a Codex adversarial review (findings 1, 3, 4 fixed below; finding 2 accepted as a known limit). Builds on part 1 (`2026-12-18-supabase-data-design.md`): the sweep pushes every run to the Supabase project `blinkit-data`.

## 1. What and why

The owner and a small team need to see, from anywhere, who owns Blinkit search for each category and keyword, where, and how: organic or paid, at what price and discount, and from which kind of dark store. The data is already in Supabase (`runs`, `results`, `pins`, `keywords`). This part adds a private web dashboard over it, plus the team and list administration the sheet used to provide.

Out of scope (later parts or not planned): prospect editing and scoring (parts 3 and 4), stock metrics, presence/rank metrics, searches that returned no results, dark mode, alerts or scheduled reports.

## 2. Decisions (owner, 2026-12-18)

| Decision | Choice |
|---|---|
| Audience | Owner plus a small team; invite-only email login with two roles, `admin` and `viewer` |
| Admin can | manage the team (add, remove, set role); edit the PIN and keyword lists; edit brand aliases |
| First screen | Who owns search, where (Overview tab) |
| Time | Free date range with presets; default last 7 days |
| Metric families | Share of search (plain headline plus position-weighted), ad pressure, price and discount, dark stores; plus the owner's three additions in section 5.4 |
| Thin data | Shown plainly, no thresholds or greying |
| Stock | Left out of part 2 (in-stock is `Y` on every search result; see 4.3) |
| Brand names | Auto-normalised, plus an admin-editable alias table |
| Approach | Metrics as SQL functions in Supabase; a static page only draws them (approach A) |
| Charts | Apache ECharts |
| Price | Compared per 100 ml or per 100 g, from the parsed pack size |
| Hosting | GitHub Pages (the repo `ShubhamKr07/blowup` is public; the data is not) |
| Build | All at once: one plan, one release |
| Mixed keyword sets | Keyword-balanced shares, like-for-like changes with a coverage label, latest-reading trends (4.4a); runs record their rotation cycle and the date menu offers "This cycle vs last cycle" |

## 3. Architecture

```
Mac sweep --push_run--> Supabase: runs, results, pins, keywords (part 1)
                                  team, brand_aliases, slots view, metric functions (part 2)
                                  row level security on every table
GitHub Pages: dashboard/ (static HTML + JS) --supabase-js, logged-in user--> metric functions
```

- Every metric is one SQL function (`public.m_*`) that takes the filters and returns a few aggregated rows. The page sends filters and draws what comes back; it never downloads raw rows except on the Explore tab (paged) and its CSV export.
- Functions are `security invoker` and `stable`, so they run with the logged-in person's permissions and row level security applies.
- The page holds only the project URL and the publishable key (public by design). The secret key stays on the Mac (part 1 custody rules unchanged).
- No build step: `dashboard/index.html` loads supabase-js v2 and ECharts 5 from a CDN at pinned versions with subresource-integrity hashes.

## 4. Data layer (migration `supabase/migrations/0002_dashboard.sql`)

### 4.1 Grains

- **Slot**: one `results` row, `(run_id, pin_code, keyword, slot)`, slot 1 to top N (10 today).
- **Search**: one `(run_id, pin_code, keyword)` with at least one slot. A search that returned nothing has no rows and is not counted (section 1, out of scope).
- **Top N**: new column `runs.top_n int` records the top N each run used (the 5 runs already pushed are set to 10, the value they used). The sweep writes it: `run_row` in `scrape/scheduled_sweep.py` adds the config's `top_n`, and `push_run`'s `on conflict` update list gains `top_n = excluded.top_n` (the insert already takes every run field). Every metric keeps only slots with `slot <= N`, where N = the smallest `top_n` among the runs in the filtered slots, so shares stay comparable if the setting changes later. `m_kpis` returns N and the header says "top N". A run with `top_n` null (none expected) counts as 10.
- **Cycle**: new column `runs.cycle int`, the number of the keyword rotation pass the run belongs to (owner decision 2026-12-18, option 6b light). The sweep already rotates through the active keywords in a fixed order (category rank, then keyword A to Z) with a cursor that wraps; it now also keeps a counter `cycle` in `state.json` that goes up by 1 each time the cursor wraps past the end of the list, and every run record carries the cycle it started in (`run_row` sends it; `push_run`'s `on conflict` list gains `cycle = excluded.cycle`). The 5 runs already pushed get cycle 0. A run cut short does not change this: its skipped keywords come round in the next cycle, as today.
- **Day**: the India date of the slot, `(observed_at at time zone 'Asia/Kolkata')::date`. All date filters and trend periods use it.

### 4.2 Brands

- `public.brand_key(text) returns text`, immutable: lower case, `&` becomes `and`, every character that is not a letter, digit or space removed, runs of spaces collapsed, trimmed. The same rule the sheet used (spec 2026-12-07 section 6). `Dot & Key`, `DOT & KEY` and `Dot and Key` all give `dot and key`.
- `public.brand_aliases (alias_key text primary key, brand text not null)`: maps a normalised key to the display name of the brand it belongs to, for cases the rule misses (e.g. `be minimalist` to `Minimalist`). `alias_key` must equal `brand_key(alias_key)` (check constraint).
- Displayed brand for a slot: the alias's `brand` if its key is in `brand_aliases`, otherwise the most frequent raw `brand` among all slots with that key (ties: alphabetically first). Computed in the view below. A slot with an empty brand shows as `(no brand)`.

### 4.3 The `slots` view

`public.slots` (security invoker) adds to every `results` column:

- `day` (4.1), `brand_key`, `brand_display` (4.2);
- `is_paid` = `sponsored` (null counts as false);
- `has_offer` = `offer` is not null and not empty. Not `selling price < MRP`: that is true for 104 of the 110 rows today (MRP is almost always struck through), so it says nothing about a promotion. The visible offer tag (e.g. `₹100 OFF`, `offer_type = percentage_off`) is the promotion signal;
- `discount_pct_calc` = `(mrp_rs - selling_price_rs) / mrp_rs` when both are present and `mrp_rs > 0`, else null;
- `pack_qty` and `pack_unit`: parsed from `size` by the pattern `^\s*(?:(\d+)\s*[x×]\s*)?(\d+(?:\.\d+)?)\s*(ml|l|g|kg)\s*$` (case-insensitive). `l` and `kg` are multiplied by 1000 and become `ml` and `g`; a leading `N x` multiplies the quantity. Anything else gives null for both. All 17 sizes seen today parse;
- `unit_price` = `selling_price_rs / pack_qty * 100` (price per 100 ml or per 100 g) when `pack_qty > 0`, else null.

Stock (`in_stock`, `inventory_units`) is not used: every one of the 110 rows today is in stock, because Blinkit lists in-stock items first, so an in-stock rate from search results would always read about 100%.

### 4.4 Filters

Every metric function takes one argument `f jsonb`:

| Key | Type | Meaning |
|---|---|---|
| `from`, `to` | `YYYY-MM-DD` | India dates, inclusive; required |
| `regions`, `pins`, `categories`, `keywords`, `merchant_types` | text arrays | empty or missing = all |
| `cycle` | integer | optional; when present, the current period is the runs of that cycle and the previous period is the runs of cycle − 1, and `from`/`to` are not required (they are ignored) |

`public.filtered_slots(f jsonb) returns setof public.slots` applies them. A malformed `f` (missing dates without `cycle`, `from` after `to`, range over 366 days, a `cycle` that is not a whole number) raises an error with a plain message.

The **highlighted brand** is not a filter: it never enters a denominator. The page colours it and greys the rest. Only `m_sos_trend` takes brands, to choose which lines to return.

**Previous period**: the same number of days immediately before `from` (or cycle − 1 when `cycle` is given). KPI functions return both periods.

### 4.4a Mixed keyword sets (owner decision 2026-12-18)

The sweep searches about 4 keywords a day, so a pass over all active keywords takes about 18 days, and two date ranges usually cover different keywords. Without care, a pooled number moves just because a different mix of keywords was searched. Four rules handle it:

1. **Keyword-balanced shares.** A share whose denominator is "all slots" is computed per keyword first, then averaged over the keywords in the filtered slots, each keyword counting once: share = mean over keywords k of (numerator slots in k ÷ all slots in k). Weighted SoS likewise: mean over k of (Σ 1/slot over the brand's slots in k ÷ Σ 1/slot over all slots in k). Applies to SoS, organic SoS, paid SoS, weighted SoS (all `m_sos_*`), and the KPI tiles paid share of top N and express share. Organic + paid still add up to SoS, and all brands' SoS still add up to 100%, so `Other` stays exact. Per-keyword metrics (ad pressure by keyword, pack size), brand-internal ratios (ad dependence, ad intensity, promotion mix, a brand's express share, discount) and share of paid slots stay as defined in 4.5; price index is already weighted per keyword.
2. **Like-for-like changes.** A change against the previous period is computed only on the **matched pairs**: keyword × PIN pairs with at least one search in both periods. Both sides of the change use those pairs (and rule 1); the headline value itself uses every slot of the current period. If there are no matched pairs, the change is empty and the tile says "no overlap with the previous period". Count tiles (searches, slots, brands seen) show no change at all, because the rotation, not the market, drives them.
3. **Coverage label.** Every change shows its basis: "vs previous 7 days, on 9 of 28 keywords (180 of 560 keyword × PIN pairs)". `m_kpis` returns matched and current keyword and pair counts.
4. **Trend = latest reading per keyword.** Each point of `m_sos_trend` (day or ISO week end, as in 4.5) uses, for every keyword × PIN pair, its latest search in the window of R days ending on that point, then rule 1. R = the length in days (first run day to last run day, inclusive) of the latest completed cycle; 18 until a cycle has completed. Points therefore look back up to R − 1 days before `from`. Each point also returns how many keywords it covers.

With one keyword filtered, every rule gives the same result as the plain definition.

### 4.5 Metric functions

Ratios are returned as numbers between 0 and 1 (the page formats them). Every function returns the counts behind each ratio too, so tooltips and the table view can show them.

| Function | Returns (one row per …) | Definition |
|---|---|---|
| `m_kpis(f)` | one row | current period: searches; slots; distinct brands; top N (4.1); paid share of top N and express share (keyword-balanced, 4.4a rule 1). Changes: paid share and express share, like for like (rule 2), with matched/current keyword and pair counts (rule 3) |
| `m_sos_by_brand(f)` | brand | `slots`, `organic_slots`, `paid_slots`; **SoS** = brand slots ÷ all slots; organic SoS and paid SoS on the same denominator (they add up to SoS); **weighted SoS** = Σ 1/slot over the brand's slots ÷ Σ 1/slot over all slots; all four keyword-balanced (4.4a rule 1); the slot counts are plain totals |
| `m_sos_by_region(f)` | brand × region, or brand × PIN when exactly one region is filtered | SoS within that region or PIN, keyword-balanced within the cell (4.4a rule 1) |
| `m_sos_trend(f, brands text[])` | period × brand | SoS per India day when the range is 31 days or less, else per ISO week (Monday start, point at the week's end), each point from the latest reading per keyword × PIN in the R days ending there (4.4a rule 4), plus the keywords covered; brands = the given list (the page sends the top 5 plus the highlighted brand); with `cycle` given, the points are the days of that cycle |
| `m_ad_pressure_by_keyword(f)` | keyword (with its category) | searches; **paid share of top N** = paid slots ÷ slots; **paid #1 rate** = searches whose slot 1 is paid ÷ searches |
| `m_paid_by_brand(f)` | brand | paid slots; **share of paid slots** = brand paid slots ÷ all paid slots; **ad dependence** = brand paid slots ÷ brand slots |
| `m_brand_ad_intensity_by_region(f)` | brand × region | **ad intensity** = brand paid slots ÷ brand slots in that region; share of paid slots in that region |
| `m_promotion_mix(f)` | brand × region | brand slots split four ways: paid ad only, offer only (`has_offer`, not paid), both, neither |
| `m_discount_by_brand(f)` | brand | listings with a discount value; median, 25th and 75th percentile, min and max of `discount_pct_calc` |
| `m_price_index(f)` | brand × unit (`ml` or `g`) | for each keyword k: brand median `unit_price` ÷ median `unit_price` of all slots in k with the same unit; **price index** = those ratios averaged with weights = the brand's priced slots in k; also median unit price and the count of slots left out (no parsed size or no price) |
| `m_pack_size(f)` | keyword × region, or keyword × PIN when one region is filtered | **most common pack size** (`pack_qty` + `pack_unit`; the raw `size` text when unparsed) and its share of that cell's slots; ties: the smaller pack |
| `m_brand_pack_size(f)` | brand × keyword | the brand's most common pack size and its share of the brand's slots there |
| `m_dark_store_mix(f)` | brand | slots by `merchant_type` (express, longtail, super_longtail, other); **express share** = express slots ÷ brand slots; **store reach** = distinct express stores where the brand appears ÷ distinct express stores seen in the filtered slots |
| `m_stores_by_pin(f)` | PIN × store | region, `merchant_store_id`, `merchant_type`, searches, slots, first and last India day seen |
| `m_explore(f, page int, page_size int)` | slot | the filtered slots, newest first, with every column the CSV has today plus `brand_display`, `day`, `unit_price`; `page_size` at most 500 |
| `m_filter_options(f)` | one row | the distinct regions, PINs, categories, keywords and merchant types in the date range, for the filter menus |
| `m_data_as_of()` | one row | latest `runs.pushed_at` |

Brand rows are ordered by slots, descending; the page shows the top 12 and folds the rest into `Other` (computed by the page from the same rows, so `Other` adds up exactly).

### 4.6 Team and access

- `public.team (email text primary key check (email = lower(email)), role text not null check (role in ('admin','viewer')), added_at timestamptz not null default now())`.
- `public.is_member()` and `public.is_admin()`: `security definer`, `stable`, `set search_path = ''`, true when `lower(auth.email())` is in `team` (with role `admin` for the second). Security definer so policies can call them without recursive row level security on `team`.
- Row level security is switched on explicitly for the two new tables (`alter table public.team enable row level security`, same for `brand_aliases`); part 1 switched it on only for its four tables. All privileges on `team` and `brand_aliases` are revoked from `anon` and `public`; `authenticated` gets `select, insert, update, delete` and the policies below decide.
- Policies:
  - `select` for `is_member()` on `runs`, `results`, `pins`, `keywords`, `brand_aliases`, `team`;
  - `insert`, `update`, `delete` for `is_admin()` on `pins`, `keywords`, `brand_aliases`, `team`;
  - nothing on `runs`/`results` writes: only the Mac's `push_run` writes them (service role, unchanged).
- Trigger on `team`: refuses any change that would leave no admin, so the team can never lock itself out. Known limit (owner accepted, Codex finding 2): two admins demoting or removing each other in the same instant can both pass the check; recovery is to re-add an admin from the Supabase dashboard.
- Removing a person's `team` row cuts their access at once: every policy checks `team` on every query, even while they are still logged in.
- **Login**: email magic link (`signInWithOtp`). Strangers cannot create accounts, through a Supabase Auth "before user created" hook. Even if the hook were off, a non-member sees nothing (row level security).
- **Hook contract** (Supabase docs, Auth Hooks > Before User Created). `public.hook_before_user_created(event jsonb) returns jsonb`, in the migration: `language plpgsql`, `security definer`, `set search_path = ''`. It reads `lower(event->'user'->>'email')`; if that email is in `public.team` it returns `'{}'::jsonb` (allow); otherwise it returns `{"error": {"http_code": 403, "message": "This email is not on the team. Ask an admin to add you."}}` (refuse; Supabase does not create the user or send an email). Grants: `grant execute ... to supabase_auth_admin`; `revoke execute ... from authenticated, anon, public`. Switching it on is a dashboard setting the owner makes once (Authentication > Hooks > Before User Created > Postgres function `public.hook_before_user_created`).
- **Release check for the hook**: before the dashboard is announced, and after any change to auth settings, a sign-up attempt with an email that is not in `team` must come back with the 403 message above. If it signs up instead, the release stops until the hook is on.
- The owner's email is inserted as the first admin with `execute_sql` during setup; it never appears in the repo (public).
- **Login emails use Supabase's built-in sender** (owner decision, 2026-12-18: only a user or two will log in). It delivers only to members of the Supabase organization (HexaOne); every other address fails with `email_address_not_authorized`, and it sends only a few emails per hour across the project (Supabase docs, Auth > Custom SMTP). So a person needs both a `team` row and HexaOne membership to get a login email. Sessions refresh automatically, so a logged-in person rarely needs another email. If logins outside HexaOne are needed later, connect a custom SMTP sender (e.g. Resend, which needs a verified domain); no code changes.
- Login is by the emailed link only (owner, 2026-12-18): Supabase allows editing the email template, which a 6-digit code needs (`{{ .Token }}`), only with a custom SMTP sender. The page's code form stays hidden; if a custom SMTP sender is added later, add `{{ .Token }}` to the Magic Link template and show the form again.
- Auth settings set in the Supabase dashboard by the owner: Site URL and redirect URL = the GitHub Pages URL; the hook enabled; sessions kept long (default refresh) so teammates rarely need a new email.
- `anon` (logged out) can execute the metric functions but gets `permission denied`, because `brand_aliases` is closed to `anon` and the `slots` view reads it. `push_run` stays revoked from everyone but the service role.

### 4.7 List administration

- Pins: add a PIN (6 digits, region, city, area), edit its region, city and area, switch `search` on or off. Keywords: add (keyword, category), switch `active` on or off, change a category's rank (sets `category_rank` on every keyword in that category in one update).
- The sweep reads these lists at the start of each run (part 1); changes apply from the next run. The portal's local exclude ticks (part 1) still work on top.
- Brand aliases: add or remove a mapping; the page shows the raw names grouped under each displayed brand so the admin can spot variants.

## 5. The dashboard (`dashboard/`)

### 5.1 Frame

- Login screen (email, "Send link"); after login, the tabs below. Admin tab only for admins (row level security enforces it regardless).
- **One filter row** above every tab: date range (presets 7, 30, 90 days, All, and **This cycle vs last cycle**; custom from–to), region, PIN, category, keyword, store type, highlight brand. The cycle preset sends `cycle` = the latest cycle (usually still in progress), so it compares the keywords searched so far in this pass with the same keywords last pass. Category is a first-class filter (owner asked, 2026-12-18): it narrows every tab, and with one category picked the keyword menu lists only that category's keywords. Filters live in the URL query string, so a copied link opens the same view.
- Header: "Data as of <latest push, India time>", the period comparison wording ("vs previous 7 days" or "cycle 12 vs cycle 11") and its coverage (4.4a rule 3).
- All dates and times in India time.

### 5.2 Tabs and charts

| Tab | Chart | Metric (4.5) | Why this form |
|---|---|---|---|
| Overview | KPI row: stat tiles with change vs previous period | `m_kpis` | a handful of headline numbers is a KPI row, not a chart |
| Overview | Ranked horizontal stacked bar (organic, paid), top 12 + Other; weighted SoS as a tick on the same % axis | `m_sos_by_brand` | bars on one baseline compare exactly; the stack shows how much share is bought; the tick shows a brand buried low in the top N |
| Overview | Heatmap brand × region (or PIN), one hue, darker = more | `m_sos_by_region` | "where" is a grid question |
| Overview | Line chart, highlighted brand in colour, top 5 in grey | `m_sos_trend` | trend is a line's job; emphasis keeps one story readable |
| Ad pressure | Ranked horizontal bars of paid share by keyword; paid #1 rate in the table beside it | `m_ad_pressure_by_keyword` | ranking shows the pay-to-play keywords |
| Ad pressure | Ranked horizontal bars of share of paid slots (top ad buyers) | `m_paid_by_brand` | who is spending |
| Ad pressure | Scatter organic SoS (x) vs paid SoS (y), lines at the medians; highlighted brand in colour, top 5 labelled, rest grey | `m_sos_by_brand` | high paid, low organic (top left) = renting visibility it can't earn |
| Ad pressure | Heatmap brand × region of ad intensity | `m_brand_ad_intensity_by_region` | owner addition 1; same grid reading as SoS by region |
| Ad pressure | 100% stacked horizontal bar per brand: paid only, offer only, both, neither; region picks the rows | `m_promotion_mix` | owner addition 2: several wholes on one shared axis |
| Price | Box plot of discount per brand (top 12) | `m_discount_by_brand` | spread matters as much as the median |
| Price | Diverging bar around 1.0 of price index per brand (cheaper left, premium right), one chart per unit | `m_price_index` | above/below a baseline is a diverging job |
| Price | Table keyword × region (or PIN): most common pack size and its share; brand view below it | `m_pack_size`, `m_brand_pack_size` | owner addition 3: the value in each cell is a label, not a magnitude, so a table |
| Dark stores | 100% stacked horizontal bar per brand by store type; express share and store reach in the table | `m_dark_store_mix` | several wholes on one axis |
| Dark stores | Table PIN × store: type, searches, slots, first/last seen | `m_stores_by_pin` | identities and counts, a table |
| Explore | Paged slot table; CSV download of the whole filtered set (at most 50,000 rows, paged requests) | `m_explore` | checks any number back to the raw slots |
| Admin | Team, Lists, Brand aliases forms | 4.6, 4.7 | admins only |

### 5.3 Standards every chart follows

- Title states the metric and the filter context; an ⓘ shows the definition from section 4.5 (one dictionary object in `dashboard/metrics.js`, its text copied from this spec).
- Hover tooltip with the exact value and the counts behind it; a "Table" toggle shows the same rows as a table; a CSV download of those rows.
- Colour by job: one blue ramp for magnitude; organic = dark blue, paid = light blue of the same hue, plus a hatch texture on paid for colour-blind readers and print; a highlighted brand in an accent colour with all others grey; never more than 8 categorical colours; never two y-axes. The palette is checked with the dataviz validator script (lightness, contrast, colour-blind separation) before release.
- Empty state ("No searches in this range"), loading state and an error message per chart; an expired session returns to the login screen with the filters kept in the URL.
- Works on a phone width (charts stack in one column).
- Numbers: shares as percent with 1 decimal; prices as ₹ with no decimals; counts with thousands separators.

### 5.4 Owner's metric additions (evaluated)

1. **Most common pack size in a PIN**: feasible (sizes are clean and parse). Defined per keyword, because a "most common size" across serums and face washes means nothing. Shown as a table (cell value is a label). Also per brand, to see which pack a brand pushes where.
2. **Ad intensity by region for a brand**: feasible. Ad intensity = brand paid slots ÷ brand slots in a region (how much of its visibility is paid there); share of paid slots by region is returned too. Heatmap brand × region.
3. **Sponsorship type (ad slot or discount offer) by region**: feasible with one caveat. Paid = Blinkit's sponsored flag. "Discount offer" = the listing shows an offer tag, not merely a price below MRP (true almost everywhere). The ad format itself cannot be split further today: every sponsored row has the same `ad_type` (`monet_product_listing`).

## 6. Deployment

- `.github/workflows/pages.yml`: on push to `main` touching `dashboard/**`, upload `dashboard/` as the Pages artifact and deploy (GitHub's official Pages actions). Pages source = GitHub Actions (owner turns it on in repo settings).
- `dashboard/config.js` holds `SUPABASE_URL` and the publishable key; both are public by design.
- The migration is applied through the Supabase connector, as in part 1.

## 7. Failure handling

- Supabase paused (free plan): every chart shows "Database is paused or unreachable"; the owner restores it from the Supabase dashboard.
- A function error: that chart shows the plain error message; other charts keep working.
- Session expired: back to the login screen, filters kept.
- Non-member logs in (hook off or bypassed): every chart is empty and a banner says "Your email is not on the team; ask an admin."
- Admin edit refused by row level security (role changed meanwhile): the form shows "Only admins can change this" and reloads the role.

## 8. Testing

1. `supabase/tests/dashboard_checks.sql`, rerunnable like part 1's checks: inserts a small fixture run under a test run ID (two PINs, two keywords, known brands, paid flags, offers, sizes, stores), asserts every metric function's output against hand-computed values (including weighted SoS, paid #1 rate, price index, most common pack size with a tie, promotion mix, store reach, the day/week trend switch, brand aliasing), then deletes the fixture. Run in a throwaway local Postgres 18 during the build and once live.
2. Access checks (local Postgres with Supabase-like roles, then live): a member reads; a non-member and `anon` read nothing from every table and function; a viewer's insert on `pins` is refused; an admin's succeeds; removing the last admin is refused; `push_run` still works for the service role and nobody else; every table in `public` has row level security on (`pg_class.relrowsecurity` true for all of them, checked by query, so a table added later without it fails the check); the hook function returns `{}` for a team email and the 403 error for any other, and only `supabase_auth_admin` can execute it.
2b. Mixed keyword sets (4.4a): a fixture with keyword A in both periods and keyword B only in the current period gives a change computed on A alone and the coverage counts 1 of 2 keywords; a brand strong in B gets SoS = mean of its per-keyword shares, not the pooled ratio; brand SoS values add up to 1; a trend point picks the latest search per keyword × PIN inside R days; R falls back to 18 with no completed cycle; `cycle` in `f` selects cycle and cycle − 1; the sweep selftest checks the cycle counter goes up exactly when the cursor wraps and `run_row` carries it.
2a. Top N: a fixture run with `top_n` 5 next to one with 10 makes every metric count slots 1-5 only for that range; `push_run` stores `top_n` and updates it on a re-push; the sweep selftest checks `run_row` carries `top_n`.
3. Filter validation: malformed `f` gives the plain errors in 4.4.
4. Page: opened in a browser against the live project with the owner's login; each tab renders without console errors at desktop and phone widths; a screenshot of each tab is checked by eye for label collisions; the palette passes the validator.
5. Deploy: the Pages URL loads; the owner receives the login email and signs in with both the link and the code; a non-member email is refused at sign-up with the hook's 403 message (the release check in 4.6).

## 9. Limits

- Free plan: 500 MB and pause after a week idle (part 1).
- Login emails reach only HexaOne organization members, a few per hour; adding a login outside HexaOne needs a custom SMTP sender first.
- The page's code is public (public repo); only data access is protected.
- Thin data is shown plainly (owner decision): with few runs, one search can swing a share a lot; the KPI row's search count shows how much a view rests on.
