/* ROUTES FOR THE MOUSE.
 *
 * Click-to-walk and move-and-strike lived in main.js, where no test could
 * reach them. These are pure functions of the game now.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { newGame } from './helpers.mjs';
import { T, W, H } from '../public/js/mapgen.js';
import { routeTo, routeBlockers, attackStations, stairKeys } from '../public/js/route.js';

function openFloor(g) {
  g.loadFloor(0);
  const f = g.currentFloor;
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) f.tiles[y][x] = T.FLOOR;
  f.monsters.length = 0;
  f.npcs = [];
  f.tiles[10][14] = T.DOWN;
  delete f._stairKeys;
  for (const row of g.seen) row.fill(true);
  const p = g.state.player;
  p.x = 10; p.y = 10;
  return f;
}

test('a route walks around a staircase it is not aimed at, and onto one it is', () => {
  const g = newGame('route-stairs');
  openFloor(g);
  const past = routeTo(g, 18, 10);
  assert.ok(past && past.length, 'no route at all');
  assert.equal(past.some((s) => s.x === 14 && s.y === 10), false, 'the walk crossed the stairs on its way past');
  const onto = routeTo(g, 14, 10);
  assert.deepEqual(onto[onto.length - 1], { x: 14, y: 10 }, 'a click on the stairs did not walk to them');
});

test('the stairs are found once per floor, not once per route', () => {
  const g = newGame('route-cache');
  const f = openFloor(g);
  const first = stairKeys(f);
  assert.deepEqual(first, ['14,10']);
  assert.equal(stairKeys(f), first, 'the floor was scanned again');
  assert.equal(Object.keys(f).includes('_stairKeys'), false, 'the cache would ride along in a copy of the floor');
});

test('monsters and townsfolk block a route; a striker stands in the ring around its mark', () => {
  const g = newGame('route-block');
  const f = openFloor(g);
  const mo = { t: { name: 'Rat', props: [] }, x: 13, y: 10, hp: 5, maxhp: 5, aggro: true };
  f.monsters.push(mo);
  f.npcs.push({ tpl: { name: 'Someone' }, x: 12, y: 11 });
  const blocked = routeBlockers(g);
  assert.ok(blocked.has('13,10') && blocked.has('12,11'));
  const ring = attackStations(g, mo);
  assert.ok(ring.length > 0 && ring.length < 8, 'the ring should exclude the person standing in it');
  for (const s of ring) {
    assert.ok(Math.max(Math.abs(s.x - mo.x), Math.abs(s.y - mo.y)) === 1, 'a station out of reach');
    assert.equal(s.x === 12 && s.y === 11, false, 'a station on top of a townsman');
  }
});
