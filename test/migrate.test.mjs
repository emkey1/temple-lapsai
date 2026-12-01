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

test('an unflagged save founded after the split ended is owed nothing', async () => {
  /* newState did not set the flag, so companies founded under the unsplit
   * rule carried none — and were paid back wages on their first reload. They
   * are told apart from genuinely old saves by when they were founded. */
  const { makePlayer, initialStats } = await import('../public/js/engine.js');
  const { SPLIT_REMOVED_AT } = await import('../public/js/saveload.js');
  const build = (seed) => {
    const g = newGame(seed, 'fighter');
    const p = g.state.player;
    for (const c of ['thief', 'mage']) {
      const m = makePlayer(c, c, initialStats(c));
      m.dungeonId = p.dungeonId; m.floorIdx = p.floorIdx; m.gold = 0;
      g.state.party.members.push(m);
    }
    for (const m of g.state.party.members) while (m.level < 5) g.levelUp(m);
    const raw = JSON.parse(JSON.stringify(g.save()));
    delete raw.xpUnsplit;
    raw.version = 2;
    return raw;
  };
  const levelsAfter = (raw) => { const g = newGame('mig-l'); g.restore(raw); return g.state.party.members.map((m) => m.level); };

  const young = build('mig-young');
  young.created = SPLIT_REMOVED_AT + 86400000;
  assert.deepEqual(levelsAfter(young), [5, 5, 5], 'a company founded under the unsplit rule was paid back wages');

  const old = build('mig-oldsave');
  old.created = SPLIT_REMOVED_AT - 86400000;
  assert.ok(levelsAfter(old).every((l) => l > 5), 'a company from under the split was not paid');

  const ancient = build('mig-ancient');
  delete ancient.created;
  assert.ok(levelsAfter(ancient).every((l) => l > 5), 'a save from before `created` existed was not paid');
});
