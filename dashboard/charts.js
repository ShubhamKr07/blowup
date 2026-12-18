'use strict';
// ECharts option builders: pure functions from rows (as the SQL functions return them) to an option object, so
// node can test them without a browser (dashboard/test/charts.test.js). Colours follow spec 5.3: organic = dark
// blue, paid = light blue of the same hue plus a hatch, a highlighted brand in the accent with all others grey,
// never more than 8 categorical colours (6 here: the accent and the red are kept out), never two y axes.

const F = typeof module !== 'undefined' ? require('./app.js') : window.Dash;

const PALETTE = {
  organic: '#1757ac', paid: '#84b9f3', accent: '#f47230', grey: '#c2c2c2', ink: '#191919', muted: '#666666',
  categorical: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
  grid: '#e7e7e7', surface: '#ffffff', bar: '#257de0', red: '#ec4647', cheaper: '#5e7d00', premium: '#a03c78',   // diverging pair: olive and plum, in no other palette here; validated as a pair and against every series, blue, accent and red (only olive vs series green #008a17 is close under deutan, on different tabs); grey at 1.00
  seq: ['#cce3fd', '#84b9f3', '#338ced', '#1b64be', '#0e3d7e'],   // one blue ramp for magnitude
  store: { express: '#1757ac', longtail: '#338ced', super_longtail: '#84b9f3', other: '#c2c2c2' },
};
// the categorical colours with the accent (highlight) and the red (status) left out, for brands that are not the highlight
PALETTE.series = PALETTE.categorical.filter((c) => c !== PALETTE.accent && c !== PALETTE.red);
const HATCH = { symbol: 'rect', dashArrayX: [1, 0], dashArrayY: [2, 4], rotation: Math.PI / 4, color: 'rgba(23, 87, 172, 0.6)' };
const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';
// ECharts renders a string returned by a tooltip formatter as HTML, and names come from the database: escape them.
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Canvas rich text reads { } and | in a label as markup, and names come from the database: drop them.
const cleanLabel = (v) => String(v == null ? '' : v).replace(/[{}|]/g, '');
const num = (v) => Number(v || 0);
const highlightMark = { itemStyle: { borderColor: PALETTE.accent, borderWidth: 2 } };   // identity of the highlighted brand is the mark, never text
const axisPct = (v) => (v * 100).toFixed(0) + '%';

function base(extra = {}) {
  return { animation: false, textStyle: { fontFamily: FONT, color: PALETTE.ink },
    grid: { left: 8, right: 28, top: 32, bottom: 8, containLabel: true }, ...extra };
}

function brandLabels(highlight) {   // the highlighted brand's name in bold ink (the accent is on its marks)
  return { color: PALETTE.ink, formatter: (n) => (n === highlight ? '{hl|' + cleanLabel(n) + '}' : cleanLabel(n)),
    rich: { hl: { color: PALETTE.ink, fontWeight: 'bold' } } };
}

function median(values) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return 0;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

const barHeight = (n) => 70 + 28 * n;   // px for n horizontal bars

// Overview: ranked horizontal stacked bar, organic and paid, plus a tick for the weighted SoS on the same % axis.
function sosBarOption(rows, { highlight = '' } = {}) {
  const part = (name, key, color, decal) => ({ name, type: 'bar', stack: 'sos', barMaxWidth: 22,
    data: rows.map((r) => ({ value: num(r[key]), ...(r.brand === highlight ? highlightMark : {}) })),
    itemStyle: { color, borderColor: PALETTE.surface, borderWidth: 2, ...(decal ? { decal } : {}) } });
  return base({
    legend: { top: 0, textStyle: { color: PALETTE.muted },
      data: ['Organic', 'Paid', { name: 'Weighted share (tick)', icon: 'path://M0,0L2,0L2,10L0,10Z' }] },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: (ps) => {
      const r = rows[ps[0].dataIndex];
      return `<b>${esc(r.brand)}</b><br>Share of search ${F.fmtPct(r.sos)} (mean over ${F.fmtInt(r.keywords)} keywords; ` +
        `${F.fmtInt(r.slots)} of ${F.fmtInt(r.total_slots)} slots)` +
        `<br>Organic ${F.fmtPct(r.organic_sos)} (${F.fmtInt(r.organic_slots)} slots)` +
        `<br>Paid ${F.fmtPct(r.paid_sos)} (${F.fmtInt(r.paid_slots)} slots)` +
        `<br>Weighted by position ${F.fmtPct(r.weighted_sos)}`;
    } },
    xAxis: { type: 'value', axisLabel: { formatter: axisPct, color: PALETTE.muted }, splitLine: { lineStyle: { color: PALETTE.grid } } },
    yAxis: { type: 'category', inverse: true, data: rows.map((r) => r.brand), axisLabel: brandLabels(highlight) },
    series: [part('Organic', 'organic_sos', PALETTE.organic), part('Paid', 'paid_sos', PALETTE.paid, HATCH),
      { name: 'Weighted share (tick)', type: 'scatter', symbol: 'rect', symbolSize: [3, 24], z: 10,
        itemStyle: { color: PALETTE.ink }, data: rows.map((r) => [num(r.weighted_sos), r.brand]) }],
  });
}

// A one-hue grid, darker = more. cells: [{y, x, value, tip}]; ys keep the order given (top first).
function heatmapOption(cells, ys, { highlight = '' } = {}) {
  const xs = [...new Set(cells.map((c) => c.x))].sort();
  const max = Math.max(0.0001, ...cells.map((c) => c.value));
  return base({
    grid: { left: 8, right: 28, top: 8, bottom: 56, containLabel: true },
    tooltip: { formatter: (p) => p.data.tip },
    xAxis: { type: 'category', data: xs, splitArea: { show: true }, axisLabel: { color: PALETTE.muted, interval: 0, rotate: xs.length > 8 ? 45 : 0 } },
    yAxis: { type: 'category', inverse: true, data: ys, axisLabel: brandLabels(highlight) },
    visualMap: { min: 0, max, orient: 'horizontal', left: 'center', bottom: 0, calculable: false,
      text: [axisPct(max), '0%'], inRange: { color: PALETTE.seq }, textStyle: { color: PALETTE.muted } },
    series: [{ type: 'heatmap', label: { show: xs.length * ys.length <= 150, formatter: (p) => F.fmtPct(p.data.value[2]),
      fontSize: 11 }, itemStyle: { borderColor: '#fff', borderWidth: 1 },
      data: cells.map((c) => ({ value: [xs.indexOf(c.x), ys.indexOf(c.y), c.value], tip: c.tip,
        ...(c.y === highlight ? { ...highlightMark, z: 3 } : {}),
        label: { color: c.value > max * 0.45 ? '#ffffff' : PALETTE.ink } })) }],
  });
}

// Overview: brand x region (or PIN) share of search. rows = m_sos_by_region.
function sosHeatmapOption(rows, { highlight = '', top = 12 } = {}) {
  const ys = F.topBrands(rows, top);
  const cells = rows.filter((r) => ys.includes(r.brand)).map((r) => ({ y: r.brand, x: r.place, value: num(r.sos),
    tip: `<b>${esc(r.brand)}</b> in ${esc(r.place)}<br>${F.fmtPct(r.sos)} (mean over ${F.fmtInt(r.keywords)} keywords; ` +
      `${F.fmtInt(r.slots)} of ${F.fmtInt(r.place_slots)} slots)` }));
  return heatmapOption(cells, ys, { highlight });
}

// Ad pressure: brand x region ad intensity. rows = m_brand_ad_intensity_by_region.
function adIntensityHeatmapOption(rows, { highlight = '', top = 12 } = {}) {
  const ys = F.topBrands(rows, top);
  const cells = rows.filter((r) => ys.includes(r.brand)).map((r) => ({ y: r.brand, x: r.region, value: num(r.ad_intensity),
    tip: `<b>${esc(r.brand)}</b> in ${esc(r.region)}<br>Ad intensity ${F.fmtPct(r.ad_intensity)} (${F.fmtInt(r.paid_slots)} paid of ` +
      `${F.fmtInt(r.slots)} slots)<br>Share of paid slots there ${F.fmtPct(r.share_of_paid)}` }));
  return heatmapOption(cells, ys, { highlight });
}

// Overview: trend lines. The highlighted brand in the accent, the others grey; with no highlight each brand keeps one
// colour by its place in the alphabetical brand list (not its rank), from PALETTE.series. rows = m_sos_trend.
function trendOption(rows, { highlight = '', weekly = false } = {}) {
  const periods = [...new Set(rows.map((r) => r.period))].sort();
  const brands = [...new Set(rows.map((r) => r.brand))];
  const alpha = [...brands].sort();
  const cell = new Map(rows.map((r) => [r.brand + '|' + r.period, r]));
  const colorOf = (b) => (highlight ? (b === highlight ? PALETTE.accent : PALETTE.grey) : PALETTE.series[alpha.indexOf(b) % PALETTE.series.length]);
  return base({
    grid: { left: 8, right: 130, top: 36, bottom: 8, containLabel: true },
    legend: { top: 0, textStyle: { color: PALETTE.muted } },
    tooltip: { trigger: 'axis', formatter: (ps) => {
      const first = cell.get(ps[0].seriesName + '|' + ps[0].axisValue);
      return `<b>${weekly ? 'Week ending ' : ''}${esc(ps[0].axisValue)}</b><br>Keywords covered: ${first ? F.fmtInt(first.keywords_covered) : '–'}` + ps.map((p) => {
        const r = cell.get(p.seriesName + '|' + p.axisValue);
        if (!r) return '';
        return `<br>${p.marker}${esc(p.seriesName)}: ${F.fmtPct(r.sos)} (${F.fmtInt(r.slots)} of ${F.fmtInt(r.period_slots)} slots read)`;
      }).join('');
    } },
    xAxis: { type: 'category', data: periods, axisLabel: { color: PALETTE.muted } },
    yAxis: { type: 'value', axisLabel: { formatter: axisPct, color: PALETTE.muted }, splitLine: { lineStyle: { color: PALETTE.grid } } },
    series: brands.map((b) => ({ name: b, type: 'line', symbol: 'circle', symbolSize: b === highlight ? 7 : 4,
      z: b === highlight ? 5 : 2, lineStyle: { width: b === highlight ? 3.5 : 1.5, color: colorOf(b) },
      itemStyle: { color: colorOf(b) }, endLabel: { show: true, formatter: () => cleanLabel(b),
        color: b === highlight ? PALETTE.ink : PALETTE.muted, fontWeight: b === highlight ? 'bold' : 'normal' },
      labelLayout: { moveOverlap: 'shiftY' },
      data: periods.map((p) => { const r = cell.get(b + '|' + p); return r ? num(r.sos) : null; }) })),
  });
}

// Ranked horizontal bars of one share. rows already ordered; tip(r) builds the tooltip body.
function rankedBarOption(rows, { nameKey, valueKey, tip, highlight = '' }) {
  return base({
    grid: { left: 8, right: 56, top: 16, bottom: 8, containLabel: true },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: (ps) => tip(rows[ps[0].dataIndex]) },
    xAxis: { type: 'value', axisLabel: { formatter: axisPct, color: PALETTE.muted }, splitLine: { lineStyle: { color: PALETTE.grid } } },
    yAxis: { type: 'category', inverse: true, data: rows.map((r) => r[nameKey]), axisLabel: brandLabels(highlight) },
    series: [{ type: 'bar', barMaxWidth: 20, data: rows.map((r) => ({ value: num(r[valueKey]),
      itemStyle: { color: highlight && r[nameKey] === highlight ? PALETTE.accent : PALETTE.bar } })),
      label: { show: true, position: 'right', formatter: (p) => F.fmtPct(p.value), color: PALETTE.muted }}],
  });
}

function paidByKeywordOption(rows) {   // m_ad_pressure_by_keyword
  return rankedBarOption(rows, { nameKey: 'keyword', valueKey: 'paid_share', tip: (r) =>
    `<b>${esc(r.keyword)}</b> (${esc(r.category || 'no category')})<br>Paid share of top N ${F.fmtPct(r.paid_share)} ` +
    `(${F.fmtInt(r.paid_slots)} of ${F.fmtInt(r.slots)} slots)<br>Paid #1 rate ${F.fmtPct(r.paid_first_rate)} ` +
    `(${F.fmtInt(r.paid_first_searches)} of ${F.fmtInt(r.searches)} searches)` });
}

function paidByBrandOption(rows, { highlight = '' } = {}) {   // m_paid_by_brand
  return rankedBarOption(rows, { nameKey: 'brand', valueKey: 'share_of_paid', highlight, tip: (r) =>
    `<b>${esc(r.brand)}</b><br>Share of paid slots ${F.fmtPct(r.share_of_paid)} (${F.fmtInt(r.paid_slots)} of ${F.fmtInt(r.all_paid_slots)})` +
    `<br>Ad dependence ${F.fmtPct(r.ad_dependence)} (${F.fmtInt(r.paid_slots)} of its ${F.fmtInt(r.slots)} slots)` });
}

// Ad pressure: organic SoS (x) against paid SoS (y), dashed lines at the medians. rows = m_sos_by_brand.
function scatterOption(rows, { highlight = '', labelled = 5 } = {}) {
  const topNames = new Set(rows.slice(0, labelled).map((r) => r.brand));
  const point = (r) => {
    const named = topNames.has(r.brand) || r.brand === highlight;
    return { value: [num(r.organic_sos), num(r.paid_sos)], name: r.brand, row: r,
      itemStyle: { color: r.brand === highlight ? PALETTE.accent : PALETTE.grey },
      symbolSize: r.brand === highlight ? 14 : 9,
      label: { show: named, formatter: () => cleanLabel(r.brand), position: 'right',
        color: r.brand === highlight ? PALETTE.ink : PALETTE.muted, fontWeight: r.brand === highlight ? 'bold' : 'normal' } };
  };
  const mx = median(rows.map((r) => num(r.organic_sos))), my = median(rows.map((r) => num(r.paid_sos)));
  const line = { silent: true, symbol: 'none', lineStyle: { color: PALETTE.muted, type: 'dashed' }, label: { color: PALETTE.muted } };
  return base({
    grid: { left: 8, right: 90, top: 36, bottom: 28, containLabel: true },
    tooltip: { formatter: (p) => `<b>${esc(p.data.name)}</b><br>Organic ${F.fmtPct(p.data.row.organic_sos)} (${F.fmtInt(p.data.row.organic_slots)} slots)` +
      `<br>Paid ${F.fmtPct(p.data.row.paid_sos)} (${F.fmtInt(p.data.row.paid_slots)} slots)` },
    xAxis: { type: 'value', name: 'Organic share →', nameLocation: 'middle', nameGap: 28, axisLabel: { formatter: axisPct }, splitLine: { lineStyle: { color: PALETTE.grid } } },
    yAxis: { type: 'value', name: 'Paid share ↑', nameLocation: 'end', nameGap: 14, axisLabel: { formatter: axisPct }, splitLine: { lineStyle: { color: PALETTE.grid } } },
    series: [{ type: 'scatter', data: rows.map(point),
      markLine: { ...line, data: [{ xAxis: mx, label: { formatter: 'median organic', position: 'end' } },
        { yAxis: my, label: { formatter: 'median paid', position: 'insideEndTop' } }] } }],
  });
}

// 100% horizontal stack per brand. segments: [{key, label, color, decal?}] in the fixed stacking order.
function stackedPercentOption(rows, { segments, tip }) {
  const total = (r) => segments.reduce((a, g) => a + num(r[g.key]), 0) || 1;
  return base({
    legend: { top: 0, textStyle: { color: PALETTE.muted } },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: (ps) => tip(rows[ps[0].dataIndex]) },
    xAxis: { type: 'value', max: 1, axisLabel: { formatter: axisPct, color: PALETTE.muted }, splitLine: { lineStyle: { color: PALETTE.grid } } },
    yAxis: { type: 'category', inverse: true, data: rows.map((r) => r.brand), axisLabel: brandLabels('') },
    series: segments.map((g) => ({ name: g.label, type: 'bar', stack: 'mix', barMaxWidth: 22,
      itemStyle: { color: g.color, borderColor: PALETTE.surface, borderWidth: 2, ...(g.decal ? { decal: g.decal } : {}) },
      data: rows.map((r) => num(r[g.key]) / total(r)) })),
  });
}

// Paid is the same light blue with the hatch as everywhere else; the rest are categorical colours without the accent or the red.
const PROMO_SEGMENTS = [
  { key: 'paid_only', label: 'Paid ad only', color: PALETTE.paid, decal: HATCH },
  { key: 'offer_only', label: 'Offer only', color: PALETTE.series[1] },
  { key: 'both_paid_and_offer', label: 'Both', color: PALETTE.series[5] },
  { key: 'neither', label: 'Neither', color: PALETTE.grey },
];
const PROMO_PARTS = PROMO_SEGMENTS.map((g) => g.key);
function promotionMixOption(rows) {   // m_promotion_mix rows for one region (or summed over all), one row per brand
  return stackedPercentOption(rows, { segments: PROMO_SEGMENTS,
    tip: (r) => `<b>${esc(r.brand)}</b> (${F.fmtInt(r.slots)} slots)<br>Paid ad only ${F.fmtInt(r.paid_only)}<br>Offer only ${F.fmtInt(r.offer_only)}` +
      `<br>Both ${F.fmtInt(r.both_paid_and_offer)}<br>Neither ${F.fmtInt(r.neither)}` });
}

function sumPromoByBrand(rows, region) {   // one row per brand for the chosen region ('' = all regions together)
  const by = new Map();
  for (const r of rows) {
    if (region && r.region !== region) continue;
    const t = by.get(r.brand) || { brand: r.brand, slots: 0, paid_only: 0, offer_only: 0, both_paid_and_offer: 0, neither: 0 };
    for (const k of ['slots', ...PROMO_PARTS]) t[k] += num(r[k]);
    by.set(r.brand, t);
  }
  return [...by.values()].sort((a, b) => b.slots - a.slots || (a.brand < b.brand ? -1 : 1));
}

const STORE_SEGMENTS = [
  { key: 'express_slots', label: 'Express', color: PALETTE.store.express },
  { key: 'longtail_slots', label: 'Longtail', color: PALETTE.store.longtail },
  { key: 'super_longtail_slots', label: 'Super longtail', color: PALETTE.store.super_longtail },
  { key: 'other_slots', label: 'Other', color: PALETTE.store.other },
];
function storeMixOption(rows) {   // m_dark_store_mix
  return stackedPercentOption(rows, { segments: STORE_SEGMENTS,
    tip: (r) => `<b>${esc(r.brand)}</b> (${F.fmtInt(r.slots)} slots)<br>Express ${F.fmtInt(r.express_slots)} (${F.fmtPct(r.express_share)})` +
      `<br>Longtail ${F.fmtInt(r.longtail_slots)}<br>Super longtail ${F.fmtInt(r.super_longtail_slots)}<br>Other ${F.fmtInt(r.other_slots)}` +
      `<br>Express store reach ${F.fmtPct(r.store_reach)} (${F.fmtInt(r.brand_express_stores)} of ${F.fmtInt(r.all_express_stores)} stores)` });
}

// Price: box plot of discount per brand. rows = m_discount_by_brand (brands with at least one discount value).
function discountBoxOption(rows, { highlight = '' } = {}) {
  return base({
    tooltip: { formatter: (p) => { const r = rows[p.dataIndex];
      return `<b>${esc(r.brand)}</b> (${F.fmtInt(r.listings)} listings of ${F.fmtInt(r.slots)} slots)<br>Median ${F.fmtPct(r.median)}` +
        `<br>25th to 75th percentile ${F.fmtPct(r.p25)} to ${F.fmtPct(r.p75)}<br>Min ${F.fmtPct(r.min)}, max ${F.fmtPct(r.max)}`; } },
    xAxis: { type: 'value', axisLabel: { formatter: axisPct, color: PALETTE.muted }, splitLine: { lineStyle: { color: PALETTE.grid } } },
    yAxis: { type: 'category', inverse: true, data: rows.map((r) => r.brand), axisLabel: brandLabels(highlight) },
    series: [{ type: 'boxplot', boxWidth: [8, 20], itemStyle: { color: PALETTE.grey, borderColor: PALETTE.muted },
      data: rows.map((r) => ({ value: [num(r.min), num(r.p25), num(r.median), num(r.p75), num(r.max)],
        itemStyle: r.brand === highlight ? { color: PALETTE.grey, borderColor: PALETTE.accent, borderWidth: 2 } : undefined })) }],
  });
}

// Colour of a price-index bar: grey at exactly 1.00 (at the market median, to two places), else cheaper or premium.
const priceSide = (idx) => { const v = Math.round(num(idx) * 100) / 100; return v === 1 ? PALETTE.grey : v < 1 ? PALETTE.cheaper : PALETTE.premium; };
// One unit's rows for the price chart: the n lowest and n highest by index (all when there are 2n or fewer), plus the
// highlighted brand, ordered by index. m_price_index rows carry a unit; pass only that unit's.
function selectPriceIndex(rows, unit, highlight = '', n = 10) {
  const mine = rows.filter((r) => r.unit === unit).sort((a, b) => num(a.price_index) - num(b.price_index));
  if (mine.length <= 2 * n) return mine;
  const keep = new Set([...mine.slice(0, n), ...mine.slice(-n), ...mine.filter((r) => r.brand === highlight)]);
  return mine.filter((r) => keep.has(r));
}

// Price: diverging bars around 1.00 (cheaper left, premium right), one chart per unit. rows = m_price_index for one unit.
// Two hues with the sides named in the axis text, so the meaning is not colour alone; the status red is not used.
function priceIndexOption(rows, { unit, highlight = '' }) {
  const span = Math.max(0.1, Math.ceil(Math.max(0, ...rows.map((r) => Math.abs(num(r.price_index) - 1))) * 10) / 10) + 0.1;
  return base({
    grid: { left: 8, right: 28, top: 32, bottom: 36, containLabel: true },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: (ps) => { const r = rows[ps[0].dataIndex];
      return `<b>${esc(r.brand)}</b> (per 100 ${esc(unit)})<br>Price index ${F.fmtNum(r.price_index)} (1.00 = market median)` +
        `<br>Median price ${F.fmtRupee(r.median_unit_price)} per 100 ${esc(unit)}<br>${F.fmtInt(r.priced_slots)} priced slots, ` +
        `${F.fmtInt(r.left_out_slots)} left out (no parsed size or price)`; } },
    xAxis: { type: 'value', min: -span, max: span, name: '← cheaper than the market median          premium →', nameLocation: 'middle', nameGap: 26,
      nameTextStyle: { color: PALETTE.ink }, axisLabel: { formatter: (v) => (1 + v).toFixed(2), color: PALETTE.muted },
      splitLine: { lineStyle: { color: PALETTE.grid } } },
    yAxis: { type: 'category', inverse: true, data: rows.map((r) => r.brand), axisLine: { onZero: true },
      axisLabel: { ...brandLabels(highlight), align: 'right' }, axisTick: { show: false }, position: 'left' },
    series: [{ type: 'bar', barMaxWidth: 20, data: rows.map((r) => ({ value: num(r.price_index) - 1,
      itemStyle: { color: r.brand === highlight ? PALETTE.accent : priceSide(r.price_index) },
      label: { position: num(r.price_index) < 1 ? 'left' : 'right' } })),
      label: { show: true, formatter: (p) => F.fmtNum(num(rows[p.dataIndex].price_index)), color: PALETTE.muted },
      markLine: { silent: true, symbol: 'none', lineStyle: { color: PALETTE.ink }, label: { formatter: '1.00', position: 'start' }, data: [{ xAxis: 0 }] } }],
  });
}

const chartsApi = { PALETTE, HATCH, barHeight, median, sosBarOption, sosHeatmapOption, adIntensityHeatmapOption,
  esc, cleanLabel, trendOption, paidByKeywordOption, paidByBrandOption, scatterOption, promotionMixOption, sumPromoByBrand,
  storeMixOption, discountBoxOption, priceIndexOption, selectPriceIndex, PROMO_SEGMENTS };
if (typeof module !== 'undefined') module.exports = chartsApi;
if (typeof window !== 'undefined') window.Charts = chartsApi;
