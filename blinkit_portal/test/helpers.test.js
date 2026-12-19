'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('../static/helpers.js');
const CASES = require('./estimate_cases.json');

const DEFAULTS = { enabled: true, keywords_per_run: 1, top_n: 10, run_times: ['09:00', '12:30', '16:00', '19:30'],
  max_delay_min: 90, daily_request_cap: 100, exclude_pins: [], exclude_keywords: [] };
const ist = (s) => Date.parse(`${s}+05:30`);

function build(c) {
  const lists = { pins: Array.from({ length: c.pins }, (_, i) => ({ pin: `p${i}` })),
    keywords: Array.from({ length: c.keywords }, (_, i) => ({ keyword: `k${i}` })) };
  const config = { ...DEFAULTS, ...c.config,
    exclude_pins: lists.pins.slice(0, c.excluded_pins || 0).map((p) => p.pin),
    exclude_keywords: lists.keywords.slice(0, c.excluded_keywords || 0).map((k) => k.keyword) };
  return { config, lists };
}

for (const c of CASES) {
  test(`estimate: ${c.name}`, () => {
    const { config, lists } = build(c);
    const got = H.estimate(config, lists, c.pace);
    for (const [key, value] of Object.entries(c.expect)) assert.equal(got[key], value, key);
  });
}

test('istParts and clockAdd use India time', () => {
  assert.deepEqual(H.istParts('2026-12-18T23:30:00Z'), { day: '2026-12-19', hm: '05:00' });
  assert.deepEqual(H.istParts('2026-12-19T09:30:00+05:30'), { day: '2026-12-19', hm: '09:30' });
  assert.equal(H.clockAdd('23:50', 20), '00:10');
  assert.equal(H.clockAdd('12:45', 20), '13:05');
});

test('groupRunsByDay groups by India day, newest first, with Today and Yesterday', () => {
  const now = ist('2026-12-19T11:05:00');
  const runs = [
    { run_id: 'a', start: '2026-12-17T21:26:41+05:30' },
    { run_id: 'b', start: '2026-12-19T09:00:04+05:30' },
    { run_id: 'c', start: '2026-12-18T23:50:00+05:30' },
    { run_id: 'd', start: '2026-12-19T05:21:15+05:30' },
    { run_id: 'e', start: '2026-12-16T19:30:02+05:30' },
    // 18:40 UTC on the 18th is 00:10 on the 19th in India
    { run_id: 'f', start: '2026-12-18T18:40:00+00:00' },
  ];
  const g = H.groupRunsByDay(runs, now);
  assert.deepEqual(g.map((x) => [x.label, x.runs.map((r) => r.run_id)]),
    [['Today', ['b', 'd', 'f']], ['Yesterday', ['c']], ['Thu 17 Dec', ['a']], ['Wed 16 Dec', ['e']]]);
  assert.deepEqual(g.map((x) => x.day), ['2026-12-19', '2026-12-18', '2026-12-17', '2026-12-16']);
  assert.deepEqual(H.groupRunsByDay([], now), []);
});

test('badgeFor', () => {
  const ok = { status: 'done', pushed: true, files_missing: false };
  assert.deepEqual(H.badgeFor(ok), { tone: 'ok', icon: 'check', text: 'Sent to dashboard' });
  assert.equal(H.badgeFor({ ...ok, pushed: false }).text, 'Not sent – Retry');
  assert.equal(H.badgeFor({ ...ok, status: 'capped' }).text, 'Stopped early: daily limit');
  assert.equal(H.badgeFor({ ...ok, status: 'capped' }).tone, 'warn');
  assert.equal(H.badgeFor({ ...ok, status: 'stopped' }).text, 'Stopped by you');
  assert.equal(H.badgeFor({ ...ok, status: 'error' }).text, 'Failed');
  assert.equal(H.badgeFor({ ...ok, status: 'blocked' }).tone, 'bad');
  assert.equal(H.badgeFor({ ...ok, status: 'partial' }).tone, 'warn');
  assert.equal(H.badgeFor({ ...ok, files_missing: true }).text, 'Files missing');
  // the worse problem wins: a stopped run that never reached the dashboard says so
  assert.equal(H.badgeFor({ ...ok, status: 'stopped', pushed: false }).text, 'Not sent – Retry');
});

test('finishMessage', () => {
  const ok = { status: 'done', pushed: true };
  assert.deepEqual(H.finishMessage(ok), { text: 'Run finished and sent to the dashboard.', ok: true });
  assert.match(H.finishMessage({ ...ok, status: 'stopped' }).text, /^Stopped by you\. Results were sent/);
  assert.equal(H.finishMessage({ ...ok, status: 'capped' }).ok, false);
  assert.match(H.finishMessage({ status: 'error', error: 'boom' }).text, /boom/);
  assert.equal(H.finishMessage(undefined).ok, false);
});

test('timeRemaining', () => {
  const now = ist('2026-12-19T12:45:00');
  assert.deepEqual(H.timeRemaining(4, 20, 1.25, now), { minutes: 20, text: 'About 20 min left · finishes around 13:05 IST' });
  assert.equal(H.timeRemaining(20, 20, 1.25, now).text, 'Less than a minute left');
  assert.equal(H.timeRemaining(0, 0, 1.25, now).text, 'Getting ready…');
  assert.equal(H.timeRemaining(2, 20, 1.25, now).text, 'About 23 min left · finishes around 13:08 IST');
});

test('sweepState', () => {
  const now = ist('2026-12-19T11:05:00');
  const S = { config: { ...DEFAULTS }, requests_today: 15, running: null, tripped: null, pause_until: null,
    plan: { date: '2026-12-19', slots: { '12:30': { start: '2026-12-19T12:42:00+05:30', status: 'planned' },
      '09:00': { start: '2026-12-19T09:10:00+05:30', status: 'ran' } } } };
  assert.equal(H.sweepState(S, now).title, 'On – next run 12:42 IST');
  assert.equal(H.sweepState({ ...S, config: { ...DEFAULTS, enabled: false } }, now).title, 'Off');
  assert.equal(H.sweepState({ ...S, requests_today: 100 }, now).kind, 'capped');
  assert.match(H.sweepState({ ...S, requests_today: 100 }, now).startReason, /Daily limit reached \(100 of 100\)/);
  assert.equal(H.sweepState({ ...S, tripped: { at: '2026-12-19T10:30:00+05:30', error: 'HTTP 403' } }, now).kind, 'tripped');
  assert.equal(H.sweepState({ ...S, pause_until: '2026-12-20T10:30:00+05:30' }, now).title, 'Paused until tomorrow 10:30 IST');
  const run = { run_id: 'r', pins_done: 6, pins_total: 20, stop_requested: false };
  assert.equal(H.sweepState({ ...S, running: run }, now).title, 'Running – 6 of 20 searches done');
  assert.match(H.sweepState({ ...S, running: { ...run, stop_requested: true } }, now).title, /^Stopping/);
  assert.equal(H.sweepState(S, now, { starting: true }).kind, 'running');
  // all of today's slots are done: the next run is tomorrow's first
  const done = { ...S, plan: { date: '2026-12-19', slots: { '09:00': { status: 'ran' } } } };
  assert.equal(H.sweepState(done, now).title, 'On – next run tomorrow 09:00 IST');
});

test('planText and startText', () => {
  const { config, lists } = build(CASES[0]);
  const x = H.estimate(config, lists, 1.25);
  const p = H.planText(x, config, '12:30');
  assert.equal(p.tone, '');
  assert.match(p.lines[0].text, /^~20 requests \(1 term × 20 PINs\), about 25 min\. The 12:30 run starts up to 90 min late, so it finishes around 12:55–14:25\./);
  assert.match(p.lines[1].text, /4 runs at 09:00, 12:30, 16:00, 19:30 .* ≈ 80 of 100 requests\./);
  assert.match(p.lines[2].text, /72 keywords on, 4 keyword searches a day, so each keyword is searched about every 18 days\./);
  const big = build(CASES[1]);
  const q = H.planText(H.estimate(big.config, big.lists, 1.25), big.config, '');
  assert.equal(q.tone, 'bad');
  assert.match(q.lines[1].warn, /Over the daily limit: only about 5 of the 144/);
  assert.match(q.lines[0].warn, /runs would overlap/);
  const few = build(CASES[5]);
  assert.match(H.planText(H.estimate(few.config, few.lists, 1.25), few.config, '').lines[2].text, /searched about 2 times a day at every PIN/);
  const none = build(CASES[3]);
  assert.match(H.planText(H.estimate(none.config, none.lists, 1.25), none.config, '').lines[2].warn, /No PINs switched on/);
  const s = H.startText(x, 15);
  assert.equal(s.strong, 'About 25 min, ~20 requests, 85 left today.');
  assert.equal(s.canStart, true);
  assert.match(H.startText(x, 90).rest, /Only 10 are left, so this run will stop early/);
  assert.equal(H.startText(H.estimate(none.config, none.lists, 1.25), 0).canStart, false);
});

test('diffSettings', () => {
  const a = { ...DEFAULTS };
  assert.deepEqual(H.diffSettings(a, { ...a, run_times: [...a.run_times] }), []);
  assert.deepEqual(H.diffSettings(a, { ...a, keywords_per_run: 2, run_times: ['09:00'], exclude_pins: ['1', '2'], exclude_keywords: [] }),
    ['Search terms per run: 1 → 2', 'Run times changed', 'PINs: 2 switched off']);
  assert.deepEqual(H.diffSettings({ ...a, exclude_pins: ['1', '2'] }, { ...a, exclude_pins: ['2', '3'] }),
    ['PINs: 1 switched on, 1 switched off']);
});

test('renderCheck skips an unchanged input and reports a changed one', () => {
  const a = H.renderCheck('', { runs: [1, 2] });
  assert.equal(a.changed, true);
  assert.equal(H.renderCheck(a.sig, { runs: [1, 2] }).changed, false);
  assert.equal(H.renderCheck(a.sig, { runs: [1, 3] }).changed, true);
});

test('numberField: empty or out-of-range is invalid, never 0', () => {
  assert.deepEqual(H.numberField('', 1, 10), { ok: false, value: null, msg: 'Enter a whole number from 1 to 10.' });
  assert.equal(H.numberField('  ', 1, 10).ok, false);
  assert.equal(H.numberField('0', 1, 10).ok, false);
  assert.equal(H.numberField('11', 1, 10).ok, false);
  assert.equal(H.numberField('2.5', 1, 10).ok, false);
  assert.deepEqual(H.numberField('0', 0, 180), { ok: true, value: 0, msg: '' });
  assert.equal(H.numberField('7', 1, 10).value, 7);
});

test('retryDelay backs off for 3 failures, then gives up', () => {
  assert.deepEqual([1, 2, 3].map(H.retryDelay), [2000, 4000, 8000]);
  assert.equal(H.retryDelay(4), null);
});

test('quickReason: why Run quick check is disabled, from the requests left today', () => {
  assert.equal(H.quickReason(1, 100, 99), '');                      // exactly enough
  assert.equal(H.quickReason(5, 100, 95), '');
  assert.equal(H.quickReason(2, 100, 99), "Only 1 of today's Blinkit requests is left, and this quick check needs 2. Try fewer results pages, or wait until tomorrow.");
  assert.equal(H.quickReason(3, 100, 98), "Only 2 of today's Blinkit requests are left, and this quick check needs 3. Try fewer results pages, or wait until tomorrow.");
  assert.equal(H.quickReason(1, 100, 100), "No Blinkit requests are left today, and this quick check needs 1. Try fewer results pages, or wait until tomorrow.");
  assert.equal(H.quickReason(1, 100, 120), "No Blinkit requests are left today, and this quick check needs 1. Try fewer results pages, or wait until tomorrow.");
  assert.equal(H.quickReason(NaN, 100, 100), '');                   // an invalid page count is the form's own message
});
