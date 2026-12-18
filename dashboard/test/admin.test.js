'use strict';
// Pure helpers of dashboard/admin.js. Run: node --test dashboard/test/*.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../admin.js');

test('normEmail trims and lower-cases; validEmail wants a full address', () => {
  assert.equal(A.normEmail('  Name@Example.TEST \n'), 'name@example.test');
  assert.equal(A.normEmail(undefined), '');
  assert.equal(A.validEmail('name@example.test'), true);
  for (const bad of ['', 'name', 'name@', '@example.test', 'name@example', 'a b@example.test']) assert.equal(A.validEmail(bad), false, bad);
});

test('validPin: exactly 6 digits after trimming', () => {
  assert.equal(A.validPin(' 560034 '), true);
  for (const bad of ['', '56003', '5600345', '56003a', '560 034', null]) assert.equal(A.validPin(bad), false, String(bad));
});

test('writeError maps refusals, keeps the last-admin message as is, leaves auth to Dash.classifyError', () => {
  const only = 'Only admins can change this.';
  assert.deepEqual(A.writeError({ code: '42501', message: 'x' }), { kind: 'refused', text: only });
  assert.deepEqual(A.writeError({ message: 'new row violates row-level security policy for table "pins"' }), { kind: 'refused', text: only });
  assert.deepEqual(A.writeError({ message: 'permission denied: insufficient privilege' }), { kind: 'refused', text: only });
  assert.deepEqual(A.writeError({ message: 'The team must keep at least one admin.' }),
    { kind: 'plain', text: 'The team must keep at least one admin.' });
  assert.equal(A.writeError({ message: 'JWT expired', status: 401 }).kind, 'plain');   // auth and network go through Dash.classifyError
  assert.equal(A.writeError({ message: 'duplicate key value' }).text, 'duplicate key value');
});

test('nextRank: a known category keeps its rank, a new one goes last', () => {
  const ranks = new Map([['Snacks', 2], ['Dairy', 5]]);
  assert.equal(A.nextRank(ranks, 'Snacks'), 2);
  assert.equal(A.nextRank(ranks, 'New'), 6);
  assert.equal(A.nextRank(new Map(), 'First'), 1);
});

test('groupRawNames: raw names under each shown brand, most variants first', () => {
  const rows = [
    { brand: 'Be Minimalist', brand_display: 'Minimalist' }, { brand: 'Minimalist', brand_display: 'Minimalist' },
    { brand: 'Minimalist', brand_display: 'Minimalist' }, { brand: 'Amul', brand_display: 'Amul' },
    { brand: null, brand_display: null }, { brand: 'Aashirvaad', brand_display: 'Aashirvaad' },
  ];
  assert.deepEqual(A.groupRawNames(rows), [
    { display: 'Minimalist', raws: ['Be Minimalist', 'Minimalist'] },
    { display: 'Aashirvaad', raws: ['Aashirvaad'] },
    { display: 'Amul', raws: ['Amul'] },
  ]);
});
