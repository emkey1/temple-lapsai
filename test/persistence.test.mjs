/* Floor memory. Floors regenerate from their seed, so the save records only
 * what the player changed. Before this, every trip down the stairs restocked
 * the level — an unlimited XP and gold faucet. */

import test from 'node:test';
import assert from 'node:assert/strict';
import { T, isTravelable } from '../public/js/mapgen.js';
import { newGame, savedPlayer } from './helpers.mjs';
import { getItemTemplate } from '../public/js/base.js';
import { deepItem } from '../public/js/dice.js';

test('a floor regenerates identically from its seed', () => {
  const a = newGame('same');
  const b = newGame('same');
  a.loadFloor(1);
  b.loadFloor(1);
  assert.equal(
    a.currentFloor.tiles.map((r) => r.join('')).join(''),
    b.currentFloor.tiles.map((r) => r.join('')).join(''),
  );
});

test('monsters killed on a floor stay dead when you come back', () => {
  const g = newGame('deadstay');
  g.loadFloor(0);
  const before = g.currentFloor.monsters.length;
  assert.ok(before >= 3, 'need monsters to kill');
  g.killMonster(g.currentFloor.monsters[0]);
  g.killMonster(g.currentFloor.monsters[0]);
  g.loadFloor(1);
  g.loadFloor(0);
  assert.equal(g.currentFloor.monsters.length, before - 2, 'the dead came back');
});

test('loot taken on a floor is gone when you come back', () => {
  const g = newGame('lootgone');
  g.loadFloor(0);
  const item = g.currentFloor.items[0];
  assert.ok(item, 'need an item to take');
  const before = g.currentFloor.items.length;
  g.state.player.x = item.x;
  g.state.player.y = item.y;
  g.tryPickup(item.x, item.y, true);
  g.loadFloor(1);
  g.loadFloor(0);
  assert.equal(g.currentFloor.items.length, before - 1, 'the loot respawned');
});

test('doors you opened stay open', () => {
  const g = newGame('doors');
  /* A doorway must SEAL its passage now, which makes real doors far rarer
   * than the one-per-pinch-tile scattering they replaced — so find a floor
   * that has one rather than assuming the first floor does. */
  let spot = null, home = 0;
  for (let fi = 0; fi < 4 && !spot; fi++) {
    g.loadFloor(fi);
    const floor = g.currentFloor;
    for (let y = 0; y < floor.tiles.length && !spot; y++) {
      for (let x = 0; x < floor.tiles[y].length; x++) {
        if (floor.tiles[y][x] === T.DOOR_C) { spot = { x, y }; home = fi; break; }
      }
    }
  }
  assert.ok(spot, 'need a closed door somewhere in the temple');
  g.loadFloor(home);
  g.rememberDoor(spot.x, spot.y);
  g.loadFloor(home === 0 ? 1 : 0);
  g.loadFloor(home);
  assert.equal(g.currentFloor.tiles[spot.y][spot.x], T.DOOR_O, 'the door shut itself again');
});

test('the map you explored stays explored', () => {
  const g = newGame('explored');
  g.loadFloor(0);
  g.computeVisibility();
  const drawn = g.seen.flat().filter(Boolean).length;
  assert.ok(drawn > 0, 'nothing was explored to begin with');
  g.loadFloor(1);
  g.loadFloor(0);
  assert.ok(g.seen.flat().filter(Boolean).length >= drawn, 'the map was forgotten');
});

test('dropped items are still there when you come back', () => {
  const g = newGame('dropped');
  g.loadFloor(0);
  const p = g.state.player;
  const trinket = { name: 'Bent Spoon', kind: 'misc', slot: 'misc', uid: 'spoon-1', effects: {}, value: 1 };
  p.inventory.push(trinket);
  g.drop(trinket);
  g.loadFloor(1);
  g.loadFloor(0);
  assert.ok(g.currentFloor.items.some((it) => it.i && it.i.uid === 'spoon-1'), 'the drop vanished');
});

test('floor memory survives a save and reload', () => {
  const g = newGame('memo-save');
  g.loadFloor(0);
  const before = g.currentFloor.monsters.length;
  g.killMonster(g.currentFloor.monsters[0]);
  const saved = JSON.parse(JSON.stringify(g.save()));

  const g2 = newGame('memo-save');
  g2.restore(saved);
  g2.loadFloor(0);
  assert.equal(g2.currentFloor.monsters.length, before - 1, 'the kill was not saved');
});

test('a save written before floor memory existed still loads', () => {
  const g = newGame('legacy');
  const old = JSON.parse(JSON.stringify(g.save()));
  delete old.floors;
  const g2 = newGame('legacy');
  g2.restore(old);
  g2.loadFloor(0);
  assert.ok(g2.currentFloor, 'a legacy save could not load its floor');
});

test('a save cannot come back with more power than it can hold', () => {
  /* Two numbers claimed to be the maximum: the one on the player, which the
   * bar reads, and the one derived() computes, which regeneration clamps to.
   * A save with a stale stored maximum filled past its own brim — 26 of 20. */
  const g = newGame('overfull', 'mage');
  const state = JSON.parse(JSON.stringify(g.save()));
  savedPlayer(state).maxpower = 4;   /* stale, as a hand-edited or old save is */
  savedPlayer(state).power = 4;
  const back = newGame('overfull-2', 'mage');
  back.restore(state);
  const p = back.state.player;
  assert.ok(p.power <= p.maxpower, `${p.power} of ${p.maxpower}`);
  assert.equal(p.maxpower, back.computeMaxPower(), 'the stored maximum still disagrees with the real one');
});

/* ---- arriving on a floor ---- */

test('climbing a flight puts you on the stairs you came down, not the next ones up', () => {
  /* loadFloor placed the player on floor.up unconditionally, so going up from
   * floor two landed you on floor one's UP-staircase — the one out to camp —
   * rather than on the down-staircase you had just climbed. */
  const g = newGame('stairs-up', 'fighter');
  const p = g.state.player;
  p.dungeonId = 'temple';
  g.loadFloor(0);
  const down = { ...g.currentFloor.down };
  g.loadFloor(1);
  assert.deepEqual({ x: p.x, y: p.y }, { x: g.currentFloor.up.x, y: g.currentFloor.up.y },
    'coming down should land on the up-staircase');

  /* Now climb back, the way handleKey does. */
  g.loadFloor(0, 'down');
  assert.deepEqual({ x: p.x, y: p.y }, down,
    `climbing landed on ${p.x},${p.y} instead of the down-staircase at ${down.x},${down.y}`);
});

test('the bottom floor has no down-staircase to land on, and says so by not falling over', () => {
  const g = newGame('stairs-bottom', 'fighter');
  const p = g.state.player;
  p.dungeonId = 'temple';
  const last = 3;
  assert.doesNotThrow(() => g.loadFloor(last, 'down'));
  assert.ok(g.currentFloor.tiles[p.y][p.x] !== undefined, 'the player was placed off the map');
});

test('rebuilding the floor under a standing player leaves them standing', () => {
  /* A reload used to put you back on the stairs — which lost your place, and,
   * because a floor rebuilds its monsters from the seed, was a way to walk out
   * of a fight you were losing. */
  const g = newGame('stairs-keep', 'fighter');
  const p = g.state.player;
  p.dungeonId = 'temple';
  g.loadFloor(1);
  p.x = g.currentFloor.up.x;
  p.y = g.currentFloor.up.y;
  /* Step somewhere else that is walkable. */
  const spot = g.currentFloor.rooms
    .flatMap((r) => [{ x: r.x + 1, y: r.y + 1 }])
    .find((c) => isTravelable(g.currentFloor.tiles[c.y][c.x]) && (c.x !== p.x || c.y !== p.y));
  assert.ok(spot, 'no second walkable tile on the floor');
  p.x = spot.x; p.y = spot.y;

  g.loadFloor(1, 'keep');
  assert.deepEqual({ x: p.x, y: p.y }, spot, 'the player was moved to the stairs');
});

test('a remembered spot that is no longer walkable falls back to the stairs', () => {
  const g = newGame('stairs-stale', 'fighter');
  const p = g.state.player;
  p.dungeonId = 'temple';
  g.loadFloor(1);
  /* A wall, which is what a stale position looks like after a re-cut. */
  let wall = null;
  for (let y = 0; y < g.currentFloor.tiles.length && !wall; y++) {
    for (let x = 0; x < g.currentFloor.tiles[y].length; x++) {
      if (g.currentFloor.tiles[y][x] === T.WALL) { wall = { x, y }; break; }
    }
  }
  p.x = wall.x; p.y = wall.y;
  g.loadFloor(1, 'keep');
  assert.deepEqual({ x: p.x, y: p.y }, { x: g.currentFloor.up.x, y: g.currentFloor.up.y },
    'the player was left standing inside a wall');
});

/* ---- the chart that charted nothing ----
 *
 * Reported: "I used a Scroll of Cartography and nothing happened other than
 * 'you note 1 hidden door'." True — `mapRevealed` was set by the scroll and
 * read by NOTHING, so the only visible effect was the secret doors it also
 * turned up. The map the renderer draws is `seen`, so that is what a chart
 * fills in. */
test('a scroll of cartography draws the floor', () => {
  const g = newGame('chart');
  g.loadFloor(1);
  g.currentFloor.monsters.length = 0;
  const count = () => g.seen.flat().filter(Boolean).length;
  const before = count();
  const scroll = deepItem(getItemTemplate('scroll-reveal'));
  g.state.player.inventory.push(scroll);
  g.useItem(scroll);
  assert.ok(count() > before + 50, `the chart drew ${count() - before} tiles`);
  assert.ok(!g.state.player.inventory.includes(scroll), 'the scroll survived its own reading');
});

test('the drawn map survives the stairs', () => {
  const g = newGame('chart-keeps');
  g.loadFloor(1);
  g.currentFloor.monsters.length = 0;
  const scroll = deepItem(getItemTemplate('scroll-reveal'));
  g.state.player.inventory.push(scroll);
  g.useItem(scroll);
  const drawn = g.seen.flat().filter(Boolean).length;
  g.loadFloor(2);
  g.loadFloor(1);
  assert.equal(g.seen.flat().filter(Boolean).length, drawn, 'the chart was forgotten on the stairs');
});

test('a chart of ground already walked is not spent', () => {
  const g = newGame('chart-known');
  g.loadFloor(1);
  for (let y = 0; y < g.seen.length; y++) for (let x = 0; x < g.seen[y].length; x++) g.seen[y][x] = true;
  const scroll = deepItem(getItemTemplate('scroll-reveal'));
  g.state.player.inventory.push(scroll);
  g.useItem(scroll);
  assert.ok(g.state.player.inventory.includes(scroll), 'the scroll was spent charting a known floor');
});

/* ---- a re-cut generator keeps what the company put down ---- */

test('a generator change forgets the floors but keeps what was dropped on them', async () => {
  /* The memo is indexes and tiles, void once the generator changes shape —
   * but a dropped item exists nowhere else, and was wiped with the rest. */
  const { GEN_VERSION } = await import('../public/js/mapgen.js');
  const g = newGame('recut', 'fighter');
  g.loadFloor(0);
  const p = g.state.player;
  const blade = deepItem(getItemTemplate('broadsword'));
  p.inventory.push(blade);
  g.drop(blade);
  /* And one whose spot will be stone after the re-cut. */
  const ring = deepItem(getItemTemplate('ring-protection'));
  const memo = g.floorMemo(p.dungeonId, 0, true);
  memo.dropped.push({ i: ring, x: 0, y: 0 });
  memo.killed.push(0);
  const raw = JSON.parse(JSON.stringify(g.save()));
  raw.genVersion = GEN_VERSION - 1;

  const g2 = newGame('recut-2', 'fighter');
  g2.restore(raw);
  const kept = g2.state.floors[p.dungeonId + ':0'];
  assert.ok(kept, 'the floor’s drops were wiped with its memo');
  assert.deepEqual(kept.killed, [], 'a kill index survived a re-cut — it names a different monster now');
  g2.loadFloor(0);
  const f = g2.currentFloor;
  const here = (id) => f.items.find((it) => it.i && it.i.id === id);
  assert.ok(here('broadsword'), 'the dropped blade is gone');
  const r = here('ring-protection');
  assert.ok(r, 'the ring dropped in what is now stone is gone');
  assert.ok(isTravelable(f.tiles[r.y][r.x]), 'the ring was left inside a wall');
});

/* ---- the living, and the road's once-a-crossing places ---- */

test('a wounded monster is still wounded, and still where it was, after a reload', () => {
  const g = newGame('hurt-keeps', 'fighter');
  g.loadFloor(0);
  const f = g.currentFloor;
  const m = f.monsters.find((x) => x.hp > 1 && Number.isInteger(x.idx));
  assert.ok(m, 'the rig floor has no monster');
  m.hp = 1;
  const spot = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => ({ x: m.x + dx, y: m.y + dy }))
    .find((c) => isTravelable(f.tiles[c.y][c.x]) && !f.monsters.some((o) => o.x === c.x && o.y === c.y));
  if (spot) { m.x = spot.x; m.y = spot.y; }
  const raw = JSON.parse(JSON.stringify(g.save()));
  const g2 = newGame('hurt-keeps-2', 'fighter');
  g2.restore(raw);
  g2.loadFloor(0);
  const back = g2.currentFloor.monsters.find((x) => x.idx === m.idx);
  assert.equal(back.hp, 1, 'a monster left at 1 hp came back whole');
  assert.deepEqual([back.x, back.y], [m.x, m.y], 'it came back where it was generated, not where it was');
});

test('the fire ring lights once a crossing, reload or no reload', () => {
  const g = newGame('camp-once', 'fighter');
  const p = g.state.player;
  p.dungeonId = 'the-whetstone';
  p.bossesSlain = { serpent: true };
  assert.ok(g.travelTo('far-reach'), 'could not set out on the road');
  const camp = g.currentFloor.camp;
  assert.ok(camp, 'the road has no fire ring');
  g.stepOn(camp.x, camp.y);
  assert.ok(g.currentFloor.camped, 'the rig did not bed down');
  const raw = JSON.parse(JSON.stringify(g.save()));
  const g2 = newGame('camp-once-2', 'fighter');
  g2.restore(raw);
  g2.loadFloor(0);
  assert.equal(g2.currentFloor.camped, true, 'a reload mid-crossing lit the fire ring again');
  /* A new crossing is a new night. */
  g2.enterTown(undefined, 'the-whetstone');
  assert.ok(g2.travelTo('far-reach'));
  assert.equal(!!g2.currentFloor.camped, false, 'a fresh crossing found the fire ring already spent');
});

test('leaving a floor by the region road files its map under that floor, not the next', () => {
  /* enterDungeon points the leader at the new dungeon before it loads, and
   * the snapshot was keyed off the leader — so the floor being left wrote
   * its map (and now its monsters) over the destination's memory. */
  const g = newGame('memo-key', 'fighter');
  g.loadFloor(2);
  g.currentFloor.monsters.length = 0;
  for (const row of g.seen) row.fill(true);
  assert.ok(g.travelTo('temple'), 'the road to the temple’s mouth did not open');
  const two = g.state.floors['temple:2'];
  const zero = g.state.floors['temple:0'];
  assert.ok(two && two.seen && two.seen.every((r) => !r.includes('0')), 'floor three’s map was not kept under floor three');
  assert.ok(!zero || !zero.seen || zero.seen.some((r) => r.includes('0')), 'floor three’s map was written over floor one');
});

test('a floor built twice from one seed names its enchanted things the same', () => {
  /* The suffix on an enchanted weapon came from Math.random, so the same
   * blade on the same floor was "of the Whetstone" one visit and "Biting"
   * the next — 11 of 30 differed. */
  const names = (seed) => {
    const out = [];
    for (const id of ['temple', 'upper', 'serpent']) {
      for (let f = 0; f < 4; f++) {
        const g = newGame(seed, 'fighter');
        g.state.player.dungeonId = id;
        g.loadFloor(f);
        for (const it of g.currentFloor.items) if (it.i && it.i.trueName) out.push(id + f + ':' + it.idx + ':' + it.i.trueName);
      }
    }
    return out;
  };
  const a = names('same-names');
  assert.ok(a.length > 5, 'the rig found too few enchanted things to judge: ' + a.length);
  assert.deepEqual(names('same-names'), a);
});
