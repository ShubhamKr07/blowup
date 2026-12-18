'use strict';
// The Admin tab (admins only; row level security enforces it regardless): team, lists, brand aliases.
// Spec 4.6, 4.7 and 7. The pure helpers come first and are tested with node (dashboard/test/admin.test.js);
// the page wiring is below them. Every write goes through write(): a refusal by row level security (a role
// changed meanwhile) shows "Only admins can change this." and reloads the role.

const REFUSED = 'Only admins can change this.';

const normEmail = (s) => String(s ?? '').trim().toLowerCase();   // the team table checks for lower case
const validEmail = (e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e);
const validPin = (p) => /^\d{6}$/.test(String(p ?? '').trim());
const nextRank = (ranks, category) => (ranks.has(category) ? ranks.get(category) : Math.max(0, ...ranks.values()) + 1);   // a new category goes last

// What to show for a failed write. 'refused' = row level security said no; 'auth' = back to login; 'plain' = the
// database's own message (e.g. the trigger's "The team must keep at least one admin.").
function writeError(err) {
  const msg = String((err && err.message) || err || 'Something went wrong.');
  const status = Number(err && err.status);
  if ((err && err.code === '42501') || /insufficient privilege|row-level security/i.test(msg)) return { kind: 'refused', text: REFUSED };
  if (/jwt|not authenticated|invalid api key/i.test(msg) || status === 401 || (err && err.code === 'PGRST301')) return { kind: 'auth', text: msg };
  return { kind: 'plain', text: msg };
}

function groupRawNames(rows) {   // rows {brand, brand_display} -> raw names under each shown brand, most variants first
  const by = new Map();
  for (const r of rows) {
    if (!r.brand) continue;
    if (!by.has(r.brand_display)) by.set(r.brand_display, new Set());
    by.get(r.brand_display).add(r.brand);
  }
  return [...by].map(([display, set]) => ({ display, raws: [...set].sort() }))
    .sort((a, b) => b.raws.length - a.raws.length || a.display.localeCompare(b.display));
}

if (typeof module !== 'undefined') module.exports = { normEmail, validEmail, validPin, nextRank, writeError, groupRawNames, REFUSED };

// ---- page wiring ------------------------------------------------------------------------------------------------

if (typeof window !== 'undefined' && window.Dash) {
  (() => {
    const D = window.Dash;
    const { el } = D;

    async function reloadRole() {   // the tab disappears at once when the person is no longer an admin
      const before = D.role;
      try { await D.loadRole(); } catch (e) { if (D.classifyError(e) === 'auth') { D.sessionLost(); return; } }
      if (D.role !== before) D.rerender();
    }

    // Run a write with `controls` (the buttons that start it) disabled meanwhile. Returns the changed rows, or null
    // after showing why. An update or delete that no policy let through changes no rows: that is a refusal too.
    async function write(say, controls, query, { expectRows = true } = {}) {
      controls.forEach((c) => { c.disabled = true; });
      say('Saving…');
      let res;
      try { res = await query; } catch (e) { res = { error: e }; }
      controls.forEach((c) => { c.disabled = false; });
      const { data, error } = res;
      if (error) {
        const w = writeError(error);
        if (w.kind === 'auth') { D.sessionLost(); return null; }
        say(w.text);
        if (w.kind === 'refused') await reloadRole();
        return null;
      }
      if (expectRows && !(data && data.length)) { say(REFUSED); await reloadRole(); return null; }
      say('Saved.');
      return data || [];
    }

    function loadFailed(s, err) {
      if (D.classifyError(err) === 'auth') { D.sessionLost(); return; }
      s.say(D.errorText(err));
    }

    const named = (node, label) => { node.setAttribute('aria-label', label); return node; };   // inputs inside table rows
    const table = (heads, rows) => el('div', { className: 'scroll' }, el('table', {},
      el('thead', {}, el('tr', {}, heads.map((h) => el('th', { textContent: h })))),
      el('tbody', {}, rows)));
    const input = (value, props = {}) => el('input', { value: value ?? '', ...props });
    const field = (label, control) => el('label', {}, label, control);
    const option = (v) => el('option', { value: v, textContent: v });

    // A real form: Enter submits, the button is disabled while saving (write() does that). onSubmit(button) runs the save.
    function form(fields, submitText, onSubmit) {
      const btn = el('button', { type: 'submit', textContent: submitText });
      return el('form', { className: 'form', onsubmit: (e) => { e.preventDefault(); onSubmit(btn); } }, fields, btn);
    }

    // "Remove", then an inline "Confirm remove" / "Cancel" (no window.confirm).
    function removeButton(what, act) {
      const box = el('span', { className: 'confirm' });
      const idle = (focus) => {
        const b = named(el('button', { type: 'button', textContent: 'Remove', onclick: ask }), `Remove ${what}`);
        box.replaceChildren(b);
        if (focus) b.focus();
      };
      function ask() {
        const yes = named(el('button', { type: 'button', textContent: 'Confirm remove', onclick: () => act([yes, no]) }), `Confirm remove ${what}`);
        const no = el('button', { type: 'button', textContent: 'Cancel', onclick: () => idle(true) });
        box.replaceChildren(yes, no);
        yes.focus();
      }
      idle(false);
      return box;
    }

    function section(panel, title) {
      const note = el('p', { className: 'note', role: 'status' });
      const body = el('div', {});
      panel.append(el('section', { className: 'card wide' }, el('header', {}, el('h3', { textContent: title })), note, body));
      return { body, say: (t) => { note.textContent = t; } };
    }

    // ---- Team ----

    async function team(s) {
      const { data, error } = await D.client.from('team').select('email, role, added_at').order('email');
      if (error) return loadFailed(s, error);
      const me = normEmail(D.session.user.email);
      const emailBox = input('', { type: 'email', placeholder: 'name@example.com', autocomplete: 'off' });
      const roleBox = el('select', {}, option('viewer'), option('admin'));
      const addForm = form([field('Email', emailBox), field('Role', roleBox)], 'Add teammate', async (btn) => {
        const email = normEmail(emailBox.value);
        if (!validEmail(email)) { s.say('Type a full email address.'); return; }
        if (await write(s.say, [btn], D.client.from('team').insert({ email, role: roleBox.value }).select(), { expectRows: false })) team(s);
      });
      const rows = data.map((r) => {
        const role = named(el('select', { onchange: async () => {
          await write(s.say, [role], D.client.from('team').update({ role: role.value }).eq('email', r.email).select());
          team(s);   // also resets the menu when the change was refused
        } }, option('viewer'), option('admin')), `Role of ${r.email}`);
        role.value = r.role;
        const remove = removeButton(r.email, async (btns) => {
          await write(s.say, btns, D.client.from('team').delete().eq('email', r.email).select());
          team(s);
        });
        return el('tr', {}, el('td', { textContent: r.email + (r.email === me ? ' (you)' : '') }), el('td', {}, role),
          el('td', { textContent: D.fmtIndiaTime(r.added_at) }), el('td', {}, remove));
      });
      s.body.replaceChildren(table(['Email', 'Role', 'Added', ''], rows), addForm);
    }

    // ---- Lists: PINs, keywords, category ranks ----

    async function lists(s) {
      const [pins, kws] = await Promise.all([
        D.client.from('pins').select('pin, region, city, area, search').order('pin'),
        D.client.from('keywords').select('keyword, category, category_rank, active').order('category_rank').order('keyword'),
      ]);
      if (pins.error || kws.error) return loadFailed(s, pins.error || kws.error);
      const again = () => lists(s);

      // PINs: add (6 digits, region, city, area); edit region, city, area; search on or off.
      const nPin = input('', { placeholder: '560034', maxLength: 6, inputMode: 'numeric', autocomplete: 'off' });
      const nRegion = input(''), nCity = input(''), nArea = input('');
      const pinForm = form([field('PIN (6 digits)', nPin), field('Region', nRegion), field('City', nCity), field('Area', nArea)], 'Add PIN', async (btn) => {
        if (!validPin(nPin.value)) { s.say('A PIN is 6 digits.'); return; }
        const row = { pin: nPin.value.trim(), region: nRegion.value.trim(), city: nCity.value.trim(), area: nArea.value.trim(), search: true };
        if (await write(s.say, [btn], D.client.from('pins').insert(row).select(), { expectRows: false })) again();
      });
      const pinRows = pins.data.map((p) => {
        const region = named(input(p.region), `Region of ${p.pin}`), city = named(input(p.city), `City of ${p.pin}`), area = named(input(p.area), `Area of ${p.pin}`);
        const search = named(el('input', { type: 'checkbox', checked: p.search }), `Search ${p.pin}`);
        const save = named(el('button', { type: 'button', textContent: 'Save', onclick: () =>
          write(s.say, [save], D.client.from('pins').update({ region: region.value.trim(), city: city.value.trim(), area: area.value.trim(), search: search.checked }).eq('pin', p.pin).select()) }), `Save PIN ${p.pin}`);
        return el('tr', {}, el('td', { textContent: p.pin }), el('td', {}, region), el('td', {}, city), el('td', {}, area), el('td', {}, search), el('td', {}, save));
      });

      // Keywords: add (keyword, category; a new category goes last); active on or off.
      const ranks = new Map();
      kws.data.forEach((k) => { if (k.category && k.category_rank != null) ranks.set(k.category, k.category_rank); });
      const nKw = input(''), nCat = input('', { list: 'admin-categories' });
      const catList = el('datalist', { id: 'admin-categories' }, [...ranks.keys()].map((c) => el('option', { value: c })));
      const kwForm = form([field('Keyword', nKw), field('Category', nCat), catList], 'Add keyword', async (btn) => {
        const keyword = nKw.value.trim(), category = nCat.value.trim();
        if (!keyword) { s.say('Type the keyword.'); return; }
        const row = { keyword, category: category || null, category_rank: nextRank(ranks, category), active: true };
        if (await write(s.say, [btn], D.client.from('keywords').insert(row).select(), { expectRows: false })) again();
      });
      const kwRows = kws.data.map((k) => {
        const active = named(el('input', { type: 'checkbox', checked: k.active }), `Active ${k.keyword}`);
        const save = named(el('button', { type: 'button', textContent: 'Save', onclick: () =>
          write(s.say, [save], D.client.from('keywords').update({ active: active.checked }).eq('keyword', k.keyword).select()) }), `Save keyword ${k.keyword}`);
        return el('tr', {}, el('td', { textContent: k.keyword }), el('td', { textContent: k.category || '' }),
          el('td', { textContent: k.category_rank ?? '' }), el('td', {}, active), el('td', {}, save));
      });

      // Category ranks: one update sets category_rank on every keyword of the category.
      const rankRows = [...ranks].sort((a, b) => a[1] - b[1]).map(([category, rank]) => {
        const box = named(input(rank, { type: 'number', min: 1, step: 1 }), `Rank of ${category}`);
        const save = named(el('button', { type: 'button', textContent: 'Save rank', onclick: async () => {
          const n = Number(box.value);
          if (!Number.isInteger(n) || n < 1) { s.say('A rank is a whole number from 1.'); return; }
          if (await write(s.say, [save], D.client.from('keywords').update({ category_rank: n }).eq('category', category).select())) again();
        } }), `Save rank of ${category}`);
        return el('tr', {}, el('td', { textContent: category }), el('td', {}, box), el('td', {}, save));
      });

      s.body.replaceChildren(
        el('h4', { textContent: 'PINs' }), table(['PIN', 'Region', 'City', 'Area', 'Search', ''], pinRows), pinForm,
        el('h4', { textContent: 'Category order (the sweep rotates in this order)' }), table(['Category', 'Rank', ''], rankRows),
        el('h4', { textContent: 'Keywords' }), table(['Keyword', 'Category', 'Rank', 'Active', ''], kwRows), kwForm);
    }

    // ---- Brand aliases ----

    // Raw brand names in the current date range, up to 20,000 slots.
    // ponytail: pages by range() with no unique sort key (slots has none), so a page edge can repeat or skip a row; fine for spotting variants.
    async function readRawNames() {
      const rows = [], from = D.state.from || D.addDays(D.today(), -90), to = D.state.to || D.today();
      for (let start = 0; start < 20000; start += 1000) {
        const { data, error } = await D.client.from('slots').select('brand, brand_display')
          .gte('day', from).lte('day', to).order('day').range(start, start + 999);
        if (error) throw error;
        rows.push(...data);
        if (data.length < 1000) break;
      }
      return groupRawNames(rows);
    }

    async function aliases(s) {
      const [list, names] = await Promise.allSettled([D.client.from('brand_aliases').select('alias_key, brand').order('brand'), readRawNames()]);
      if (list.status === 'rejected') return loadFailed(s, list.reason);
      if (list.value.error) return loadFailed(s, list.value.error);
      const again = () => aliases(s);
      const raw = input('', { placeholder: 'e.g. Be Minimalist' });
      const brand = input('', { placeholder: 'e.g. Minimalist' });
      const addForm = form([field('Name as it appears', raw), field('Shown as brand', brand)], 'Add alias', async (btn) => {
        if (!raw.value.trim() || !brand.value.trim()) { s.say('Fill both names.'); return; }
        btn.disabled = true;
        const { data: key, error } = await D.client.rpc('brand_key', { t: raw.value });   // the database's own normalisation
        btn.disabled = false;
        if (error) { const w = writeError(error); if (w.kind === 'auth') D.sessionLost(); else s.say(w.text); return; }
        if (!key) { s.say('That name has no letters or digits.'); return; }
        if (await write(s.say, [btn], D.client.from('brand_aliases').upsert({ alias_key: key, brand: brand.value.trim() }).select(), { expectRows: false })) again();
      });
      const aliasRows = list.value.data.map((a) => el('tr', {}, el('td', { textContent: a.alias_key }), el('td', { textContent: a.brand }),
        el('td', {}, removeButton(`alias ${a.alias_key}`, async (btns) => {
          if (await write(s.say, btns, D.client.from('brand_aliases').delete().eq('alias_key', a.alias_key).select())) again();
        }))));
      const groupsEl = names.status === 'rejected'
        ? el('p', { className: 'state error', textContent: D.errorText(names.reason) })
        : table(['Shown brand', 'Raw names (pick one to prefill the form)'], names.value.map((g) => el('tr', {},
          el('td', { textContent: g.display }),
          el('td', {}, g.raws.map((r) => el('button', { type: 'button', textContent: r, onclick: () => { raw.value = r; brand.value = g.display; brand.focus(); } }))))));
      s.body.replaceChildren(
        table(['Alias key', 'Brand', ''], aliasRows), addForm,
        el('h4', { textContent: 'Raw names under each shown brand (current date range, or the last 90 days with the cycle preset; up to 20,000 slots)' }),
        groupsEl);
    }

    D.tabs.admin = (panel) => {
      team(section(panel, 'Team'));
      lists(section(panel, 'Lists'));
      aliases(section(panel, 'Brand aliases'));
    };
  })();
}
