'use strict';
// Wires blinkit_portal/static/index.html to the portal's endpoints. Pure logic lives in helpers.js (tested with node).
// Nothing from the server or from files is turned into HTML: text goes through textContent and nodes are built with h().
(() => {
  const H = window.PortalHelpers;
  const $ = (s) => document.querySelector(s);
  const POLL_RUNNING_MS = 5000, POLL_IDLE_MS = 30000, QUICK_POLL_MS = 2000;

  let S = null;              // the last GET /schedule reply
  let draft = null;          // unsaved settings
  let starting = false, startedAt = 0;   // Start pressed, run not yet seen holding the lock
  let lastRunId = null;      // the run seen last time, to notice when it ends
  let sending = null;        // {id, since}: a run that just ended and may still be sending its results
  let pollTimer = null, flashTimer = null, saveTimer = null, holdBanner = false;   // holdBanner: Send now is working or its result is showing
  const openRuns = new Set(), dayOpen = new Set(), rowNote = new Map();
  let dayInit = false, runsSig = '', reloadKeep = false;   // runsSig: what the Runs list was last built from

  // ---- small DOM helpers ----------------------------------------------------------------------------------------
  const SVG = 'http://www.w3.org/2000/svg';
  const PROPS = new Set(['value', 'checked', 'disabled', 'hidden', 'indeterminate', 'open']);
  function h(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (PROPS.has(k)) e[k] = v;
      else if (k.startsWith('on')) e[k] = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat()) if (c !== undefined && c !== null && c !== false) e.append(c.nodeType ? c : String(c));
    return e;
  }
  function ic(name) {
    const s = document.createElementNS(SVG, 'svg'), u = document.createElementNS(SVG, 'use');
    s.setAttribute('class', 'i');
    u.setAttribute('href', `#i-${name}`);
    s.append(u);
    return s;
  }
  const clear = (e) => e.replaceChildren();
  function say(msg) {            // the one aria-live region
    const l = $('#live');
    l.textContent = '';
    setTimeout(() => { l.textContent = msg; }, 30);
  }
  function fb(el, msg, kind, quiet) {   // a message beside its action, also announced unless quiet
    el.className = `fb ${kind || ''}`;
    el.replaceChildren(kind === 'ok' ? ic('check') : kind === 'bad' ? ic('alert') : '', msg);
    if (msg && !quiet) say(msg);
  }
  async function api(path, body) {
    const opt = body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
    const r = await fetch(path, opt);
    let d = {};
    try { d = await r.json(); } catch (e) { /* not JSON */ }
    if (!r.ok || d.error) throw new Error(d.error || `HTTP ${r.status}`);
    return d;
  }
  const saved = () => ({ keywords_per_run: S.config.keywords_per_run, top_n: S.config.top_n, max_delay_min: S.config.max_delay_min,
    daily_request_cap: S.config.daily_request_cap, run_times: [...S.config.run_times],
    exclude_pins: [...S.config.exclude_pins], exclude_keywords: [...S.config.exclude_keywords] });
  const pace = () => S.pace_min_per_request || H.DEFAULT_PACE;
  const now = () => Date.now();

  // ---- loading and polling --------------------------------------------------------------------------------------
  async function load(first) {
    try {
      S = await api('/schedule');
    } catch (e) {
      $('#stateT').textContent = 'The portal could not be reached';
      $('#stateS').textContent = e.message;
      say(`The portal could not be reached. ${e.message}`);
      schedulePoll();
      return;
    }
    if (S.running && S.running.run_id) starting = false;
    else if (starting && now() - startedAt > 30000) starting = false;
    const runId = S.running && S.running.run_id ? S.running.run_id : null;
    if (lastRunId && !runId) sending = { id: lastRunId, since: now() };
    lastRunId = runId;
    if (sending) {   // the sweep releases its lock before it pushes: give the push up to a minute before saying "use Retry"
      const r = S.runs.find((x) => x.run_id === sending.id);
      if (r && !r.pushed && now() - sending.since < 60000) fb($('#actFb'), 'Run ended. Sending results to the dashboard…', 'ok');
      else { const m = H.finishMessage(r); fb($('#actFb'), m.text, m.ok ? 'ok' : 'bad'); sending = null; }
    }
    reloadKeep = false;
    if (first || !draft) {
      draft = saved();
      syncInputs();
      renderTimes();
      renderPickers();
      fillQuickLists();
    }
    renderAll();
    quickResume();
    schedulePoll();
  }
  function schedulePoll() {
    clearTimeout(pollTimer);
    pollTimer = setTimeout(() => load(false), (S && S.running) || starting || sending ? POLL_RUNNING_MS : POLL_IDLE_MS);
  }
  function renderAll() { renderStatus(); renderRuns(); renderPlan(); renderReload(); renderQuickGate(); }

  // ---- status strip ---------------------------------------------------------------------------------------------
  function renderStatus() {
    const t = now(), st = H.sweepState(S, t, { starting }), c = S.config, run = S.running && S.running.run_id ? S.running : null;
    $('#stateT').replaceChildren(h('span', { class: 'state-ic' }, ic(st.icon)), st.title);
    $('#stateS').textContent = st.sub;
    $('#sw').setAttribute('aria-checked', String(c.enabled));
    const unsent = S.runs.filter((r) => !r.pushed && !r.files_missing);
    const banner = $('#banner');
    if (!holdBanner) {
      banner.classList.remove('done');
      if (st.kind === 'tripped' || st.kind === 'paused') showBanner(`Sweep ${st.kind === 'tripped' ? 'paused after repeated failures' : 'paused'}`, st.sub, 'Resume sweep', resume);
      else if (unsent.length) showBanner(`${unsent.length} run${unsent.length > 1 ? 's' : ''} not sent to dashboard`,
        'Their results are saved on this Mac. The dashboard is missing them until they are sent.', 'Send now', sendAll);
      else banner.hidden = true;
    }
    const running = st.kind === 'running';
    $('#stopBtn').hidden = !running;
    $('#startBtn').hidden = running;
    $('#resumeBtn').hidden = !(st.kind === 'tripped' || st.kind === 'paused');
    $('#startBtn').disabled = !!st.startReason;
    $('#startBtn').setAttribute('aria-describedby', st.startReason ? 'startWhy' : '');
    const why = $('#startWhy');
    why.hidden = !st.startReason;
    why.replaceChildren(...(st.startReason ? [ic('info'), st.startReason] : []));
    if (!running) $('#stopConf').hidden = true;
    else $('#startConf').hidden = true;
    $('#stopBtn').disabled = !!(run && run.stop_requested);
    // progress
    const prog = $('#prog');
    prog.hidden = !running;
    if (running) {
      const done = run ? run.pins_done : 0, total = run ? run.pins_total : 0, pc = total ? Math.round((done / total) * 100) : 0;
      $('#progT').textContent = total ? `${done} of ${total} searches done` : 'Getting the PIN and keyword lists ready…';
      $('#progLeft').textContent = H.timeRemaining(done, total, pace(), t).text;
      $('#progFill').style.width = `${pc}%`;
      $('#progBar').setAttribute('aria-valuenow', String(pc));
    }
    // meter
    const used = S.requests_today, cap = c.daily_request_cap, pct = Math.min(100, (used / cap) * 100);
    $('#mUsed').textContent = String(used);
    $('#mOf').textContent = `of ${cap} used today`;
    $('#mFill').style.width = `${pct}%`;
    $('#mFill').className = used >= cap ? 'full' : '';
    const bar = $('#mBar');
    bar.setAttribute('aria-valuemax', String(cap));
    bar.setAttribute('aria-valuenow', String(used));
    bar.setAttribute('aria-valuetext', `${used} of ${cap} requests used`);
    const nxt = S.lists ? H.estimate(S.config, S.lists, pace()).requests : 0, plan = $('#mPlan');
    plan.hidden = used >= cap || running || !nxt;
    if (!plan.hidden) { plan.style.left = `${pct}%`; plan.style.width = `${Math.min(100 - pct, (nxt / cap) * 100)}%`; }
    $('#mNote').replaceChildren(...(used >= cap ? [ic('alert'), ' Limit reached. Resets tomorrow.']
      : [`${cap - used} left today.${nxt ? ` Light part is what one more run would use (about ${nxt}).` : ''}`]));
  }
  function bannerIcon(name) {
    const u = document.createElementNS(SVG, 'use');
    u.setAttribute('href', `#i-${name}`);
    $('#banIcon').replaceChildren(u);
  }
  function showBanner(title, sub, label, fn) {
    const b = $('#banner');
    b.hidden = false;
    bannerIcon('alert');
    $('#banT').textContent = title;
    $('#banS').textContent = sub;
    const btn = $('#banBtn');
    btn.hidden = false;
    btn.classList.remove('busy');
    btn.textContent = label;
    btn.onclick = fn;
  }
  async function resume() {
    try {
      S = await api('/schedule/resume', {});
      fb($('#actFb'), 'Resumed.', 'ok');
      renderAll();
    } catch (e) { fb($('#actFb'), e.message, 'bad'); }
  }
  async function sendAll() {
    const btn = $('#banBtn'), todo = S.runs.filter((r) => !r.pushed && !r.files_missing);
    holdBanner = true;
    btn.classList.add('busy');
    btn.textContent = 'Sending…';
    let sent = 0, problem = '';
    for (const r of todo) {
      try {
        const d = await api('/schedule/push', { run_id: r.run_id });
        S = d;
        if (d.message.startsWith('Pushed')) sent++;
        else { problem = d.message; break; }
      } catch (e) { problem = e.message; break; }
    }
    const b = $('#banner');
    if (problem) { holdBanner = false; renderAll(); fb($('#actFb'), `Sent ${sent} of ${todo.length}. ${problem}`, 'bad'); return; }
    b.hidden = false;
    b.classList.add('done');
    bannerIcon('check');
    $('#banT').textContent = `Sent ${sent} run${sent === 1 ? '' : 's'} to the dashboard`;
    $('#banS').textContent = 'The dashboard now has them.';
    btn.hidden = true;
    say(`Sent ${sent} runs to the dashboard`);
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { holdBanner = false; btn.hidden = false; renderAll(); }, 3500);
    renderRuns();
  }

  // ---- reload lists ---------------------------------------------------------------------------------------------
  function renderReload() {
    const need = !!(S.lists_error || !S.lists);
    $('#reloadRow').hidden = !(need || reloadKeep);
    $('#reloadBtn2').hidden = !need;
    if (need && S.lists_error && !$('#reloadFb').textContent) fb($('#reloadFb'), S.lists_error, 'bad', true);
  }
  async function reloadLists(btn) {
    const f = [$('#reloadFb'), $('#actFb')], was = document.activeElement === btn;
    btn.disabled = true;
    try {
      S = await api('/schedule/reload', {});
      reloadKeep = true;
      if (S.lists) { renderPickers(); fillQuickLists(); }
      renderAll();
      if (S.lists_error) f.forEach((e, i) => fb(e, S.lists_error, 'bad', i));
      else f.forEach((e, i) => fb(e, 'Lists reloaded.', 'ok', i));
    } catch (e) { f.forEach((x, i) => fb(x, e.message, 'bad', i)); }
    btn.disabled = false;
    if (was && btn.hidden) $('#startBtn').focus();
  }
  $('#reloadBtn').onclick = () => reloadLists($('#reloadBtn'));
  $('#reloadBtn2').onclick = () => reloadLists($('#reloadBtn2'));

  // ---- start, stop, switch --------------------------------------------------------------------------------------
  $('#startBtn').onclick = () => {
    const x = S.lists ? H.estimate(S.config, S.lists, pace()) : null;
    if (!x) { fb($('#actFb'), 'The PIN and keyword lists are not loaded yet.', 'bad'); return; }
    const t = H.startText(x, S.requests_today);
    $('#startConfT').replaceChildren(h('strong', {}, t.strong), t.rest);
    $('#startGo').disabled = !t.canStart;
    $('#startConf').hidden = false;
    $('#startGo').focus();
    say('Confirm start');
  };
  $('#startNo').onclick = () => { $('#startConf').hidden = true; $('#startBtn').focus(); };
  $('#startGo').onclick = async () => {
    $('#startGo').classList.add('busy');
    try {
      await api('/schedule/run', {});
      starting = true;
      startedAt = now();
      $('#startConf').hidden = true;
      fb($('#actFb'), 'Started.', 'ok');
      renderStatus();
      clearTimeout(pollTimer);
      pollTimer = setTimeout(() => load(false), 2000);
    } catch (e) {
      $('#startConf').hidden = true;
      fb($('#actFb'), e.message, 'bad');
    }
    $('#startGo').classList.remove('busy');
  };
  $('#stopBtn').onclick = () => {
    const r = S.running || {};
    $('#stopConfT').replaceChildren(h('strong', {}, 'Stop this sweep?'),
      ` ${r.pins_done || 0} of ${r.pins_total || 0} searches are done. Those results are still sent to the dashboard; the rest are skipped. It stops before its next search, which can take up to 2 minutes.`);
    $('#stopConf').hidden = false;
    $('#stopGo').focus();
  };
  $('#stopNo').onclick = () => { $('#stopConf').hidden = true; };
  $('#stopGo').onclick = async () => {
    try {
      S = await api('/schedule/stop', {});
      $('#stopConf').hidden = true;
      fb($('#actFb'), 'Stopping after the current search.', 'ok');
      renderAll();
    } catch (e) {
      $('#stopConf').hidden = true;
      fb($('#actFb'), e.message, 'bad');
      load(false);
    }
  };
  $('#resumeBtn').onclick = resume;
  $('#sw').onclick = async () => {
    if (S.running && S.running.run_id) { $('#stopBtn').click(); return; }
    const on = !S.config.enabled;
    try {
      S = await api('/schedule', { ...S.config, enabled: on });
      fb($('#actFb'), on ? 'Automatic sweep is on.' : 'Automatic sweep is off. Runs already finished stay in the list.', 'ok');
      renderAll();
    } catch (e) { fb($('#actFb'), `Not changed: ${e.message}`, 'bad'); }
  };

  // ---- runs -----------------------------------------------------------------------------------------------------
  function noteFor(r) {
    const planned = r.pins_planned === undefined ? null : r.pins_planned, skipped = planned === null ? 0 : Math.max(0, planned - r.pins);
    if (r.files_missing) return 'The saved result files for this run are no longer on this Mac, so they cannot be sent again. Run this search again to recover the data.';
    if (r.status === 'error') return `The run could not start or crashed: ${r.error}. Nothing was recorded.`;
    if (r.status === 'blocked') return `Blinkit turned down a request (${r.error}), so the run stopped and the sweep paused itself for 24 hours.`;
    if (!r.pushed) return 'Results are saved on this Mac but have not reached the dashboard. Retry sends them again; nothing is searched again.';
    if (r.status === 'capped') return `The daily limit was reached part-way${planned === null ? '' : `: ${skipped} PIN${skipped === 1 ? ' was' : 's were'} skipped`}. What was found is on the dashboard.`;
    if (r.status === 'stopped') return 'You stopped this run. Results up to that point were sent to the dashboard.';
    if (r.status === 'partial') return `${r.errors} search${r.errors === 1 ? '' : 'es'} failed${r.left_out.length ? ` and ${r.left_out.length} PIN${r.left_out.length === 1 ? ' was' : 's were'} left out (${r.left_out.join('; ')})` : ''}. What was found is on the dashboard.`;
    return 'Completed normally.';
  }
  function daySummary(g, live) {
    const bad = g.runs.filter((r) => !r.pushed || r.files_missing || r.status === 'error' || r.status === 'blocked').length;
    const early = g.runs.filter((r) => r.pushed && (r.status === 'capped' || r.status === 'stopped')).length;
    const req = g.runs.reduce((a, r) => a + r.blinkit_requests, 0) + (live ? live.requests_used : 0);
    const n = g.runs.length + (live ? 1 : 0);
    const parts = [live ? '1 running' : '', bad ? `${bad} not sent or failed` : '', early ? `${early} stopped early` : ''].filter(Boolean);
    return `${H.plural(n, 'run')} · ${H.plural(req, 'request')} · ${parts.length ? parts.join(', ') : 'all sent'}`;
  }
  function liveRow(run) {
    const t = now(), left = H.timeRemaining(run.pins_done, run.pins_total, pace(), t).text;
    return h('div', { class: 'run' }, h('div', { class: 'line' },
      h('div', { class: 'tm' }, H.istParts(run.started_at || run.since).hm),
      h('div', { class: 'what' }, 'Running now', h('small', {}, `${run.pins_done} of ${run.pins_total} searches · ${left}`)),
      h('div', {}, h('span', { class: 'badge b-info' }, ic('run'), 'Running')), h('div'), h('div')));
  }
  function runRow(r) {
    const b = H.badgeFor(r), t = H.istParts(r.start), noteEl = h('div', { class: 'runfb fb', role: 'status', style: 'grid-column:2/-1;min-height:0' });
    const saved_ = rowNote.get(r.run_id);
    if (saved_) fb(noteEl, saved_.msg, saved_.kind);
    const setNote = (msg, kind) => { rowNote.set(r.run_id, { msg, kind }); fb(noteEl, msg, kind); };
    const acts = h('div', { class: 'acts' });
    if (!r.pushed && !r.files_missing) {
      const retry = h('button', { class: 'btn sm primary', 'data-rid': r.run_id, 'data-k': 'retry' }, ic('retry'), 'Retry');
      retry.onclick = async () => {
        retry.classList.add('busy');
        retry.replaceChildren(ic('retry'), 'Sending…');
        try {
          const d = await api('/schedule/push', { run_id: r.run_id });
          S = d;
          rowNote.set(r.run_id, { msg: d.message, kind: d.message.startsWith('Pushed') ? 'ok' : 'bad' });
          renderAll();
        } catch (e) {
          retry.classList.remove('busy');
          retry.replaceChildren(ic('retry'), 'Retry');
          setNote(e.message, 'bad');
        }
      };
      acts.append(retry);
    }
    if (!r.files_missing && r.rows > 0) {
      const dl = h('button', { class: 'btn sm', 'data-rid': r.run_id, 'data-k': 'dl' }, ic('down'), 'Download');
      dl.onclick = () => {
        const a = h('a', { href: `/sweeps/${encodeURIComponent(r.run_id)}.csv`, download: '' });
        document.body.append(a);
        a.click();
        a.remove();
        setNote(`Download started: ${r.rows} rows.`, 'ok');
      };
      acts.append(dl);
    }
    const open = openRuns.has(r.run_id);
    const xp = h('button', { class: 'xp', 'data-rid': r.run_id, 'data-k': 'xp', 'aria-expanded': String(open), 'aria-label': `Details for ${t.hm} run` }, ic('chev'));
    const planned = r.pins_planned === undefined ? null : r.pins_planned;
    const dl_ = (k, v) => h('div', {}, h('dt', {}, k), h('dd', {}, String(v)));
    const detail = h('div', { class: 'detail', hidden: !open },
      h('dl', {}, dl_('PINs searched', planned === null ? r.pins : `${r.pins} of ${planned}`),
        dl_('PINs skipped', planned === null ? 'not recorded' : Math.max(0, planned - r.pins)),
        dl_('Blinkit requests used', r.blinkit_requests), dl_('Products recorded', r.rows),
        dl_('Duplicates dropped', r.duplicates_dropped || 0), dl_('Address lookups', r.nominatim_requests)),
      h('p', { class: 'note' }, noteFor(r)), h('p', { class: 'rid' }, `Run ID ${r.run_id}`));
    xp.onclick = () => {
      const x = xp.getAttribute('aria-expanded') !== 'true';
      xp.setAttribute('aria-expanded', String(x));
      detail.hidden = !x;
      if (x) openRuns.add(r.run_id); else openRuns.delete(r.run_id);
    };
    return h('div', { class: 'run' }, h('div', { class: 'line' },
      h('div', { class: 'tm' }, t.hm),
      h('div', { class: 'what' }, r.keywords.join(', ') || 'No keyword', h('small', {}, `${planned === null ? r.pins : `${r.pins} of ${planned}`} PINs · ${r.rows} products`)),
      h('div', {}, h('span', { class: `badge b-${b.tone}` }, ic(b.icon), b.text)), acts, xp, noteEl), detail);
  }
  function renderRuns() {
    const t = now(), live = S.running && S.running.run_id ? S.running : null, groups = H.groupRunsByDay(S.runs, t);
    const today = H.istParts(t).day;
    if (!dayInit) { dayOpen.add(today); dayInit = true; }
    if (live && !groups.some((g) => g.day === today)) groups.unshift({ day: today, label: 'Today', runs: [] });
    const box = $('#runs');
    const left = live ? H.timeRemaining(live.pins_done, live.pins_total, pace(), t).text : '';
    const chk = H.renderCheck(runsSig, { runs: S.runs, live, left, today, notes: [...rowNote] });
    if (!chk.changed) return;      // a poll that found nothing new must not rebuild the list under the user's focus
    runsSig = chk.sig;
    const a = document.activeElement, focused = a && box.contains(a) ? { rid: a.dataset.rid, k: a.dataset.k, day: a.dataset.day } : null;
    drawRuns(box, groups, live, today);
    if (!focused) return;
    const q = focused.day ? `[data-day="${focused.day}"]` : `[data-rid="${focused.rid}"][data-k="${focused.k}"]`;
    const again = box.querySelector(q) || box.querySelector(`[data-rid="${focused.rid}"][data-k="xp"]`);
    if (again) again.focus();
  }
  function drawRuns(box, groups, live, today) {
    if (!groups.length) { box.replaceChildren(h('p', { style: 'padding:16px 20px;color:var(--muted)' }, 'No runs yet.')); return; }
    box.replaceChildren(...groups.map((g) => {
      const isToday = g.day === today, d = h('details', { class: 'dayg', open: dayOpen.has(g.day) },
        h('summary', { class: 'day', 'data-day': g.day }, ic('chev'), h('strong', {}, g.label), h('span', {}, daySummary(g, isToday ? live : null))),
        isToday && live ? liveRow(live) : null, g.runs.map(runRow));
      d.addEventListener('toggle', () => { if (d.open) dayOpen.add(g.day); else dayOpen.delete(g.day); });
      return d;
    }));
  }

  // ---- settings -------------------------------------------------------------------------------------------------
  const FIELDS = [['keywords_per_run', 's-kw'], ['top_n', 's-top'], ['max_delay_min', 's-spread'], ['daily_request_cap', 's-cap']];
  function syncInputs() {
    badFields.clear();
    for (const [k, id] of FIELDS) {
      $(`#${id}`).value = draft[k];
      $(`#${id}`).setAttribute('aria-invalid', 'false');
      $(`#${id}-err`).replaceChildren();
    }
  }
  const badFields = new Set();
  for (const [k, id] of FIELDS) {
    const input = $(`#${id}`), err = h('span', { class: 'fb bad', id: `${id}-err`, role: 'status' });
    input.after(err);
    input.addEventListener('input', () => {
      const n = H.numberField(input.value, Number(input.min), Number(input.max));
      if (n.ok) { draft[k] = n.value; badFields.delete(id); } else badFields.add(id);
      input.setAttribute('aria-invalid', String(!n.ok));
      input.setAttribute('aria-describedby', n.ok ? '' : err.id);
      err.replaceChildren(...(n.ok ? [] : [ic('alert'), n.msg]));
      dirty();
    });
  }
  function renderTimes() {
    const box = $('#times');
    const chips = [...draft.run_times].sort().map((tm) => {
      const input = h('input', { type: 'time', class: 'ct', value: tm, 'aria-label': `Edit run time ${tm}` });
      input.dataset.o = tm;
      const x = h('button', { 'aria-label': `Remove run time ${tm}` }, ic('x'));
      x.onclick = () => { draft.run_times = draft.run_times.filter((v) => v !== tm); renderTimes(); dirty(); };
      input.onchange = () => {
        if (input.value && !draft.run_times.includes(input.value)) draft.run_times = draft.run_times.map((v) => (v === input.dataset.o ? input.value : v));
        renderTimes();
        dirty();
      };
      return h('span', { class: 'chip', role: 'listitem' }, input, x);
    });
    box.replaceChildren(...(chips.length ? chips : [h('span', { style: 'color:var(--bad)' }, 'No run times. The automatic sweep will never start.')]));
  }
  $('#addTime').onclick = () => {
    const v = $('#newTime').value;
    if (v && !draft.run_times.includes(v)) { draft.run_times.push(v); renderTimes(); dirty(); }
  };
  function renderPlan() {
    const box = $('#plan');
    if (!S.lists) { box.className = 'plan warn'; box.replaceChildren(ic('alert'), h('div', {}, h('p', {}, S.lists_error || 'The PIN and keyword lists are not loaded, so there is no estimate.'))); return; }
    const x = H.estimate({ ...S.config, ...draft }, S.lists, pace());
    const times = [...draft.run_times].sort(), t = H.istParts(now()).hm;
    const p = H.planText(x, { ...S.config, ...draft }, times.find((v) => v > t) || times[0] || '');
    box.className = `plan ${p.tone}`;
    box.replaceChildren(ic(p.tone ? 'alert' : 'info'), h('div', {}, p.lines.map((l) =>
      h('p', {}, h('strong', {}, `${l.label}: `), l.text, l.warn ? [' ', h('strong', {}, l.warn)] : null))));
  }
  function renderPickers() {
    if (!S.lists) { $('#kwSum').textContent = 'Keywords: not loaded'; $('#pinSum').textContent = 'PINs: not loaded'; return; }
    picker('kw', S.lists.keywords.map((k) => ({ id: k.keyword, label: k.keyword, g: k.category || 'Other' })), 'exclude_keywords', 'Keywords', '#kwBody', '#kwSum');
    picker('pin', S.lists.pins.map((p) => ({ id: p.pin, label: p.pin, sub: `${p.area}, ${p.city}`, g: p.region || 'Other' })), 'exclude_pins', 'PINs', '#pinBody', '#pinSum');
  }
  function picker(kind, items, key, noun, bodySel, sumSel) {
    const body = $(bodySel), q = h('input', { type: 'search', id: `${kind}Q`, placeholder: `Search ${noun.toLowerCase()}` }), list = h('div');
    const note = h('span', { class: 'fb', id: `${kind}Fb` });
    const all = h('button', { class: 'btn sm', type: 'button' }, 'Select all shown'), none = h('button', { class: 'btn sm', type: 'button' }, 'Select none shown');
    body.replaceChildren(h('div', { class: 'picktools' }, h('label', { class: 'sr', for: `${kind}Q` }, `Search ${noun}`), q, all, none, note), list);
    const shown = () => { const s = q.value.trim().toLowerCase(); return items.filter((i) => `${i.label} ${i.sub || ''} ${i.g}`.toLowerCase().includes(s)); };
    const isOn = (i) => !draft[key].includes(i.id);
    const set = (ids, on) => {
      const s = new Set(draft[key]);
      for (const id of ids) { if (on) s.delete(id); else s.add(id); }
      draft[key] = [...s];
      draw();
      dirty();
    };
    function draw() {
      const v = shown(), groups = [...new Set(v.map((i) => i.g))];
      list.replaceChildren(...(groups.length ? groups.map((g, gi) => {
        const every = items.filter((i) => i.g === g), on = every.filter(isOn).length;
        const gc = h('input', { type: 'checkbox', checked: on === every.length, indeterminate: on > 0 && on < every.length });
        gc.onchange = () => set(v.filter((i) => i.g === g).map((i) => i.id), gc.checked);
        return h('div', { class: 'grp', role: 'group', 'aria-labelledby': `${kind}g${gi}` },
          h('div', { class: 'grp-h' }, h('label', {}, gc, h('span', { id: `${kind}g${gi}` }, g)), h('span', { class: 'c' }, `${on} of ${every.length} on`)),
          h('div', { class: 'grp-items' }, v.filter((i) => i.g === g).map((i) => {
            const c = h('input', { type: 'checkbox', checked: isOn(i) });
            c.onchange = () => set([i.id], c.checked);
            return h('label', {}, c, i.label, i.sub ? [' ', h('small', {}, i.sub)] : null);
          })));
      }) : [h('p', { style: 'color:var(--muted);padding:12px 0' }, 'Nothing matches that search.')]));
      $(sumSel).textContent = `${noun}: ${items.length - draft[key].length} of ${items.length} on`;
    }
    all.onclick = () => { const v = shown(); set(v.map((i) => i.id), true); fb(note, `${v.length} switched on.`, 'ok'); };
    none.onclick = () => { const v = shown(); set(v.map((i) => i.id), false); fb(note, `${v.length} switched off.`, 'ok'); };
    q.oninput = draw;
    draw();
  }
  function dirty() {
    renderPlan();
    const changes = H.diffSettings(saved(), draft), bar = $('#savebar');
    clearTimeout(saveTimer);
    $('#save').disabled = badFields.size > 0;
    if (!changes.length && !badFields.size) { bar.hidden = true; return; }
    bar.hidden = false;
    $('#save').hidden = $('#discard').hidden = false;
    $('#sbT').textContent = badFields.size ? 'Fix the highlighted setting to save' : `${changes.length} unsaved change${changes.length > 1 ? 's' : ''}`;
    $('#sbS').textContent = badFields.size ? 'A number field is empty or out of range. Saving is off until it has a valid number.' : `${changes.join(' · ')}. Saving re-plans today's remaining runs if the times or the delay changed.`;
  }
  $('#discard').onclick = () => { draft = saved(); syncInputs(); renderTimes(); renderPickers(); dirty(); say('Changes discarded'); };
  $('#save').onclick = async () => {
    const changes = H.diffSettings(saved(), draft), replan = changes.some((c) => c.startsWith('Run times') || c.startsWith('Random start delay'));
    $('#save').disabled = true;
    try {
      S = await api('/schedule', { ...draft, enabled: S.config.enabled });
      draft = saved();
      const bar = $('#savebar');
      bar.hidden = false;
      $('#save').hidden = $('#discard').hidden = true;
      $('#sbT').replaceChildren(ic('check'), ' Saved');
      $('#sbS').textContent = `${changes.join(' · ')}${replan ? '. Today\'s remaining runs re-planned.' : ''}`;
      say(`Saved. ${changes.join('. ')}${replan ? ". Today's remaining runs re-planned." : ''}`);
      renderAll();
      saveTimer = setTimeout(() => { bar.hidden = true; $('#save').hidden = $('#discard').hidden = false; }, 5000);
    } catch (e) {
      $('#save').disabled = false;
      $('#sbT').textContent = 'Not saved';
      $('#sbS').textContent = e.message;
      say(`Not saved: ${e.message}`);
    }
  };

  // ---- quick check ----------------------------------------------------------------------------------------------
  const quick = { id: null, timer: null, rows: [], asc: true, fails: 0, polling: false };
  function fillQuickLists() {
    if (!S.lists) return;
    $('#kwList').replaceChildren(...S.lists.keywords.map((k) => h('option', { value: k.keyword }, k.category || '')));
    const regions = [...new Set(S.lists.pins.map((p) => p.region || 'Other'))];
    $('#qPin').replaceChildren(...regions.map((r) => h('optgroup', { label: r },
      S.lists.pins.filter((p) => (p.region || 'Other') === r).map((p) => h('option', { value: p.pin }, `${p.pin} – ${p.area}, ${p.city}`)))),
    h('option', { value: 'other' }, 'Other PIN (type it)…'));
    $('#qPinHelp').textContent = 'From your PIN list. Choose "Other PIN" to type one.';
  }
  $('#qPin').onchange = () => { $('#qOther').hidden = $('#qPin').value !== 'other'; };
  function quickBusy(on) {
    quick.busy = on;
    $('#qGo').classList.toggle('busy', on);
    $('#qCancel').hidden = !on;
    renderQuickGate();
  }
  // Run is off while a check runs, or while today's requests left cannot cover the chosen pages.
  function renderQuickGate() {
    const why = S ? H.quickReason(Number($('#qPages').value), S.config.daily_request_cap, S.requests_today) : '';
    $('#qGo').disabled = !!quick.busy || !!why;
    $('#qGo').setAttribute('aria-describedby', why ? 'qWhy' : '');
    $('#qWhy').hidden = !why;
    $('#qWhy').replaceChildren(...(why ? [ic('info'), why] : []));
  }
  $('#qPages').addEventListener('input', renderQuickGate);
  $('#qGo').onclick = async () => {
    const kw = $('#qKw').value.trim(), pv = $('#qPin').value, pin = pv === 'other' ? $('#qPinFree').value.trim() : pv, f = $('#qFb');
    $('#qFreeErr').textContent = '';
    if (!kw) { fb(f, 'Enter a search term first.', 'bad'); $('#qKw').focus(); return; }
    if (!/^\d{6}$/.test(pin)) { $('#qFreeErr').textContent = 'A PIN is 6 digits.'; fb(f, 'Check the PIN.', 'bad'); $('#qPinFree').focus(); return; }
    const lat = $('#qLat').value.trim(), lon = $('#qLon').value.trim();
    if (!!lat !== !!lon) { fb(f, 'Fill in both latitude and longitude, or leave both empty.', 'bad'); return; }
    const pages = Number($('#qPages').value);
    if (!Number.isInteger(pages) || pages < 1 || pages > 5) { fb(f, 'Results pages must be a whole number from 1 to 5.', 'bad'); $('#qPages').focus(); return; }
    const known = S.lists && S.lists.pins.find((p) => p.pin === pin);
    const body = { query: kw, max_pages: pages, pin_code: pin, city: known ? known.city : '', region: known ? known.region : '', area: known ? known.area : '' };
    if (lat) { body.lat = lat; body.lon = lon; }
    quickBusy(true);
    fb(f, 'Starting…');
    try {
      const job = await api('/quick', body);
      quick.where = known ? `${known.area}, ${known.city}` : `PIN ${pin}`;
      quick.pin = pin;
      quick.loc = lat ? `manual ${lat}, ${lon}` : 'centre of PIN';
      quickAttach(job);
    } catch (e) { quickBusy(false); fb(f, e.message, 'bad'); }
  };
  function quickAttach(job) {
    quick.id = job.id;
    quick.query = job.query;
    quick.fails = 0;
    quick.polling = true;
    quickBusy(true);
    clearTimeout(quick.timer);
    quickPoll();
  }
  // After a page poll: pick up a check the page lost touch with (or one started elsewhere), or drop a busy state nothing backs.
  function quickResume() {
    if (quick.polling) return;
    const q = S.quick;
    if (q && (q.state === 'running' || (quick.id && q.id === quick.id))) quickAttach(q);
    else if (quick.id) { quick.id = null; quickBusy(false); fb($('#qFb'), 'The quick check is no longer on the portal.', 'bad'); }
  }
  async function quickPoll() {
    const f = $('#qFb');
    try {
      const j = await api(`/quick/${quick.id}`);
      quick.fails = 0;
      if (j.state === 'running') {
        fb(f, `Checking Blinkit… ${Math.round(j.elapsed)} s. You can use the rest of the page meanwhile.`, '', true);
        quick.timer = setTimeout(quickPoll, QUICK_POLL_MS);
        return;
      }
      quickBusy(false);
      quick.id = null;
      quick.polling = false;
      if (j.state === 'cancelled') { fb(f, 'Cancelled.', ''); return; }
      showQuick(j);
    } catch (e) {
      quick.fails++;
      const wait = H.retryDelay(quick.fails);
      if (wait !== null) { fb(f, `Lost touch with the portal (${e.message}). Trying again…`, '', true); quick.timer = setTimeout(quickPoll, wait); return; }
      // Gave up polling, but the job may still be running: keep its id and the busy state; the page poll re-attaches (quickResume).
      quick.polling = false;
      fb(f, `${e.message}. The check may still be running; this page will pick it up when the portal answers.`, 'bad');
    }
  }
  $('#qCancel').onclick = async () => {
    if (!quick.id) return;
    $('#qCancel').disabled = true;
    try { await api(`/quick/${quick.id}/cancel`, {}); } catch (e) { fb($('#qFb'), e.message, 'bad'); }
    $('#qCancel').disabled = false;
    clearTimeout(quick.timer);
    quickPoll();
  };
  const price = (r) => Number(r['Selling price (Rs)']);
  function showQuick(j) {
    const res = j.result, rows = res.rows, f = $('#qFb'), ok = j.state === 'done' && rows.length > 0;
    quick.rows = rows;
    quick.asc = true;
    $('#qRes').hidden = false;
    $('#qResT').textContent = ok ? `${rows.length} products found for "${j.query}" at ${quick.where || 'that PIN'}`
      : j.state === 'done' ? `No products came back for "${j.query}"` : 'The quick check failed';
    const ps = rows.map(price).filter((n) => !Number.isNaN(n));
    $('#qResS').textContent = ok && ps.length ? `Prices from ₹${Math.min(...ps)} to ₹${Math.max(...ps)}. Shown here only; nothing was sent to the dashboard.`
      : 'Nothing was sent to the dashboard. The technical details below show what the script printed.';
    $('#qTech').textContent = `location: ${quick.pin || ''} (${quick.loc || ''})\nelapsed: ${res.elapsed} s\nexit code: ${res.returncode === null ? 'unknown' : res.returncode}\ncommand: ${res.command}\n\n${res.output || '(no output)'}`;
    drawQuick();
    fb(f, ok ? 'Done.' : 'No results.', ok ? 'ok' : 'bad');
    $('#qRes').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  function drawQuick() {
    $('#qRows').replaceChildren(...quick.rows.map((r) => h('tr', {}, h('td', {}, r.Slot), h('td', {}, r.Product), h('td', {}, r.Brand),
      h('td', { class: 'n' }, Number.isNaN(price(r)) ? '' : `₹${price(r)}`))));
  }
  $('#sortPrice').onclick = () => {
    quick.rows.sort((a, b) => (quick.asc ? price(a) - price(b) : price(b) - price(a)));
    $('#thPrice').setAttribute('aria-sort', quick.asc ? 'ascending' : 'descending');
    quick.asc = !quick.asc;
    drawQuick();
    say('Sorted by price');
  };

  // ---- tabs -----------------------------------------------------------------------------------------------------
  function tab(w) {
    const s = w === 'sweep';
    $('#tab-sweep').setAttribute('aria-selected', String(s));
    $('#tab-qc').setAttribute('aria-selected', String(!s));
    $('#tab-sweep').tabIndex = s ? 0 : -1;
    $('#tab-qc').tabIndex = s ? -1 : 0;
    $('#pg-sweep').hidden = !s;
    $('#pg-qc').hidden = s;
    $('#savebar').style.visibility = s ? 'visible' : 'hidden';
  }
  $('#tab-sweep').onclick = () => tab('sweep');
  $('#tab-qc').onclick = () => tab('qc');
  $('nav[role=tablist]').onkeydown = (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const s = $('#tab-sweep').getAttribute('aria-selected') === 'true';
    tab(s ? 'qc' : 'sweep');
    $(s ? '#tab-qc' : '#tab-sweep').focus();
  };

  load(true);
})();
