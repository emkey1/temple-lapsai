/* WHAT IS NOT OURS.
 *
 * The panels are built as strings, and much of what goes into them came from
 * somewhere else: a model in the Black Library, a registry carried in a save,
 * a save file a stranger handed you. A crafted file used to be enough to run
 * script in the page — its id stepped out of data-open="…" because esc() left
 * quotes alone, and its "level" was printed into the ledger as markup — and a
 * script in the page can drive the local server, which holds an API key.
 *
 * These pin the three doors: the escaper, the registry check, and what a
 * loaded save's numbers are allowed to be.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { newGame } from './helpers.mjs';
import { esc, num } from '../public/js/html.js';
import { sanitizeRegistry, sanitizeEntry, mergeRegistry, isSafeId } from '../public/js/registry.js';
import { validateItem, validateMonster, validateAbility, validateDungeon } from '../public/js/expansion.js';
import { planImport } from '../public/js/roster.js';

const HOSTILE = 'x" onmouseover="alert(1)';
const MARKUP = '<img src=x onerror="alert(1)">';

function memStore() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
  };
}

test('esc() is safe inside an attribute, not only between tags', () => {
  const out = esc(HOSTILE);
  assert.equal(out.includes('"'), false, 'a double quote survived escaping');
  assert.equal(esc("it's").includes("'"), false, 'a single quote survived escaping');
  assert.equal(esc(MARKUP).includes('<'), false);
  assert.equal(esc(null), '');
  assert.equal(esc(7), '7');
});

test('num() turns anything that is not a number into one', () => {
  assert.equal(num('12'), 12);
  assert.equal(num(MARKUP), 0);
  assert.equal(num(MARKUP, 1), 1);
  assert.equal(num(undefined, 3), 3);
});

test('a registry entry with an id that is not an id is dropped', () => {
  const reg = sanitizeRegistry({
    items: [{ id: HOSTILE, type: 'item', name: 'Knife', kind: 'weapon' }, { id: 'exp-ok', type: 'item', name: 'Knife', kind: 'weapon' }],
    monsters: [{ id: 'a b', name: 'Thing' }],
    abilities: [],
    dungeons: [{ id: '"><x', name: 'Bad' }],
  });
  assert.deepEqual(reg.items.map((e) => e.id), ['exp-ok']);
  assert.equal(reg.monsters.length, 0);
  assert.equal(reg.dungeons.length, 0);
  assert.ok(isSafeId('exp-lq3x2a-9f2k1c-boss'));
  assert.equal(isSafeId(HOSTILE), false);
});

test('a registry entry has every number made a number', () => {
  const reg = sanitizeRegistry({
    items: [{ id: 'i1', name: 'Knife', kind: 'weapon', value: MARKUP, tier: MARKUP }],
    abilities: [{ id: 'a1', cls: 'fighter', name: 'Shout', kind: 'buff', level: MARKUP, powerCost: MARKUP, cooldown: MARKUP }],
    dungeons: [{ id: 'd1', name: 'Pit', floors: MARKUP, minLevel: MARKUP, regionNote: HOSTILE, monsterWeights: ['ok-m0', HOSTILE], requires: HOSTILE, bossId: MARKUP }],
    monsters: [{ id: 'm1', name: 'Rat', hpMax: MARKUP, xp: MARKUP }],
  });
  const flat = JSON.stringify(reg);
  const numeric = {
    items: ['value', 'tier'], abilities: ['level', 'powerCost', 'cooldown'],
    dungeons: ['floors', 'minLevel', 'threat'], monsters: ['hpMax', 'xp', 'tier'],
  };
  for (const [kind, keys] of Object.entries(numeric)) {
    for (const e of reg[kind]) for (const k of keys) assert.equal(typeof e[k], 'number', `${e.id}.${k} is not a number`);
  }
  const d = reg.dungeons[0];
  assert.deepEqual(d.monsterWeights, ['ok-m0'], 'an unsafe id survived in a dungeon’s bestiary');
  assert.equal(d.requires, 'temple', 'an unsafe gate survived');
  assert.equal(d.bossId, null);
  /* Text stays text (it is escaped where it is shown); only ids and numbers
   * are made safe here. */
  assert.equal(typeof d.regionNote, 'string');
  assert.equal(flat.includes('<img'), false, 'markup reached a numeric field');
});

test('checking a registry the validators already passed changes nothing', () => {
  /* The check runs on every boot and every load, so it must be idempotent: a
   * written dungeon or item that went through the server must come back from
   * it exactly as it went in, or every reload would quietly rewrite content. */
  const item = { ...validateItem({ name: 'Ember Knife', kind: 'weapon', value: 90, tier: 3, effects: { toHit: 1, damage: '1d6+1' }, flavor: 'Warm.' }), id: 'exp-i' };
  const cursed = { ...validateItem({ name: 'Grim Ring', kind: 'ring', cursed: true, effects: { acBonus: 2 } }), id: 'exp-c' };
  const mon = { ...validateMonster({ name: 'Cinder Hound', glyph: 'h', tier: 5, props: ['undead'], attacks: [{ name: 'bite', damage: '1d4' }] }), id: 'exp-m' };
  const ab = { ...validateAbility({ name: 'Iron Shout', cls: 'fighter', kind: 'buff', level: 4, powerCost: 3, cooldown: 2, turns: 4 }), id: 'exp-a' };
  const reg = { items: [item, cursed], monsters: [mon], abilities: [ab], dungeons: [] };
  const again = sanitizeRegistry(JSON.parse(JSON.stringify(reg)));
  assert.deepEqual(again, JSON.parse(JSON.stringify(reg)));
});

test('an installed dungeon keeps the fields only the client gives it', () => {
  const v = validateDungeon({ name: 'The Ash Vault', floors: 4, theme: 'cavern', boss: { name: 'Ash King', tier: 7 } });
  const installed = {
    id: 'exp-d', type: 'dungeon', name: v.name, title: v.title, flavor: v.flavor, floors: v.floors, theme: v.theme,
    threat: v.threat, monsterWeights: ['exp-d-m0', 'exp-d-boss'], bossId: 'exp-d-boss', requires: 'upper',
    minLevel: 6, level: [6, 9], region: { x: 40, y: 60, note: 'under the ash' }, regionNote: 'under the ash', written: true,
  };
  assert.deepEqual(sanitizeEntry('dungeons', installed), installed);
});

test('merging a save’s registry keeps the union, and checks both sides', () => {
  const base = { items: [{ id: 'exp-1', name: 'Old Knife', kind: 'weapon' }], monsters: [], abilities: [], dungeons: [] };
  const extra = { items: [{ id: 'exp-1', name: 'Other Knife', kind: 'weapon' }, { id: 'exp-2', name: 'New Knife', kind: 'weapon' }, { id: HOSTILE, name: 'Bad', kind: 'weapon' }] };
  const out = mergeRegistry(base, extra);
  assert.deepEqual(out.items.map((e) => e.id), ['exp-1', 'exp-2']);
  assert.equal(out.items[0].name, 'Old Knife', 'what is already known lost to the snapshot');
});

test('an imported save with an id that is not an id is filed under a fresh one', () => {
  const store = memStore();
  const planned = planImport(store, { app: 'temple-lapsai', character: { id: HOSTILE, state: { party: { members: [] } } } }, 1700000000000, 0.5);
  assert.ok(planned);
  assert.notEqual(planned.id, HOSTILE);
  assert.ok(isSafeId(planned.id));
  assert.equal(planned.data.id, planned.id);
});

test('a loaded save has every number it carries made a number', () => {
  const g = newGame('untrusted-load', 'fighter');
  g.loadFloor(0);
  const raw = JSON.parse(JSON.stringify(g.save()));
  const m = raw.party.members[0];
  m.level = MARKUP; m.hp = MARKUP; m.xp = MARKUP; m.wounds = MARKUP;
  m.stats.str = MARKUP;
  m.buffs = { sanctuary: MARKUP };
  m.inventory.push({ id: 'dagger', name: 'Dagger', kind: 'weapon', slot: 'weapon', value: MARKUP, tier: MARKUP, effects: { toHit: MARKUP, damage: { dice: MARKUP, sides: 4, bonus: MARKUP } } });
  raw.totalKills = MARKUP;
  raw.party.gold = MARKUP;
  const g2 = newGame('untrusted-load-2', 'fighter');
  g2.restore(raw);
  const p = g2.state.party.members[0];
  const json = JSON.stringify(g2.save());
  assert.equal(json.includes('<img'), false, 'markup survived a load in a numeric field');
  assert.equal(p.level, 1);
  assert.ok(p.hp >= 1, 'the leader was loaded dead');
  assert.equal(typeof p.stats.str, 'number');
  assert.equal(typeof g2.state.totalKills, 'number');
  assert.equal(typeof g2.purse(), 'number');
});

/* ---- one installer, for the game and the robot delver ---- */

test('a written dungeon installs as its own bestiary, boss and gate', async () => {
  /* The robot delver kept its own copy of this and it had drifted: a
   * validated dungeon's monsters carry no ids until installed, so the
   * copy dropped the whole bestiary and the boss. */
  const { installExpansion, emptyRegistry } = await import('../public/js/registry.js');
  const exp = { ...validateDungeon({ name: 'The Ash Vault', floors: 3, monsters: [{ name: 'Cinder Hound', tier: 2 }, { name: 'Ash Wight', tier: 3 }], boss: { name: 'Ash King', tier: 8 } }), id: 'exp-ash' };
  const reg = emptyRegistry();
  assert.equal(installExpansion(reg, exp), 'exp-ash');
  const d = reg.dungeons[0];
  assert.deepEqual(d.monsterWeights, ['exp-ash-m0', 'exp-ash-m1', 'exp-ash-boss']);
  assert.equal(d.bossId, 'exp-ash-boss');
  assert.deepEqual(reg.monsters.map((m) => m.id).sort(), ['exp-ash-boss', 'exp-ash-m0', 'exp-ash-m1']);
  assert.equal(d.requires, 'temple');
  assert.equal(d.minLevel, exp.minLevel, 'with no company to ask, the written gate should stand');
  /* With a company, the gate is capped at its level. */
  const reg2 = emptyRegistry();
  installExpansion(reg2, exp, { companyLevel: 3 });
  assert.equal(reg2.dungeons[0].minLevel, 3);
  /* And a second install of the same dungeon changes nothing. */
  assert.equal(installExpansion(reg, exp), 'exp-ash');
  assert.equal(reg.dungeons.length, 1);
});

test('the installer refuses what it cannot believe', async () => {
  const { installExpansion, emptyRegistry } = await import('../public/js/registry.js');
  const reg = emptyRegistry();
  assert.equal(installExpansion(reg, { type: 'item', id: HOSTILE, name: 'Knife', kind: 'weapon' }), false);
  assert.equal(installExpansion(reg, { type: 'dungeon', id: HOSTILE, name: 'Pit' }), false);
  assert.equal(installExpansion(reg, null), false);
  assert.equal(installExpansion(reg, { type: 'mystery', id: 'x' }), false);
  assert.deepEqual(reg, emptyRegistry());
});
