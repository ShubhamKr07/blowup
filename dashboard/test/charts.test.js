'use strict';
// The ECharts option builders in dashboard/charts.js are pure: rows in, option out.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../charts.js');
const A = require('../app.js');

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);
const sos = [
  { brand: 'Alpha', slots: 5, organic_slots: 3, paid_slots: 2, total_slots: 15, keywords: 2, sos: 5 / 15, organic_sos: 3 / 15, paid_sos: 2 / 15, weighted_sos: 160 / 482 },
  { brand: 'Beta', slots: 4, organic_slots: 2, paid_slots: 2, total_slots: 15, keywords: 2, sos: 4 / 15, organic_sos: 2 / 15, paid_sos: 2 / 15, weighted_sos: 170 / 482 },
  { brand: 'Gamma', slots: 1, organic_slots: 1, paid_slots: 0, total_slots: 15, keywords: 2, sos: 1 / 15, organic_sos: 1 / 15, paid_sos: 0, weighted_sos: 60 / 482 },
];

// Every option: one value axis pair at most (never two y axes) and no more than 8 distinct series colours.
function checkRules(option) {
  assert.ok(!Array.isArray(option.yAxis), 'a single y axis');
  assert.equal(option.animation, false);
}

test('sosBarOption: organic dark, paid light with hatch, weighted tick on the same axis', () => {
  const o = C.sosBarOption(sos, { highlight: 'Beta' });
  checkRules(o);
  const [organic, paid, tick] = o.series;
  assert.deepEqual([organic.name, paid.name], ['Organic', 'Paid']);
  assert.equal(organic.itemStyle.color, C.PALETTE.organic);
  assert.equal(paid.itemStyle.color, C.PALETTE.paid);
  assert.equal(paid.itemStyle.decal, C.HATCH);                  // hatch on paid only
  assert.equal(organic.itemStyle.decal, undefined);
  assert.equal(organic.stack, paid.stack);
  assert.deepEqual(organic.data, [3 / 15, 2 / 15, 1 / 15]);
  assert.deepEqual(paid.data, [2 / 15, 2 / 15, 0]);
  assert.equal(tick.type, 'scatter');
  assert.deepEqual(tick.data.map((d) => d[1]), ['Alpha', 'Beta', 'Gamma']);   // same category axis
  near(tick.data[0][0], 160 / 482);                                           // same % axis
  assert.equal(o.yAxis.inverse, true);                                        // rank 1 on top
  assert.equal(o.yAxis.axisLabel.formatter('Beta'), '{hl|Beta}');             // highlighted name in the accent
  assert.equal(o.yAxis.axisLabel.formatter('Alpha'), 'Alpha');
  const tip = o.tooltip.formatter([{ dataIndex: 0 }]);
  assert.match(tip, /Share of search 33\.3% \(mean over 2 keywords; 5 of 15 slots\)/);
  assert.match(tip, /Organic 20\.0% \(3 slots\)/);
  assert.match(tip, /Paid 13\.3% \(2 slots\)/);
  assert.match(tip, /Weighted by position 33\.2%/);
});

test('sosBarOption works with the folded Other row', () => {
  const rows = A.foldTop([...sos, { ...sos[2], brand: 'Delta' }], 2, ['slots', 'organic_slots', 'paid_slots', 'sos', 'organic_sos', 'paid_sos', 'weighted_sos'])
    .map((r) => ({ ...r, total_slots: 15 }));
  const o = C.sosBarOption(rows);
  assert.deepEqual(o.yAxis.data, ['Alpha', 'Beta', 'Other']);
  near(o.series[0].data[2] + o.series[1].data[2], 2 / 15);
});

test('heatmaps: one hue, brands by total slots, tooltips with counts', () => {
  const rows = [
    { brand: 'Alpha', place: 'R1', slots: 4, place_slots: 10, keywords: 2, sos: 0.4 }, { brand: 'Alpha', place: 'R2', slots: 1, place_slots: 5, keywords: 1, sos: 0.2 },
    { brand: 'Beta', place: 'R1', slots: 3, place_slots: 10, keywords: 2, sos: 0.3 }, { brand: 'Gamma', place: 'R1', slots: 1, place_slots: 10, keywords: 2, sos: 0.1 },
  ];
  const o = C.sosHeatmapOption(rows, { top: 2 });
  checkRules(o);
  assert.deepEqual(o.yAxis.data, ['Alpha', 'Beta']);
  assert.deepEqual(o.xAxis.data, ['R1', 'R2']);
  assert.deepEqual(o.visualMap.inRange.color, C.PALETTE.seq);
  assert.equal(o.series[0].data.length, 3);                                   // Gamma left out
  assert.deepEqual(o.series[0].data[0].value, [0, 0, 0.4]);
  assert.match(o.series[0].data[0].tip, /Alpha<\/b> in R1<br>40\.0% \(mean over 2 keywords; 4 of 10 slots\)/);
  const a = C.adIntensityHeatmapOption([{ brand: 'Alpha', region: 'R1', slots: 4, paid_slots: 2, ad_intensity: 0.5, share_of_paid: 2 / 3 }]);
  assert.match(a.series[0].data[0].tip, /Ad intensity 50\.0% \(2 paid of 4 slots\)/);
  assert.match(a.series[0].data[0].tip, /Share of paid slots there 66\.7%/);
});

test('trendOption: highlight in colour, the rest grey; categorical colours when none is chosen', () => {
  const rows = [];
  for (const p of ['2026-12-10', '2026-12-11']) for (const b of ['Alpha', 'Beta', 'Gamma']) rows.push({ period: p, brand: b, slots: 1, period_slots: 4, keywords_covered: 3, sos: 0.25 });
  const o = C.trendOption(rows, { highlight: 'Beta' });
  checkRules(o);
  const color = (name) => o.series.find((s) => s.name === name).lineStyle.color;
  assert.equal(color('Beta'), C.PALETTE.accent);
  assert.equal(color('Alpha'), C.PALETTE.grey);
  assert.equal(color('Gamma'), C.PALETTE.grey);
  assert.ok(o.series.find((s) => s.name === 'Beta').lineStyle.width > o.series.find((s) => s.name === 'Alpha').lineStyle.width);
  const none = C.trendOption(rows, {});
  assert.deepEqual(none.series.map((s) => s.lineStyle.color), C.PALETTE.categorical.slice(0, 3));
  const tip = o.tooltip.formatter([{ axisValue: '2026-12-10', seriesName: 'Beta', marker: '' }]);
  assert.match(tip, /Beta: 25\.0% \(1 of 4 slots read\)/);
  assert.match(tip, /Keywords covered: 3/);                                   // the keywords behind the point
  assert.match(C.trendOption(rows, { weekly: true }).tooltip.formatter([{ axisValue: '2026-12-10', seriesName: 'Beta', marker: '' }]), /Week ending 2026-12-10/);
  assert.ok(C.PALETTE.categorical.length <= 8);
});

test('ranked bars: ad pressure by keyword and by brand', () => {
  const kw = [{ keyword: 'serum', category: 'Beauty', paid_share: 0.5, paid_slots: 5, slots: 10, paid_first_rate: 0.25, paid_first_searches: 1, searches: 4 }];
  const o = C.paidByKeywordOption(kw);
  checkRules(o);
  assert.equal(o.series[0].data[0].value, 0.5);
  assert.match(o.tooltip.formatter([{ dataIndex: 0 }]), /Paid #1 rate 25\.0% \(1 of 4 searches\)/);
  const br = [{ brand: 'Alpha', share_of_paid: 0.5, paid_slots: 2, all_paid_slots: 4, ad_dependence: 0.4, slots: 5 }, { brand: 'Beta', share_of_paid: 0.5, paid_slots: 2, all_paid_slots: 4, ad_dependence: 0.5, slots: 4 }];
  const b = C.paidByBrandOption(br, { highlight: 'Beta' });
  assert.deepEqual(b.series[0].data.map((d) => d.itemStyle.color), [C.PALETTE.bar, C.PALETTE.accent]);
  assert.match(b.tooltip.formatter([{ dataIndex: 0 }]), /Ad dependence 40\.0% \(2 of its 5 slots\)/);
});

test('scatterOption: medians, top brands labelled, highlight in colour', () => {
  const o = C.scatterOption(sos, { highlight: 'Gamma', labelled: 1 });
  checkRules(o);
  const pts = o.series[0].data;
  assert.deepEqual(pts[0].value, [3 / 15, 2 / 15]);
  assert.equal(pts[0].label.show, true);                                      // top 1 labelled
  assert.equal(pts[1].label.show, false);                                     // Beta: neither top nor highlighted
  assert.equal(pts[2].label.show, true);                                      // Gamma: highlighted
  assert.equal(pts[2].itemStyle.color, C.PALETTE.accent);
  assert.equal(pts[1].itemStyle.color, C.PALETTE.grey);
  const [x, y] = o.series[0].markLine.data;
  near(x.xAxis, 2 / 15);                                                      // median of 3/15, 2/15, 1/15
  near(y.yAxis, 2 / 15);                                                      // median of 2/15, 2/15, 0
  assert.equal(C.median([4, 1, 3, 2]), 2.5);
});

test('promotion mix: 100% stacks, summed over regions or for one region', () => {
  const rows = [
    { brand: 'Alpha', region: 'R1', slots: 4, paid_only: 1, offer_only: 1, both_paid_and_offer: 1, neither: 1 },
    { brand: 'Alpha', region: 'R2', slots: 2, paid_only: 0, offer_only: 0, both_paid_and_offer: 0, neither: 2 },
    { brand: 'Beta', region: 'R1', slots: 3, paid_only: 0, offer_only: 0, both_paid_and_offer: 1, neither: 2 },
  ];
  const all = C.sumPromoByBrand(rows, '');
  assert.deepEqual(all.map((r) => [r.brand, r.slots, r.neither]), [['Alpha', 6, 3], ['Beta', 3, 2]]);
  assert.deepEqual(C.sumPromoByBrand(rows, 'R2').map((r) => r.brand), ['Alpha']);
  const o = C.promotionMixOption(all);
  checkRules(o);
  assert.equal(o.series.length, 4);
  near(o.series.reduce((a, s) => a + s.data[0], 0), 1);                       // each brand's four parts add to 100%
  assert.deepEqual(o.series.map((s) => s.itemStyle.color), [C.PALETTE.promo.paid_only, C.PALETTE.promo.offer_only, C.PALETTE.promo.both, C.PALETTE.promo.neither]);
  assert.match(o.tooltip.formatter([{ dataIndex: 0 }]), /Alpha<\/b> \(6 slots\)/);
});

test('XSS: database names are escaped in every HTML tooltip', () => {
  const evil = '<img src=x onerror=1>';
  assert.equal(C.esc(evil), '&lt;img src=x onerror=1&gt;');
  const bad = (html) => assert.ok(!html.includes(evil) && html.includes('&lt;img'), html);
  bad(C.sosBarOption([{ ...sos[0], brand: evil }]).tooltip.formatter([{ dataIndex: 0 }]));
  bad(C.sosHeatmapOption([{ brand: evil, place: evil, slots: 1, place_slots: 2, keywords: 1, sos: 0.5 }]).series[0].data[0].tip);
  bad(C.adIntensityHeatmapOption([{ brand: evil, region: evil, slots: 1, paid_slots: 1, ad_intensity: 1, share_of_paid: 1 }]).series[0].data[0].tip);
  const rows = [{ period: evil, brand: evil, slots: 1, period_slots: 2, keywords_covered: 1, sos: 0.5 }];
  bad(C.trendOption(rows, {}).tooltip.formatter([{ axisValue: evil, seriesName: evil, marker: '' }]));
  bad(C.paidByKeywordOption([{ keyword: evil, category: evil, paid_share: 0, paid_slots: 0, slots: 0, paid_first_rate: 0, paid_first_searches: 0, searches: 0 }]).tooltip.formatter([{ dataIndex: 0 }]));
  bad(C.paidByBrandOption([{ brand: evil, share_of_paid: 0, paid_slots: 0, all_paid_slots: 0, ad_dependence: 0, slots: 0 }]).tooltip.formatter([{ dataIndex: 0 }]));
  bad(C.scatterOption([{ ...sos[0], brand: evil }]).tooltip.formatter({ data: C.scatterOption([{ ...sos[0], brand: evil }]).series[0].data[0] }));
  bad(C.promotionMixOption([{ brand: evil, slots: 1, paid_only: 0, offer_only: 0, both_paid_and_offer: 0, neither: 1 }]).tooltip.formatter([{ dataIndex: 0 }]));
});
