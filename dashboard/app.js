'use strict';
// BlowUp market dashboard: the frame (login, filters, header, tabs, chart cards). The pure helpers come first and
// are tested with node (dashboard/test/app.test.js); the browser wiring is below them. Chart option builders are
// in charts.js, the tabs in tabs.js and admin.js.

const TZ = 'Asia/Kolkata';
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const PRESETS = { '7': 7, '30': 30, '90': 90, all: 366 };   // "All" = the longest range the database allows
const TAB_IDS = ['overview', 'adpressure', 'price', 'darkstores', 'explore', 'admin'];
const TAB_LABELS = { overview: 'Overview', adpressure: 'Ad pressure', price: 'Price', darkstores: 'Dark stores',
  explore: 'Explore', admin: 'Admin' };
const QUERY_KEYS = { region: 'region', pin: 'pin', category: 'cat', keyword: 'kw', store: 'store', highlight: 'hl' };

// ---- dates (India time) -----------------------------------------------------------------------------------------

function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function daysBetween(from, to) {   // inclusive
  return Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000) + 1;
}

function todayIndia(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

function previousPeriod(from, to) {   // the same number of days immediately before "from"
  const days = daysBetween(from, to);
  return { from: addDays(from, -days), to: addDays(from, -1), days };
}

function presetRange(preset, today) {
  return { from: addDays(today, -(PRESETS[preset] - 1)), to: today };
}

function validateRange(from, to) {   // '' when fine, else the message to show under the date fields
  if (!ISO.test(from || '') || !ISO.test(to || '')) return 'Pick a from and a to date.';
  if (from > to) return 'The from date is after the to date.';
  if (daysBetween(from, to) > 366) return 'The range is longer than 366 days.';
  return '';
}

// ---- filter state <-> URL query string --------------------------------------------------------------------------

// preset: '7' | '30' | '90' | 'all' | 'custom' | 'cycle'. With 'cycle' the dates are empty and `cycle` holds the latest
// cycle number (null until the page has asked the database); the filter sent to SQL is then {cycle}, not dates.
function defaultFilters(today) {
  return { preset: '7', ...presetRange('7', today), cycle: null, region: '', pin: '', category: '', keyword: '', store: '', highlight: '' };
}

function filtersToQuery(state, tab) {
  const q = new URLSearchParams();
  q.set('p', state.preset);
  if (state.preset === 'custom') { q.set('from', state.from); q.set('to', state.to); }
  for (const [key, name] of Object.entries(QUERY_KEYS)) if (state[key]) q.set(name, state[key]);
  if (tab && tab !== 'overview') q.set('tab', tab);
  return q.toString();
}

// With a category picked the keyword menu lists only its keywords: a keyword from another category is dropped.
function dropStaleKeyword(state, map) {
  if (state.category && state.keyword && map && Object.keys(map).length && map[state.keyword] !== state.category) state.keyword = '';
  return state;
}

function queryToFilters(search, today, keywordMap) {   // keywordMap (keyword -> category) is optional: known only after the menus load
  const q = new URLSearchParams(search);
  const state = defaultFilters(today);
  const p = q.get('p');
  if (p === 'custom' && validateRange(q.get('from'), q.get('to')) === '') {
    Object.assign(state, { preset: 'custom', from: q.get('from'), to: q.get('to') });
  } else if (p === 'cycle') {
    Object.assign(state, { preset: 'cycle', from: '', to: '' });
  } else if (Object.hasOwn(PRESETS, p)) {
    Object.assign(state, { preset: p }, presetRange(p, today));
  }
  for (const [key, name] of Object.entries(QUERY_KEYS)) state[key] = q.get(name) || '';
  dropStaleKeyword(state, keywordMap);
  const tab = q.get('tab');
  return { state, tab: TAB_IDS.includes(tab) ? tab : 'overview' };
}

function toRpcFilter(s) {   // the jsonb the SQL functions take (spec 4.4); the page offers one value per filter
  const list = (v) => (v ? [v] : []);
  const scope = s.preset === 'cycle' ? { cycle: s.cycle } : { from: s.from, to: s.to };
  return { ...scope, regions: list(s.region), pins: list(s.pin), categories: list(s.category),
    keywords: list(s.keyword), merchant_types: list(s.store) };
}

function scopeFilter(s) {   // just the period, for the filter menus (they ignore every other filter)
  return s.preset === 'cycle' ? { cycle: s.cycle } : { from: s.from, to: s.to };
}

function fileTag(s) {   // for CSV file names
  return s.preset === 'cycle' ? `cycle${s.cycle}` : `${s.from}_${s.to}`;
}

function contextText(s) {   // the filter context in every chart title
  const parts = [s.preset === 'cycle' ? (s.cycle == null ? 'latest cycle' : `cycle ${s.cycle}`) : s.from === s.to ? s.from : `${s.from} to ${s.to}`];
  if (s.region) parts.push(`region ${s.region}`);
  if (s.pin) parts.push(`PIN ${s.pin}`);
  if (s.category) parts.push(s.category);
  if (s.keyword) parts.push(`keyword ${s.keyword}`);
  if (s.store) parts.push(`${s.store} stores`);
  return parts.join(' · ');
}

// ---- number formats (spec 5.3) ----------------------------------------------------------------------------------

const NF = new Intl.NumberFormat('en-IN');

function fmtInt(n) { return n == null || n === '' || Number.isNaN(Number(n)) ? '–' : NF.format(Math.round(Number(n))); }
function fmtPct(r) { return r == null || Number.isNaN(Number(r)) ? '–' : (Number(r) * 100).toFixed(1) + '%'; }
function fmtRupee(n) { return n == null || Number.isNaN(Number(n)) ? '–' : '₹' + NF.format(Math.round(Number(n))); }
function fmtNum(n) { return n == null || Number.isNaN(Number(n)) ? '–' : Number(n).toFixed(2); }

function fmtIndiaTime(iso) {   // "18 Dec 2026, 14:05 IST"
  if (!iso) return '–';
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: 'numeric', month: 'short',
    year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso))
    .map((p) => [p.type, p.value]));
  return `${parts.day} ${parts.month} ${parts.year}, ${parts.hour}:${parts.minute} IST`;
}

const FORMATS = { int: fmtInt, pct: fmtPct, rupee: fmtRupee, num: fmtNum, time: fmtIndiaTime,
  bool: (v) => (v == null ? '–' : v ? 'yes' : 'no'), text: (v) => (v == null || v === '' ? '–' : String(v)) };

function formatCell(kind, v) { return (FORMATS[kind] || FORMATS.text)(v); }

function fmtDelta(cur, prev, kind) {   // kind 'share': points; kind 'count': relative percent
  if (cur == null || prev == null) return { text: 'no previous data', dir: 'none' };
  const c = Number(cur), p = Number(prev);
  if (kind === 'share') {
    const d = (c - p) * 100;
    if (Math.abs(d) < 0.05) return { text: 'no change', dir: 'flat' };
    return { text: `${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(1)} pts`, dir: d > 0 ? 'up' : 'down' };
  }
  if (p === 0) return { text: c === 0 ? 'no change' : 'new', dir: c === 0 ? 'flat' : 'up' };
  const d = ((c - p) / p) * 100;
  if (Math.abs(d) < 0.5) return { text: 'no change', dir: 'flat' };
  return { text: `${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(0)}%`, dir: d > 0 ? 'up' : 'down' };
}

// ---- comparison wording (spec 5.1 and 4.4a rule 3) ----

function comparisonText(s) {   // "vs previous 7 days", or "cycle 12 vs cycle 11" for the cycle preset
  if (s.preset === 'cycle') {
    if (s.cycle == null) return 'this cycle vs last cycle';
    return s.cycle === 0 ? 'cycle 0 (no previous cycle)' : `cycle ${s.cycle} vs cycle ${s.cycle - 1}`;
  }
  const d = daysBetween(s.from, s.to);   // the previous period has the same number of days
  return `vs previous ${d} day${d === 1 ? '' : 's'}`;
}

function coverageText(k) {   // what a like-for-like change rests on, from an m_kpis row
  if (!k || !k.slots) return '';
  if (!k.matched_pairs) return 'no overlap with the previous period';
  return `on ${fmtInt(k.matched_keywords)} of ${fmtInt(k.current_keywords)} keywords ` +
    `(${fmtInt(k.matched_pairs)} of ${fmtInt(k.current_pairs)} keyword × PIN pairs)`;
}

function headerComparison(s, k) {
  const cov = coverageText(k);
  return comparisonText(s) + (cov ? ', ' + cov : '');
}

function lflDelta(cur, prev) {   // a like-for-like change in points; empty when no pair was searched in both periods
  if (cur == null || prev == null) return { text: 'no overlap with the previous period', dir: 'none' };
  return fmtDelta(cur, prev, 'share');
}

function keywordsForCategory(map, category) {   // map: keyword -> category (m_filter_options.keyword_categories)
  const all = Object.keys(map || {}).sort();
  return category ? all.filter((k) => map[k] === category) : all;
}

// ---- rows -------------------------------------------------------------------------------------------------------

// Keep the first n rows (SQL orders them by slots, descending), plus the highlighted brand if it is further down;
// fold the rest into one "Other" row whose numbers are exact sums, so the chart adds up.
function foldTop(rows, n, sumFields, keep) {
  const head = [], rest = [];
  rows.forEach((r, i) => (i < n || r.brand === keep ? head : rest).push(r));
  if (!rest.length) return head;
  const other = { brand: 'Other', folded: rest.length };
  for (const f of sumFields) other[f] = rest.reduce((a, r) => a + Number(r[f] || 0), 0);
  return [...head, other];
}

function topBrands(rows, n) {   // brands with the most slots over rows that carry {brand, slots}
  const total = new Map();
  for (const r of rows) total.set(r.brand, (total.get(r.brand) || 0) + Number(r.slots || 0));
  return [...total].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, n).map(([b]) => b);
}

function csvText(columns, rows) {   // columns: [{key, label}]; a BOM first so Excel reads the rupee sign right
  const cell = (v) => {
    if (v == null) return '';
    let s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;   // spreadsheet formula injection: a leading quote makes it text
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return '﻿' + [columns.map((c) => cell(c.label)).join(','),
    ...rows.map((r) => columns.map((c) => cell(r[c.key])).join(','))].join('\r\n') + '\r\n';
}

function classifyError(err) {   // 'auth' = back to login; 'paused' = project asleep or offline; 'plain' = show the text
  const msg = String((err && err.message) || err || '');
  const status = Number(err && (err.status || err.code));
  if (/jwt|not authenticated|invalid api key/i.test(msg) || status === 401 || (err && err.code === 'PGRST301')) return 'auth';
  if (/failed to fetch|networkerror|load failed|fetch failed/i.test(msg) || [502, 503, 504, 520, 521, 522, 523, 540].includes(status)) return 'paused';
  return 'plain';
}

function errorText(err) {
  const kind = classifyError(err);
  if (kind === 'paused') return 'Database is paused or unreachable. The owner can restore it from the Supabase dashboard.';
  if (kind === 'auth') return 'Your session expired. Sign in again.';
  return String((err && err.message) || err || 'Something went wrong.');
}

if (typeof module !== 'undefined') {
  module.exports = { addDays, daysBetween, todayIndia, previousPeriod, presetRange, validateRange, defaultFilters, dropStaleKeyword,
    filtersToQuery, queryToFilters, toRpcFilter, scopeFilter, fileTag, contextText, comparisonText, coverageText,
    headerComparison, lflDelta, keywordsForCategory, fmtInt, fmtPct, fmtRupee, fmtNum, fmtIndiaTime,
    formatCell, fmtDelta, foldTop, topBrands, csvText, classifyError, errorText, TAB_IDS, TAB_LABELS, PRESETS };
}

// ---- browser wiring (everything below needs a page) -------------------------------------------------------------

if (typeof window !== 'undefined') {
  const Dash = window.Dash = { tabs: {}, charts: [], cache: new Map(), state: null, tab: 'overview', session: null,
    role: null, client: null, token: 0, lastRange: null };
  Object.assign(Dash, { addDays, daysBetween, previousPeriod, validateRange, toRpcFilter, scopeFilter, fileTag, contextText,
    comparisonText, coverageText, headerComparison, lflDelta, keywordsForCategory, fmtInt, fmtPct,
    fmtRupee, fmtNum, fmtIndiaTime, formatCell, fmtDelta, foldTop, topBrands, csvText, classifyError, errorText });

  const $ = (sel, root = document) => root.querySelector(sel);
  const el = (tag, props = {}, ...kids) => {
    const node = Object.assign(document.createElement(tag), props);
    for (const k of kids.flat()) if (k != null) node.append(k);
    return node;
  };
  Dash.$ = $;
  Dash.el = el;

  // The (i) button that shows or hides a definition box; every button of one box keeps aria-expanded in step with it.
  Dash.infoButton = (box) => {
    const btn = el('button', { type: 'button', className: 'icon', textContent: 'ⓘ', title: 'What is this?',
      onclick: () => { box.hidden = !box.hidden; box.infoButtons.forEach((b) => b.setAttribute('aria-expanded', String(!box.hidden))); } });
    btn.setAttribute('aria-label', 'Definition');
    btn.setAttribute('aria-expanded', 'false');
    (box.infoButtons = box.infoButtons || []).push(btn);
    return btn;
  };

  // ---- data access ----

  // One RPC, all its rows: PostgREST returns at most 1000 rows per request, so read on until a short page.
  Dash.rpc = async (name, args = {}) => {
    const out = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await Dash.client.rpc(name, args).range(from, from + 999);
      if (error) throw error;
      out.push(...data);
      if (data.length < 1000) return out;
    }
  };

  Dash.rpcCached = (name, args = {}) => {   // one request per name + arguments until the filters or session change
    const key = name + JSON.stringify(args);
    if (!Dash.cache.has(key)) Dash.cache.set(key, Dash.rpc(name, args).catch((e) => { Dash.cache.delete(key); throw e; }));
    return Dash.cache.get(key);
  };
  Dash.clearMetricCache = () => Dash.cache.clear();

  Dash.f = () => toRpcFilter(Dash.state);
  Dash.today = () => todayIndia();   // used by admin.js (Task 9) when the cycle preset leaves from/to empty
  Dash.getKpis = () => Dash.rpcCached('m_kpis', { f: Dash.f() }).then((r) => r[0]);
  Dash.getSos = () => Dash.rpcCached('m_sos_by_brand', { f: Dash.f() });

  // ---- chart cards: title with context, info icon, loading / empty / error states, Table toggle, CSV ----

  // A card's own observer is disconnected when its chart is rebuilt; on a tab or filter change the cards are removed
  // from the page with their chart boxes, so their observers have nothing left to watch.
  Dash.disposeCharts = () => { Dash.charts.forEach((c) => c.dispose()); Dash.charts = []; };

  // spec: {id, title, columns: [{key, label, fmt}], option?: (rows) => echarts option, height?: (rows) => px,
  //        withTable?: show the table under the chart, empty?: text, csvRows?: (rows) => rows, noCsv?: hide the page CSV, defId?: METRIC_DEFS key when it differs from id}
  Dash.card = (parent, spec) => {
    let rows = [], showTable = !spec.option, mine = 0, chart = null, watcher = null;
    const def = window.METRIC_DEFS[spec.defId || spec.id] || '';
    const body = el('div', { className: 'body' });
    const defBox = el('p', { className: 'def', hidden: true }, def);
    const info = Dash.infoButton(defBox);
    const toggle = el('button', { type: 'button', textContent: 'Table', hidden: !spec.option || spec.withTable,
      onclick: () => { showTable = !showTable; toggle.textContent = showTable ? 'Chart' : 'Table'; draw(); } });
    const csv = el('button', { type: 'button', textContent: 'CSV', onclick: () => {
      const data = spec.csvRows ? spec.csvRows(rows) : rows;
      Dash.download(`${spec.id}_${fileTag(Dash.state)}.csv`, csvText(spec.columns, data));
    } });
    const card = el('section', { className: 'card' + (spec.half ? '' : ' wide') },
      el('header', {}, el('h3', {}, `${spec.title} `, el('span', { className: 'ctx', textContent: contextText(Dash.state) })),
        info, el('span', { className: 'spacer' }), toggle, csv),
      defBox, body);
    parent.append(card);
    csv.hidden = true;
    if (spec.noCsv) csv.remove();   // a card with its own download

    const message = (text, cls) => { body.replaceChildren(el('p', { className: 'state ' + cls, textContent: text })); };

    function tableEl(data) {
      const head = el('tr', {}, spec.columns.map((c) => el('th', { textContent: c.label, className: (c.fmt || 'text') === 'text' ? '' : 'num' })));
      const trs = data.map((r) => el('tr', {}, spec.columns.map((c) =>
        el('td', { textContent: formatCell(c.fmt || 'text', r[c.key]), className: (c.fmt || 'text') === 'text' ? '' : 'num' }))));
      return el('div', { className: 'scroll' }, el('table', {}, el('thead', {}, head), el('tbody', {}, trs)));
    }

    function freeChart() {   // the Chart/Table toggle and a new show() rebuild the chart: release the old one first
      if (watcher) watcher.disconnect();
      if (chart) { chart.dispose(); Dash.charts = Dash.charts.filter((c) => c !== chart); }
      chart = watcher = null;
    }

    function draw() {
      freeChart();
      body.replaceChildren();
      if (spec.option && !showTable) {
        const chartBox = el('div', { className: 'chart' });
        chartBox.style.height = (spec.height ? spec.height(rows) : 320) + 'px';
        body.append(chartBox);
        const c = chart = window.echarts.init(chartBox, null, { renderer: 'canvas' });
        c.setOption(spec.option(rows));
        Dash.charts.push(c);
        watcher = new ResizeObserver(() => c.resize());
        watcher.observe(chartBox);
        if (spec.withTable) body.append(tableEl(rows));
      } else {
        body.append(tableEl(rows));
      }
    }

    return {
      body,
      // Show the rows a promise resolves to. A newer show() makes an older, slower one a no-op.
      async show(promise) {
        const run = ++mine;
        csv.hidden = true;
        freeChart();
        message('Loading…', 'loading');
        try {
          const result = await promise;
          if (run !== mine) return;
          rows = result;
          if (!rows.length) { message(spec.empty || 'No searches in this range', 'empty'); return; }
          csv.hidden = false;
          draw();
        } catch (err) {
          if (run !== mine) return;
          if (classifyError(err) === 'auth') { Dash.sessionLost(); return; }
          message(errorText(err), 'error');
        }
      },
    };
  };

  Dash.download = (name, text, type = 'text/csv;charset=utf-8') => {
    const a = el('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  Dash.grid = (panel) => { const g = el('div', { className: 'grid' }); panel.append(g); return g; };

  // ---- login ----

  const show = (id, on) => { $('#' + id).hidden = !on; };

  function showLogin(note) {
    Dash.disposeCharts();
    show('app', false);
    show('login', true);
    $('#login-note').textContent = note || '';
  }

  Dash.sessionLost = () => {   // an expired session returns to the login screen; the URL, with the filters, stays
    Dash.session = null;
    Dash.entered = false;
    Dash.cache.clear();
    showLogin('Your session expired. Sign in again to continue.');
  };

  async function sendLink() {
    const email = $('#login-email').value.trim().toLowerCase();
    if (!email) { $('#login-note').textContent = 'Type your email first.'; return; }
    $('#login-note').textContent = 'Sending…';
    $('#send-link').disabled = true;
    let error;
    try {
      ({ error } = await Dash.client.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname } }));
    } catch (e) { error = e; }
    $('#send-link').disabled = false;
    if (error) { $('#login-note').textContent = errorText(error); return; }
    localStorage.setItem('dash.return', location.search);   // the link may open in another tab: keep the filters
    $('#login-note').textContent = 'Check your email and click the sign-in link. This tab signs in too when you come back to it.';
  }

  async function verifyCode() {
    const email = $('#login-email').value.trim().toLowerCase();
    const token = $('#login-code').value.trim();
    if (!/^\d{6}$/.test(token)) { $('#login-note').textContent = 'The code is 6 digits.'; return; }
    const { error } = await Dash.client.auth.verifyOtp({ email, token, type: 'email' });
    if (error) $('#login-note').textContent = error.message;
  }

  // ---- header, filters, tabs ----

  async function loadRole() {
    const { data, error } = await Dash.client.from('team').select('email, role');
    if (error) throw error;
    const me = (data || []).find((r) => r.email === Dash.session.user.email.toLowerCase());
    Dash.role = me ? me.role : null;
    $('#banner').hidden = Boolean(me);
    $('#banner').textContent = 'Your email is not on the team; ask an admin.';
  }
  Dash.loadRole = loadRole;

  async function renderHeader() {
    const s = Dash.state;
    $('#asof').textContent = 'Data as of …';
    $('#vs').textContent = comparisonText(s);
    $('#topn').textContent = 'top …';
    const token = Dash.token;
    try {
      const [asof, kpis] = await Promise.all([Dash.rpcCached('m_data_as_of'), Dash.getKpis()]);
      if (token !== Dash.token) return;
      $('#asof').textContent = 'Data as of ' + fmtIndiaTime(asof[0] && asof[0].data_as_of);
      $('#vs').textContent = headerComparison(s, kpis);
      $('#topn').textContent = 'top ' + (kpis ? kpis.top_n : '–');
    } catch (err) {
      if (token !== Dash.token) return;
      if (classifyError(err) === 'auth') return Dash.sessionLost();
      $('#asof').textContent = errorText(err);
      $('#topn').textContent = '';
    }
  }

  function fillSelect(sel, values, current, allLabel) {
    const list = [...new Set([...(values || []), ...(current ? [current] : [])])];
    sel.replaceChildren(el('option', { value: '', textContent: allLabel }),
      ...list.map((v) => el('option', { value: v, textContent: v })));
    sel.value = current || '';
  }

  async function renderOptions() {
    const s = Dash.state, token = Dash.token;
    const note = $('#filters-note');
    note.textContent = '';
    const [opts, sos] = await Promise.allSettled([Dash.rpcCached('m_filter_options', { f: scopeFilter(s) }), Dash.getSos()]);
    if (token !== Dash.token) return;
    if (opts.status === 'rejected' || sos.status === 'rejected') {
      const bad = [opts, sos].find((r) => r.status === 'rejected').reason;
      if (classifyError(bad) === 'auth') return Dash.sessionLost();
      if (opts.status === 'rejected') note.textContent = 'Filter menus could not load: ' + errorText(opts.reason);
    }
    if (opts.status === 'fulfilled' && opts.value[0]) {
      const o = opts.value[0];
      Dash.keywordCategories = o.keyword_categories || {};
      const before = s.keyword;
      dropStaleKeyword(s, Dash.keywordCategories);
      if (before && !s.keyword) return Dash.refresh();   // a stale keyword from the URL: reload without it
      fillSelect($('#f-region'), o.regions, s.region, 'All regions');
      fillSelect($('#f-pin'), o.pins, s.pin, 'All PINs');
      fillSelect($('#f-category'), o.categories, s.category, 'All categories');
      fillSelect($('#f-keyword'), keywordsForCategory(Dash.keywordCategories, s.category), s.keyword, 'All keywords');
      fillSelect($('#f-store'), o.merchant_types, s.store, 'All store types');
    }
    fillSelect($('#f-highlight'), sos.status === 'fulfilled' ? sos.value.map((r) => r.brand).sort((a, b) => a.localeCompare(b)) : [],
      s.highlight, 'Highlight a brand');
  }

  function syncUrl() {
    history.replaceState(null, '', location.pathname + '?' + filtersToQuery(Dash.state, Dash.tab));
  }

  function renderTabs() {   // buttons are rebuilt only when the set of tabs changes, so keyboard focus survives a switch
    const ids = TAB_IDS.filter((id) => id !== 'admin' || Dash.role === 'admin');
    if (!ids.includes(Dash.tab)) Dash.tab = 'overview';
    const nav = $('#tabs');
    if (nav.children.length !== ids.length || ids.some((id, i) => nav.children[i].dataset.tab !== id)) {
      nav.replaceChildren(...ids.map((id) => {
        const b = el('button', { type: 'button', textContent: TAB_LABELS[id],
          onclick: () => { Dash.tab = id; syncUrl(); renderTabs(); renderPanel(); } });
        b.dataset.tab = id;
        return b;
      }));
    }
    for (const b of nav.children) {
      const on = b.dataset.tab === Dash.tab;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
  }

  function renderPanel() {
    Dash.disposeCharts();
    const panel = $('#panel');
    panel.replaceChildren();
    const err = Dash.state.preset === 'custom' ? validateRange(Dash.state.from, Dash.state.to) : '';
    $('#range-note').textContent = err;
    if (err) return;
    Dash.tabs[Dash.tab](panel);
  }

  Dash.rerender = () => { renderTabs(); renderPanel(); };   // e.g. after a role change

  Dash.refresh = async () => {   // filters changed: new numbers everywhere
    Dash.token += 1;
    const token = Dash.token;
    Dash.cache.clear();
    syncUrl();
    syncControls();
    if (Dash.state.preset === 'cycle' && Dash.state.cycle == null) {   // "This cycle vs last cycle" needs the latest cycle
      try {
        const [row] = await Dash.rpcCached('m_data_as_of');
        if (token !== Dash.token) return;
        Dash.state.cycle = row ? row.latest_cycle : null;
      } catch (err) {
        if (token !== Dash.token) return;
        if (classifyError(err) === 'auth') return Dash.sessionLost();
        Dash.disposeCharts();   // no stale numbers under the new filter
        $('#panel').replaceChildren(el('p', { className: 'state error', textContent: errorText(err) }));
        $('#range-note').textContent = errorText(err);
        $('#asof').textContent = errorText(err);
        return;
      }
      if (Dash.state.cycle == null) {
        Dash.disposeCharts();
        $('#panel').replaceChildren();
        $('#range-note').textContent = 'No run has a cycle number yet.';
        return;
      }
    }
    renderPanel();
    if (Dash.state.preset === 'custom' && validateRange(Dash.state.from, Dash.state.to)) return;   // nothing valid to fetch yet
    renderHeader();
    renderOptions();
  };

  function syncControls() {
    const s = Dash.state;
    document.querySelectorAll('#presets button').forEach((b) => {
      b.classList.toggle('active', b.dataset.preset === s.preset);
      b.setAttribute('aria-pressed', String(b.dataset.preset === s.preset));
    });
    $('#custom').hidden = s.preset !== 'custom';
    $('#range-note').textContent = '';
    $('#f-from').value = s.from;
    $('#f-to').value = s.to;
  }

  function setPreset(preset) {
    const today = todayIndia();
    if (Dash.state.from) Dash.lastRange = { from: Dash.state.from, to: Dash.state.to };   // the last real date range
    if (preset === 'custom') Object.assign(Dash.state, { preset, cycle: null }, Dash.state.from ? {} : Dash.lastRange || { from: addDays(today, -6), to: today });
    else if (preset === 'cycle') Object.assign(Dash.state, { preset, from: '', to: '', cycle: null });
    else Object.assign(Dash.state, { preset, cycle: null }, presetRange(preset, today));
    Dash.refresh();
  }

  function wireFilters() {
    $('#presets').replaceChildren(...[['7', '7 days'], ['30', '30 days'], ['90', '90 days'], ['all', 'All'],
      ['cycle', 'This cycle vs last cycle'], ['custom', 'Custom']]
      .map(([p, label]) => {
        const b = el('button', { type: 'button', textContent: label, ariaPressed: 'false', onclick: () => setPreset(p) });
        b.dataset.preset = p;
        return b;
      }));
    $('#f-from').onchange = $('#f-to').onchange = () => {
      Object.assign(Dash.state, { preset: 'custom', cycle: null, from: $('#f-from').value, to: $('#f-to').value });
      Dash.refresh();
    };
    for (const [id, key] of [['f-region', 'region'], ['f-pin', 'pin'], ['f-category', 'category'], ['f-keyword', 'keyword'],
      ['f-store', 'store'], ['f-highlight', 'highlight']]) {
      $('#' + id).onchange = (e) => {
        Dash.state[key] = e.target.value;
        // With a category picked, the keyword menu lists only its keywords: drop a keyword from another category.
        if (key === 'category') dropStaleKeyword(Dash.state, Dash.keywordCategories || {});
        Dash.refresh();
      };
    }
  }

  // ---- start ----

  async function enter(session) {
    Dash.session = session;
    const restore = localStorage.getItem('dash.return');
    if (restore && !location.search) history.replaceState(null, '', location.pathname + restore);
    localStorage.removeItem('dash.return');
    const parsed = queryToFilters(location.search, todayIndia());
    Dash.state = parsed.state;
    Dash.tab = parsed.tab;
    show('login', false);
    show('app', true);
    $('#who').textContent = session.user.email;
    try {
      await loadRole();
    } catch (err) {
      if (classifyError(err) === 'auth') return Dash.sessionLost();
      $('#banner').hidden = false;
      $('#banner').textContent = errorText(err);
    }
    renderTabs();
    Dash.refresh();
  }

  Dash.init = async () => {
    const cfg = window.DASHBOARD_CONFIG;
    Dash.client = window.supabase.createClient(cfg.SUPABASE_URL, cfg.PUBLISHABLE_KEY,
      { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
    $('#email-form').onsubmit = (e) => { e.preventDefault(); sendLink(); };
    $('#code-form').onsubmit = (e) => { e.preventDefault(); verifyCode(); };
    $('#sign-out').onclick = () => { Dash.manualSignOut = true; Dash.client.auth.signOut(); };
    wireFilters();
    Dash.entered = false;
    Dash.client.auth.onAuthStateChange((event, session) => {
      if (session && !Dash.entered) { Dash.entered = true; setTimeout(() => enter(session), 0); }   // not inside the auth callback
      else if (!session && event === 'SIGNED_OUT' && !Dash.manualSignOut) Dash.sessionLost();
      else if (!session) { Dash.entered = false; Dash.manualSignOut = false; Dash.cache.clear(); showLogin(''); }
    });
    // The email link opens in a new tab, which signs in and saves the session. When the person comes back to this
    // tab (or the saved session changes), pick that session up instead of staying on the login screen.
    const pickUp = async () => {
      if (Dash.entered) return;
      const { data } = await Dash.client.auth.getSession();
      if (data && data.session && !Dash.entered) { Dash.entered = true; enter(data.session); }
    };
    window.addEventListener('focus', pickUp);
    window.addEventListener('storage', pickUp);
  };

  window.addEventListener('DOMContentLoaded', Dash.init);
}
