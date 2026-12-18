'use strict';
// Smoke test of the Admin tab wiring in dashboard/admin.js against a tiny fake DOM and a canned database client.
// Run: node --test dashboard/test/*.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const App = require('../app.js');

class Node_ {
  constructor(tag) { this.tag = tag; this.children = []; this.attrs = {}; this.hidden = false; this.disabled = false; this.value = ''; this.textContent = ''; }
  append(...k) { this.children.push(...k); }
  replaceChildren(...k) { this.children = k; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k]; }
  focus() { fake.focused = this; }
  walk(fn) { fn(this); this.children.forEach((c) => c instanceof Node_ && c.walk(fn)); }
  all(pred) { const out = []; this.walk((n) => { if (pred(n)) out.push(n); }); return out; }
  find(pred) { return this.all(pred)[0]; }
}
// A real HTMLInputElement.list is getter-only: assigning it (Object.assign in el()) throws.
class Input_ extends Node_ { get list() { return null; } }
const fake = { focused: null };

// Query builder: records the call, resolves to respond(call) when awaited.
function makeClient(respond) {
  const calls = [];
  const from = (table) => {
    const c = { table, op: 'select', payload: null, eq: [], order: [] };
    calls.push(c);
    const b = {
      select: () => b, order: (k) => { c.order.push(k); return b; }, eq: (k, v) => { c.eq.push([k, v]); return b; },
      gte: () => b, lte: () => b, range: () => b,
      insert: (p) => { c.op = 'insert'; c.payload = p; return b; }, update: (p) => { c.op = 'update'; c.payload = p; return b; },
      upsert: (p) => { c.op = 'upsert'; c.payload = p; return b; }, delete: () => { c.op = 'delete'; return b; },
      then: (ok, bad) => Promise.resolve(respond(c)).then(ok, bad),
    };
    return b;
  };
  return { calls, from, rpc: async (name) => ({ data: respond({ rpc: name }), error: null }) };
}

const ok = (data) => ({ data, error: null });
const flush = () => new Promise((r) => setTimeout(r, 5));

async function mount(overrides = {}) {
  const fresh = {
    team: [{ email: 'me@example.test', role: 'admin', added_at: '2026-01-01T00:00:00Z' }, { email: 'other@example.test', role: 'viewer', added_at: '2026-01-02T00:00:00Z' }],
    pins: [{ pin: '560034', region: 'S', city: 'Bengaluru', area: 'Koramangala', search: true }],
    keywords: [{ keyword: 'milk', category: 'Dairy', category_rank: 1, active: true }, { keyword: 'curd', category: 'Dairy', category_rank: 1, active: true }],
    aliases: [{ alias_key: 'minimalist', brand: 'Minimalist' }],
    ...overrides.data,
  };
  const client = makeClient((c) => {
    if (c.rpc) return overrides.key ?? 'be_minimalist';
    if (overrides.respond) { const r = overrides.respond(c); if (r) return r; }
    if (c.op === 'select') return ok(c.table === 'slots' ? [] : fresh[c.table === 'brand_aliases' ? 'aliases' : c.table]);
    return ok([{}]);
  });
  const D = { ...App, client, session: { user: { email: 'me@example.test' } }, role: 'admin', state: {}, tabs: {},
    today: () => '2026-12-18', addDays: () => '2026-09-19', fmtIndiaTime: (t) => String(t), sessionLost() { D.lost = true; }, rerender() { D.rerendered = true; },
    async loadRole() { D.role = overrides.roleAfter ?? D.role; } };
  D.el = (tag, props = {}, ...kids) => {
    const node = Object.assign(tag === 'input' ? new Input_(tag) : new Node_(tag), props);
    for (const k of kids.flat()) if (k != null) node.append(k);
    if (tag === 'select' && node.children[0]) node.value = node.children[0].value;   // a real select starts on its first option
    return node;
  };
  globalThis.window = { Dash: D };
  const path = require.resolve('../admin.js');
  delete require.cache[path];
  require(path);
  const panel = new Node_('div');
  D.tabs.admin(panel);
  await flush();
  return { D, client, panel };
}

const text = (n) => n.all((x) => typeof x.textContent === 'string' && x.textContent).map((x) => x.textContent).join('|');
const section = (panel, title) => panel.find((n) => n.tag === 'section' && text(n).startsWith(title));
const notes = (panel) => panel.all((n) => n.tag === 'p' && (n.role === 'status' || n.role === 'alert')).map((n) => n.textContent).join('|');
const button = (root, label, aria) => root.find((n) => n.tag === 'button' && n.textContent === label && (!aria || n.attrs['aria-label'] === aria));
const submit = (form) => form.onsubmit({ preventDefault() {} });

test('three sections render; category input is linked to its datalist', async () => {
  const { panel } = await mount();
  for (const t of ['Team', 'Lists', 'Brand aliases']) assert.ok(section(panel, t), t);
  const cat = panel.find((n) => n.tag === 'input' && n.attrs.list === 'admin-categories');
  assert.ok(cat, 'category input has list="admin-categories"');
  assert.ok(panel.find((n) => n.tag === 'datalist' && n.id === 'admin-categories'));
});

test('adding a teammate sends a lower-cased, trimmed email', async () => {
  const { panel, client } = await mount();
  const team = section(panel, 'Team');
  const email = team.find((n) => n.tag === 'input' && n.type === 'email');
  assert.equal(email.placeholder, 'name@example.test');
  email.value = '  New.Person@Example.TEST ';
  submit(team.find((n) => n.tag === 'form'));
  await flush();
  const ins = client.calls.find((c) => c.table === 'team' && c.op === 'insert');
  assert.deepEqual(ins.payload, { email: 'new.person@example.test', role: 'viewer' });
});

test('a category rank change issues one update filtered by category', async () => {
  const { panel, client } = await mount();
  const lists = section(panel, 'Lists');
  const box = lists.find((n) => n.attrs['aria-label'] === 'Rank of Dairy');
  box.value = '3';
  button(lists, 'Save rank').onclick();
  await flush();
  const ups = client.calls.filter((c) => c.table === 'keywords' && c.op === 'update');
  assert.equal(ups.length, 1);
  assert.deepEqual(ups[0].payload, { category_rank: 3 });
  assert.deepEqual(ups[0].eq, [['category', 'Dairy']]);
});

test('a zero-row delete while still admin says the row no longer exists', async () => {
  const { panel } = await mount({ respond: (c) => (c.op === 'delete' ? ok([]) : null) });
  const team = section(panel, 'Team');
  const row = team.find((n) => n.tag === 'tr' && text(n).includes('other@example.test'));
  button(row, 'Remove').onclick();
  button(row, 'Confirm remove').onclick([]);
  await flush();
  assert.match(notes(panel), /That row no longer exists; the list was refreshed\./);
});

test('a zero-row delete after losing admin says only admins can change this', async () => {
  const { panel, D } = await mount({ respond: (c) => (c.op === 'delete' ? ok([]) : null), roleAfter: 'viewer' });
  const row = section(panel, 'Team').find((n) => n.tag === 'tr' && text(n).includes('other@example.test'));
  button(row, 'Remove').onclick();
  button(row, 'Confirm remove').onclick([]);
  await flush();
  assert.match(notes(panel), /Only admins can change this\./);
  assert.ok(D.rerendered);
});

test('an existing alias key is refused, not overwritten', async () => {
  const { panel, client } = await mount({ key: 'minimalist' });
  const box = section(panel, 'Brand aliases');
  const [raw, brand] = box.all((n) => n.tag === 'input');
  raw.value = 'Minimalist'; brand.value = 'Other';
  submit(box.find((n) => n.tag === 'form'));
  await flush();
  assert.match(notes(panel), /That name already maps to Minimalist\. Remove it first\./);
  assert.equal(client.calls.filter((c) => c.table === 'brand_aliases' && c.op !== 'select').length, 0);
});
