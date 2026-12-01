/* Procedural dungeon floor generation: rooms, corridors, doors, secret doors,
 * stairs, and dispersal of monsters, items, treasure and NPCs. Deterministic per
 * (dungeonId, floorIdx) so re-entering a floor yields the same layout.
 */

import { RNG, hashSeed } from './rng.js';
import { getTheme, dungeonLevelBand } from './base.js';

export const T = {
  WALL: 0,
  FLOOR: 1,
  DOOR_C: 2,
  DOOR_O: 3,
  SECRET: 4,
  UP: 5,
  DOWN: 6,
  WATER: 7,
  ALTAR: 8,
  DEN: 9,
};

export const W = 64;
export const H = 44;

/* A secret door is a wall until it is found, at which point it becomes an open
 * door. Listing it as travelable let anyone walk straight through one. */
export function isTravelable(tile) {
  return tile === T.FLOOR || tile === T.DOOR_O || tile === T.UP ||
         tile === T.DOWN || tile === T.ALTAR || tile === T.DEN || tile === T.WATER;
}

/* Water is crossable but slow — see Game.tryMove. */
export function isSlowGoing(tile) { return tile === T.WATER; }

export function isWall(tile) { return tile === T.WALL || tile === T.DOOR_C || tile === T.SECRET; }

export function isDoor(tile) { return tile === T.DOOR_C || tile === T.DOOR_O || tile === T.SECRET; }

/* WHICH FACE A DOOR'S LEAF HANGS ON. `true` means the passage runs north-south,
 * so the leaf hangs on the SOUTH face (screen-left in iso); `false` means the
 * passage runs east-west and the leaf hangs on the EAST face.
 *
 * The wall is the axis that is SOLID on both sides — a wall, a secret, or the
 * door's own neighbouring leaves (a run of doors is one doorway). Reading the
 * axis off the north/south neighbours alone was right for a lone door and wrong
 * in the MIDDLE of a run: its north and south are the other leaves, not the
 * wall, so the leaf was hung facing the wall it stood in. */
export function doorLeafFacesSouth(tiles, x, y) {
  const at = (dx, dy) => tiles[y + dy] && tiles[y + dy][x + dx];
  const solid = (q) => q === T.WALL || q === T.SECRET || q === T.DOOR_C || q === T.DOOR_O;
  const ewWall = solid(at(1, 0)) && solid(at(-1, 0));
  const nsWall = solid(at(0, 1)) && solid(at(0, -1));
  if (ewWall) return true;    /* an east-west wall carries a north-south passage */
  if (nsWall) return false;   /* a north-south wall carries an east-west passage */
  /* Neither axis is solid — a junction. Fall back to the old guess. */
  const walk = (q) => q !== undefined && q !== T.WALL && q !== T.SECRET;
  return walk(at(0, -1)) && walk(at(0, 1));
}

function carveRoom(grid, room) {
  for (let y = room.y; y < room.y + room.h; y++) {
    for (let x = room.x; x < room.x + room.w; x++) {
      if (grid[y][x] === T.WALL) grid[y][x] = T.FLOOR;
    }
  }
}

function overlaps(a, b) {
  return a.x - 1 <= b.x + b.w && a.x + a.w + 1 >= b.x && a.y - 1 <= b.y + b.h && a.y + a.h + 1 >= b.y;
}

function carveCorridor(grid, rng, ax, ay, bx, by) {
  let x = ax, y = ay;
  /* Seeded, not Math.random: the module's contract is that a floor is
   * reproducible from (dungeonId, floorIdx), and the tests depend on it.
   *
   * TWO WIDE — ten feet, the playtest's ruler. A one-tile corridor made
   * every fight a single-file queue: nobody could stand beside the
   * fighter, nothing could be flanked, and the thief was a spectator
   * with a salary. Every horizontal run carves its southern twin, every
   * vertical run its eastern one. */
  const dig = (dx, dy) => {
    if (dx < 1 || dy < 1 || dx >= W - 1 || dy >= H - 1) return;
    if (grid[dy][dx] === T.WALL) grid[dy][dx] = T.FLOOR;
  };
  const horizFirst = rng.chance(0.5);
  if (horizFirst) {
    while (x !== bx) { x += Math.sign(bx - x); dig(x, y); dig(x, y + 1); }
    while (y !== by) { y += Math.sign(by - y); dig(x, y); dig(x + 1, y); }
  } else {
    while (y !== by) { y += Math.sign(by - y); dig(x, y); dig(x + 1, y); }
    /* The horizontal leg's twin is to the SOUTH, as in the branch above. It
     * dug (x + 1, y) — the next tile along the same row — so half of all
     * corridor legs were one tile wide, the single-file queue this was
     * written to end. */
    while (x !== bx) { x += Math.sign(bx - x); dig(x, y); dig(x, y + 1); }
  }
}

/* A DOORWAY SPANS ITS OPENING.
 *
 * Doors were installed one tile at a time — correct when every corridor was
 * one tile wide, and pointless the moment they were dug two: measured, ONE
 * HUNDRED PERCENT of the doors on a floor could be walked around, because
 * the door took half the gap and the other half stayed open floor. "A
 * closed door — what would be the point there?" None whatever.
 *
 * So candidates are grouped into runs across the passage, and a run is only
 * a doorway if it seals the whole gap: rock at both ends. The run shares one
 * roll, so a two-tile doorway is two open leaves or two closed, never one of
 * each. A gap that cannot be sealed gets no door at all — better an honest
 * archway than a door with a hole beside it. */
/* THE THRESHOLD. Corridors are dug from room centre to room centre, so
 * they punch straight through a room's wall and leave no jamb behind —
 * which means the only doors the old pinch-hunt ever found were accidents
 * of geometry, and with corridors two wide even those had open floor
 * beside them. A room's doorway is where its WALL RING is broken: find
 * those breaches, and the whole breach becomes the doorway. Full width by
 * construction, unbypassable by construction, and one per way in. */
function installRoomDoors(grid, rng, rooms) {
  const walkable = (t) => t === T.FLOOR || t === T.DEN || t === T.WATER;
  for (const room of rooms || []) {
    const x0 = room.x - 1, y0 = room.y - 1;
    const x1 = room.x + room.w, y1 = room.y + room.h;
    /* The four sides of the ring, each walked in its own direction so a
     * breach reads as a run of consecutive tiles. */
    const sides = [
      { fixed: y0, from: x0, to: x1, axis: 'x' },
      { fixed: y1, from: x0, to: x1, axis: 'x' },
      { fixed: x0, from: y0, to: y1, axis: 'y' },
      { fixed: x1, from: y0, to: y1, axis: 'y' },
    ];
    for (const side of sides) {
      let run = [];
      for (let i = side.from; i <= side.to + 1; i++) {
        const x = side.axis === 'x' ? i : side.fixed;
        const y = side.axis === 'x' ? side.fixed : i;
        const inside = i <= side.to && x > 0 && y > 0 && x < W - 1 && y < H - 1;
        const breach = inside && walkable(grid[y][x]);
        if (breach) { run.push([x, y]); continue; }
        /* The run ended. A doorway is a breach narrow enough to hang a
         * door in — a room open to a whole flank is a hall, not a room. */
        /* A doorway needs a JAMB: rock on the ring at both ends of the
         * breach. Without that check a room whose ring is mostly open —
         * one room spilling into another, a corridor running alongside —
         * turned its whole perimeter into door frames, and the doors had
         * floor beside them again. */
        if (run.length >= 1 && run.length <= 3) {
          const [ax, ay] = run[0];
          const [bx, by] = run[run.length - 1];
          const stepX = side.axis === 'x' ? 1 : 0, stepY = side.axis === 'x' ? 0 : 1;
          const before = grid[ay - stepY] && grid[ay - stepY][ax - stepX];
          const after = grid[by + stepY] && grid[by + stepY][bx + stepX];
          const jamb = (t) => t === T.WALL || t === T.SECRET;
          if (jamb(before) && jamb(after)) {
            const tile = rng.chance(0.14) ? T.DOOR_O : T.DOOR_C;
            for (const [rx, ry] of run) grid[ry][rx] = tile;
          }
        }
        run = [];
      }
    }
  }
}

/* THE LAST WORD ON DOORS. Geometry has more corner cases than any placement
 * rule catches — a corridor brushing a threshold, two rooms sharing a wall,
 * a breach that opens diagonally — so rather than chase them, every door is
 * checked once at the end against the only thing that matters: can you walk
 * around it? One that can becomes plain floor. An honest archway beats a
 * door with a hole beside it. */
function pruneBypassableDoors(grid) {
  /* The game's own rule, not a hand-rolled list: stairs and altars are
   * walked on too, and a door beside a staircase is as bypassable as a
   * door beside floor. */
  const walkable = (t) => isTravelable(t) && t !== T.DOOR_O;
  /* To a fixpoint: opening one leaf can expose the leaf beside it, so a
   * single sweep leaves a tail of doors standing next to the holes it just
   * made. Bounded, and it settles in two or three passes. */
  for (let pass = 0; pass < 6; pass++) {
    let changed = false;
    for (let y = 1; y < H - 1; y++) {
      for (let x = 1; x < W - 1; x++) {
        const t = grid[y][x];
        if (t !== T.DOOR_C && t !== T.DOOR_O) continue;
        /* Which way does the passage run? Then look ALONG the wall it sits
         * in — including through the doorway's own other leaves. */
        const isDoorTile = (q) => q === T.DOOR_C || q === T.DOOR_O;
        const openish = (q) => walkable(q) || isDoorTile(q);
        const northSouth = openish(grid[y - 1][x]) && openish(grid[y + 1][x]);
        const eastWest = openish(grid[y][x - 1]) && openish(grid[y][x + 1]);
        /* A door open on BOTH axes is standing in the middle of a junction,
         * not in a wall — there is nothing for it to close. One open on
         * neither is a door into rock. Both are archways at best. */
        if (northSouth === eastWest) { grid[y][x] = T.FLOOR; changed = true; continue; }
        const step = northSouth ? [1, 0] : [0, 1];
        let bypassed = false;
        for (const dir of [-1, 1]) {
          let cx = x + step[0] * dir, cy = y + step[1] * dir;
          while (grid[cy] && isDoorTile(grid[cy][cx])) { cx += step[0] * dir; cy += step[1] * dir; }
          if (grid[cy] && walkable(grid[cy][cx])) bypassed = true;
        }
        if (bypassed) { grid[y][x] = T.FLOOR; changed = true; }
      }
    }
    if (!changed) break;
  }
  /* One doorway, one state: a leaf pruned or rolled apart from its
   * neighbours would leave a threshold half open and half shut. */
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const t = grid[y][x];
      if (t !== T.DOOR_C && t !== T.DOOR_O) continue;
      for (const [dx, dy] of [[1, 0], [0, 1]]) {
        const q = grid[y + dy][x + dx];
        if ((q === T.DOOR_C || q === T.DOOR_O) && q !== t) grid[y + dy][x + dx] = t;
      }
    }
  }
}

function installDoors(grid, rng, rooms) {
  installRoomDoors(grid, rng, rooms);
  const walkable = (t) => t === T.FLOOR || t === T.DEN || t === T.WATER ||
    t === T.DOOR_O || t === T.DOOR_C;
  const isPinch = (x, y) => {
    if (x < 1 || y < 1 || x >= W - 1 || y >= H - 1) return null;
    if (grid[y][x] !== T.WALL) return null;
    const N = grid[y - 1][x], S = grid[y + 1][x], E = grid[y][x + 1], Wt = grid[y][x - 1];
    const horiz = (N === T.FLOOR || N === T.DEN) && (S === T.FLOOR || S === T.DEN);
    const vert = (E === T.FLOOR || E === T.DEN) && (Wt === T.FLOOR || Wt === T.DEN);
    if (horiz === vert) return null;
    /* 'ns' — the passage runs north-south, so the doorway runs east-west. */
    return horiz ? 'ns' : 'ew';
  };
  const claimed = new Set();
  const runs = [];
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const dir = isPinch(x, y);
      if (!dir || claimed.has(y * W + x)) continue;
      /* Walk the run along the wall's own axis. */
      const dx = dir === 'ns' ? 1 : 0, dy = dir === 'ns' ? 0 : 1;
      const run = [[x, y]];
      claimed.add(y * W + x);
      let cx = x + dx, cy = y + dy;
      while (isPinch(cx, cy) === dir && !claimed.has(cy * W + cx)) {
        run.push([cx, cy]);
        claimed.add(cy * W + cx);
        cx += dx; cy += dy;
      }
      /* Sealed at both ends? The tiles just past each end of the run must be
       * something nobody can walk through, or the door has a hole beside it. */
      const [hx, hy] = run[0];
      const beforeT = grid[hy - dy] && grid[hy - dy][hx - dx];
      const afterT = grid[cy] && grid[cy][cx];
      if (beforeT === undefined || afterT === undefined) continue;
      if (walkable(beforeT) || walkable(afterT)) continue;
      runs.push(run);
    }
  }
  /* Ordinary doorways are never secret. These gaps sit on the corridor network,
   * which is connected by construction, so a secret door here has a way around
   * it and finding one only ever saves a walk. The only hidden doors on a floor
   * are the ones that gate something: the cache and the boss den. */
  for (const run of runs) {
    const tile = rng.chance(0.14) ? T.DOOR_O : T.DOOR_C;
    for (const [x, y] of run) grid[y][x] = tile;
  }
}

/* WATER SHAPED LIKE A DROWNED WARREN.
 *
 * It used to be sprinkled a tile at a time on a 3.5% roll — about eighteen
 * isolated puddles on a floor, every one of them walkable around, in a dungeon
 * whose whole conceit is that the tide comes in twice a day. Sparse, and
 * therefore pointless: wading costs the turn twice over and wakes whatever is
 * within six tiles, and none of that is a decision if you can step past it.
 *
 * The drains run with it and the low rooms stand in it, and there is more of
 * it the deeper you go. */
function populateWater(grid, rng, theme, rooms, floorIdx, den, cache) {
  if (theme !== 'sewers') return;
  const inRect = (r, x, y) => r && x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
  /* Only plain floor floods, which spares the stairs, the doors and the altar
   * by their tile types; the den and the cache are spared by name. */
  const dry = (x, y) => grid[y][x] !== T.FLOOR ||
    (den && x >= den.x - 1 && x < den.x + den.w + 1 && y >= den.y - 1 && y < den.y + den.h + 1) ||
    inRect(cache, x, y);
  const inAnyRoom = (x, y) => rooms.some((r) => inRect(r, x, y));

  /* THE DRAINS. A channel along a corridor is the decision the whole feature
   * exists for: wade it, slowly and loudly, or walk the long way round. */
  const corridors = [];
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) if (!dry(x, y) && !inAnyRoom(x, y)) corridors.push([x, y]);
  }
  /* Deeper is wetter: the floors themselves grow with depth, so the number of
   * drains has to grow faster than they do or the warren dries out as you
   * descend. */
  const channels = 3 + floorIdx + rng.int(0, 2);
  for (let c = 0; c < channels && corridors.length; c++) {
    const queue = [corridors[rng.int(0, corridors.length - 1)]];
    const seen = new Set([queue[0][1] * W + queue[0][0]]);
    let run = 8 + floorIdx * 2 + rng.int(0, 12);
    while (queue.length && run > 0) {
      const [x, y] = queue.shift();
      if (dry(x, y) || inAnyRoom(x, y)) continue;
      grid[y][x] = T.WATER;
      run--;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 1 || ny < 1 || nx >= W - 1 || ny >= H - 1) continue;
        const k = ny * W + nx;
        if (seen.has(k)) continue;
        seen.add(k);
        queue.push([nx, ny]);
      }
    }
  }

  /* STANDING POOLS, with a dry rim so a flooded room is still a room and the
   * doorways into it stay walkable. */
  for (const r of rooms) {
    if (r.w < 5 || r.h < 4) continue;
    if (!rng.chance(0.35 + floorIdx * 0.12)) continue;
    const px = r.x + 1 + rng.int(0, Math.max(0, r.w - 4));
    const py = r.y + 1 + rng.int(0, Math.max(0, r.h - 3));
    const pw = Math.max(1, Math.min(r.x + r.w - 1 - px, 2 + rng.int(0, 3)));
    const ph = Math.max(1, Math.min(r.y + r.h - 1 - py, 1 + rng.int(0, 2)));
    for (let y = py; y < py + ph; y++) {
      for (let x = px; x < px + pw; x++) if (!dry(x, y)) grid[y][x] = T.WATER;
    }
  }
}

/* Somewhere wet to put something worth wading for. */
function findWetSpot(grid, rng, up, clearDist, avoid) {
  const wet = [];
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      if (grid[y][x] !== T.WATER) continue;
      if (Math.abs(x - up.x) + Math.abs(y - up.y) < clearDist) continue;
      if (isTaken(avoid, x, y)) continue;
      wet.push({ x, y });
    }
  }
  return wet.length ? claim(avoid, wet[rng.int(0, wet.length - 1)]) : null;
}

/* ONE THING TO A TILE. findSpot never asked what was already standing where
 * it pointed, so monsters were placed on top of each other — measured, over a
 * thousand stacked pairs in 1,200 floors, where the engine only ever finds
 * the first body on a tile — and townsfolk on top of monsters. Bodies
 * (monsters, people, the altar) take a tile each; so do items, from each
 * other. `avoid` is the set of tiles a placement must not share, or a list of
 * them; the first set in it is the one the new placement claims. */
function isTaken(avoid, x, y) {
  if (!avoid) return false;
  const key = x + ',' + y;
  return (Array.isArray(avoid) ? avoid : [avoid]).some((set) => set.has(key));
}
function claim(avoid, pos) {
  if (avoid && pos) (Array.isArray(avoid) ? avoid[0] : avoid).add(pos.x + ',' + pos.y);
  return pos;
}

function cx(r) { return r.x + Math.floor(r.w / 2); }
function cy(r) { return r.y + Math.floor(r.h / 2); }

/* How many mouths each town's field can hold, and which ways down open at
 * the Far Reach: the drowned quarter, and whatever the Whetstone had no room
 * for. */
export const WHETSTONE_MOUTHS = 12;
export const REACH_MOUTHS = 10;
export function reachMouthsFor(dungeons) {
  const list = dungeons || [];
  return [
    ...list.filter((d) => d.id === 'drowned'),
    ...list.filter((d) => d.id !== 'drowned').slice(WHETSTONE_MOUTHS),
  ];
}

/* Bumped whenever the generator changes shape or its rng draws move. Floor
 * memories record "monster 4 is dead" by index, so they are only meaningful
 * against the generator that produced them. */
export const GEN_VERSION = 9;   /* enchanted names drawn from the floor's own stream */

const CACHE = 3;   /* a hidden cache is CACHE x CACHE */

/* Where a cache would sit if it hung off this side of this room, with exactly
 * one wall tile between the two. */
function cacheRect(r, side) {
  if (side === 'w') return { x: r.x - 1 - CACHE, y: cy(r) - 1, w: CACHE, h: CACHE };
  if (side === 'e') return { x: r.x + r.w + 1, y: cy(r) - 1, w: CACHE, h: CACHE };
  if (side === 'n') return { x: cx(r) - 1, y: r.y - 1 - CACHE, w: CACHE, h: CACHE };
  return { x: cx(r) - 1, y: r.y + r.h + 1, w: CACHE, h: CACHE };
}

function cacheDoor(r, side) {
  if (side === 'w') return { x: r.x - 1, y: cy(r) };
  if (side === 'e') return { x: r.x + r.w, y: cy(r) };
  if (side === 'n') return { x: cx(r), y: r.y - 1 };
  return { x: cx(r), y: r.y + r.h };
}

function rectsTouch(a, b) {
  return !(a.x + a.w <= b.x || a.x >= b.x + b.w || a.y + a.h <= b.y || a.y >= b.y + b.h);
}

/* True only if the rect, plus a one-tile margin, is untouched rock — so
 * carving it cannot break into a room, a corridor or the map edge. */
function isSolid(grid, rect) {
  for (let y = rect.y - 1; y <= rect.y + rect.h; y++) {
    for (let x = rect.x - 1; x <= rect.x + rect.w; x++) {
      if (x < 1 || y < 1 || x >= W - 1 || y >= H - 1) return false;
      if (grid[y][x] !== T.WALL) return false;
    }
  }
  return true;
}

/* A cache with no way in but one hidden door.
 *
 * Every other secret door sits on the corridor network, and that network is
 * connected by construction — so finding one only ever saved you a walk. This
 * is the one that pays: solid rock on every side but the door. */
function installHiddenCache(grid, rooms, rng, den) {
  for (const r of rng.shuffle(rooms)) {
    for (const side of rng.shuffle(['n', 's', 'e', 'w'])) {
      const rect = cacheRect(r, side);
      /* Never inside the boss den. Carved there, the den is stamped over it
       * and the boss stands in the middle of the loot. */
      if (den && rectsTouch(rect, { x: den.x - 1, y: den.y - 1, w: den.w + 2, h: den.h + 2 })) continue;
      if (!isSolid(grid, rect)) continue;
      for (let y = rect.y; y < rect.y + rect.h; y++) {
        for (let x = rect.x; x < rect.x + rect.w; x++) grid[y][x] = T.FLOOR;
      }
      const door = cacheDoor(r, side);
      grid[door.y][door.x] = T.SECRET;
      return { ...rect, door };
    }
  }
  return null;
}

const DEN_FRAME = { x: W - 16, y: H - 14, w: 13, h: 11 };

function installBossDen(grid, up) {
  const frame = DEN_FRAME;
  for (let y = frame.y - 1; y < frame.y + frame.h + 1; y++) {
    for (let x = frame.x - 1; x < frame.x + frame.w + 1; x++) {
      grid[y][x] = T.WALL;
    }
  }
  for (let y = frame.y; y < frame.y + frame.h; y++) {
    for (let x = frame.x; x < frame.x + frame.w; x++) {
      grid[y][x] = T.DEN;
    }
  }

  /* The door goes in the west WALL of the frame, not in the first interior
   * column — putting it at frame.x leaves the box sealed. */
  const doorY = frame.y + Math.floor(frame.h / 2);
  const doorX = frame.x - 1;
  grid[doorY][doorX] = T.SECRET;

  /* The den was stamped over whatever the corridor pass had carved here, so cut
   * a fresh approach — all the way back to the up-stairs, which is the one tile
   * guaranteed to be where the player starts. Vertical leg first, along the
   * column just west of the frame; the horizontal leg then only runs east of
   * the frame on rows the den does not occupy. The path can never re-enter it. */
  const laneX = doorX - 1;
  /* Clears standing water as well as rock: this lane is the only way in, so it
   * must be walkable whatever the theme scattered across it. */
  const carve = (x, y) => { if (grid[y][x] === T.WALL || grid[y][x] === T.WATER) grid[y][x] = T.FLOOR; };
  carve(laneX, doorY);
  for (let y = doorY; y !== up.y; ) { y += Math.sign(up.y - y); carve(laneX, y); }
  for (let x = laneX; x !== up.x; ) { x += Math.sign(up.x - x); carve(x, up.y); }
  return frame;
}

/* The monster pool is sorted shallowest-first and opens up as you descend.
 * Drawing from it UNIFORMLY is what built the wall on Temple floor 3: the pool
 * gains tier-6 mummies with nothing at tier 5, and a level-2 character met
 * three of them at the same odds as a rat. Weighting toward the shallow end
 * keeps the deep things as an occasional shock rather than the average case. */
/* Weighted towards the gentle end of the POOL — which is now the gentle end of
 * a narrow band around this floor's depth, not the gentle end of the whole
 * bestiary. That distinction is the whole fix: the weighting was always right,
 * and it was drawing from a pool that still had Sewer Rats in it on the last
 * floor of the second dungeon. Reversing it instead makes every floor in the
 * game harder and breaks the ramp — measured, and put back. */
function pickWeighted(rng, pool) {
  if (!pool.length) return undefined;
  const n = pool.length;
  const weight = (i) => n - i;
  let total = 0;
  for (let i = 0; i < n; i++) total += weight(i);
  let roll = rng.next() * total;
  for (let i = 0; i < n; i++) {
    roll -= weight(i);
    if (roll < 0) return pool[i];
  }
  return pool[n - 1];
}

/* Everything walkable from a starting tile, treating closed and secret doors
 * as passable — the player can open one and find the other. */
function floodFrom(grid, start) {
  const seen = new Set([start.y * W + start.x]);
  const queue = [start];
  for (let i = 0; i < queue.length; i++) {
    const c = queue[i];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = c.x + dx, y = c.y + dy;
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const k = y * W + x;
      if (seen.has(k)) continue;
      const t = grid[y][x];
      if (t === T.WALL) continue;
      seen.add(k);
      queue.push({ x, y });
    }
  }
  return seen;
}

/* Carve an L from a to b without breaking into the den, trying both
 * orientations and taking whichever stays clear of it. */
function carveClearOfDen(grid, rng, ax, ay, bx, by, den) {
  const touchesDen = (x, y) => den && x >= den.x - 1 && x <= den.x + den.w && y >= den.y - 1 && y <= den.y + den.h;
  const paths = [
    () => { const out = []; let x = ax, y = ay;
      while (x !== bx) { x += Math.sign(bx - x); out.push([x, y]); }
      while (y !== by) { y += Math.sign(by - y); out.push([x, y]); }
      return out; },
    () => { const out = []; let x = ax, y = ay;
      while (y !== by) { y += Math.sign(by - y); out.push([x, y]); }
      while (x !== bx) { x += Math.sign(bx - x); out.push([x, y]); }
      return out; },
  ];
  const clear = paths.map((f) => f()).find((path) => !path.some(([x, y]) => touchesDen(x, y)));
  const chosen = clear || paths[rng.chance(0.5) ? 0 : 1]();
  for (const [x, y] of chosen) if (grid[y][x] === T.WALL) grid[y][x] = T.FLOOR;
}

function repairConnectivity(grid, rooms, up, rng, den) {
  for (let pass = 0; pass < rooms.length + 2; pass++) {
    const reach = floodFrom(grid, up);
    const orphan = rooms.find((r) => {
      const x = cx(r), y = cy(r);
      return grid[y][x] !== T.WALL && !reach.has(y * W + x);
    });
    if (!orphan) return;
    carveClearOfDen(grid, rng, cx(orphan), cy(orphan), up.x, up.y, den);
  }
}

function insideDen(den, x, y) {
  if (!den) return false;
  return x >= den.x - 1 && x <= den.x + den.w && y >= den.y - 1 && y <= den.y + den.h;
}

function findSpot(grid, rooms, up, rng, clearDist, den, avoid) {
  for (let tries = 0; tries < 40; tries++) {
    const r = rng.pick(rooms);
    const x = r.x + rng.int(0, r.w - 1);
    const y = r.y + rng.int(0, r.h - 1);
    if (grid[y][x] !== T.FLOOR) continue;
    if (insideDen(den, x, y)) continue;
    if (Math.abs(x - up.x) + Math.abs(y - up.y) < clearDist) continue;
    if (isTaken(avoid, x, y)) continue;
    return claim(avoid, { x, y });
  }
  return null;
}

export function generateFloor(opts) {
  /* A ROAD IS A FLOOR you walk rather than a jump you make: a strip of coast
   * road between two towns, built by its own generator, the whole floor
   * machinery around it left exactly as it is for a dungeon. */
  if (opts.dungeon && opts.dungeon.road) return generateRoadFloor(opts);
  const { dungeon, floorIdx, state } = opts;
  const seed = opts.seed || hashSeed(`${dungeon.id}:${floorIdx}`);
  const rng = new RNG(seed);
  const theme = getTheme(dungeon.theme);

  const grid = Array.from({ length: H }, () => Array(W).fill(T.WALL));

  const isLast = !dungeon.endless && floorIdx >= dungeon.floors - 1;
  /* An endless stair keeps a boss every fifth landing and a way down on every
   * floor — the last floor never comes, so `isLast` stays false and the down
   * stair below is always laid. */
  const bossFloor = dungeon.endless ? ((floorIdx + 1) % (dungeon.bossEvery || 5) === 0) : isLast;
  const denFrame = bossFloor ? DEN_FRAME : null;

  const rooms = [];
  const maxRooms = 9 + rng.int(0, 4);
  for (let i = 0; i < maxRooms * 5; i++) {
    if (rooms.length >= maxRooms) break;
    const w = rng.int(3, dungeon.theme === 'halls' ? 11 : 8);
    const h = rng.int(3, dungeon.theme === 'halls' ? 8 : 6);
    const x = rng.int(1, W - w - 2);
    const y = rng.int(1, H - h - 2);
    const r = { x, y, w, h };
    if (rooms.some((o) => overlaps(r, o))) continue;
    /* Not under the boss den. A room there is stamped over, and the corridors
     * that reached it are cut, which orphans whatever they also served. */
    if (denFrame && rectsTouch(r, { x: denFrame.x - 2, y: denFrame.y - 2, w: denFrame.w + 4, h: denFrame.h + 4 })) continue;
    rooms.push(r);
  }
  rooms.forEach((r) => carveRoom(grid, r));

  if (rooms.length < 2) {
    rooms.length = 0;
    rooms.push({ x: 4, y: 4, w: 10, h: 8 }, { x: W - 18, y: H - 16, w: 10, h: 8 });
    rooms.forEach((r) => carveRoom(grid, r));
  }

  for (let i = 1; i < rooms.length; i++) {
    carveCorridor(grid, rng, cx(rooms[i - 1]), cy(rooms[i - 1]), cx(rooms[i]), cy(rooms[i]));
  }
  installDoors(grid, rng, rooms);

  /* Choose the stairs before stamping the den: the player must never start
   * inside it, and the den's approach corridor is cut back to this tile. */
  const upRoom = rooms.find((r) => !insideDen(denFrame, cx(r), cy(r))) || rooms[0];
  const up = { x: cx(upRoom), y: cy(upRoom) };
  const den = bossFloor ? installBossDen(grid, up) : null;
  grid[up.y][up.x] = T.UP;
  let down = null;
  if (!isLast) {
    const downRoom = rooms[rooms.length - 1];
    down = { x: cx(downRoom), y: cy(downRoom) };
    grid[down.y][down.x] = T.DOWN;
  }

  /* The den is stamped over whatever was here, which can cut a corridor and
   * strand the rooms it served. Reconnect anything the flood cannot reach. */
  repairConnectivity(grid, rooms, up, rng, den);

  const cache = installHiddenCache(grid, rooms, rng, den);
  populateWater(grid, rng, dungeon.theme, rooms, floorIdx, den, cache);

  /* LAST, because everything above still cuts stone: the den is stamped
   * over whatever was there, repairConnectivity digs fresh corridors to
   * whatever it stranded, and the water floods what it likes. Any of them
   * can open ground beside a door that was honest when it was hung. The
   * doors are judged once, at the end, against the finished floor. */
  pruneBypassableDoors(grid);

  const threat = dungeon.threat || 0;
  const monsterPool = opts.monsterPool && opts.monsterPool.length ? opts.monsterPool : null;

  /* Who stands where, and what lies where — see isTaken. */
  const bodies = new Set();
  const goods = new Set();
  const monsters = [];
  const monsterCount = 7 + floorIdx * 4 + rng.int(0, 3);
  for (let i = 0; i < monsterCount; i++) {
    const t = monsterPool ? pickWeighted(rng, monsterPool) : opts.pickMonster && opts.pickMonster(floorIdx, rng);
    if (!t) continue;
    /* A thing that lives in water lives IN the water. The Upper Reaches had
     * Giant Leeches standing about on dry stone in a drowned warren. */
    const swims = t.props && t.props.indexOf('aquatic') >= 0;
    const wet = swims ? findWetSpot(grid, rng, up, 6, bodies) : null;
    const pos = wet || findSpot(grid, rooms, up, rng, 6, den, bodies);
    if (!pos) continue;
    const m = scaledMonster(t, pos, threat, floorIdx, false);
    /* Lying in wait under the surface, until something wades past. */
    if (wet) m.submerged = true;
    monsters.push(m);
  }

  const boss = opts.boss;
  if (boss && den) {
    const pay = {
      x: den.x + Math.floor(den.w / 2) + 2,
      y: den.y + Math.floor(den.h / 2),
    };
    if (grid[pay.y][pay.x] === T.DEN) {
      monsters.push(scaledMonster(boss, pay, threat, floorIdx, true));
      bodies.add(pay.x + ',' + pay.y);
    }
  }

  const items = [];
  const itemCount = 4 + rng.int(0, 3);
  for (let i = 0; i < itemCount; i++) {
    const it = opts.pickItem ? opts.pickItem(floorIdx, rng) : null;
    if (!it) continue;
    /* Some of what is on the floor is IN the water, which is the other half of
     * making water matter: wading is slow and loud, so a thing lying in the
     * drain is a wager rather than a detour. The same items, not extra ones —
     * this is a decision, not a bonus. Nothing is placed anywhere the player
     * cannot see it from dry land, since it has to be a choice you can make. */
    const wet = rng.chance(0.3) ? findWetSpot(grid, rng, up, 3, goods) : null;
    const pos = wet || findSpot(grid, rooms, up, rng, 3, den, goods);
    if (!pos) continue;
    items.push({ i: it, x: pos.x, y: pos.y, auto: it.kind === 'special' });
  }

  if (boss && den) {
    const tpos = { x: den.x + Math.floor(den.w / 2) - 2, y: den.y + Math.floor(den.h / 2) };
    if (grid[tpos.y][tpos.x] === T.DEN) {
      items.push({ i: opts.makeTreasure ? opts.makeTreasure(floorIdx, rng) : null, x: tpos.x, y: tpos.y, auto: true });
    }
  }

  /* What the cache is for. Two draws from two floors deeper than you are, plus
   * something that was worth hiding. */
  if (cache && opts.pickItem) {
    const spots = [];
    for (let y = cache.y; y < cache.y + cache.h; y++) {
      for (let x = cache.x; x < cache.x + cache.w; x++) spots.push({ x, y });
    }
    for (const pos of rng.shuffle(spots).slice(0, 2)) {
      const it = opts.pickItem(floorIdx + 2, rng);
      if (it) items.push({ i: it, x: pos.x, y: pos.y, auto: it.kind === 'special' });
    }
    const centre = { x: cache.x + 1, y: cache.y + 1 };
    const hoard = opts.makeTreasure ? opts.makeTreasure(floorIdx + 2, rng) : null;
    if (hoard) items.push({ i: hoard, x: centre.x, y: centre.y, auto: true });
  }

  /* At least one thing to drink, every floor. */
  if (opts.pickConsumable) {
    const pos = findSpot(grid, rooms, up, rng, 4, den, goods);
    if (pos) {
      const it = opts.pickConsumable(floorIdx, rng);
      if (it) items.push({ i: it, x: pos.x, y: pos.y, auto: false });
    }
  }

  const npcs = [];
  for (const tpl of (opts.npcs || [])) {
    /* A person stands on clear ground: not on a monster, not on the loot. */
    const pos = findSpot(grid, rooms, up, rng, 2, den, [bodies, goods]);
    if (pos) npcs.push({ tpl, x: pos.x, y: pos.y });
  }

  /* One altar per floor, in a room away from the stairs. The tile type existed
   * with a renderer and a travel rule and was never once placed.
   *
   * Drawn LAST on purpose: every rng draw shifts the stream, and taking one
   * earlier would move every monster and item after it — which silently
   * invalidates the floor memories in existing saves, since those record
   * "monster 4 is dead" by index. */
  const altar = findSpot(grid, rooms, up, rng, 8, den, [bodies, goods]);
  if (altar) grid[altar.y][altar.x] = T.ALTAR;

  /* Stable ids, assigned in generation order. Because a floor regenerates
   * identically from its seed, the save can record "monster 4 is dead" and
   * "item 2 was taken" and have that still mean the same thing next visit. */
  monsters.forEach((m, i) => { m.idx = i; });
  items.forEach((it, i) => { it.idx = i; });

  return { w: W, h: H, tiles: grid, rooms, monsters, items, npcs, up, down, altar, cache, theme, seed, isLast, den, boss };
}

function scaledMonster(t, pos, threat, floorIdx, boss) {
  /* Depth decides how tough a monster is, not the player's level — scaling on
   * dLevel meant every level-up inflated every monster you had yet to meet. */
  const mul = 1 + floorIdx * 0.22 + Math.max(0, threat) * 0.06;
  /* A boss used to be given FOUR TIMES the hit points on its card, on top of
   * depth scaling and on top of a card that was already the biggest in the
   * bestiary. The Demon of Lapsai arrived with 1129 hit points — twenty-two
   * times anything else standing on that floor — against a level 7 character
   * dealing about two damage a turn. Measured over 720 duels across every
   * class, at every level up to 15, in the best kit in the game: no one ever
   * won, once. The bosses are big because their cards are big. */
  const hp = Math.max(1, Math.round((t.hpMax || 8) * mul));
  const dmgBonus = ((t.damage && t.damage.bonus) || 0) + Math.floor(floorIdx / 2);
  return {
    t,
    x: pos.x, y: pos.y,
    hp, maxhp: hp,
    boss,
    aggro: false,
    toHit: (t.toHit || 0) + Math.floor(floorIdx / 2),
    dmg: {
      dice: (t.damage && t.damage.dice) || 1,
      sides: (t.damage && t.damage.sides) || 4,
      bonus: dmgBonus,
    },
    xp: Math.round((t.xp || 10) * (1 + floorIdx * 0.15)),
    goldMin: t.goldMin || 0,
    goldMax: (t.goldMax || 0) + floorIdx * 2,
  };
}

/* THE WHETSTONE, laid out by hand. The town is not generated — it is a
 * place, and places do not reroll. A hamlet under daylight: seven stone
 * buildings around a green with a pond and a market cross, keepers at
 * their counters, residents at their doors with something to say, dirt
 * paths worn between them, and a row of dungeon mouths in the east
 * field — one per way down the world currently offers. The caller hands
 * in that list; everything else is fixed.
 *
 * Returns a floor in the same shape generateFloor returns, plus `mouths`
 * ([{x, y, dungeonId, name}]), `entry`, and `props` — standing furniture
 * plus `flat` ground pieces (the paths) the renderer lays under feet. */
export function generateTownFloor(dungeons) {
  const tiles = Array.from({ length: H }, () => Array(W).fill(T.WALL));
  /* The clearing, with an uneven treeline: a hash decides where the woods
   * lean in a tile or two, so the edge reads grown rather than drawn. */
  for (let y = 6; y <= 40; y++) {
    for (let x = 6; x <= 58; x++) {
      const h = ((x * 73856093) ^ (y * 19349663)) >>> 0;
      const edge = (x <= 7 || x >= 57 || y <= 7 || y >= 39) && (h % 3 === 0);
      if (!edge) tiles[y][x] = T.FLOOR;
    }
  }

  /* THE NORTH GATE, and the reason it is on the north wall.
   *
   * The building kit is drawn facing the camera — a house's door sits in
   * its southmost row, looking down the lane — so the only town wall that
   * can wear a gate the right way round is the one whose south face is
   * toward the green. That is the northern treeline. Set the same doorway
   * in the eastern wall and it would be a door painted on the outside of
   * the town, which is a wall with a picture of a gate on it.
   *
   * The leaves are the kit's own pair, 14 and 15, which meet at a ridge
   * the way a cottage's two columns do; the flanking turrets are piece 10,
   * the one square tower in the set with a roof on all four sides.
   *
   * Shut, and shut on purpose: nothing is written beyond the wall yet.
   * It stands so the treeline is a boundary somebody BUILT to rather than
   * scenery that happens to stop, and so the road has somewhere to arrive
   * when there is a road. */
  const GATE_X = 30, GATE_Y = 5;
  const gateDoors = new Set(), gateTowers = new Set();
  for (let x = GATE_X - 1; x <= GATE_X + 2; x++) {
    tiles[GATE_Y][x] = T.WALL;
    (x === GATE_X || x === GATE_X + 1 ? gateDoors : gateTowers).add(GATE_Y * W + x);
    /* Clear the ragged scrub in front of it. A gatehouse peering through
     * two tiles of leaning treeline reads as a shed someone mislaid. */
    for (let y = GATE_Y + 1; y <= GATE_Y + 2; y++) tiles[y][x] = T.FLOOR;
  }

  /* A building is a ring of wall with a doorway. `doorSide` is 's' or 'n';
   * the keeper's spot is just outside the door. */
  /* THE BUILDING KIT, derived on a test rig from Clint Bellanger's
   * medieval tiles: a building is TWO columns wide and as deep as it
   * likes. The west column wears the even-numbered pieces, the east
   * column their odd mirrors, and the two rooflines meet at the ridge --
   * one whole timber-framed house. The door sits in the east column's
   * southmost row, facing the lane; the keeper stands on the grass
   * beside it. Interiors do not exist: a cottage is a cottage, not a
   * ring around a room nobody enters. */
  const houseWalls = new Set();
  const houseDoors = new Set();
  const house = (hx, hy, depth) => {
    for (let y = hy; y < hy + depth; y++) {
      for (let x = hx; x < hx + 2; x++) {
        tiles[y][x] = T.WALL;
        houseWalls.add(y * W + x);
      }
    }
    const dy = hy + depth - 1;
    houseDoors.add(dy * W + (hx + 1));
    return { x: hx + 2, y: dy };
  };

  const npcs = [];
  const post = (spot, tpl) => npcs.push({ tpl, x: spot.x, y: spot.y });

  /* The keepers: counters with faces. */
  post(house(12, 10, 4), { id: 'provisioner', name: 'The Provisioner', sex: 'female', color: 'gold', service: 'shop',
    desc: 'Buys what you haul up, sells what the dark is stingy with.' });
  post(house(27, 10, 4), { id: 'lector', name: 'The Lector', sex: 'male', color: 'cyan', service: 'sage',
    desc: 'Reads runes for coin. For the curse itself, the temple\u2019s bell.' });
  post(house(40, 8, 6), { id: 'innkeep', name: 'The Drowned Lantern', sex: 'male', color: 'amber', service: 'inn',
    desc: 'A tavern with three rooms and one price. The lantern over the door was pulled from the flooded floor.' });
  post(house(12, 27, 5), { id: 'muster', name: 'The Muster', sex: 'female', color: 'brightgreen', service: 'muster',
    desc: 'Sword-arms fresh off the road, seasoned for a price.' });
  /* The temple: tall, quiet, and busiest of all in a town that lives off
   * a cursed ruin. The vicar unbinds for gold; the Lector only reads. */
  post(house(30, 24, 6), { id: 'vicar', name: 'The Little Temple', sex: 'female', color: 'white', service: 'temple',
    desc: 'A bell, a basin, and a vicar who loosens what the dark ties. Curses lifted, for gold.' });

  /* The residents: doors worth knocking on, words that answer offline —
   * topics keyword-match, fallbacks catch the rest. */
  post(house(25, 30, 3), {
    id: 'maren', name: 'Maren', sex: 'female', title: 'the ferrier\u2019s widow', color: 'white',
    intro: 'You have the look of the stairs about you. My Aldous had it too, before the temple kept him.',
    topics: [
      { keys: ['temple', 'stairs'], replies: ['The temple took my husband and gave back his boots. Mind the water on the lower floors \u2014 he never did.'] },
      { keys: ['husband', 'aldous'], replies: ['Aldous. He shod horses and then he shod himself for the dark, and only one trade paid.'] },
      { keys: ['lector'], replies: ['The Lector reads true, but count your change. Grief has not made me generous.'] },
      { keys: ['water', 'drain'], replies: ['The drains under the temple are not empty. That is all I will say with the light going.'] },
    ],
    fallbacks: [
      'The green is quiet. Keep it so.',
      'Buy your draughts before you go down, not after you need them.',
    ],
  });
  /* Old Casp moved house twice: his first plot hid the temple's vicar
   * behind his roofline, and the second put HIM behind the southern
   * treeline's crags. He keeps a cottage on the north-east green now,
   * on the lane to the mouths, where nothing stands in front of anyone. */
  post(house(44, 17, 3), {
    id: 'casp', name: 'Old Casp', sex: 'male', title: 'a digger of long standing', color: 'amber',
    intro: 'I dug half the cellars in this town and one grave I regret. Ask, or move along.',
    topics: [
      { keys: ['grave'], replies: ['Not mine to open again. But the gravedigger\u2019s girl grew up strong \u2014 turned earth is good soil.'] },
      { keys: ['dig', 'cellar', 'stone'], replies: ['Every cellar in the Whetstone hits stone at six feet. The same stone the temple is cut from. Think on that.'] },
      { keys: ['bone'], replies: ['You will see bones down there laid neat as cutlery. Nothing lays bones neat but hands.'] },
      { keys: ['gold'], replies: ['Gold from below spends the same as gold from above. It just remembers where it has been.'] },
    ],
    fallbacks: [
      'These hands have opinions, and they are all about shovels.',
      'The mouths in the east field were dug from BELOW. Chew on that one.',
    ],
  });
  post(house(46, 25, 3), {
    id: 'tilda', name: 'Tilda', sex: 'female', title: 'keeper of the smallest cottage', color: 'brightgreen',
    intro: 'The lamps burn all night here since the company came. I find I sleep better for it.',
    topics: [
      { keys: ['lantern', 'inn', 'tavern'], replies: ['The Drowned Lantern? Good beds, honest ale, and the innkeep waters nothing but the horses.'] },
      { keys: ['muster'], replies: ['The Muster\u2019s people are braver than their prices suggest. Tip them.'] },
      { keys: ['whetstone', 'town', 'name'], replies: ['They named the town for the temple steps \u2014 the stone that keeps the knives of the world sharp.'] },
      { keys: ['company', 'east'], replies: ['Yours is the fourth company I have seen walk east. Walk back west. The others did not.'] },
    ],
    fallbacks: [
      'Mind the pond. The geese are worse than the kobolds.',
      'If you find a blue door down there, Old Casp owes me a story about it.',
    ],
  });

  /* The pond, and the green\u2019s old market cross. */
  for (let y = 19; y <= 22; y++) {
    for (let x = 16; x <= 20; x++) {
      if (Math.abs(y - 20.5) + Math.abs(x - 18) * 0.7 <= 2.4) tiles[y][x] = T.WATER;
    }
  }

  /* The mouths: one stair down per way the world offers, in a row along
   * the east field. */
  /* THE EAST FIELD HOLDS MORE THAN FIVE NOW.
   *
   * One column spaced five apart ran out of field at the sixth mouth and
   * dropped it silently — three founding sanctums plus two written ones and
   * the next one you commissioned was reachable by id and by nothing else.
   * Two columns of six, spaced four: twelve ways down. A third column would
   * stand in the houses, so anything past twelve opens at the Far Reach
   * instead (reachMouthsFor), and the region chart reaches all of them. */
  const mouths = [];
  (dungeons || []).filter((d) => d.id !== 'drowned').forEach((d, i) => {
    if (i >= WHETSTONE_MOUTHS) return;
    const col = Math.floor(i / 6);
    const x = 52 - col * 4, y = 10 + (i % 6) * 4;
    tiles[y][x] = T.DOWN;
    /* The name carries the strength the place was cut for, so the choice is
     * made at the mouth rather than one floor down. */
    mouths.push({
      x, y, dungeonId: d.id,
      name: dungeonLevelBand(d) ? `${d.name} (Lv ${dungeonLevelBand(d)})` : d.name,
      minLevel: d.minLevel || 0,
    });
  });

  /* Furniture (standing) and paths (flat, laid under feet). */
  const props = [
    { x: 9, y: 15, piece: 'barrelsStacked_S' },
    { x: 17, y: 15, piece: 'barrel_S' },
    { x: 36, y: 15, piece: 'tableRoundChairs_S' },
    { x: 44, y: 16, piece: 'tableShort_S' },
    { x: 47, y: 15, piece: 'barrels_S' },
    { x: 9, y: 26, piece: 'woodenCrates_S' },
    { x: 19, y: 26, piece: 'woodenCrate_S' },
    { x: 30, y: 20, piece: 'stoneColumn_S' },
    { x: 24, y: 35, piece: 'woodenPile_S' },
    { x: 40, y: 34, piece: 'chestClosed_S' },
    { x: 51, y: 28, piece: 'stoneColumnWood_S' },
  ];
  if (mouths.length) {
    props.push({ x: mouths[0].x - 1, y: mouths[0].y - 1, piece: 'stoneColumn_S' });
    props.push({ x: mouths[0].x + 1, y: mouths[0].y + 1, piece: 'stoneColumn_S' });
  }
  /* Village dressing from the grassland atlas itself (`atlas` pieces are
   * drawn from the town's own tileset): a fence line by the pond, the
   * smithy's anvil at the Provisioner's gable, a campfire in the muster
   * yard, and a little churchyard of leaning stones behind the Lector's.
   * All of it was looked at first. */
  const fenceX = 104, fenceY = 107, fenceEnd = 108, campfire = 102, anvil = 103,
    gravestone = 140, stump = 136, basket = 99, fern = 112;
  for (let x = 14; x <= 20; x += 2) props.push({ x, y: 24, atlas: fenceX });
  props.push({ x: 22, y: 24, atlas: fenceEnd });
  props.push({ x: 8, y: 16, atlas: anvil });
  props.push({ x: 16, y: 33, atlas: campfire });
  props.push({ x: 33, y: 8, atlas: gravestone });
  props.push({ x: 35, y: 7, atlas: gravestone });
  props.push({ x: 36, y: 9, atlas: gravestone });
  props.push({ x: 22, y: 8, atlas: stump });
  props.push({ x: 50, y: 34, atlas: stump });
  props.push({ x: 12, y: 21, atlas: basket });
  /* Two leaning stones by the temple door: the vicar's oldest parish. */
  props.push({ x: 28, y: 27, atlas: gravestone });
  props.push({ x: 33, y: 25, atlas: gravestone });
  props.push({ x: 42, y: 22, atlas: fern });
  props.push({ x: 28, y: 36, atlas: fern });

  /* The worn path: from the shop fronts east through the green to the
   * mouths, flat dirt pieces the renderer lays on the grass. */
  const PATH = [];
  for (let x = 12; x <= 50; x++) {
    const y = x < 30 ? 18 + Math.round((x - 12) * 0.1) : 20 - Math.round((x - 30) * 0.15);
    PATH.push([x, y + 2]);
  }
  /* And the spur down from the gate to meet it, so the front door opens
   * onto a road rather than onto grass. */
  for (let y = GATE_Y + 1; y < 22; y++) PATH.push([GATE_X, y]);
  PATH.forEach(([x, y], i) => {
    if (tiles[y] && tiles[y][x] === T.FLOOR) {
      props.push({ x, y, piece: i % 4 === 0 ? 'dirtTiles_S' : 'dirt_S', flat: true });
    }
  });

  return {
    w: W, h: H, tiles, rooms: [], monsters: [], items: [], npcs,
    up: null, down: mouths.length ? { x: mouths[0].x, y: mouths[0].y } : null,
    isLast: false, den: null, mouths, props, houseWalls, houseDoors, gateDoors, gateTowers,
    gate: { x: GATE_X, y: GATE_Y },
    entry: { x: 36, y: 22 },
  };
}

/* THE FAR REACH: the second town, down the coast, where the sea gave the lower
 * town back. Smaller than the Whetstone — a chandler, a tide-reader, a salt-
 * house inn, and a couple of people with the sea in their speech — and a mouth
 * down into the drowned quarter. Its keepers carry the SAME service ids as the
 * Whetstone's, so the same counters open without a second line of code. */
export function generateReachFloor(dungeons) {
  const tiles = Array.from({ length: H }, () => Array(W).fill(T.WALL));
  for (let y = 8; y <= 36; y++) {
    for (let x = 8; x <= 50; x++) {
      const h = ((x * 73856093) ^ (y * 19349663)) >>> 0;
      const edge = (x <= 9 || x >= 49 || y <= 9 || y >= 35) && (h % 3 === 0);
      if (!edge) tiles[y][x] = T.FLOOR;
    }
  }
  /* The sea takes the south and the west: the drowned quarter comes up to the
   * quay, and everything below it is water you can see across, not into. */
  for (let y = 37; y <= 41; y++) for (let x = 6; x <= 52; x++) tiles[y][x] = T.WATER;
  for (let y = 8; y <= 41; y++) for (let x = 4; x <= 7; x++) tiles[y][x] = T.WATER;

  const houseWalls = new Set();
  const houseDoors = new Set();
  const house = (hx, hy, depth) => {
    for (let y = hy; y < hy + depth; y++) {
      for (let x = hx; x < hx + 2; x++) { tiles[y][x] = T.WALL; houseWalls.add(y * W + x); }
    }
    const dy = hy + depth - 1;
    houseDoors.add(dy * W + (hx + 1));
    return { x: hx + 2, y: dy };
  };
  const npcs = [];
  const post = (spot, tpl) => npcs.push({ tpl, x: spot.x, y: spot.y });

  post(house(14, 12, 4), {
    id: 'reach-chandler', name: 'The Chandler', sex: 'female', color: 'gold', service: 'shop',
    desc: 'Oil, rope, and draughts; buys whatever the sea gives back.',
  });
  post(house(28, 10, 4), {
    id: 'reach-reader', name: 'The Tide-Reader', sex: 'male', color: 'cyan', service: 'sage',
    desc: 'Reads what the water left in your pack, for coin.',
  });
  post(house(38, 14, 5), {
    id: 'reach-innkeep', name: 'The Salt House', sex: 'female', color: 'amber', service: 'inn',
    desc: 'Beds, salt fish, and a fire that never quite dries the walls.',
  });

  post(house(16, 26, 3), {
    id: 'reach-netmender', name: 'Essa', sex: 'female', title: 'a netmender', color: 'white',
    intro: 'You are up from the Whetstone, then. We can smell the hill on you. Sit, and mind the wet.',
    topics: [
      { keys: ['sea', 'tide', 'water'], replies: ['The sea gives back what it takes, only it keeps it a while first. What comes up after is never in the mood to be thanked.'] },
      { keys: ['drowned', 'quarter', 'lower town'], replies: ['The lower town is still down there. We do not go in. The lamps are lit and somebody is at home, and that is the whole of what I will say.'] },
      { keys: ['reach', 'coast'], replies: ['They call it the Far Reach because it is the far one of what is left. There were other towns once.'] },
    ],
    fallbacks: [
      'Mind the quay. The green water is deeper than it looks.',
      'Everything here smells of fish, and salt, and loss. Not always in that order.',
    ],
  });
  post(house(30, 28, 3), {
    id: 'reach-salvager', name: 'Orrin', sex: 'male', title: 'a salvager', color: 'brightgreen',
    intro: 'Anything comes up, I buy it or I dive for it. Talk quick — the tide is turning.',
    topics: [
      { keys: ['salvage', 'buy', 'gold'], replies: ['I pay for what the water left. I do not ask what else it left on you.'] },
      { keys: ['family', 'families', 'whetstone'], replies: ['The four families send a man down the coast every season. He does not like it here. Good.'] },
    ],
    fallbacks: [
      'The tide is turning. Come back at the ebb.',
      'I have dived that quarter. That is all I will say about it.',
    ],
  });

  /* The mouths: the drowned quarter first, and then every way down the
   * Whetstone's field had no room for, in two columns along the eastern
   * green. The comment said "any other way down" and the filter took the
   * drowned quarter alone, so a thirteenth written sanctum had no mouth in
   * either town. */
  const mouths = [];
  reachMouthsFor(dungeons).forEach((d, i) => {
    if (i >= REACH_MOUTHS) return;
    const x = 45 - Math.floor(i / 5) * 3, y = 12 + (i % 5) * 5;
    tiles[y][x] = T.DOWN;
    mouths.push({
      x, y, dungeonId: d.id,
      name: dungeonLevelBand(d) ? `${d.name} (Lv ${dungeonLevelBand(d)})` : d.name,
      minLevel: d.minLevel || 0,
    });
  });

  /* The quay: a path from the keepers' lane down to the water, and the odds
   * and ends a harbour accumulates. */
  const props = [
    { x: 18, y: 30, piece: 'barrelsStacked_S' },
    { x: 19, y: 31, piece: 'woodenCrate_S' },
    { x: 40, y: 30, piece: 'woodenPile_S' },
    { x: 13, y: 22, piece: 'barrels_S' },
    { x: 26, y: 15, piece: 'woodenCrate_S' },
  ];
  for (let x = 14; x <= 46; x++) {
    if (tiles[22] && tiles[22][x] === T.FLOOR) props.push({ x, y: 22, piece: x % 4 === 0 ? 'dirtTiles_S' : 'dirt_S', flat: true });
  }

  return {
    w: W, h: H, tiles, rooms: [], monsters: [], items: [], npcs,
    up: null, down: mouths.length ? { x: mouths[0].x, y: mouths[0].y } : null,
    isLast: false, den: null, mouths, props,
    houseWalls, houseDoors, gateDoors: new Set(), gateTowers: new Set(),
    entry: { x: 30, y: 20 },
  };
}

/* THE ROAD AS A FLOOR. A strip of coast road between two towns, walked rather
 * than teleported: a winding path from the near gate to the far one, the road's
 * own wanderers, a ford, and a roadside altar. The two ends ARE the two gates —
 * step on the near one and you are back where you set out, on the far one and
 * you have arrived. Its ends are T.UP and T.DOWN only so the stairs render. */
export function generateRoadFloor(opts) {
  const road = (opts.dungeon && opts.dungeon.road) || {};
  const seed = opts.seed || hashSeed('road:' + road.from + ':' + road.to);
  const rng = new RNG(seed);
  const tiles = Array.from({ length: H }, () => Array(W).fill(T.WALL));
  for (let y = 9; y <= 34; y++) {
    for (let x = 2; x <= W - 3; x++) {
      const h = ((x * 73856093) ^ (y * 19349663)) >>> 0;
      const edge = (y <= 11 || y >= 32) && (h % 3 === 0);
      if (!edge) tiles[y][x] = T.FLOOR;
    }
  }
  /* The road itself: a winding line west to east. */
  let wy = Math.floor(H / 2);
  const path = [];
  for (let x = 3; x <= W - 4; x++) {
    if (rng.chance(0.35)) wy += rng.int(0, 1) ? 1 : -1;
    wy = Math.max(13, Math.min(30, wy));
    tiles[wy][x] = T.FLOOR;
    path.push({ x, y: wy });
  }
  const roadBack = path[0];
  const roadExit = path[path.length - 1];
  tiles[roadBack.y][roadBack.x] = T.UP;
  tiles[roadExit.y][roadExit.x] = T.DOWN;
  /* A ford: a band of water the road wades through. */
  const fordX = 22 + rng.int(0, 8);
  for (let yy = 10; yy <= 33; yy++) tiles[yy][fordX] = T.WATER;
  for (const pt of path) if (pt.x === fordX) tiles[pt.y][fordX] = T.WATER;
  /* A roadside altar, once, in the dry verge. */
  const rooms = [{ x: 3, y: 12, w: W - 7, h: 20 }];
  const ax = 12 + rng.int(0, 10);
  const near = path.find((pt) => pt.x === ax) || path[0];
  const ay = Math.max(12, Math.min(31, near.y - 2));
  if (tiles[ay][ax] === T.FLOOR) tiles[ay][ax] = T.ALTAR;

  const threat = (opts.dungeon && opts.dungeon.threat) || 0;
  const pool = opts.monsterPool && opts.monsterPool.length ? opts.monsterPool : null;
  const monsters = [];
  const bodies = new Set();
  const goods = new Set();
  for (let i = 0, n = 4 + rng.int(0, 3); i < n; i++) {
    const t = pool ? pickWeighted(rng, pool) : null;
    if (!t) continue;
    const pos = findSpot(tiles, rooms, roadBack, rng, 5, null, bodies);
    if (!pos) continue;
    monsters.push(scaledMonster(t, pos, threat, 0, false));
  }
  const items = [];
  for (let i = 0, n = 2 + rng.int(0, 2); i < n; i++) {
    const it = opts.pickItem ? opts.pickItem(0, rng) : null;
    if (!it) continue;
    const pos = findSpot(tiles, rooms, roadBack, rng, 3, null, goods);
    if (!pos) continue;
    items.push({ i: it, x: pos.x, y: pos.y, auto: it.kind === 'special' });
  }
  const mid = path[Math.floor(path.length / 2)];
  const props = [
    { x: roadBack.x + 1, y: roadBack.y - 1, piece: 'barrels_S' },
    { x: mid.x, y: Math.max(12, mid.y - 2), piece: 'woodenCrate_S' },
  ];
  /* A camp: a fire ring off the road, where the company can bed down once. */
  const camp = findSpot(tiles, rooms, roadBack, rng, 6, null, [bodies, goods]) || { x: mid.x, y: mid.y };
  props.push({ x: camp.x, y: camp.y, atlas: 102 });   /* the grassland campfire */
  /* A ruined wayside shrine, its saint worn faceless: a coin, and a clear road. */
  const shrine = findSpot(tiles, rooms, roadBack, rng, 8, null, [bodies, goods]) || { x: mid.x, y: mid.y - 1 };
  props.push({ x: shrine.x, y: shrine.y, piece: 'stoneColumn_S' });
  /* A pedlar who works the road both ways, and a toll-man at the crossing. */
  const pedlarSpot = findSpot(tiles, rooms, roadBack, rng, 6, null, [bodies, goods]) || { x: mid.x, y: mid.y + 1 };
  const npcs = [{
    tpl: {
      id: 'road-pedlar', name: 'A Pedlar', sex: 'male', title: 'working the coast road', color: 'amber',
      intro: 'You are on the coast road, then. I walk it both ways and sell to whoever is headed the other. Ask, or buy nothing — I will not mind.',
      topics: [
        { keys: ['road', 'coast', 'walk'], replies: ['I walk it both ways, every season. The toll-men come and go; the road stays.'] },
        { keys: ['buy', 'sell', 'wares', 'goods'], replies: ['Nothing on me you cannot get in a town, and no town nearer than either end. Walk on.'] },
        { keys: ['camp', 'fire', 'rest'], replies: ['There is an old fire ring a way on. Somebody keeps it swept. I do not ask who.'] },
        { keys: ['drowned', 'quarter', 'sea'], replies: ['Whatever the sea gives back, the Far Reach sells. I buy none of it. It remembers being people.'] },
      ],
      fallbacks: [
        'The road is long. Keep your eyes on it, and your coin where you can feel it.',
        'I have nothing worth your time, and you have nothing worth mine. Walk on.',
      ],
    }, x: pedlarSpot.x, y: pedlarSpot.y,
  }];
  const tollAt = path.find((p) => p.x === fordX - 1) || path[Math.max(0, path.length - 2)] || mid;
  npcs.push({ tpl: {
    id: 'road-tollman', name: 'A Toll-Man', sex: 'male', title: 'of the high crossings', color: 'rust', service: 'toll',
    intro: 'You are at the crossing, so you are on the road, so you are on OUR road. The toll is mine to take and yours to pay. Or go round through the thorns and lose a boot. Talk.',
    topics: [
      { keys: ['toll', 'pay', 'price', 'cost'], replies: ['A few coins for a dry crossing. Cheaper than the thorns, cheaper than the water, cheaper than arguing with me.'] },
      { keys: ['road', 'crossing', 'ford', 'bridge'], replies: ['Every road out of the Reach crosses water somewhere, and every crossing is crewed. That is not greed. That is geography, with a rate on it.'] },
      { keys: ['chute', 'crews', 'wererat'], replies: ['The Chute crews run the low water; we take the high crossings. Same book, different page — and you reek of the other page.'] },
      { keys: ['who are you', 'your name', 'yourself'], replies: ['A toll-man. The road is long, the water is cold, and somebody has to stand here. It may as well be somebody who charges.'] },
      { keys: ['hello', 'hail', 'greet'], replies: ['Toll first. Then talk, if you have paid and still want to.'] },
      { keys: ['help', 'advice'], replies: ['Pay the toll. It is the only advice on this road worth the coin, and the coin is the point.'] },
      { keys: ['drowned', 'quarter', 'sea'], replies: ['The Far Reach is down the coast. We do not crew the sea. Nobody crews the sea.'] },
      { keys: ['this place', 'where am i', 'crossing'], replies: ['The high crossing, halfway. Water one side, thorns the other, a toll in the middle.'] },
    ],
    fallbacks: [
      'The toll-man taps his staff on the stone. “Toll.”',
      '“You can pay me, or you can swim,” he says. “The rate is better than the swim.”',
      'He looks past you down the road, at whoever is next. “Toll first. Everything else after.”',
    ],
  }, x: tollAt.x, y: tollAt.y });

  return {
    w: W, h: H, tiles, rooms: [], monsters, items, npcs,
    up: roadBack, down: roadExit, isLast: false, den: null, mouths: [], props,
    road, roadBack, roadExit, camp, shrine, entry: roadBack,
  };
}
