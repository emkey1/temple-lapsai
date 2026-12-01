/* FLOOR MEMORY: what the company changed on a floor, kept so the floor can be
 * regenerated from its seed and put back the way they left it — the dead, the
 * taken, the opened, the dropped, the drawn map, the wounded living, and a
 * road's once-a-crossing places.
 *
 * Split from engine.js. Game methods, installed on its prototype at the foot
 * of engine.js, so `this` is the game exactly as before.
 */

import { T, W, H, isTravelable } from './mapgen.js';

/* The nearest tile a body could stand on, searching outward from (x, y);
 * the floor's way up when nothing is near, so a thing is never placed in
 * stone. */
export function openGroundNear(floor, x, y) {
  const ok = (cx, cy) => floor.tiles[cy] && isTravelable(floor.tiles[cy][cx]) && floor.tiles[cy][cx] !== T.WATER;
  const sx = Number.isInteger(x) ? x : 0, sy = Number.isInteger(y) ? y : 0;
  if (ok(sx, sy)) return { x: sx, y: sy };
  for (let r = 1; r < Math.max(W, H); r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        if (ok(sx + dx, sy + dy)) return { x: sx + dx, y: sy + dy };
      }
    }
  }
  const up = floor.up || floor.entry || { x: sx, y: sy };
  return { x: up.x, y: up.y };
}

export const floorMemoMethods = {
  /* ---- floor memory ----
   * A floor regenerates identically from its seed, so the save only has to
   * record what the player changed: what they killed, took, dropped, opened
   * and saw. Without this, every trip down the stairs restocked the level. */

  floorKey(dungeonId, floorIdx) {
    return dungeonId + ':' + floorIdx;
  },

  floorMemo(dungeonId, floorIdx, create = false) {
    return this.memoByKey(this.floorKey(dungeonId, floorIdx), create);
  },

  memoByKey(key, create = false) {
    if (!this.state.floors) this.state.floors = {};
    if (!this.state.floors[key] && create) {
      this.state.floors[key] = { killed: [], taken: [], doors: [], dropped: [], seen: null, charted: null };
    }
    return this.state.floors[key] || null;
  },

  currentMemo() {
    const p = this.state.player;
    if (!p || !p.dungeonId) return null;
    return this.floorMemo(p.dungeonId, p.floorIdx, true);
  },

  rememberKill(m) {
    const memo = this.currentMemo();
    if (memo && Number.isInteger(m.idx) && !memo.killed.includes(m.idx)) memo.killed.push(m.idx);
  },

  rememberTake(entry) {
    const memo = this.currentMemo();
    if (memo && Number.isInteger(entry.idx) && !memo.taken.includes(entry.idx)) memo.taken.push(entry.idx);
  },

  rememberDoor(x, y) {
    const memo = this.currentMemo();
    const key = x + ',' + y;
    if (memo && !memo.doors.includes(key)) memo.doors.push(key);
  },

  rememberDrop(item, x, y) {
    const memo = this.currentMemo();
    if (memo) memo.dropped.push({ i: item, x, y });
  },

  forgetDrop(entry) {
    const memo = this.currentMemo();
    if (!memo || !memo.dropped.length) return;
    const at = memo.dropped.findIndex((d) => d.x === entry.x && d.y === entry.y && d.i && entry.i && d.i.uid === entry.i.uid);
    if (at >= 0) memo.dropped.splice(at, 1);
  },

  /* Explored tiles, one row per string. Cheap to store and trivial to read. */
  snapshotFloor() {
    const p = this.state.player;
    if (!p || !p.dungeonId || !this.currentFloor || !this.seen) return;
    /* The town has no memory to keep — and its all-seen map must never be
     * written over a dungeon floor's memo on the way down. A road carries an
     * EMPTY mouths list, which is truthy, so this used to skip every road as
     * well: nothing about a crossing was ever remembered past a reload. */
    if (this.currentFloor.mouths && !this.currentFloor.road) return;
    /* Written to the memo of the floor being LEFT, which the floor carries.
     * Keyed off the leader's position instead, it went wherever the leader
     * had already been pointed: enterDungeon sets the new dungeon before it
     * loads, so taking the region road off a dungeon floor wrote that floor's
     * map over the destination's. */
    const memo = this.currentFloor.memoKey ? this.memoByKey(this.currentFloor.memoKey, true) : this.currentMemo();
    if (!memo) return;
    memo.seen = this.seen.map((row) => row.map((v) => (v ? '1' : '0')).join(''));
    /* Kept apart from `seen` rather than folded into it as a third value:
     * every read of seen in the game is a truthiness test, and widening it
     * would have meant auditing all of them to find the ones that meant
     * "walked" rather than "known". A save written before charts existed has
     * no charted row, reads as all-false, and draws exactly as it used to. */
    if (this.charted) {
      memo.charted = this.charted.map((row) => row.map((v) => (v ? '1' : '0')).join(''));
    }
    /* WHERE THE LIVING STAND, AND HOW HURT THEY ARE. The memo kept only who
     * was dead, so a reload stood every survivor back where it was cut,
     * whole: a monster left at one hit point came back at full. Kept for
     * every living thing the generator placed (by its index), as
     * [x, y, hp]. */
    const mon = {};
    for (const m of this.currentFloor.monsters || []) {
      if (!m || !(m.hp > 0) || !Number.isInteger(m.idx)) continue;
      mon[m.idx] = [m.x, m.y, m.hp];
    }
    memo.mon = mon;
    /* And the road's once-a-crossing places: the fire ring, the shrine, the
     * toll. They lived on the floor object alone, so a reload mid-crossing
     * lit the fire ring for a second full night. */
    const f = this.currentFloor;
    if (f.road) memo.flags = { camped: !!f.camped, shrined: !!f.shrined, tollPaid: !!f.tollPaid };
  },

  applyFloorMemo(floor, memo) {
    if (!memo) return;
    if (memo.killed.length) {
      const dead = new Set(memo.killed);
      floor.monsters = floor.monsters.filter((m) => !dead.has(m.idx));
    }
    if (memo.mon && typeof memo.mon === 'object') {
      const taken = new Set();
      for (const m of floor.monsters || []) {
        const at = memo.mon[m.idx];
        if (!Array.isArray(at)) continue;
        const [x, y, hp] = at;
        if (Number.isFinite(hp) && hp > 0) m.hp = Math.min(m.maxhp || hp, hp);
        const key = x + ',' + y;
        if (Number.isInteger(x) && Number.isInteger(y) && floor.tiles[y] && isTravelable(floor.tiles[y][x]) && !taken.has(key)) {
          m.x = x; m.y = y;
        }
        taken.add(m.x + ',' + m.y);
      }
    }
    if (floor.road && memo.flags) {
      floor.camped = !!memo.flags.camped;
      floor.shrined = !!memo.flags.shrined;
      floor.tollPaid = !!memo.flags.tollPaid;
    }
    if (memo.taken.length) {
      const gone = new Set(memo.taken);
      floor.items = floor.items.filter((it) => !gone.has(it.idx));
    }
    for (const key of memo.doors) {
      const [x, y] = key.split(',').map(Number);
      if (floor.tiles[y] && floor.tiles[y][x] !== undefined) floor.tiles[y][x] = T.DOOR_O;
    }
    for (const d of memo.dropped) {
      /* A drop that now sits in stone — the floor was re-cut under it — is
       * moved to the nearest open ground rather than lost in the wall. */
      const at = openGroundNear(floor, d.x, d.y);
      if (at.x !== d.x || at.y !== d.y) { d.x = at.x; d.y = at.y; }
      floor.items.push({ i: d.i, x: d.x, y: d.y, auto: false });
    }
  },

  restoreSeen(memo) {
    if (!memo || !Array.isArray(memo.seen)) return false;
    for (let y = 0; y < H && y < memo.seen.length; y++) {
      const row = memo.seen[y] || '';
      for (let x = 0; x < W; x++) this.seen[y][x] = row[x] === '1';
    }
    if (Array.isArray(memo.charted) && this.charted) {
      for (let y = 0; y < H && y < memo.charted.length; y++) {
        const row = memo.charted[y] || '';
        for (let x = 0; x < W; x++) this.charted[y][x] = row[x] === '1';
      }
    }
    return true;
  },
};
