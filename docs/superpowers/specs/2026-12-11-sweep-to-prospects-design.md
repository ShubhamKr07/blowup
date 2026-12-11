# Sweep to Prospects: auto-add brands found by category sweeps

Part 1 of 4 (owner, 2026-12-11). Build order: 1 this spec; 3 revenue script (crawl4AI, allowed sources only); 2 sweep numbers into Leaderboard and Scorecard (hidden Sweep Search tab); 4 Established-track scoring. Each part gets its own spec and plan.

## 1. Purpose

Category sweeps (spec 2026-12-07) show which brands hold the top N results for a keyword at every PIN. The Leaderboard and Scorecard score only brands on Prospects, which a person fills by hand. This part closes the gap: after every complete sweep, brands that fit the agency's targets are added to Prospects, with the screening fields the sweep can supply.

The agency's targets are two kinds of brand:

- **Scale track (underdogs):** strong where they are seen, regularly, but seen at few PINs. The pitch is to grow them across PINs.
- **Hero SKU track (established brands):** seen at most PINs. The pitch is about how their hero products perform, not about growing the brand.

A sweep reads only the top N results for one keyword. A brand missing from them may still be sold at that PIN, below slot N or under another keyword. So the sweep only nominates. Every added brand still goes through the full audit, whose hero SKU stock checks run at every PIN. The Leaderboard's Biggest gap then decides the pitch: Distribution (not stocked there: expand) or Search visibility (stocked but ranked low: rank better).

## 2. Settings (Start Here, named ranges)

| Name | Default | Meaning |
|---|---|---|
| UD_MAX_COVER | 50% | Coverage at or below this can be an underdog; above it is Established. |
| UD_MIN_PINS | 2 | Strong PINs an underdog needs, and regular PINs a regularity level needs. |
| UD_TOP_SLOT | 5 | A slot numbered 1 to this is strong, organic or sponsored. Must not exceed TOPN. |
| REG_WINDOW | 60 days | Look-back for regularity only. |
| REG_MIN_RUNS | 5 | Runs a PIN must be strong in to count as regular ("more than 4"). |
| EST_MIN_RUNS | 2 | Complete runs of a keyword within WINDOW needed before a brand can be Established under it. |

WINDOW (30 days, existing) is the look-back for coverage and strong PINs.

## 3. Classification

Computed by the bridge (one pure function in `bridge/Lib.js`, node-tested), per brand x keyword x region, from Sweep Log rows with Read = `Complete` of sweep runs whose Runs row has Status (auto) = Complete, Done = Planned and Failed = 0 (every sweep since the all-or-nothing rule). Rows whose Brand is a marker (`(unmapped)`, `(ambiguous)`, `(check)`) are left out.

- **Read:** one PIN in one run.
- **Coverage:** reads where the brand holds any slot / reads, over runs of the keyword in the region dated within WINDOW days of the latest such run.
- **Strong PIN:** a PIN where the brand held a slot <= UD_TOP_SLOT in at least one of those reads.
- **Underdog:** coverage <= UD_MAX_COVER and strong PINs >= UD_MIN_PINS.
- **Established:** coverage > UD_MAX_COVER, over at least EST_MIN_RUNS runs of the keyword. With fewer runs, such a brand is Watch.
- **Regularity** of an underdog, over runs within REG_WINDOW days of the latest run in the region, first match wins:
  1. `Regular: same keyword`: at least UD_MIN_PINS PINs where the brand was strong in >= REG_MIN_RUNS runs of this keyword.
  2. `Regular: across keywords`: at least UD_MIN_PINS PINs where the brand was strong in >= REG_MIN_RUNS runs of any keywords of the same category.
  3. `Not picked up regularly`.

**Brand level (per region):** Track = `Hero SKU` if Established under any keyword; else `Scale` if a regular underdog under any keyword; else `Watch` if an underdog not picked up regularly, or above the coverage cap with too few runs; else none. Regularity shown is the best level reached under any keyword. Keywords lists the keywords that gave the track.

At one keyword a day across 10 keywords, a keyword repeats about every 10 days, so level 1 needs about 50 days of sweeps. Level 2 can be reached sooner.

## 4. Writing

The add is a full recalculation from Sweep Log, safe to run any number of times: it replaces Sweep Brands in full and makes Prospects match, so a failed or half-done add is repaired by the next run. It runs under the script lock the bridge already takes:

- after the bridge accepts a complete sweep Runs row (section 3's conditions);
- once a day from a time-driven trigger, as the retry.

Prospects rows are written in one batch (appended rows in one call, updated cells in one call).

**Sweep Brands tab (new, hidden, written by the bridge):** replaced in full on every run. Header row 1, data from row 2, columns A-H: Brand, Region, Track (auto), Regularity, Keywords, Coverage (highest among the Keywords listed), Strong PINs (distinct, across those keywords), Updated (latest Run ID used). One row per brand x region with a track (Watch included). Sweep Board shows Track and Regularity per brand by looking this tab up, so the board and Prospects never disagree.

**Prospects:** Scale and Hero SKU brands are added. Watch brands are not.

- **New brand** (no Prospects row with this Brand, compared case-insensitively): append a row with
  - Brand (as in Brands B), Category (Brands C), Regions to audit = the region;
  - On Blinkit? = Y;
  - Seen in a sponsored slot? = Y if any of its slots in the classified reads was sponsored, else N;
  - Hero SKU 1-5: its products by number of reads seen in, ties by better average slot, written as `<Product> <Size>` from Sweep Log K and L (the form the audit's SKU match accepts as exact);
  - Competitor 1-3: other brands (not markers) by number of the same reads they share with it, counting only brands whose median selling price per pack is within +/-50% of its median;
  - Status = `Added from sweep`. Status stays hand-set, as for every prospect: to audit the brand in the app's audit mode, set it to `Ready for audit` (the app offers only those rows). The app is not changed by this part;
  - the four new columns below.
- **Existing brand:** add the region to Regions to audit if missing; fill only blank cells among the fields above; always refresh Track (auto), Regularity and Sweep keywords. A cell a person typed is never overwritten.
- Revenue, growth, funding, Meta ads and the other screening fields stay blank. Prospects' Decision shows `Add revenue` until revenue is filled (part 3 fills it).
- The example row (row 5) and rows whose Brand starts with `Test:` are never touched.

**New Prospects columns** AR-AU (after AQ, the last used column), header in row 4 like the others:

| Column | Filled by | Meaning |
|---|---|---|
| Track (auto) | Bridge | `Scale`, `Hero SKU`, or blank when the latest sweeps no longer qualify it. |
| Track override | You | `Scale` or `Hero SKU`; wins over Track (auto). |
| Regularity | Bridge | As section 3. |
| Sweep keywords | Bridge | Keywords that gave the track, joined by `; `. |

The bridge's Prospects schema grows to AU and Sweep Brands joins its tab registry, so the existing header check covers both: a changed header refuses the add as it refuses any write today. The Data Dictionary gains rows for the six settings, the Sweep Brands tab and the four columns.

## 5. Errors

- Classification or Prospects writing failing must not refuse the sweep rows: the Runs row is accepted first, then the add runs; an error is written to the bridge's log and returned as a warning, and the daily trigger (or the next complete sweep) reruns the whole add.
- A brand with no Brands row cannot be added (it is a marker or unknown); it is skipped.
- Prospects header changed or missing: the add is skipped with a warning, rows are not written blindly (the bridge's existing header check).

## 6. Testing

Node tests for the pure classification and the Prospects row plan:

- coverage and strong PINs from fixture reads; incomplete runs, Partial rows and marker rows ignored;
- Established needs EST_MIN_RUNS runs (one run over the cap gives Watch);
- running the add twice gives the same Prospects and Sweep Brands (idempotent);
- underdog vs Established at the 50% boundary; strong PINs at UD_MIN_PINS - 1 and UD_MIN_PINS;
- regularity: level 1, level 2 only, neither; REG_WINDOW cut-off;
- brand level: Established under one keyword wins over Scale under another;
- prefill: hero SKU order and ties, competitors with the price band, sponsored Y/N;
- existing row: blanks filled, typed cells kept, region appended once, example and Test rows untouched;
- an end-to-end test: a complete sweep Runs row appends Sweep Log rows, then Prospects rows.

Then a smoke test against the real sheet with the fictional test PIN, removed afterwards.

## 7. Out of scope

- Revenue and funding (part 3), score changes (parts 2 and 4).
- Price per ml or gram for the competitor band: pack sizes vary too much to parse reliably; per pack is used.
- Filtering out platform private labels.
- Removing a Prospects row when a brand stops qualifying: Track (auto) goes blank, the row stays.
