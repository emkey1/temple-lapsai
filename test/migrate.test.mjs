/* THE MIGRATION LEDGER.
 *
 * A save's `version` was written as 2 from the first day and never read, and
 * every change of shape was another unnumbered block inside restore(). The
 * one-shot changes are numbered now and run in order, once; these pin the
 * ledger itself rather than any one entry in it.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { newGame } from './helpers.mjs';
import { MIGRATIONS, SAVE_VERSION, runMigrations } from '../public/js/saveload.js';

test('the migrations are numbered in order, and the last is the current version', () => {
  let last = 2;
  for (const m of MIGRATIONS) {
    assert.ok(Number.isInteger(m.to) && m.to > last, 'out of order at ' + m.to);
    assert.ok(typeof m.run === 'function' && m.what, 'migration ' + m.to + ' says nothing about itself');
    last = m.to;
  }
  assert.equal(last, SAVE_VERSION, 'SAVE_VERSION is not the last migration');
});

test('a new company is born at the current version', () => {
  assert.equal(newGame('mig-new').state.version, SAVE_VERSION);
});

test('a save from before the ledger runs every migration once, and a current one runs none', () => {
  const g = newGame('mig-old');
  const raw = JSON.parse(JSON.stringify(g.save()));
  delete raw.version;
  const ran = [];
  const real = MIGRATIONS.map((m) => m.run);
  MIGRATIONS.forEach((m) => { m.run = (game) => ran.push(m.to); });
  try {
    const g2 = newGame('mig-old-2');
    g2.restore(raw);
    assert.deepEqual(ran, MIGRATIONS.map((m) => m.to), 'not every migration ran, or not in order');
    assert.equal(g2.state.version, SAVE_VERSION);
    ran.length = 0;
    runMigrations(g2);
    assert.deepEqual(ran, [], 'a migration ran twice');
  } finally {
    MIGRATIONS.forEach((m, i) => { m.run = real[i]; });
  }
});
