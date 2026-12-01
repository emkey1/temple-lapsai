/* Shared rig for the headless tests. The engine has no DOM dependencies, so the
 * whole game runs in Node — that is what makes these invariants cheap to check. */

import { Game, initialStats } from '../public/js/engine.js';
import { T, W, H, isTravelable } from '../public/js/mapgen.js';

/* A Game with a silent UI, seeded so failures reproduce. */
export function newGame(seed = 'test', clsId = 'fighter') {
  const logs = [];
  const g = new Game({ ui: { log: (m) => logs.push(m) } });
  g.state.seed = seed;
  g.foundAdventurer('Tester', clsId, initialStats(clsId));
  g.logs = logs;
  return g;
}

/* The character inside a SAVED state — a JSON blob with no live accessor on
 * it. state.player is a non-enumerable getter onto the party, so it does not
 * survive the round trip and a save has to be asked for its members instead. */
export function savedPlayer(state) {
  if (!state) return null;
  if (state.party && Array.isArray(state.party.members)) {
    return state.party.members[state.party.active || 0] || null;
  }
  return state.player || null;   /* a save from before the party existed */
}

/* A save in the shape it had before the party existed: a plain `player` field
 * and no party. Restoring one has to still work, for ever. */
export function legacyShape(state) {
  const copy = JSON.parse(JSON.stringify(state));
  const who = savedPlayer(copy);
  /* A real pre-party save carried the purse ON the character, because that
   * is where gold lived then. Move it, or the rig builds a save no version
   * of the game ever wrote — and the pooling has nothing to find. */
  who.gold = (copy.party && copy.party.gold) || 0;
  delete copy.party;
  copy.player = who;
  return copy;
}

/* Every tile the player can get to on foot, given time and patience. Closed
 * doors open on a bump; secret doors open on a search, which always succeeds
 * eventually — and the boss den is behind one, so they have to count here even
 * though isTravelable() (correctly) treats them as wall until they are found. */
export function reachableFrom(floor, start) {
  const seen = new Set([start.y * W + start.x]);
  const queue = [start];
  for (let i = 0; i < queue.length; i++) {
    const c = queue[i];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = c.x + dx, y = c.y + dy;
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const key = y * W + x;
      if (seen.has(key)) continue;
      const t = floor.tiles[y][x];
      if (!isTravelable(t) && t !== T.DOOR_C && t !== T.SECRET) continue;
      seen.add(key);
      queue.push({ x, y });
    }
  }
  return seen;
}

export function canReach(floor, start, spot) {
  return reachableFrom(floor, start).has(spot.y * W + spot.x);
}

/* Load one floor of one dungeon under a given seed and hand back the floor. */
export function floorOf(dungeonId, floorIdx, seed) {
  const g = newGame(seed);
  g.state.player.dungeonId = dungeonId;
  g.loadFloor(floorIdx);
  return { g, floor: g.currentFloor };
}

/* A company of one (a fighter unless told otherwise) on the Temple's first
 * floor with every monster cleared away — the quiet room most rule tests
 * start from. Seven files each kept a copy of this; they differed only in
 * the seed, which picks the floor, so every caller still names its own. */
export function quietFloor(seed, cls = 'fighter', gold) {
  const g = newGame(seed, cls);
  g.loadFloor(0);
  g.currentFloor.monsters.length = 0;
  if (gold !== undefined) g.state.player.gold = gold;
  return { g, p: g.state.player };
}

/* A walled room with the leader at (10,10), everything seen and in sight,
 * and nothing in it: walls everywhere, floor inside the box. `tiles` sets
 * single tiles ("x,y": T.WATER, …) after the room is cut. */
export function openArena(g, { x0 = 5, y0 = 5, x1 = 30, y1 = 18, up = { x: 8, y: 10 }, tiles = {} } = {}) {
  const grid = Array.from({ length: H }, () => Array(W).fill(T.WALL));
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) grid[y][x] = T.FLOOR;
  for (const [k, v] of Object.entries(tiles)) {
    const [x, y] = k.split(',').map(Number);
    grid[y][x] = v;
  }
  g.currentFloor = {
    w: W, h: H, tiles: grid, rooms: [], monsters: [], items: [], npcs: [],
    up, down: null, altar: null, cache: null, isLast: false, den: null,
  };
  g.seen = Array.from({ length: H }, () => Array(W).fill(true));
  g.vis = Array.from({ length: H }, () => Array(W).fill(true));
  g.state.player.x = 10;
  g.state.player.y = 10;
  return g.currentFloor;
}

/* A plain monster for rule tests, awake and aggro: 40 hit points, a 1d4
 * bite, nothing special. `preset` changes the defaults for a whole file (a
 * name, a to-hit, an aggro range); `over` changes this one beast, and
 * `over.t` its card. */
export function testBeast(x, y, over = {}, preset = {}) {
  const P = { name: 'Beast', hp: 40, toHit: 0, aggroRange: 30, ...preset };
  const t = {
    id: 't', name: P.name, glyph: 'B', color: 'red', tier: 1, hpMax: P.hp, ac: 10,
    toHit: P.toHit, damage: { dice: 1, sides: 4, bonus: 0 }, xp: 5, goldMin: 0, goldMax: 0,
    props: [], speed: 1, aggroRange: P.aggroRange, ...(over.t || {}),
  };
  return {
    t, x, y, hp: over.hp ?? P.hp, maxhp: P.hp, boss: false, aggro: true, acted: false,
    toHit: P.toHit, dmg: { dice: 1, sides: 4, bonus: 0 }, xp: 5, goldMin: 0, goldMax: 0,
    idx: x * 100 + y, ...over,
  };
}
