/* THE REGISTRY: what the Black Library has added to the game — items,
 * monsters, abilities and written dungeons — in the shape the engine installs.
 *
 * It arrives from four places: the local server's expansions file, this
 * browser's own storage, a character's save (every save carries a snapshot),
 * and a save file somebody else handed you. Only the first was ever checked,
 * and only once, on the server, when the model's reply came in. A registry in
 * an imported save went into the game and into storage exactly as written —
 * and then into every later save — so a crafted file could hand the UI an id
 * that breaks out of its attribute, or a "number" that is markup.
 *
 * So every entry is checked again here, against the same validators the server
 * uses (expansion.js), whichever door it came in by. Checking is idempotent:
 * anything the validators already passed comes back as it went in.
 */

import { validateItem, validateMonster, validateAbility, clampInt, str } from './expansion.js';
import { DUNGEON_THEMES, LIMITS } from './contract.js';

const THEMES = new Set(DUNGEON_THEMES);

/* What an id may look like. Every id the game or the server mints fits it
 * ("exp-lq3x2a-9f2k1c", "exp-…-m0", "exp-…-boss", "temple"); anything else is
 * somebody else's idea of an id. */
export const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
export const isSafeId = (v) => typeof v === 'string' && SAFE_ID.test(v);

export function emptyRegistry() {
  return { items: [], monsters: [], dungeons: [], abilities: [] };
}

function sanitizeDungeon(e) {
  const level = Array.isArray(e.level) && e.level.length === 2
    ? [clampInt(e.level[0], 0, 20, 0), clampInt(e.level[1], 0, 20, 0)]
    : null;
  const r = e.region;
  const region = r && typeof r === 'object' && Number.isFinite(Number(r.x)) && Number.isFinite(Number(r.y))
    ? { x: clampInt(r.x, ...LIMITS.region, 50), y: clampInt(r.y, ...LIMITS.region, 50), note: str(r.note, 0, 120, '') }
    : null;
  return {
    id: e.id,
    type: 'dungeon',
    name: str(e.name, 2, 48, 'The Unknown Sanctum'),
    title: str(e.title, 0, 80, ''),
    flavor: str(e.flavor, 0, 400, 'A strange place beneath the earth.'),
    floors: clampInt(e.floors, ...LIMITS.floors, 3),
    theme: THEMES.has(e.theme) ? e.theme : 'temple',
    threat: clampInt(e.threat, ...LIMITS.threat, 0),
    monsterWeights: (Array.isArray(e.monsterWeights) ? e.monsterWeights : []).filter(isSafeId).slice(0, 16),
    bossId: isSafeId(e.bossId) ? e.bossId : null,
    requires: isSafeId(e.requires) ? e.requires : 'temple',
    minLevel: clampInt(e.minLevel, 0, 20, 0),
    level,
    region,
    regionNote: str(e.regionNote, 0, 120, ''),
    written: true,
  };
}

/* One entry, checked; null when it cannot be believed at all. */
export function sanitizeEntry(kind, e) {
  if (!e || typeof e !== 'object' || !isSafeId(e.id)) return null;
  try {
    if (kind === 'items') return { ...validateItem(e), id: e.id, type: 'item' };
    if (kind === 'monsters') return { ...validateMonster(e), id: e.id, type: 'monster' };
    if (kind === 'abilities') return { ...validateAbility(e), id: e.id, type: 'ability' };
    if (kind === 'dungeons') return sanitizeDungeon(e);
  } catch {
    return null;
  }
  return null;
}

export function sanitizeRegistry(reg) {
  const out = emptyRegistry();
  if (!reg || typeof reg !== 'object') return out;
  for (const key of Object.keys(out)) {
    const seen = new Set();
    for (const e of (Array.isArray(reg[key]) ? reg[key] : [])) {
      const clean = sanitizeEntry(key, e);
      if (!clean || seen.has(clean.id)) continue;
      seen.add(clean.id);
      out[key].push(clean);
    }
  }
  return out;
}

/* A CHARACTER'S REGISTRY IS A SNAPSHOT, NOT THE TRUTH.
 *
 * Every save writes the whole registry into the character's record, and
 * loading one used to REPLACE the live registry with that snapshot — then
 * persist it over the top of localStorage. So: commission a dungeon, the
 * Library certifies it and prints its blurb, reload, press CONTINUE, and the
 * save's older snapshot overwrites it in the game AND on disk. The server
 * still has it in data/expansions.json, so the next boot installs it again
 * and the next CONTINUE wipes it again, for ever. That is the playtest's
 * dungeon that "is not visible even after reloading".
 *
 * Registry entries are keyed by id and are only ever added, so the honest
 * operation is a union. What is already known wins on a collision, because it
 * came from the server or from a later boot; anything only the save has is
 * kept, because it may be the one machine that ever saw it. Both sides are
 * checked on the way in. */
export function mergeRegistry(base, extra) {
  const a = sanitizeRegistry(base);
  const b = sanitizeRegistry(extra);
  const out = emptyRegistry();
  for (const key of Object.keys(out)) {
    const seen = new Set();
    for (const e of [...a[key], ...b[key]]) {
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      out[key].push(e);
    }
  }
  return out;
}

/* The engine reads `props`. Expansions written before the content contract
 * existed carry `properties`; accept both so old data still behaves. */
export function normaliseMonster(m) {
  if (!m || typeof m !== 'object') return m;
  if (!Array.isArray(m.props) && Array.isArray(m.properties)) {
    return { ...m, props: m.properties };
  }
  return m;
}

const freshId = () => 'exp-' + Math.random().toString(36).slice(2, 8);

/* INSTALL ONE EXPANSION into a registry, in the shape the engine reads: a
 * written dungeon becomes its own bestiary (one id per monster, and the
 * boss), a dungeon record pointing at them, and the gate it opens at. Every
 * entry is checked on the way in.
 *
 * This was main.js's alone, and the robot delver kept its own copy for
 * --registry — which had drifted: a validated dungeon's monsters carry no
 * ids until they are installed, so the copy's id filter dropped the whole
 * bestiary and the boss, and its gate defaulted to the serpent rather than
 * the temple. One function now, for both.
 *
 * `opts.companyLevel` caps the gate at the company's own level, so a sanctum
 * the company commissioned is never a door it cannot open; with no company
 * to ask (a file folded before a game exists), the written gate stands.
 * Returns the dungeon's id, true for anything else installed, false for
 * nothing. */
export function installExpansion(registry, exp, opts = {}) {
  if (!exp || typeof exp !== 'object') return false;
  const type = exp.type || exp._t;
  if (type === 'dungeon') {
    const id = exp.id || freshId();
    if (!isSafeId(id)) return false;
    /* Returning the id (not bare true) lets a fresh commission be signposted
     * against the gates it was actually registered with. */
    if (registry.dungeons.some((d) => d.id === id)) return id;
    const monsters = (Array.isArray(exp.monsters) ? exp.monsters : [])
      .map((m, i) => sanitizeEntry('monsters', { ...normaliseMonster(m), id: id + '-m' + i }))
      .filter(Boolean);
    const boss = exp.boss ? sanitizeEntry('monsters', { ...normaliseMonster(exp.boss), id: id + '-boss' }) : null;
    for (const m of boss ? [boss, ...monsters] : monsters) {
      registry.monsters = registry.monsters.filter((x) => x.id !== m.id);
      registry.monsters.push(m);
    }
    const written = Number(exp.minLevel) || 0;
    const gate = Number.isFinite(opts.companyLevel) ? Math.min(written, opts.companyLevel) : written;
    registry.dungeons.push(sanitizeEntry('dungeons', {
      id, type: 'dungeon',
      name: exp.name, title: exp.title, flavor: exp.flavor,
      floors: exp.floors || 3, theme: exp.theme || 'temple', threat: exp.threat || 0,
      monsterWeights: [...monsters.map((m) => m.id), boss ? boss.id : null].filter(Boolean),
      bossId: boss ? boss.id : null,
      requires: exp.requires || 'temple',
      /* The strength it was cut for — capped at the company's own level.
       * The generator pitches the boss at the leader, but it can overshoot the
       * company, and XP down here is finite: nothing respawns, so a gate the
       * company cannot reach is not pacing, it is a wall. */
      minLevel: gate,
      /* The band THE REGION prints, its floor capped to match the gate so the
       * sign and the door agree. */
      level: gate ? [gate, Math.max(gate, Array.isArray(exp.level) ? (exp.level[1] || gate) : gate + 3)] : null,
      region: exp.region || null,
      regionNote: exp.regionNote || '',
      written: true,
    }));
    return id;
  }
  const lists = { monster: 'monsters', item: 'items', ability: 'abilities' };
  if (lists[type]) {
    const key = lists[type];
    const id = exp.id || freshId();
    const clean = sanitizeEntry(key, { ...(type === 'monster' ? normaliseMonster(exp) : exp), id });
    if (!clean) return false;
    registry[key] = registry[key].filter((x) => x.id !== id);
    registry[key].push(clean);
    return true;
  }
  return false;
}
