/* THE REGION MAP: the town, the ways down, the landmark names, and fast
 * travel by clicking one. Held still without a browser. */

import test from 'node:test';
import assert from 'node:assert/strict';
import { newGame } from './helpers.mjs';
import { isTravelable } from '../public/js/mapgen.js';

test('the region shows the town and the ways down, with you on it', () => {
  const g = newGame('region');
  g.state.player.dungeonId = 'the-whetstone';
  const places = g.regionPlaces();
  const ids = places.map((p) => p.id);
  assert.ok(ids.includes('the-whetstone'), 'the town is not on the map');
  assert.ok(ids.includes('temple'), 'the first sanctum is not on the map');
  assert.ok(places.every((p) => typeof p.x === 'number' && typeof p.y === 'number'), 'a place has no coordinates');
  assert.equal(places.filter((p) => p.here).length, 1, 'not exactly one place is marked you-are-here');
  assert.ok(ids.includes('deep') === false, 'the endless stair opened before its gate');
});

test('the landmark names from the stories are drawn, but are not roads', () => {
  const g = newGame('region-land');
  const names = g.regionLandmarks().map((l) => l.name);
  assert.ok(names.includes('The Far Reach'), 'the Far Reach is not on the map');
  assert.ok(names.includes('The Drowned Quarter'), 'the drowned quarter is not on the map');
  assert.ok(g.regionLandmarks().every((l) => typeof l.x === 'number'), 'a landmark has nowhere to sit');
});

test('the map is how you travel, and it refuses the road you are on', () => {
  const g = newGame('region-travel');
  g.state.player.dungeonId = 'the-whetstone';
  assert.equal(g.travelTo('the-whetstone'), false, 'took the road to where it already stood');
  assert.ok(g.travelTo('temple'), 'could not take the road to the temple');
  assert.equal(g.state.player.dungeonId, 'temple', 'the road did not lead there');
  assert.equal(g.state.player.floorIdx, 0, 'the road did not arrive at the top');
  assert.ok(g.travelTo('the-whetstone'), 'could not take the road back to town');
  assert.equal(g.inTown(), true, 'the climb back did not reach the town');
  /* A gated sanctum has no road yet. */
  assert.equal(g.travelTo('serpent'), false, 'a locked sanctum let the road through');
});

test('the endless stair appears on the map once its gate is open', () => {
  const g = newGame('region-deep');
  g.state.player.bossesSlain = { serpent: true };
  assert.ok(g.regionPlaces().some((p) => p.id === 'deep'), 'the Lower Ledger never reached the map');
});

test('the road runs to a second town, walked the whole way', () => {
  const g = newGame('road');
  g.state.player.dungeonId = 'the-whetstone';
  g.state.player.bossesSlain = { serpent: true };
  assert.ok(g.regionPlaces().some((p) => p.id === 'far-reach'), 'the Far Reach is not on the map');
  assert.ok(g.travelTo('far-reach'), 'could not set out on the road');
  assert.match(g.state.player.dungeonId, /^road:/, 'the road was not walked — it teleported');
  assert.ok(g.currentFloor.road, 'the road floor is not a road');
  /* Walk it to the far gate. */
  const exit = g.currentFloor.roadExit;
  assert.ok(exit, 'the road has no far end');
  g.stepOn(exit.x, exit.y);
  assert.equal(g.state.player.dungeonId, 'far-reach', 'the road did not lead to the Far Reach');
  assert.equal(g.inTown(), true, 'the Far Reach is not treated as a town');
  assert.ok(g.currentFloor.npcs.some((n) => n.tpl.id === 'reach-chandler'), 'the Far Reach has no chandler');
  /* The coast town's way down is the drowned quarter, not the hill's stairs. */
  assert.ok((g.currentFloor.mouths || []).some((m) => m.dungeonId === 'drowned'), 'the Far Reach has no way down to the drowned quarter');
  assert.ok(!(g.currentFloor.mouths || []).some((m) => m.dungeonId === 'temple'), 'the hill stairs reached the coast');
  /* And the road runs back. */
  assert.ok(g.travelTo('the-whetstone'), 'could not set out on the road back');
  const back = g.currentFloor.roadExit;
  g.stepOn(back.x, back.y);
  assert.equal(g.state.player.dungeonId, 'the-whetstone', 'the road back did not lead home');
});

test('taking a road from within a town makes an event of it', () => {
  const g = newGame('road-event');
  g.state.player.dungeonId = 'the-whetstone';
  const before = g.logs.length;
  g.travelTo('far-reach');
  /* At least the road event's own line lands in the log. */
  assert.ok(g.logs.length > before, 'the road passed in silence');
});

test('the drowned quarter opens once the serpent is quiet', () => {
  const g = newGame('drowned');
  g.state.player.dungeonId = 'the-whetstone';
  assert.equal(g.travelTo('drowned'), false, 'the drowned quarter opened too early');
  g.state.player.bossesSlain = { serpent: true };
  assert.ok(g.regionPlaces().some((p) => p.id === 'drowned'), 'the drowned quarter never reached the map');
  assert.ok(g.travelTo('drowned'), 'could not take the road to the drowned quarter');
  assert.equal(g.state.player.dungeonId, 'drowned', 'the road did not lead to the drowned quarter');
});

test('a town has no road to itself', () => {
  const g = newGame('self-road');
  g.state.player.dungeonId = 'the-whetstone';
  assert.equal(g.travelTo('the-whetstone'), false, 'took the road to the town it already stood in');
});

test('the drowned quarter keeps its own bestiary, and its own keeper', async () => {
  const { getDungeon, getMonster } = await import('../public/js/base.js');
  const d = getDungeon('drowned');
  assert.ok(d.monsterWeights.includes('drowned-thing'), 'the drowned quarter has no drowned things');
  assert.ok(d.monsterWeights.includes('brine-hound'), 'no brine hounds in the drowned quarter');
  assert.equal(d.bossId, 'tidewright', 'the drowned quarter is kept by somebody else');
  assert.ok(getMonster('tidewright'), 'the tidewright does not exist');
  assert.ok(getMonster('drowned-thing').props.includes('aquatic'), 'a drowned thing that does not swim');
});

test('a camp on the road beds the company down, once', () => {
  const g = newGame('road-camp');
  g.state.player.dungeonId = 'the-whetstone';
  g.travelTo('far-reach');
  const camp = g.currentFloor.camp;
  assert.ok(camp, 'the road has no camp to make');
  g.state.player.hp = 1;
  g.state.player.wounds = 5;
  g.state.player.power = 0;
  g.stepOn(camp.x, camp.y);
  assert.equal(g.state.player.hp, g.state.player.maxhp, 'the camp did not set the company right');
  assert.equal(g.state.player.wounds, 0, 'the camp did not close wounds');
  /* Once a road: a second night in the same fire ring does nothing. */
  g.state.player.hp = 1;
  g.stepOn(camp.x, camp.y);
  assert.equal(g.state.player.hp, 1, 'the camp fired a second time');
});

test('a pedlar works the road', () => {
  const g = newGame('road-pedlar');
  g.state.player.dungeonId = 'the-whetstone';
  g.travelTo('far-reach');
  assert.ok((g.currentFloor.npcs || []).some((n) => n.tpl.id === 'road-pedlar'), 'nobody works the road');
});

test('the road keeps a shrine that shows the way, and a toll-man who charges for it', () => {
  const g = newGame('road-shrine');
  g.state.player.dungeonId = 'the-whetstone';
  g.travelTo('far-reach');
  const f = g.currentFloor;
  assert.ok(f.shrine, 'the road has no shrine to leave a coin at');
  assert.ok(isTravelable(f.tiles[f.shrine.y][f.shrine.x]), 'the shrine is off the walkable road');
  const toll = (f.npcs || []).find((n) => n.tpl.id === 'road-tollman');
  assert.ok(toll, 'nobody crews the high crossing');
  assert.ok(isTravelable(f.tiles[toll.y][toll.x]), 'the toll-man stands off the road');
  /* The shrine charts the floor, once. */
  g.seen = g.seen.map((row) => row.map(() => false));
  g.stepOn(f.shrine.x, f.shrine.y);
  assert.ok(g.seen.some((row) => row.some((v) => v)), 'the shrine did not show the way');
});

test('the toll is real: it takes the coin and shows the road', () => {
  const g = newGame('road-toll');
  g.state.player.dungeonId = 'the-whetstone';
  g.travelTo('far-reach');
  const toll = (g.currentFloor.npcs || []).find((n) => n.tpl.id === 'road-tollman');
  assert.ok(toll, 'nobody crews the crossing');
  assert.equal(toll.tpl.service, 'toll', 'the toll-man is not a counter');
  g.earnGold(1000);
  const cost = g.tollCost();
  const purse = g.purse();
  assert.ok(cost > 0, 'the toll is free');
  g.seen = g.seen.map((row) => row.map(() => false));
  assert.ok(g.payToll(), 'the toll could not be paid');
  assert.equal(g.purse(), purse - cost, 'the toll did not take the coin');
  assert.ok(g.seen.some((row) => row.some((v) => v)), 'paying the toll did not show the road');
});

test('the region inks an intended level beside every way down', () => {
  const g = newGame('region-levels');
  g.state.player.dungeonId = 'the-whetstone';
  const byId = Object.fromEntries(g.regionPlaces().map((p) => [p.id, p]));
  assert.equal(byId.temple.level, '1\u20134', 'the temple carries no level band');
  assert.equal(byId['the-whetstone'].level, '', 'a town was given a danger level');
});

test('a level band reads as a range, or open-ended for the endless stair', async () => {
  const { getDungeon } = await import('../public/js/base.js');
  const g = newGame('level-bands');
  assert.equal(g.levelBand(getDungeon('upper')), '5\u20138', 'the upper reaches band is wrong');
  assert.equal(g.levelBand(getDungeon('serpent')), '9\u201312', 'the serpent band is wrong');
  assert.equal(g.levelBand(getDungeon('deep')), '12+', 'the endless stair is not open-ended');
  assert.equal(g.levelBand(getDungeon('drowned')), '12\u201315', 'the drowned quarter band is wrong');
  assert.equal(g.levelLabel(getDungeon('serpent')), 'level 9\u201312', 'the label phrase is wrong');
  assert.equal(g.levelBand(null), '', 'a missing place should carry no band');
});

test('a place with no written coordinate still lands inside the chart', () => {
  const g = newGame('region-hash');
  g.state.player.bossesSlain = { temple: true, upper: true, serpent: true };
  /* This id's hash has its top bit set; a SIGNED shift put it at y = -4, off the
   * top of the map, where the pane clipped its label. */
  const id = 'exp-muhbdvug-0xyozm';
  g.registry.dungeons.push({ id, name: 'The Arrears', floors: 1, threat: 0, monsterWeights: [], bossId: null, requires: 'serpent' });
  const p = g.regionPlaces().find((x) => x.id === id);
  assert.ok(p, 'the unwritten place never reached the map');
  assert.ok(p.x >= 0 && p.x <= 100 && p.y >= 0 && p.y <= 100, 'placed off the map at ' + p.x + ',' + p.y);
});

test('a commissioned sanctum is filed on the chart, and a suggested spot is honoured', () => {
  const g = newGame('region-written');
  g.state.player.bossesSlain = { temple: true, upper: true, serpent: true };
  const id = 'exp-written-1';
  g.registry.dungeons.push({
    id, name: 'The Arrears', title: 'a written sanctum', floors: 3, theme: 'temple', threat: 6,
    monsterWeights: [], bossId: null, requires: 'serpent',
    minLevel: 12, level: [12, 15], region: { x: 20, y: 30, note: 'west of the hill' }, regionNote: 'west of the hill',
  });
  const p = g.regionPlaces().find((x) => x.id === id);
  assert.ok(p, 'the commissioned sanctum is not on the chart');
  assert.equal(p.kind, 'written', 'a written sanctum is not marked as written');
  assert.equal(p.x, 20, 'the suggested spot was not honoured');
  assert.equal(p.y, 30, 'the suggested spot was not honoured');
  assert.equal(p.level, '12\u201315', 'the written band did not print');
  assert.equal(p.note, 'west of the hill', 'the cartographer\u2019s note was lost');
});

test('a commissioned sanctum with no suggested spot is filed beside its gate', () => {
  const g = newGame('region-near');
  g.state.player.bossesSlain = { temple: true, upper: true, serpent: true };
  const id = 'exp-near-1';
  g.registry.dungeons.push({ id, name: 'X', floors: 2, threat: 4, monsterWeights: [], bossId: null, requires: 'serpent', minLevel: 10, level: [10, 13] });
  const places = g.regionPlaces();
  const p = places.find((x) => x.id === id);
  const serpent = places.find((x) => x.id === 'serpent');
  assert.ok(p, 'the sanctum is not on the chart');
  assert.ok(Math.abs(p.x - serpent.x) <= 34 && Math.abs(p.y - serpent.y) <= 34, 'not filed near the gate it opened from');
  assert.ok(p.x >= 8 && p.x <= 92 && p.y >= 8 && p.y <= 92, 'placed off the chart');
});

test('the Emberworks opens off the Upper Reaches, at its own level', () => {
  const g = newGame('ember');
  g.state.player.dungeonId = 'the-whetstone';
  assert.ok(!g.availableDungeons().some((d) => d.id === 'emberworks'), 'the works opened before its gate');
  g.state.player.bossesSlain = { temple: true, upper: true };
  const d = g.availableDungeons().find((x) => x.id === 'emberworks');
  assert.ok(d, 'the Emberworks never opened off the Upper Reaches');
  assert.equal(d.requires, 'upper');
  assert.equal(g.levelBand(d), '6\u20139', 'the works carry the wrong chart band');
  const place = g.regionPlaces().find((p) => p.id === 'emberworks');
  assert.ok(place, 'the Emberworks is not on the chart');
  assert.equal(place.kind, 'dungeon', 'a shipped place was marked as a Library work');
  assert.equal(place.x, 24);
  assert.equal(place.y, 44);
  /* The door itself is barred to a company under level six. */
  assert.ok(g.dungeonBarred(d), 'a level-one company was let into the works');
  g.state.player.level = 6;
  assert.equal(g.dungeonBarred(d), null, 'a level-six company was kept out');
  g.enterDungeon('emberworks');
  assert.equal(g.state.player.dungeonId, 'emberworks', 'the company could not go down');
  assert.ok(g.currentFloor, 'no floor was generated for the works');
  assert.equal(d.theme, 'fire', 'the works were dressed in the wrong stone');
});

test('the first door of an over-strong sanctum says so, without shutting it', () => {
  const g = newGame('level-sign');
  g.state.player.dungeonId = 'the-whetstone';
  const before = g.logs.length;
  g.enterDungeon('upper');
  assert.equal(g.state.player.dungeonId, 'upper', 'the sign turned out to be a lock');
  assert.ok(g.logs.slice(before).some((l) => /company of level 5\u20138/.test(l)),
    'nobody warned the level-one company at the door');
});


test('the map is a road, not a way out of a fight', () => {
  /* The Scroll of Recall refuses with something awake at your heels; the
   * region map did not ask, so pressing M was a free escape from any fight. */
  const g = newGame('region-fight');
  g.loadFloor(0);
  const p = g.state.player;
  const f = g.currentFloor;
  f.monsters.length = 0;
  const m = { t: { id: 'rf', name: 'Pursuer', glyph: 'p', tier: 1, hpMax: 20, ac: 10, toHit: 0,
    damage: { dice: 1, sides: 4, bonus: 0 }, xp: 1, goldMin: 0, goldMax: 0, speed: 1, aggroRange: 8, props: [] },
    x: p.x + 1, y: p.y, hp: 20, maxhp: 20, aggro: true, revealed: true };
  f.monsters.push(m);
  assert.equal(g.outOfCombat(), false, 'the rig is not in a fight');
  assert.equal(g.travelTo('the-whetstone'), false, 'the map walked the company out of a fight');
  assert.equal(p.dungeonId, 'temple', 'the company left anyway');
  m.hp = 0;
  assert.ok(g.travelTo('the-whetstone'), 'the road stayed shut once the fight was over');
  assert.equal(g.inTown(), true);
});

test('every way down has a mouth in one town or the other, past a dozen written ones', async () => {
  /* The Whetstone's field holds twelve; the thirteenth written sanctum got
   * no mouth anywhere, and the Reach — "any other way down" — only ever
   * took the drowned quarter. */
  const { generateTownFloor, generateReachFloor, T } = await import('../public/js/mapgen.js');
  const dungeons = [{ id: 'temple', name: 'Temple' }, { id: 'drowned', name: 'Drowned' }];
  for (let i = 0; i < 18; i++) dungeons.push({ id: 'exp-w' + i, name: 'Written ' + i });
  const town = generateTownFloor(dungeons);
  const reach = generateReachFloor(dungeons);
  const opened = new Set([...town.mouths, ...reach.mouths].map((m) => m.dungeonId));
  for (const d of dungeons) assert.ok(opened.has(d.id), d.id + ' has no mouth in either town');
  for (const f of [town, reach]) {
    const at = new Set();
    for (const m of f.mouths) {
      assert.equal(f.tiles[m.y][m.x], T.DOWN, 'a mouth is not a stair');
      assert.ok(!at.has(m.x + ',' + m.y), 'two mouths on one tile');
      at.add(m.x + ',' + m.y);
    }
  }
});
