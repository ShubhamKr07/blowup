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
  assert.ok(!Array.isArray(option.xAxis), 'a single x axis');
  assert.ok([option.xAxis, option.yAxis].filter((a) => a.type === 'value').length <= 1 || option.series.every((s) => s.type === 'scatter'),
    'at most one value axis (a scatter has one per dimension)');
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
  assert.deepEqual(organic.data.map((d) => d.value), [3 / 15, 2 / 15, 1 / 15]);
  assert.deepEqual(paid.data.map((d) => d.value), [2 / 15, 2 / 15, 0]);
  assert.equal(organic.itemStyle.borderColor, C.PALETTE.surface);             // 2px surface gap between segments
  assert.equal(organic.itemStyle.borderWidth, 2);
  assert.equal(organic.data[1].itemStyle.borderColor, C.PALETTE.accent);      // the highlighted brand's bar wears the accent border
  assert.equal(organic.data[0].itemStyle, undefined);
  assert.match(JSON.stringify(o.legend.data), /path:\/\/M0,0L2/);             // the tick's legend icon is a tick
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
  near(o.series[0].data[2].value + o.series[1].data[2].value, 2 / 15);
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
  assert.equal(o.series[0].label.formatter({ data: o.series[0].data[0] }), '40.0%');   // same format as the tooltip
  const hot = C.sosHeatmapOption(rows, { top: 2, highlight: 'Beta' }).series[0].data;
  assert.deepEqual(hot.map((d) => d.itemStyle && d.itemStyle.borderColor), [undefined, undefined, C.PALETTE.accent]);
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
  assert.deepEqual(none.series.map((s) => s.lineStyle.color), C.PALETTE.series.slice(0, 3));
  assert.ok(!C.PALETTE.series.includes(C.PALETTE.accent) && !C.PALETTE.series.includes(C.PALETTE.red));
  assert.ok(o.legend, 'two or more series: a legend');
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
  assert.deepEqual(o.series.map((s) => s.name), ['Paid ad only', 'Offer only', 'Both', 'Neither']);
  assert.equal(o.series[0].itemStyle.color, C.PALETTE.paid);                  // paid is the paid colour plus the hatch, as everywhere
  assert.equal(o.series[0].itemStyle.decal, C.HATCH);
  assert.equal(o.series[1].itemStyle.decal, undefined);
  const rest = o.series.slice(1).map((s) => s.itemStyle.color);
  assert.equal(new Set(rest).size, 3);
  for (const c of rest.slice(0, 2)) assert.ok(C.PALETTE.series.includes(c), 'categorical, not the accent or the red');
  assert.equal(rest[2], C.PALETTE.grey);                                      // the residual category recedes
  assert.ok(o.series.every((s) => s.itemStyle.borderColor === C.PALETTE.surface && s.itemStyle.borderWidth === 2));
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

test('storeMixOption: ordinal blue ramp, express share and reach in the tooltip', () => {
  const rows = [{ brand: 'Alpha', slots: 5, express_slots: 4, longtail_slots: 1, super_longtail_slots: 0, other_slots: 0, express_share: 0.8, brand_express_stores: 3, all_express_stores: 3, store_reach: 1 }];
  const o = C.storeMixOption(rows);
  assert.deepEqual(o.series.map((s) => s.itemStyle.color), [C.PALETTE.store.express, C.PALETTE.store.longtail, C.PALETTE.store.super_longtail, C.PALETTE.store.other]);
  assert.deepEqual(o.series.map((s) => s.data[0]), [0.8, 0.2, 0, 0]);
  assert.match(o.tooltip.formatter([{ dataIndex: 0 }]), /Express store reach 100\.0% \(3 of 3 stores\)/);
});

test('discountBoxOption: five numbers per brand', () => {
  const rows = [{ brand: 'Alpha', slots: 5, listings: 5, median: 0.1, p25: 0.1, p75: 0.12, min: 0.05, max: 0.2 }];
  const o = C.discountBoxOption(rows);
  checkRules(o);
  assert.deepEqual(o.series[0].data[0].value, [0.05, 0.1, 0.1, 0.12, 0.2]);
  assert.match(o.tooltip.formatter({ dataIndex: 0 }), /Median 10\.0%/);
});

test('priceIndexOption: diverging around 1.00, cheaper left, premium right, neither side the status red', () => {
  const rows = [
    { brand: 'Dot', price_index: 0.7037, median_unit_price: 150, priced_slots: 3, left_out_slots: 0 },
    { brand: 'Alpha', price_index: 1.0667, median_unit_price: 190, priced_slots: 5, left_out_slots: 0 },
    { brand: 'Beta', price_index: 1.0741, median_unit_price: 180, priced_slots: 3, left_out_slots: 1 },
  ];
  const o = C.priceIndexOption(rows, { unit: 'ml', highlight: 'Beta' });
  checkRules(o);
  const d = o.series[0].data;
  near(d[0].value, -0.2963);
  assert.equal(d[0].itemStyle.color, C.PALETTE.cheaper);
  assert.equal(d[1].itemStyle.color, C.PALETTE.premium);
  assert.equal(d[2].itemStyle.color, C.PALETTE.accent);                       // highlighted
  assert.notEqual(C.PALETTE.premium, C.PALETTE.red);
  assert.notEqual(C.PALETTE.cheaper, C.PALETTE.premium);
  assert.match(o.xAxis.name, /cheaper.*premium/);                              // the sides are named in text
  assert.equal(d[0].label.position, 'left');
  assert.equal(d[1].label.position, 'right');
  assert.equal(o.xAxis.min, -o.xAxis.max);                                    // symmetric around 1.00
  assert.equal(o.xAxis.axisLabel.formatter(0), '1.00');
  assert.equal(o.xAxis.axisLabel.formatter(-0.2), '0.80');
  assert.match(o.tooltip.formatter([{ dataIndex: 2 }]), /Price index 1\.07.*3 priced slots, 1 left out/);
});

test('promotion mix: Neither is the neutral grey', () => {
  assert.equal(C.promotionMixOption([{ brand: 'A', slots: 1, neither: 1 }]).series[3].itemStyle.color, C.PALETTE.grey);
});

test('XSS: Task 8 builders escape database names', () => {
  const evil = '<img src=x onerror=1>';
  const bad = (html) => assert.ok(!html.includes(evil) && html.includes('&lt;img'), html);
  bad(C.storeMixOption([{ brand: evil, slots: 1 }]).tooltip.formatter([{ dataIndex: 0 }]));
  bad(C.discountBoxOption([{ brand: evil }]).tooltip.formatter({ dataIndex: 0 }));
  bad(C.priceIndexOption([{ brand: evil, price_index: 1 }], { unit: evil }).tooltip.formatter([{ dataIndex: 0 }]));
  assert.equal(C.priceIndexOption([{ brand: 'a{b|c}', price_index: 1 }], { unit: 'ml' }).yAxis.axisLabel.formatter('a{b|c}'), 'abc');
});

test('checkRules itself rejects a second value axis in any form', () => {
  assert.throws(() => checkRules({ animation: false, series: [], xAxis: { type: 'value' }, yAxis: [{ type: 'value' }, { type: 'value' }] }));
  assert.throws(() => checkRules({ animation: false, series: [], xAxis: [{ type: 'value' }], yAxis: { type: 'category' } }));
  assert.throws(() => checkRules({ animation: false, series: [{ type: 'bar' }], xAxis: { type: 'value' }, yAxis: { type: 'value' } }));
});

test('Other folding with a highlighted brand: the highlight is its own row, Other excludes it, totals are exact', () => {
  const four = [...sos, { ...sos[2], brand: 'Delta', slots: 2, organic_slots: 1, paid_slots: 1, sos: 2 / 15, organic_sos: 1 / 15, paid_sos: 1 / 15, weighted_sos: 0.1 }];
  const sums = ['slots', 'organic_slots', 'paid_slots', 'sos', 'organic_sos', 'paid_sos', 'weighted_sos'];
  const rows = A.foldTop(four, 1, sums, 'Gamma').map((r) => ({ ...r, total_slots: 15 }));
  const o = C.sosBarOption(rows, { highlight: 'Gamma' });
  checkRules(o);
  assert.deepEqual(o.yAxis.data, ['Alpha', 'Gamma', 'Other']);
  assert.equal(o.series[0].data[1].itemStyle.borderColor, C.PALETTE.accent);   // Gamma marked
  assert.equal(o.series[0].data[2].itemStyle, undefined);                      // Other not
  near(o.series[0].data[2].value, 2 / 15 + 1 / 15);                            // Beta + Delta organic
  near(rows.reduce((a, r) => a + r.slots, 0), 5 + 4 + 1 + 2);                  // nothing lost or doubled
});

test('trend colour stays with the brand when the row order changes', () => {
  const mk = (order) => C.trendOption(order.map((b) => ({ period: '2026-12-10', brand: b, slots: 1, period_slots: 4, keywords_covered: 1, sos: 0.25 })), {});
  const colours = (o) => Object.fromEntries(o.series.map((s) => [s.name, s.lineStyle.color]));
  assert.deepEqual(colours(mk(['Alpha', 'Beta', 'Gamma'])), colours(mk(['Gamma', 'Alpha', 'Beta'])));
});

// Walk an option: every `color` that belongs to a text style (label, axisLabel, endLabel, legend/text styles, rich) must not be the accent.
function textColours(node, inText, out, path) {
  if (Array.isArray(node)) return node.forEach((n, i) => textColours(n, inText, out, path + '[' + i + ']'));
  if (!node || typeof node !== 'object') return;
  for (const [k, v] of Object.entries(node)) {
    if (k === 'color' && inText) out.push([path, v]);
    else if (k === 'itemStyle' || k === 'lineStyle' || k === 'decal') continue;
    else textColours(v, inText || /label|textStyle|rich|^hl$/i.test(k), out, path + '.' + k);
  }
}

test('no text style uses the accent colour', () => {
  const trendRows = ['Alpha', 'Beta'].map((b) => ({ period: '2026-12-10', brand: b, slots: 1, period_slots: 4, keywords_covered: 1, sos: 0.25 }));
  const hm = [{ brand: 'Beta', place: 'R1', slots: 1, place_slots: 2, keywords: 1, sos: 0.5 }];
  const br = [{ brand: 'Beta', share_of_paid: 0.5, paid_slots: 2, all_paid_slots: 4, ad_dependence: 0.4, slots: 5 }];
  const options = [C.sosBarOption(sos, { highlight: 'Beta' }), C.sosHeatmapOption(hm, { highlight: 'Beta' }),
    C.adIntensityHeatmapOption([{ brand: 'Beta', region: 'R1', slots: 1, paid_slots: 1, ad_intensity: 1, share_of_paid: 1 }], { highlight: 'Beta' }),
    C.trendOption(trendRows, { highlight: 'Beta' }), C.paidByBrandOption(br, { highlight: 'Beta' }), C.scatterOption(sos, { highlight: 'Beta' })];
  for (const o of options) {
    const found = [];
    textColours(o, false, found, '');
    assert.ok(found.length > 0);
    for (const [path, c] of found) assert.notEqual(c, C.PALETTE.accent, path);
  }
  // the highlighted name is bold ink
  assert.equal(options[0].yAxis.axisLabel.rich.hl.color, C.PALETTE.ink);
  assert.equal(options[3].series[1].endLabel.fontWeight, 'bold');
  assert.equal(options[5].series[0].data[1].label.fontWeight, 'bold');
});

test('cleanLabel strips rich-text markup characters and is used in canvas labels', () => {
  assert.equal(C.cleanLabel('A{b}|c'), 'Abc');
  assert.equal(C.cleanLabel(null), '');
  const evil = 'X{hl|Y}';
  assert.equal(C.sosBarOption([{ ...sos[0], brand: evil }]).yAxis.axisLabel.formatter(evil), 'XhlY');
  const t = C.trendOption([{ period: 'p', brand: evil, slots: 1, period_slots: 2, keywords_covered: 1, sos: 0.5 }], {});
  assert.equal(t.series[0].endLabel.formatter(), 'XhlY');
  const sc = C.scatterOption([{ ...sos[0], brand: evil }]);
  assert.equal(sc.series[0].data[0].label.formatter(), 'XhlY');
});

test('diverging pair is in no other palette, and 1.00 is the neutral grey', () => {
  const { cheaper, premium, grey } = C.PALETTE;
  const used = [...C.PALETTE.categorical, ...C.PALETTE.series, ...C.PROMO_SEGMENTS.map((g) => g.color), C.PALETTE.accent, C.PALETTE.red,
    C.PALETTE.organic, C.PALETTE.paid, ...C.PALETTE.seq, ...Object.values(C.PALETTE.store), C.PALETTE.bar];
  assert.ok(!used.includes(cheaper) && !used.includes(premium));
  const rows = [{ brand: 'Lo', price_index: 0.9 }, { brand: 'Mid', price_index: 1.004 }, { brand: 'Hi', price_index: 1.2 }];
  const d = C.priceIndexOption(rows, { unit: 'ml' }).series[0].data;
  assert.deepEqual(d.map((x) => x.itemStyle.color), [cheaper, grey, premium]);
  assert.equal(C.priceIndexOption(rows, { unit: 'ml' }).series[0].label.show, true);   // value labels stay (contrast)
});

test('selectPriceIndex keeps the 10 cheapest and 10 priciest, the highlighted brand, ordered by index', () => {
  const rows = Array.from({ length: 30 }, (_, i) => ({ brand: 'B' + i, unit: 'ml', price_index: 0.5 + i * 0.05 }));
  rows.push({ brand: 'G', unit: 'g', price_index: 1 });
  const names = (r) => r.map((x) => x.brand);
  const out = C.selectPriceIndex(rows, 'ml');
  assert.equal(out.length, 20);
  assert.deepEqual(names(out), [...names(rows).slice(0, 10), ...names(rows).slice(20, 30)]);   // both ends, none of the middle
  const withHl = C.selectPriceIndex(rows.slice().reverse(), 'ml', 'B15');
  assert.equal(withHl.length, 21);
  assert.deepEqual(names(withHl).slice(10, 11), ['B15']);
  assert.ok(withHl.every((r, i) => !i || r.price_index >= withHl[i - 1].price_index));
  assert.equal(C.selectPriceIndex(rows, 'g').length, 1);
  assert.equal(C.selectPriceIndex(rows.slice(0, 20), 'ml').length, 20);                        // 20 or fewer: all
});
