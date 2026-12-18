'use strict';
// Definitions shown behind each chart's info icon. The text is copied from spec section 4.5
// (docs/superpowers/specs/2026-12-18-market-dashboard-design.md); change the spec first, then this file.
const METRIC_DEFS = {
  kpis:
    'Searches: distinct (run, PIN, keyword) with at least one slot. Slots: product positions 1 to top N. ' +
    'Brands: distinct brands. These three show no change, because the keyword rotation, not the market, drives them. ' +
    'Paid share of top N: paid slots divided by slots. Express share: slots served by an express dark store divided by ' +
    'all slots. Both are computed per keyword first and then averaged over the keywords, each keyword counting once, so a ' +
    'different mix of keywords does not move them. The change is like for like: it uses only the keyword x PIN pairs ' +
    'searched in both periods (this period against the same number of days before it, or cycle against cycle - 1). The ' +
    'line under the tiles says how many keywords and pairs that covers; with none in common there is no change.',
  sos_by_brand:
    'Share of search (SoS) = the brand\'s slots divided by all slots, computed per keyword first and then averaged over ' +
    'the keywords in the filter, each keyword counting once (so brands add up to 100% and a different mix of keywords ' +
    'does not move the shares). Organic SoS and paid SoS use the same denominator, so they add up to SoS. The black tick is the weighted SoS = the sum of 1/slot over the brand\'s ' +
    'slots divided by the sum of 1/slot over all slots: it rewards high positions, so a tick left of the bar means ' +
    'the brand sits low in the top N. The top 12 brands are shown; the rest are folded into Other.',
  sos_by_region:
    'SoS within that region (or within that PIN when exactly one region is filtered): the brand\'s slots in the ' +
    'region divided by all slots in the region, per keyword first and then averaged over the region\'s keywords. ' +
    'Darker = more.',
  sos_trend:
    'SoS per India day when the range is 31 days or less, otherwise per ISO week (a point at the week\'s end). Each point ' +
    'uses, for every keyword x PIN pair, its latest search in the window of days ending on that point (the length of the ' +
    'latest completed rotation cycle, 18 days until one has completed), then the same per-keyword averaging; the window ' +
    'reaches back before the start of the range, and the tooltip says how many keywords a point covers. The highlighted ' +
    'brand is in colour; the top 5 brands are the other lines.',
  ad_pressure_by_keyword:
    'Paid share of top N = paid slots divided by slots, per keyword. Paid #1 rate = searches whose slot 1 is a paid ' +
    'ad divided by searches. Paid = Blinkit\'s sponsored flag.',
  paid_by_brand:
    'Share of paid slots = the brand\'s paid slots divided by all paid slots. Ad dependence = the brand\'s paid ' +
    'slots divided by the brand\'s slots.',
  organic_vs_paid:
    'Each dot is a brand: organic SoS (x) against paid SoS (y), on the same denominator. Dashed lines are the ' +
    'medians. High paid and low organic (top left) = renting visibility it cannot earn.',
  ad_intensity_by_region:
    'Ad intensity = the brand\'s paid slots divided by the brand\'s slots in that region: how much of its ' +
    'visibility there is bought. Darker = more.',
  promotion_mix:
    'The brand\'s slots in the chosen region split four ways: paid ad only, offer only (an offer tag such as ' +
    '"Rs 100 OFF", not paid), both, neither. A price below MRP is not an offer: it is true for almost every listing.',
  discount_by_brand:
    'Discount = (MRP - selling price) / MRP, over the listings that have both. The box is the 25th to 75th ' +
    'percentile with the median inside; the whiskers are the minimum and maximum.',
  price_index:
    'For each keyword: the brand\'s median price per 100 ml (or per 100 g) divided by the median of all slots in that ' +
    'keyword with the same unit. The price index is those ratios averaged, weighted by the brand\'s priced slots in ' +
    'each keyword. 1.00 = market median; below = cheaper, above = premium. Slots with no parsed pack size or no ' +
    'price are left out (counted in the tooltip).',
  pack_size:
    'The most common pack size per keyword and region (or PIN when one region is filtered), and its share of ' +
    'that cell\'s slots. Ties go to the smaller pack. Sizes that do not parse show the raw text.',
  brand_pack_size:
    'The brand\'s most common pack size per keyword, and its share of the brand\'s slots for that keyword. ' +
    'Ties go to the smaller pack.',
  dark_store_mix:
    'The brand\'s slots by store type: express, longtail, super longtail, other. Express share = express slots ' +
    'divided by the brand\'s slots. Store reach = distinct express stores where the brand appears divided by ' +
    'distinct express stores seen in the filtered slots.',
  stores_by_pin:
    'Every store seen at each PIN: its type, how many searches and slots it served, and the first and last India ' +
    'day it was seen.',
  explore:
    'The filtered slots, newest first, exactly as stored (plus brand, day and price per 100 ml or 100 g). ' +
    'Use it to check any number back to the raw slots.',
};

if (typeof module !== 'undefined') module.exports = { METRIC_DEFS };
if (typeof window !== 'undefined') window.METRIC_DEFS = METRIC_DEFS;
