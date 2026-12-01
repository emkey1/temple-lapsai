/* ROUTES FOR THE MOUSE: where a click walks the company, what stands in the
 * way, and where a member could stand to strike a target.
 *
 * Split from main.js, where none of it could be reached headless. Pure
 * functions of the game: no DOM, no timers — the walk itself (one step a
 * tick, the stall breaker) stays in the UI.
 */

import { T, W, H, isTravelable } from './mapgen.js';
import { findPath } from './path.js';

/* The stairs on a floor, as "x,y" keys. routeTo used to find them by
 * scanning every tile of the floor on every call — and a single combat
 * click can route forty times. A floor's stairs never move, so they are
 * found once and kept on the floor object (which is regenerated, never
 * saved). */
export function stairKeys(f) {
  if (f._stairKeys) return f._stairKeys;
  const out = [];
  for (let ty = 0; ty < f.h; ty++) {
    for (let tx = 0; tx < f.w; tx++) {
      const t = f.tiles[ty][tx];
      if (t === T.UP || t === T.DOWN) out.push(tx + ',' + ty);
    }
  }
  Object.defineProperty(f, '_stairKeys', { value: out, enumerable: false, configurable: true });
  return out;
}

/* Everything that blocks a route: living monsters the player knows about and
 * townsfolk. Party members are left out — walking into one trades places. */
export function routeBlockers(g) {
  const blocked = new Set();
  for (const m of g.currentFloor.monsters || []) {
    if (m.hp > 0 && !m.submerged) blocked.add(m.x + ',' + m.y);
  }
  for (const n of g.currentFloor.npcs || []) blocked.add(n.x + ',' + n.y);
  return blocked;
}

export function routeTo(g, x, y, avoid) {
  const p = g.state.player;
  /* Stairs are destinations, not waypoints: the route walks around them
   * unless the click points AT one — a party crossing a staircase on the
   * way to somewhere else was whisked down a floor mid-walk. */
  const f = g.currentFloor;
  const soft = new Set(stairKeys(f));
  /* Callers may add their own reluctances — companions, when the point of
   * the walk is to get somewhere WITHOUT shouldering anyone aside. */
  for (const k of avoid || []) soft.add(k);
  return findPath({
    tiles: f.tiles,
    seen: g.seen,
    from: { x: p.x, y: p.y },
    to: { x, y },
    blocked: routeBlockers(g),
    soft,
  });
}

/* Where this member could stand and still swing at the target: the ring
 * around it, minus anything already occupied, minus what cannot be walked
 * on. Sorted by how far the walk is, so the nearest honest opening wins. */
export function attackStations(g, mo) {
  const f = g.currentFloor;
  const me = g.state.player;
  const out = [];
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const x = mo.x + dx, y = mo.y + dy;
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      if (!g.seen[y] || !g.seen[y][x]) continue;
      if (!isTravelable(f.tiles[y][x]) && f.tiles[y][x] !== T.DOOR_C) continue;
      if (g.memberAt(x, y) && !(x === me.x && y === me.y)) continue;
      if ((f.monsters || []).some((m2) => m2.hp > 0 && m2.x === x && m2.y === y)) continue;
      if ((f.npcs || []).some((n) => n.x === x && n.y === y)) continue;
      out.push({ x, y });
    }
  }
  return out;
}
