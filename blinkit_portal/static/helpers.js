'use strict';
// Pure helpers of the portal page (blinkit_portal/static/index.html). No DOM here, so node can test them:
//   node --test blinkit_portal/test/*.test.js        (no npm packages)
(function () {
  const IST_MS = 5.5 * 3600 * 1000;
  const DEFAULT_PACE = 1.25;
  const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pad2 = (n) => String(n).padStart(2, '0');
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const toMs = (x) => (typeof x === 'number' ? x : Date.parse(x));

  // {day: 'YYYY-MM-DD', hm: 'HH:MM'} of an instant (ISO text or milliseconds) in India time.
  function istParts(x) {
    const d = new Date(toMs(x) + IST_MS);
    return { day: d.toISOString().slice(0, 10), hm: `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}` };
  }

  // 'HH:MM' plus a number of minutes, wrapping past midnight.
  function clockAdd(hm, add) {
    const [h, m] = hm.split(':').map(Number);
    const t = (((h * 60 + m + Math.round(add)) % 1440) + 1440) % 1440;
    return `${pad2(Math.floor(t / 60))}:${pad2(t % 60)}`;
  }

  // 'Today', 'Yesterday' or 'Wed 16 Dec' for an India day.
  function dayLabel(day, nowMs) {
    const today = istParts(nowMs).day;
    if (day === today) return 'Today';
    if (day === istParts(toMs(nowMs) - 86400000).day) return 'Yesterday';
    const d = new Date(`${day}T00:00:00Z`);
    return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  }

  // Runs (any order, each with an ISO `start`) as [{day, label, runs}], newest day first, newest run first.
  function groupRunsByDay(runs, nowMs) {
    const sorted = [...runs].sort((a, b) => Date.parse(b.start) - Date.parse(a.start));
    const groups = [];
    for (const r of sorted) {
      const day = istParts(r.start).day;
      let g = groups[groups.length - 1];
      if (!g || g.day !== day) {
        g = { day, label: dayLabel(day, nowMs), runs: [] };
        groups.push(g);
      }
      g.runs.push(r);
    }
    return groups;
  }

  // The badge of a run: {tone: 'ok'|'warn'|'bad', icon, text}. Never colour alone: icon and words.
  function badgeFor(r) {
    if (r.files_missing) return { tone: 'bad', icon: 'doc', text: 'Files missing' };
    if (r.status === 'error') return { tone: 'bad', icon: 'alert', text: 'Failed' };
    if (r.status === 'blocked') return { tone: 'bad', icon: 'alert', text: 'Failed – Blinkit refused' };
    if (!r.pushed) return { tone: 'bad', icon: 'alert', text: 'Not sent – Retry' };
    if (r.status === 'capped') return { tone: 'warn', icon: 'stop', text: 'Stopped early: daily limit' };
    if (r.status === 'stopped') return { tone: 'warn', icon: 'pause', text: 'Stopped by you' };
    if (r.status === 'partial') return { tone: 'warn', icon: 'alert', text: 'Sent – some searches failed' };
    return { tone: 'ok', icon: 'check', text: 'Sent to dashboard' };
  }

  // One sentence under the status strip when a run has just ended: {text, ok}.
  function finishMessage(r) {
    if (!r) return { text: 'The run ended without leaving a record. Check the run list.', ok: false };
    if (r.status === 'error') return { text: `The run failed: ${r.error}`, ok: false };
    if (r.status === 'blocked') return { text: 'Stopped: Blinkit turned down a request. Nothing sent after that.', ok: false };
    const sent = r.pushed ? 'Results were sent to the dashboard.' : 'Results are not on the dashboard yet: use Retry.';
    if (r.status === 'stopped') return { text: `Stopped by you. ${sent}`, ok: r.pushed };
    if (r.status === 'capped') return { text: `Stopped early: daily limit reached. ${sent}`, ok: false };
    if (r.status === 'partial') return { text: `Finished, but some searches failed. ${sent}`, ok: false };
    return { text: r.pushed ? 'Run finished and sent to the dashboard.' : `Run finished. ${sent}`, ok: r.pushed };
  }

  // Time left in a running sweep: {minutes, text}. total 0 means the lists are still being prepared.
  function timeRemaining(done, total, pace, nowMs) {
    if (!total) return { minutes: null, text: 'Getting ready…' };
    const minutes = Math.max(0, total - done) * pace;
    if (minutes < 1) return { minutes, text: 'Less than a minute left' };
    const left = Math.round(minutes);
    return { minutes, text: `About ${left} min left · finishes around ${clockAdd(istParts(nowMs).hm, left)} IST` };
  }

  // The same numbers as portal.py estimate(config, lists, pace); both are tested on blinkit_portal/test/estimate_cases.json.
  function estimate(config, lists, pace) {
    const outPins = new Set(config.exclude_pins || []);
    const outTerms = new Set(config.exclude_keywords || []);
    const pins = lists.pins.filter((p) => !outPins.has(p.pin)).length;
    const terms = lists.keywords.filter((k) => !outTerms.has(k.keyword)).length;
    const termsPerRun = Math.min(config.keywords_per_run, terms);
    const requests = termsPerRun * pins;
    const minutes = requests ? Math.max(1, Math.floor(requests * pace + 0.5)) : 0;
    const times = [...new Set(config.run_times)].sort();
    const n = times.length;
    const mins = times.map((t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3)));
    const gaps = mins.map((m, i) => (((mins[(i + 1) % n] - m) % 1440 + 1440) % 1440) || 1440);
    const gap = n > 1 ? Math.min(...gaps) : 1440;
    const delay = config.max_delay_min;
    const cap = config.daily_request_cap;
    const perDay = requests * n;
    const want = termsPerRun * n;
    const fit = pins ? Math.floor(cap / pins) : 0;
    const searches = Math.min(want, fit);
    return {
      requests, minutes, runs: n, terms, pins, terms_per_run: termsPerRun, per_day: perDay, cap,
      over: perDay > cap, want, fit, searches_per_day: searches,
      per_keyword: terms ? searches / terms : 0, days: searches ? Math.ceil(terms / searches) : 0,
      overlap: requests > 0 && n > 0 && minutes + delay > gap, gap, empty: terms === 0 || pins === 0, delay_max: delay,
    };
  }

  const duration = (m) => (m < 90 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`);

  // The three lines under Settings: {tone: ''|'warn'|'bad', lines: [{label, text, warn}]}.
  // nextBase is the next base run time ('HH:MM') or '' when there is none.
  function planText(x, c, nextBase) {
    const each = [`~${x.requests} requests (${plural(x.terms_per_run, 'term')} × ${plural(x.pins, 'PIN')}), about ${x.requests ? duration(x.minutes) : '0 min'}.`];
    if (nextBase && x.requests) {
      const a = clockAdd(nextBase, x.minutes);
      each.push(`The ${nextBase} run starts up to ${c.max_delay_min} min late, so it finishes around ${a}${c.max_delay_min ? `–${clockAdd(nextBase, x.minutes + c.max_delay_min)}` : ''}.`);
    } else if (!x.runs) each.push('No run times set.');
    each.push(`Records the top ${c.top_n} products per search; that does not change requests.`);
    const lines = [{ label: 'Each run', text: each.join(' '),
      warn: x.overlap ? `A run can take longer than the ${duration(x.gap)} gap between run times, so runs would overlap.` : '' }];
    lines.push({ label: 'Per day',
      text: `${plural(x.runs, 'run')}${x.runs ? ` at ${[...new Set(c.run_times)].sort().join(', ')} (about 1 in 7 skipped at random)` : ''} ≈ ${x.per_day} of ${x.cap} requests.`,
      warn: x.over ? `Over the daily limit: only about ${x.fit} of the ${x.want} term searches (each at every PIN) fit each day; the rest stop early.` : '' });
    if (x.empty) {
      const what = [x.terms === 0 ? 'keywords' : '', x.pins === 0 ? 'PINs' : ''].filter(Boolean).join('/');
      lines.push({ label: 'Rotation', text: '', warn: `No ${what} switched on: runs would search nothing.` });
    } else {
      let t = `${plural(x.terms, 'keyword')} on`;
      if (!x.runs) t += '. No run times set, so nothing rotates';
      else if (x.per_keyword >= 1) {
        const k = Number.isInteger(x.per_keyword) ? x.per_keyword : x.per_keyword.toFixed(1);
        t += `, ${x.searches_per_day} keyword searches a day, so each keyword is searched about ${k} times a day at every PIN`;
      } else t += `, ${x.searches_per_day} keyword search${x.searches_per_day === 1 ? '' : 'es'} a day, so each keyword is searched about every ${plural(x.days, 'day')}`;
      lines.push({ label: 'Rotation', text: `${t}${x.over && x.runs ? ' (held back by the daily limit)' : ''}.`, warn: '' });
    }
    const warn = x.over || x.empty || !x.runs || x.overlap;
    return { tone: x.requests > x.cap ? 'bad' : warn ? 'warn' : '', lines };
  }

  // The words in the Start sweep now confirmation: {strong, rest, canStart}.
  function startText(x, usedToday) {
    const left = Math.max(0, x.cap - usedToday);
    if (!x.requests) return { strong: 'Nothing to search.', rest: ' No PINs or keywords are switched on.', canStart: false };
    return {
      strong: `About ${duration(x.minutes)}, ~${x.requests} requests, ${left} left today.`,
      rest: ` ${plural(x.terms_per_run, 'search term')} × ${plural(x.pins, 'PIN')}.`
        + (x.requests > left ? ` Only ${left} are left, so this run will stop early at the daily limit.` : '')
        + ' Results go to the dashboard when it finishes.',
      canStart: true,
    };
  }

  // Why Run quick check cannot start: a quick check reserves one request per results page against the daily limit.
  // '' when it can (or when `pages` is not a number: the form says that itself).
  function quickReason(pages, cap, usedToday) {
    const left = Math.max(0, cap - usedToday);
    if (!Number.isInteger(pages) || pages <= left) return '';
    return `${left ? `Only ${left} of today's Blinkit requests ${left === 1 ? 'is' : 'are'}` : 'No Blinkit requests are'} left${left ? '' : ' today'}, and this quick check needs ${pages}. Try fewer results pages, or wait until tomorrow.`;
  }

  // 'HH:MM IST' for today, 'tomorrow HH:MM IST' for another day.
  function whenLabel(iso, nowMs) {
    const p = istParts(iso);
    return `${p.day === istParts(nowMs).day ? '' : p.day > istParts(nowMs).day ? 'tomorrow ' : p.day + ' '}${p.hm} IST`;
  }

  // The next run: today's earliest planned start, else the next base time today (no plan yet), else tomorrow's first.
  function nextRun(S, nowMs) {
    const today = istParts(nowMs);
    const base = [...S.config.run_times].sort();
    const plan = S.plan && S.plan.date === today.day ? S.plan : null;
    if (plan) {
      const starts = Object.values(plan.slots).filter((s) => s.status === 'planned').map((s) => s.start).sort();
      if (starts.length) return { hm: istParts(starts[0]).hm, tomorrow: false };
    } else {
      const later = base.find((t) => t > today.hm);
      if (later) return { hm: later, tomorrow: false };
    }
    return base.length ? { hm: base[0], tomorrow: true } : null;
  }

  // The state of the sweep for the status strip. opts.starting: Start was pressed and the run has not shown up yet.
  function sweepState(S, nowMs, opts) {
    const c = S.config;
    const times = [...c.run_times].sort();
    const used = S.requests_today;
    const first = times.length ? times[0] : '';
    if ((S.running && S.running.run_id) || (opts && opts.starting)) {
      const r = S.running || {};
      const stopping = !!r.stop_requested;
      return {
        kind: 'running', icon: 'run',
        title: stopping ? 'Stopping – finishing the current search' : r.pins_total ? `Running – ${r.pins_done} of ${r.pins_total} searches done` : 'Running – getting ready',
        sub: stopping ? 'The sweep stops before its next search, which can take up to 2 minutes. Results so far are still sent.'
          : 'You can leave this page open or come back later.',
        startReason: '',
      };
    }
    if (S.tripped) {
      return { kind: 'tripped', icon: 'pause', title: 'Paused after repeated failures',
        sub: `Blinkit turned down requests at ${istParts(S.tripped.at).hm} IST: ${S.tripped.error}. Nothing runs until you resume.`,
        startReason: 'Paused after repeated failures. Resume the sweep first.' };
    }
    if (S.pause_until) {
      return { kind: 'paused', icon: 'pause', title: `Paused until ${whenLabel(S.pause_until, nowMs)}`,
        sub: 'Blinkit turned down a request, so the sweep waits 24 hours. Resume to run sooner.',
        startReason: 'Paused after Blinkit turned down a request. Resume the sweep first.' };
    }
    if (used >= c.daily_request_cap) {
      return { kind: 'capped', icon: 'stop', title: 'Stopped for today – daily limit reached',
        sub: `Used all ${c.daily_request_cap} Blinkit requests. Runs resume tomorrow${first ? ` at ${first} IST` : ''}.`,
        startReason: `Daily limit reached (${used} of ${c.daily_request_cap}). Resumes tomorrow${first ? ` at ${first} IST` : ''}.` };
    }
    if (!c.enabled) {
      return { kind: 'off', icon: 'off', title: 'Off',
        sub: `No automatic runs.${times.length ? ` Turn on to run at ${times.join(', ')} IST.` : ''}`, startReason: '' };
    }
    const next = nextRun(S, nowMs);
    return { kind: 'on', icon: 'clock', title: `On – ${next ? `next run ${next.tomorrow ? 'tomorrow ' : ''}${next.hm} IST` : 'no run times set'}`,
      sub: `${plural(times.length, 'run')} a day: ${times.join(', ')} IST`, startReason: '' };
  }

  // What Save will change, one short phrase each.
  const FIELD_LABELS = [['keywords_per_run', 'Search terms per run'], ['top_n', 'Products recorded per search'],
    ['max_delay_min', 'Random start delay'], ['daily_request_cap', 'Daily request limit']];
  function diffSettings(saved, draft) {
    const out = [];
    for (const [key, label] of FIELD_LABELS) if (saved[key] !== draft[key]) out.push(`${label}: ${saved[key]} → ${draft[key]}`);
    if ([...saved.run_times].sort().join() !== [...draft.run_times].sort().join()) out.push('Run times changed');
    for (const [key, label] of [['exclude_keywords', 'Keywords'], ['exclude_pins', 'PINs']]) {
      const on = saved[key].filter((i) => !draft[key].includes(i)).length;
      const off = draft[key].filter((i) => !saved[key].includes(i)).length;
      if (on || off) out.push(`${label}: ${[on ? `${on} switched on` : '', off ? `${off} switched off` : ''].filter(Boolean).join(', ')}`);
    }
    return out;
  }

  // A region is rebuilt only when its input changed: {sig, changed} for the previous signature and the new input.
  function renderCheck(prevSig, input) {
    const sig = JSON.stringify(input);
    return { sig, changed: sig !== prevSig };
  }

  // A settings number field: '' (or text the browser could not read) is invalid, not 0. {ok, value, msg}.
  function numberField(raw, min, max) {
    const t = String(raw).trim(), v = Number(t);
    if (t === '' || !Number.isInteger(v) || v < min || v > max) return { ok: false, value: null, msg: `Enter a whole number from ${min} to ${max}.` };
    return { ok: true, value: v, msg: '' };
  }

  // Quick-check polling: wait before retry number `failures` (1, 2, 3...), or null once it is time to give up.
  const QUICK_RETRIES = 3;
  const retryDelay = (failures) => (failures > QUICK_RETRIES ? null : 2000 * 2 ** (failures - 1));

  const api = { DEFAULT_PACE, renderCheck, numberField, retryDelay, quickReason, istParts, clockAdd, dayLabel, groupRunsByDay, badgeFor, finishMessage, timeRemaining,
    estimate, planText, startText, whenLabel, nextRun, sweepState, diffSettings, plural, duration };
  if (typeof module !== 'undefined') module.exports = api;
  else window.PortalHelpers = api;
})();
