'use strict';
// Pure helpers of dashboard/app.js. Run: node --test dashboard/test/*.test.js (no npm dependencies).
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../app.js');

const TODAY = '2026-12-18';

test('dates: addDays, daysBetween, previousPeriod, todayIndia', () => {
  assert.equal(A.addDays('2026-12-18', -6), '2026-12-12');
  assert.equal(A.addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(A.addDays('2024-03-01', -1), '2024-02-29');
  assert.equal(A.daysBetween('2026-12-12', '2026-12-18'), 7);
  assert.equal(A.daysBetween('2026-12-18', '2026-12-18'), 1);
  assert.deepEqual(A.previousPeriod('2026-12-12', '2026-12-18'), { from: '2026-12-05', to: '2026-12-11', days: 7 });
  assert.deepEqual(A.previousPeriod('2020-01-01', '2020-01-31'), { from: '2019-12-01', to: '2019-12-31', days: 31 });
  // 23:30 UTC on the 17th is already 05:00 on the 18th in India.
  assert.equal(A.todayIndia(new Date('2026-12-17T23:30:00Z')), '2026-12-18');
  assert.equal(A.todayIndia(new Date('2026-12-17T18:00:00Z')), '2026-12-17');
});

test('validateRange', () => {
  assert.equal(A.validateRange('2026-01-01', '2026-01-31'), '');
  assert.equal(A.validateRange('2026-01-31', '2026-01-01'), 'The from date is after the to date.');
  assert.equal(A.validateRange('2026-01-01', ''), 'Pick a from and a to date.');
  assert.equal(A.validateRange('2026-01-01', '2027-01-02'), 'The range is longer than 366 days.');   // 367 days
  assert.equal(A.validateRange('2026-01-01', '2027-01-01'), '');                                      // 366 days
});

test('URL <-> filter state', () => {
  const d = A.defaultFilters(TODAY);
  assert.deepEqual(d, { preset: '7', from: '2026-12-12', to: '2026-12-18', cycle: null, region: '', pin: '', category: '', keyword: '', store: '', highlight: '' });
  assert.equal(A.filtersToQuery(d, 'overview'), 'p=7');
  assert.equal(A.filtersToQuery({ ...d, region: 'Delhi NCR', highlight: 'Dot & Key' }, 'price'), 'p=7&region=Delhi+NCR&hl=Dot+%26+Key&tab=price');
  const custom = { ...d, preset: 'custom', from: '2026-11-01', to: '2026-11-30', keyword: 'face wash' };
  assert.equal(A.filtersToQuery(custom, 'overview'), 'p=custom&from=2026-11-01&to=2026-11-30&kw=face+wash');
  // round trip
  for (const [state, tab] of [[d, 'overview'], [custom, 'explore'], [{ ...d, preset: '30', from: '2026-11-19', pin: '110017', store: 'express', category: 'Beauty & personal care' }, 'darkstores']]) {
    assert.deepEqual(A.queryToFilters('?' + A.filtersToQuery(state, tab), TODAY), { state, tab });
  }
  // presets follow today; unknown or broken values fall back to the default
  assert.deepEqual(A.queryToFilters('?p=90', TODAY).state, { ...d, preset: '90', from: '2026-09-20' });
  assert.equal(A.queryToFilters('?p=all', TODAY).state.from, '2025-12-18');
  assert.equal(A.daysBetween(A.queryToFilters('?p=all', TODAY).state.from, TODAY), 366);
  assert.deepEqual(A.queryToFilters('?p=custom&from=2026-12-30&to=2026-12-01', TODAY).state, d);
  // the cycle preset: no dates in the URL or the state; the page fills in the latest cycle after asking the database
  const cyc = { ...d, preset: 'cycle', from: '', to: '' };
  assert.equal(A.filtersToQuery(cyc, 'overview'), 'p=cycle');
  assert.equal(A.filtersToQuery({ ...cyc, category: 'Beauty' }, 'price'), 'p=cycle&cat=Beauty&tab=price');
  assert.deepEqual(A.queryToFilters('?p=cycle&cat=Beauty&tab=price', TODAY), { state: { ...cyc, category: 'Beauty' }, tab: 'price' });
  assert.deepEqual(A.queryToFilters('?p=bogus&tab=nope', TODAY), { state: d, tab: 'overview' });
  assert.deepEqual(A.queryToFilters('', TODAY), { state: d, tab: 'overview' });
  assert.equal(A.queryToFilters('?p=__proto__', TODAY).state.preset, '7');
});

test('cycle preset: rpc filter, menus scope, file tag, context', () => {
  const s = { ...A.defaultFilters(TODAY), preset: 'cycle', from: '', to: '', cycle: 12, region: 'Delhi NCR' };
  assert.deepEqual(A.toRpcFilter(s), { cycle: 12, regions: ['Delhi NCR'], pins: [], categories: [], keywords: [], merchant_types: [] });
  assert.deepEqual(A.scopeFilter(s), { cycle: 12 });
  assert.deepEqual(A.scopeFilter(A.defaultFilters(TODAY)), { from: '2026-12-12', to: '2026-12-18' });
  assert.equal(A.fileTag(s), 'cycle12');
  assert.equal(A.fileTag(A.defaultFilters(TODAY)), '2026-12-12_2026-12-18');
  assert.equal(A.contextText(s), 'cycle 12 · region Delhi NCR');
  assert.equal(A.contextText({ ...s, cycle: null }), 'latest cycle · region Delhi NCR');
});

test('comparison wording and coverage (spec 5.1, 4.4a rule 3)', () => {
  const d = A.defaultFilters(TODAY);
  assert.equal(A.comparisonText(d), 'vs previous 7 days');
  assert.equal(A.comparisonText({ ...d, from: TODAY, to: TODAY }), 'vs previous 1 day');
  assert.equal(A.comparisonText({ ...d, preset: 'cycle', cycle: 12 }), 'cycle 12 vs cycle 11');
  assert.equal(A.comparisonText({ ...d, preset: 'cycle', cycle: null }), 'this cycle vs last cycle');
  const k = { slots: 560, current_keywords: 28, matched_keywords: 9, current_pairs: 560, matched_pairs: 180 };
  assert.equal(A.coverageText(k), 'on 9 of 28 keywords (180 of 560 keyword × PIN pairs)');
  assert.equal(A.coverageText({ ...k, matched_pairs: 0, matched_keywords: 0 }), 'no overlap with the previous period');
  assert.equal(A.coverageText({ ...k, slots: 0 }), '');
  assert.equal(A.coverageText(undefined), '');
  assert.equal(A.headerComparison(d, k), 'vs previous 7 days, on 9 of 28 keywords (180 of 560 keyword × PIN pairs)');
  assert.equal(A.headerComparison({ ...d, preset: 'cycle', cycle: 12 }, { ...k, matched_pairs: 0 }), 'cycle 12 vs cycle 11, no overlap with the previous period');
  assert.equal(A.headerComparison(d, { slots: 0 }), 'vs previous 7 days');
});

test('like-for-like change: empty when nothing overlaps', () => {
  assert.deepEqual(A.lflDelta(0.25, 0.5), { text: '−25.0 pts', dir: 'down' });
  assert.deepEqual(A.lflDelta(0.5, 0.25), { text: '+25.0 pts', dir: 'up' });
  assert.deepEqual(A.lflDelta(null, null), { text: 'no overlap with the previous period', dir: 'none' });
  assert.deepEqual(A.lflDelta(0.3, null), { text: 'no overlap with the previous period', dir: 'none' });
});

test('keywordsForCategory narrows the keyword menu', () => {
  const map = { 'face wash': 'Beauty', serum: 'Beauty', 'dog food': 'Pet care' };
  assert.deepEqual(A.keywordsForCategory(map, 'Beauty'), ['face wash', 'serum']);
  assert.deepEqual(A.keywordsForCategory(map, 'Pet care'), ['dog food']);
  assert.deepEqual(A.keywordsForCategory(map, ''), ['dog food', 'face wash', 'serum']);
  assert.deepEqual(A.keywordsForCategory(map, 'Nope'), []);
  assert.deepEqual(A.keywordsForCategory(undefined, ''), []);
});

test('toRpcFilter and contextText', () => {
  const s = { ...A.defaultFilters(TODAY), region: 'Delhi NCR', store: 'express' };
  assert.deepEqual(A.toRpcFilter(s), { from: '2026-12-12', to: '2026-12-18', regions: ['Delhi NCR'], pins: [], categories: [], keywords: [], merchant_types: ['express'] });
  assert.equal(A.contextText(s), '2026-12-12 to 2026-12-18 · region Delhi NCR · express stores');
  assert.equal(A.contextText({ ...A.defaultFilters(TODAY), from: TODAY, to: TODAY, keyword: 'serum' }), '2026-12-18 · keyword serum');
});

test('number formats', () => {
  assert.equal(A.fmtPct(0.1234), '12.3%');
  assert.equal(A.fmtPct(0), '0.0%');
  assert.equal(A.fmtPct('0.5'), '50.0%');
  assert.equal(A.fmtPct(null), '–');
  assert.equal(A.fmtRupee(1234.56), '₹1,235');
  assert.equal(A.fmtRupee(99.4), '₹99');
  assert.equal(A.fmtRupee(null), '–');
  assert.equal(A.fmtInt(1234567), '12,34,567');
  assert.equal(A.fmtInt(950), '950');
  assert.equal(A.fmtInt(undefined), '–');
  assert.equal(A.fmtNum(1.0666667), '1.07');
  assert.equal(A.fmtIndiaTime('2026-12-18T08:35:00Z'), '18 Dec 2026, 14:05 IST');
  assert.equal(A.fmtIndiaTime('2026-12-17T18:30:00Z'), '18 Dec 2026, 00:00 IST');
  assert.equal(A.fmtIndiaTime(null), '–');
  assert.equal(A.formatCell('pct', 0.25), '25.0%');
  assert.equal(A.formatCell('bool', true), 'yes');
  assert.equal(A.formatCell('text', ''), '–');
  assert.equal(A.formatCell('nonsense', 'x'), 'x');
});

test('fmtDelta', () => {
  assert.deepEqual(A.fmtDelta(0.30, 0.25, 'share'), { text: '+5.0 pts', dir: 'up' });
  assert.deepEqual(A.fmtDelta(0.25, 0.30, 'share'), { text: '−5.0 pts', dir: 'down' });
  assert.deepEqual(A.fmtDelta(0.25, 0.25, 'share'), { text: 'no change', dir: 'flat' });
  assert.deepEqual(A.fmtDelta(110, 100, 'count'), { text: '+10%', dir: 'up' });
  assert.deepEqual(A.fmtDelta(50, 100, 'count'), { text: '−50%', dir: 'down' });
  assert.deepEqual(A.fmtDelta(5, 0, 'count'), { text: 'new', dir: 'up' });
  assert.deepEqual(A.fmtDelta(0, 0, 'count'), { text: 'no change', dir: 'flat' });
  assert.deepEqual(A.fmtDelta(5, null, 'count'), { text: 'no previous data', dir: 'none' });
  assert.deepEqual(A.fmtDelta(null, 0.2, 'share'), { text: 'no previous data', dir: 'none' });
});

test('foldTop: top 12 plus Other adds up exactly', () => {
  const rows = Array.from({ length: 15 }, (_, i) => ({ brand: 'B' + (i + 1), slots: 15 - i, sos: (15 - i) / 120, weighted_sos: (15 - i) / 240 }));
  const total = rows.reduce((a, r) => a + r.slots, 0);
  const folded = A.foldTop(rows, 12, ['slots', 'sos', 'weighted_sos']);
  assert.equal(folded.length, 13);
  assert.deepEqual(folded.slice(0, 12).map((r) => r.brand), rows.slice(0, 12).map((r) => r.brand));
  const other = folded[12];
  assert.equal(other.brand, 'Other');
  assert.equal(other.folded, 3);
  assert.equal(other.slots, 3 + 2 + 1);
  assert.equal(folded.reduce((a, r) => a + r.slots, 0), total);
  assert.ok(Math.abs(folded.reduce((a, r) => a + r.sos, 0) - 1) < 1e-9);
  // nothing to fold: rows come back as they are
  assert.deepEqual(A.foldTop(rows.slice(0, 5), 12, ['slots']), rows.slice(0, 5));
  // a highlighted brand further down is kept (13 rows + Other)
  const kept = A.foldTop(rows, 12, ['slots'], 'B14');
  assert.deepEqual(kept.map((r) => r.brand).slice(-2), ['B14', 'Other']);
  assert.equal(kept[kept.length - 1].slots, 3 + 1);
  assert.equal(kept.reduce((a, r) => a + r.slots, 0), total);
  // string numbers (as some drivers return numeric) still sum
  assert.equal(A.foldTop([{ brand: 'a', slots: '3' }, { brand: 'b', slots: '4' }, { brand: 'c', slots: '5' }], 1, ['slots'])[1].slots, 9);
});

test('topBrands', () => {
  const rows = [{ brand: 'B', slots: 2 }, { brand: 'A', slots: 2 }, { brand: 'C', slots: 5 }, { brand: 'B', slots: 1 }];
  assert.deepEqual(A.topBrands(rows, 2), ['C', 'B']);
  assert.deepEqual(A.topBrands(rows, 10), ['C', 'B', 'A']);
});

test('csvText quotes commas, quotes and newlines', () => {
  const cols = [{ key: 'brand', label: 'Brand' }, { key: 'n', label: 'Slots, all' }];
  assert.equal(A.csvText(cols, [{ brand: 'Dot & Key', n: 3 }, { brand: 'Say "hi", ok', n: null }, { brand: 'a\nb', n: 0 }]),
    '﻿Brand,"Slots, all"\r\nDot & Key,3\r\n"Say ""hi"", ok",\r\n"a\nb",0\r\n');
  assert.equal(A.csvText(cols, []), '﻿Brand,"Slots, all"\r\n');
});

test('csvText guards spreadsheet formulas in text but leaves numbers alone', () => {
  const cols = [{ key: 'a', label: 'A' }];
  const out = A.csvText(cols, [{ a: '=1+1' }, { a: '@x' }, { a: '-cmd' }, { a: '+1' }, { a: -5 }, { a: 'ok' }]);
  assert.equal(out, "\ufeffA\r\n'=1+1\r\n'@x\r\n'-cmd\r\n'+1\r\n-5\r\nok\r\n");
});

test('error classes', () => {
  assert.equal(A.classifyError(new TypeError('Failed to fetch')), 'paused');
  assert.equal(A.classifyError({ message: 'x', status: 503 }), 'paused');
  assert.equal(A.classifyError({ message: 'JWT expired', code: 'PGRST301' }), 'auth');
  assert.equal(A.classifyError({ message: 'x', status: 401 }), 'auth');
  assert.equal(A.classifyError({ message: 'The date range is longer than 366 days.', code: 'P0001' }), 'plain');
  assert.match(A.errorText(new TypeError('Failed to fetch')), /^Database is paused or unreachable/);
  assert.equal(A.errorText({ message: 'The date range is longer than 366 days.' }), 'The date range is longer than 366 days.');
});

// ---- Task 6 review fixes ----

test('METRIC_DEFS has exactly the 16 metric ids of spec 4.5', () => {
  const { METRIC_DEFS } = require('../metrics.js');
  assert.deepEqual(Object.keys(METRIC_DEFS).sort(), ['ad_intensity_by_region', 'ad_pressure_by_keyword', 'brand_pack_size',
    'dark_store_mix', 'discount_by_brand', 'explore', 'kpis', 'organic_vs_paid', 'pack_size', 'paid_by_brand', 'price_index',
    'promotion_mix', 'sos_by_brand', 'sos_by_region', 'sos_trend', 'stores_by_pin']);
  for (const v of Object.values(METRIC_DEFS)) assert.ok(v.length > 20);
});

test('a URL keyword outside the URL category is dropped on load', () => {
  const map = { shampoo: 'Hair', 'face wash': 'Skin' };
  const st = (q) => A.queryToFilters(q, TODAY, map).state;
  assert.equal(st('?cat=Hair&kw=face+wash').keyword, '');
  assert.equal(st('?cat=Hair&kw=shampoo').keyword, 'shampoo');
  assert.equal(st('?kw=face+wash').keyword, 'face wash');   // no category: nothing to contradict
  assert.equal(A.queryToFilters('?cat=Hair&kw=face+wash', TODAY).state.keyword, 'face wash');   // map unknown yet
  assert.equal(A.dropStaleKeyword({ category: 'Hair', keyword: 'face wash' }, map).keyword, '');
});

test('fmtInt of empty, null and undefined is a dash', () => {
  for (const v of ['', null, undefined]) assert.equal(A.fmtInt(v), '–');
  assert.equal(A.fmtInt(0), '0');
});

test('comparisonText at cycle 0 has no previous cycle', () => {
  const d = A.defaultFilters(TODAY);
  assert.equal(A.comparisonText({ ...d, preset: 'cycle', cycle: 0 }), 'cycle 0 (no previous cycle)');
});

test('csvText guard covers tab and CR prefixes, and guard plus quoting', () => {
  const cols = [{ key: 'a', label: 'A' }];
  const out = A.csvText(cols, [{ a: '\tx' }, { a: '\rx' }, { a: '=a,b' }]);
  assert.equal(out, "﻿A\r\n'\tx\r\n\"'\rx\"\r\n\"'=a,b\"\r\n");
});
