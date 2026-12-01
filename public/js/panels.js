/* THE PANELS: the HUD bars, the stat sheet, the gear and pack, the Codex,
 * and the Library tab — everything in the side column that is drawn from the
 * game's state.
 *
 * Split from main.js, which keeps the clicks that change that state.
 */

import { CLASSES, SKILLS, XP_FOR_LEVEL, abilityMod, backgroundById, itemStackKey, skillDetail } from './base.js';
import { WEARABLE_SLOTS as WEARABLE, abilityReach, isWorn } from './contract.js';
import { abilityDamageNote, abilityHealNote, abilityPowerNote, itemDescription } from './describe.js';
import { PACK_LIMIT } from './engine.js';
import { esc } from './html.js';
import { openLibrary, oracle } from './library.js';
import { memberPortrait } from './portraits.js';
import { QUESTS, objectiveText } from './quests.js';
import { heroSex, invalidateScene, rangeRings, renderGame, ringColour, saveRings } from './render.js';
import { WORLD } from './world.js';
import {
  canvasFocus, els, game, givingUid, registry, saveGame,
  tintOf, viewedMember,
} from './main.js';

/* ---------------- HUD ---------------- */
function bar(fill, text, pct) {
  fill.style.width = Math.max(0, Math.min(100, pct)) + '%';
  text.textContent = Math.round(pct) + '%';
}

export function renderHud(g) {
  const p = g.state.player;
  if (!p) return;
  /* The nameplates carry health bars now, and blood is drawn on every kind
   * of turn — the strip repaints with the HUD, not only with the sheets. */
  renderPartyStrip(g);
  bar(els.hpFill, els.hpText, 100 * p.hp / Math.max(1, p.maxhp));
  bar(els.powFill, els.powText, 100 * p.power / Math.max(1, p.maxpower));
  /* The part of the bar resting cannot reach, hatched off at the top. Without
   * it a heal that stops short reads as a bug rather than as a wound. */
  if (els.hpWound) {
    const cap = g.restedCap(p);
    const lost = Math.max(0, p.maxhp - cap);
    els.hpWound.style.width = (100 * lost / Math.max(1, p.maxhp)) + '%';
    els.hpWound.style.display = lost > 0 ? '' : 'none';
  }
  const slot = g.state.party.members.indexOf(p);
  els.topstatus.innerHTML = '<b style="color:' + tintOf(p, slot) + '">' + esc(p.name) + '</b> · Lv ' + p.level +
    ' · ' + p.hp + '/' + p.maxhp + ' hp' +
    (p.wounds > 0 ? ' (' + p.wounds + ' wounded)' : '') +
    ' · ' + p.power + '/' + p.maxpower + ' pwr · ' + g.purse() + ' gp';
}

/* ---------------- stat sheet ---------------- */
function buffLines(p) {
  const out = [];
  if (p.buffs.turn > 0) out.push('Turned Undead (' + p.buffs.turn + ')');
  if (p.buffs.sanctuary > 0) out.push('Sanctuary (' + p.buffs.sanctuary + ')');
  if (p.buffs.str > 0) out.push('Strength Boost (lvl ' + p.buffs.str + ')');
  if (p.buffs.might > 0) out.push('Sharpened (+' + ((p.buffLevels && p.buffLevels.might) || 2) + ' to hit, ' + p.buffs.might + ')');
  if (p.buffs.ward > 0) out.push('Warded (' + ((p.buffLevels && p.buffLevels.ward) || 1) + ' turned aside, ' + p.buffs.ward + ')');
  return out;
}

/* The company strip: click a chip to pin whose sheets you are looking at.
 * Rendered empty for a party of one — a strip of yourself is clutter. */
/* WHAT IS STANDING ON A MEMBER, in the width of a nameplate.
 *
 * The strip carried blood and power and nothing else, which was survivable
 * while every boon in the game was worn by whoever cast it — you knew, you
 * had just cast it. A ward thrown over the whole company broke that: the
 * playtest watched a priest take a blow and had no way to tell whether the
 * ward had reached them, because nothing anywhere said who was carrying one.
 *
 * Short forms because a nameplate is narrow, and ONE number on each, always
 * turns left — a boon with one turn on it is a different decision from one
 * with five, and it is the only figure that changes while you watch. The
 * magnitude is fixed at the moment of casting and lives in the tooltip and
 * the log; printing both put "WRD 5 4" on a plate an inch wide, which is a
 * riddle rather than a readout. `turn` is deliberately absent: it counts how
 * long the unhallowed keep running, a fact about the floor and not about
 * the person wearing it. */
const BOONS = {
  ward: { tag: 'WRD', label: 'Ward', amount: true, why: 'turned aside from every blow' },
  might: { tag: 'MGT', label: 'Might', amount: true, why: 'to hit' },
  shadow: { tag: 'HID', label: 'Hidden', why: 'nothing hunts what it cannot see' },
  sanctuary: { tag: 'SNC', label: 'Sanctuary', why: 'the dark forgets your name' },
  str: { tag: 'STR', label: 'Borrowed might', why: 'strength not your own' },
};

function boonChips(m) {
  const buffs = m.buffs || {};
  const out = [];
  for (const key of Object.keys(BOONS)) {
    const turns = buffs[key] || 0;
    if (turns <= 0) continue;
    const b = BOONS[key];
    const mag = b.amount ? ((m.buffLevels && m.buffLevels[key]) || 0) : 0;
    const title = b.label + (mag ? ': ' + mag + ' ' + b.why : ' — ' + b.why) +
      ', ' + turns + (turns === 1 ? ' turn left' : ' turns left');
    out.push('<i class="boon" title="' + esc(title) + '">' + b.tag + ' <b>' + turns + '</b></i>');
  }
  return out.length ? '<span class="boons">' + out.join('') + '</span>' : '';
}

function renderPartyStrip(g) {
  const members = g.state.party.members.filter(Boolean);
  if (members.length <= 1) { els.partyStrip.innerHTML = ''; return; }
  const shown = viewedMember(g);
  els.partyStrip.innerHTML = g.state.party.members.map((m, i) => {
    if (!m) return '';
    const tint = tintOf(m, i);
    const reins = m === g.state.player ? ' ●' : '';
    /* The nameplate carries the health: the same red bar as the HUD, in
     * miniature, so the whole company's blood is one glance up. */
    const hp = Math.max(0, Math.min(100, 100 * m.hp / Math.max(1, m.maxhp)));
    /* Power beside blood: a cleric with a full bar and no power is as
     * unable to help as one at death's door, and the strip was only
     * telling half of that. */
    const pwr = Math.max(0, Math.min(100, 100 * (m.power || 0) / Math.max(1, m.maxpower || 1)));
    return '<button draggable="true" data-view="' + i + '" style="color:' + tint + '" class="' +
      (m === shown ? 'viewed' : '') + (m === g.state.player ? ' reins' : '') + (m.hp <= 0 ? ' fallen' : '') + '">' +
      '<span class="pchip-row"><img class="portrait-xs" src="' + memberPortrait(m.name, heroSex(m)) + '" alt="">' +
      esc(m.name) + reins + '</span>' +
      '<span class="pbar"><i style="width:' + hp + '%"></i></span>' +
      '<span class="pbar pwr"><i style="width:' + pwr + '%"></i></span>' +
      boonChips(m) + '</button>';
  }).join('');
}

export function renderStats(g) {
  renderPartyStrip(g);
  const p = viewedMember(g);
  if (!p) { els.statBlock.innerHTML = ''; els.abilitiesBlock.innerHTML = ''; return; }
  const c = CLASSES[p.cls] || CLASSES.fighter;
  const der = g.derived(p);
  const eff = der.effValues || p.stats;
  const toNext = Math.max(0, XP_FOR_LEVEL(p.level) - p.xp);
  const KEY = { str: 'STR', dex: 'DEX', con: 'CON', int: 'INT', wis: 'WIS', cha: 'CHA' };
  let rows = '';
  const kv = (k, v) => rows += '<tr><td class="k">' + k + '</td><td class="v">' + v + '</td></tr>';
  kv('Name', esc(p.name));
  kv('Class', c.name + ' (' + c.glyph + ')');
  const bg = backgroundById(p.background);
  if (bg) kv('Background', esc(bg.name));
  kv('Level', p.level);
  /* The marching order: who walks ahead of the reins between fights, and
   * who behind. Class sets it — steel forward, robes back — one click
   * swaps it, and it is saved with the member. */
  kv('Marches', '<button class="mini" data-stance title="Out of combat: the van walks ahead of whoever holds the reins, the rear behind.">' +
    (g.memberStance(p) === 'van' ? 'IN THE VAN' : 'IN THE REAR') + '</button>');
  kv('XP', p.xp + ' / next ' + toNext);
  kv('Gold', g.purse() + ' gp <span class="tiny">company</span>');
  kv('HP', p.hp + ' / ' + p.maxhp);
  if (p.wounds > 0) {
    kv('Wounded', p.wounds + ' <span class="tiny">rest reaches ' + g.restedCap(p) + '</span>');
  }
  kv('Power', p.power + ' / ' + p.maxpower);
  kv('AC', der.ac + ' <span class="tiny">lower is better</span>');
  kv('To-hit', der.toHit >= 0 ? '+' + der.toHit : der.toHit);
  kv('Damage', der.dmg.dice + 'd' + der.dmg.sides + (der.dmg.bonus ? '+' + der.dmg.bonus : ''));
  kv('Crit', Math.round(der.crit * 100) + '%');
  kv('Regen', der.regen || 0);
  kv('Kills', g.state.totalKills);
  els.statBlock.innerHTML =
    '<div class="sheet-head"><img class="portrait-sm" src="' + memberPortrait(p.name, heroSex(p)) + '" alt="">' +
    '<div><b>' + esc(p.name) + '</b><div class="tiny">' + c.name +
    (bg ? ' · ' + esc(bg.name) : '') + ' · level ' + p.level + '</div></div></div>' +
    '<table class="stats">' + rows + '</table>' +
    '<h3 class="pane">ATTRIBUTES</h3><table class="stats">' +
    ['str', 'dex', 'con', 'int', 'wis', 'cha'].map((k) =>
      '<tr><td class="k">' + KEY[k] + '</td><td class="v">' + eff[k] + ' <span style="color:var(--amb-dim)">' +
      (abilityMod(eff[k]) >= 0 ? '+' : '') + abilityMod(eff[k]) + '</span></td></tr>').join('') +
    '</table>';
  /* THE SKILLS: what a level teaches outside of fighting. The [+] spends
   * the viewed member's own unspent learning — theirs, not the leader's. */
  const pts = p.skillPoints || 0;
  els.statBlock.innerHTML += '<h3 class="pane">SKILLS' +
    (pts > 0 ? ' <span class="tiny">' + pts + ' unspent</span>' : '') + '</h3>' +
    '<table class="stats">' + SKILLS.map((s) => {
      const rank = (p.skills && p.skills[s.id]) || 0;
      const pips = '&#9679;'.repeat(rank) + '<span style="color:var(--ink-faint)">' + '&#9675;'.repeat(s.max - rank) + '</span>';
      const plus = pts > 0 && rank < s.max ? ' <button class="mini" data-skill="' + s.id + '">+</button>' : '';
      /* The concrete worth, now and next, right on the row — a rank you cannot
       * see working reads as a rank that does nothing. */
      const now = skillDetail(s.id, rank);
      const next = rank < s.max ? skillDetail(s.id, rank + 1) : null;
      const title = esc(s.desc) + (next ? '  ·  Next rank: ' + esc(next) : '  ·  maxed');
      return '<tr title="' + title + '"><td class="k">' + esc(s.name) + '</td><td class="v">' + pips +
        ' <span class="tiny">' + esc(now) + '</span>' + plus + '</td></tr>';
    }).join('') + '</table>';
  const buffs = buffLines(p);
  if (buffs.length) {
    els.statBlock.innerHTML += '<h3 class="pane">EFFECTS</h3>' + buffs.map((b) => '<div class="ability-card">' + b + '</div>').join('');
  }
  /* Handlers attach after the LAST innerHTML write — every += above this
   * line rebuilds the DOM and silently orphans anything bound earlier. */
  els.statBlock.querySelectorAll('[data-skill]').forEach((b) => {
    b.onclick = () => {
      if (!game) return;
      game.spendSkillPoint(p, b.dataset.skill);
      renderStats(game);
      saveGame();
    };
  });
  const stanceBtn = els.statBlock.querySelector('[data-stance]');
  if (stanceBtn) {
    stanceBtn.onclick = () => {
      if (!game) return;
      game.setStance(p, game.memberStance(p) === 'van' ? 'rear' : 'van');
      renderStats(game);
      saveGame();
    };
  }
  const own = p === g.state.player;
  /* A companion's powers are reachable between fights — the standing cast:
   * click (or the digits, while their sheet is up) and the company holds
   * still while they work it. Mid-fight the initiative order decides. */
  const calm = g.outOfCombat();
  const usable = own || calm;
  els.abilitiesBlock.innerHTML = '<h3 class="pane">POWERS' + (own
    ? ' (keys 1-' + g.allAbilities(p).length + ')'
    : ' <span class="tiny">' + esc(p.name) + '\u2019s — ' + (calm ? 'usable while the halls are calm' : 'usable on their turn') + '</span>') + '</h3>';
  g.allAbilities(p).forEach((a, i) => {
    const cd = p.cooldowns[a.id] || 0;
    const can = p.level >= a.level && (a.kind === 'passive' || p.power >= (a.powerCost || 0)) && cd === 0;
    const el = document.createElement('div');
    el.className = 'ability-card' + (cd > 0 ? '' : '');
    /* A healing power beats its own die roll when you are big enough, so the
     * floor is appended rather than trusted to the description — which covers
     * the ones the Library writes as well as the four that shipped. */
    const heals = abilityHealNote(a, { maxhp: p.maxhp });
    const renews = abilityPowerNote(a, { maxpower: p.maxpower });
    /* The range this character will actually roll, so no card has to be
     * taken on faith about what "+INT" means. */
    const effV = der.effValues || p.stats;
    const hits = abilityDamageNote(a, {
      intMod: abilityMod(effV.int), strMod: abilityMod(effV.str),
      practice: Math.floor((p.level - 1) / 3), level: p.level,
    });
    /* THE REACH BOX. Only on workings that reach across ground — a passive
     * or a mantle worn on yourself has no boundary to draw, and an empty
     * checkbox beside one is a promise the map cannot keep. The swatch is
     * the colour its ring will be, so two ticked at once can be told apart
     * on the floor without counting tiles. */
    const reach = abilityReach(a);
    const box = reach
      ? '<span class="reach" title="Show this working\u2019s reach on the ground">' +
        '<input type="checkbox" data-ring="' + esc(a.id) + '"' + (rangeRings.has(a.id) ? ' checked' : '') + '>' +
        '<i class="swatch" style="background:' + ringColour(a.id) + '"></i></span>'
      : '';
    el.innerHTML = box + '<b>[' + (i + 1) + '] ' + esc(a.name) + '</b>' +
      (a.kind === 'passive' ? ' <span class="tiny">passive</span>'
        /* "0 pwr" reads as broken. A working that costs nothing is at will. */
        : ' <span class="tiny">' + (a.powerCost ? a.powerCost + ' pwr' : 'at will') +
          (a.cooldown ? ' · cd ' + a.cooldown : '') + '</span>') +
      (a.level > 1 ? ' <span class="tiny">Lv' + a.level + '</span>' : '') +
      (cd > 0 ? ' <b style="color:var(--red-dim)">(' + cd + ')</b>' : '') +
      '<div class="desc">' + esc(a.description || '') +
      (hits ? ' <span class="tiny">(' + esc(hits) + ')</span>' : '') +
      (heals ? ' <span class="tiny">(' + esc(heals) + ')</span>' : '') +
      (renews ? ' <span class="tiny">(' + esc(renews) + ')</span>' : '') + '</div>';
    if ((!can || !usable) && a.kind !== 'passive') el.style.opacity = 0.55;
    /* The box lives inside the card, and the card fires the working when
     * clicked. Ticking a box must not also cast the spell. */
    const tick = el.querySelector('.reach');
    if (tick) {
      tick.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const input = tick.querySelector('input');
        if (ev.target !== input) return;
        if (input.checked) rangeRings.add(a.id); else rangeRings.delete(a.id);
        saveRings();
        invalidateScene();
        if (game) renderGame(game);
      });
    }
    el.onclick = () => {
      if (!game || game.dying || a.kind === 'passive') return;
      if (own) game.activateAbility(a.id);
      else game.castAs(p, a.id);   /* the standing cast — refused with a line mid-fight */
      renderStats(game);
      saveGame();
      canvasFocus();
    };
    els.abilitiesBlock.appendChild(el);
  });
}

/* ---------------- gear ---------------- */
function itemIcon(tpl) {
  if (!tpl || tpl.value === undefined) return '?';
  if (tpl.kind === 'potion') return '¶';
  if (tpl.kind === 'scroll') return '?';
  if (tpl.kind === 'treasure') return '$';
  return esc(String(tpl.glyph || 'o')[0]);
}

/* What the button will actually do, so the label cannot lie — which it did,
 * for as long as this asked isWorn's question and the click asked a different
 * one. Both ask it here now. */
function itemVerb(it) {
  if (!it) return 'USE';
  if (it.kind === 'wand') return 'FIRE';
  return isWorn(it) ? 'WEAR' : 'USE';
}

/* Interchangeable things share one row. The pack keeps holding individual
 * objects — uids, curses and charges all still belong to a single potion —
 * this only collapses the ones a player would never want to tell apart.
 * First-seen order is kept so the pack does not reshuffle as you pick things
 * up. */
export function stackInventory(inv) {
  const groups = [];
  const byKey = new Map();
  inv.forEach((it, i) => {
    if (!it) return;
    const key = itemStackKey(it);
    const found = byKey.get(key);
    if (found) { found.indices.push(i); return; }
    const grp = { key, item: it, indices: [i] };
    byKey.set(key, grp);
    groups.push(grp);
  });
  return groups;
}

/* The rules under the name. Flavour goes in the tooltip: it is lovely and it
 * is not what you are deciding on. */
function descRow(it, p) {
  const d = itemDescription(it, { maxhp: p && p.maxhp });
  return d ? '<div class="i-desc">' + esc(d) + '</div>' : '';
}

function flavorTitle(it) {
  return it && it.flavor ? ' title="' + esc(it.flavor) + '"' : '';
}

export function renderGear(g) {
  renderPartyStrip(g);
  const p = viewedMember(g);
  if (!p) return;
  const own = p === g.state.player;
  const others = g.state.party.members.filter((m) => m && m !== p && m.hp > 0);
  const SLOTS = [['weapon', 'WEAPON'], ['body', 'BODY'], ['shield', 'SHIELD'], ['ring', 'RING'], ['amulet', 'AMULET']];
  let html = '';
  for (const [slot, label] of SLOTS) {
    const it = p.equipment[slot];
    /* Red means a KNOWN curse. An unread enchantment — blessing or trap —
     * shows the same magic blue, which is the whole lure. */
    const known = !it || it.identified !== false;
    const cursedShow = it && it.cursed && known;
    const mag = it && !cursedShow && (it.identified === false || it.magicLevel > 0);
    html += '<div class="eq-row"><span class="slot">' + label + '</span>' +
      '<span class="ico">' + (it ? itemIcon(it) : '·') + '</span>' +
      '<span class="i-name' + (cursedShow ? ' cursed' : mag ? ' mag' : '') + '"' + flavorTitle(it) + '>' +
      (it ? esc(it.name) : '—') + '</span>' +
      (it ? '<button data-act="unequip" data-slot="' + slot + '">TAKE OFF</button>' : '') +
      '</div>' + descRow(it, p);
  }
  /* WHOSE. A panel that says only "PACK" is read as "the party's pack",
   * and a thing handed to a companion then looks lost. Every heading on
   * this tab names the character it belongs to. */
  const whose = esc(p.name) + '\u2019s ';
  els.equipmentBlock.innerHTML = '<h3 class="pane">' + whose.toUpperCase() + 'GEAR</h3>' + html;

  const inv = p.inventory || [];
  const onBelt = (it) => (p.belt || []).some((e) => e && (typeof e === 'string' ? e : e.uid) === it.uid);
  const ih = stackInventory(inv).map((grp) => {
    const it = grp.item;
    /* Bind and drop act on a copy that is not already on the belt, so a stack
     * of three potions can put one in a loop and keep two in the pack. */
    const free = grp.indices.find((i) => !onBelt(inv[i]));
    const cursedShow = it.cursed && it.identified !== false;
    const magShow = !cursedShow && (it.identified === false || it.magicLevel > 0);
    /* Mid-hand-over this row shows the recipients instead of its verbs. */
    const giveIdx = free === undefined ? grp.indices[0] : free;
    const handing = givingUid && inv[giveIdx] && inv[giveIdx].uid === givingUid;
    const verbs = handing
      ? others.map((m) => '<button data-give-to="' + g.state.party.members.indexOf(m) + '" data-give="' + giveIdx + '" style="color:' + tintOf(m, g.state.party.members.indexOf(m)) + '">&rarr; ' + esc(m.name) + '</button>').join('') +
        '<button data-give-cancel="1">&times;</button>'
      : (it.slot === 'consumable' || it.kind === 'wand'
          ? '<button data-inv="' + grp.indices[0] + '"' + (own || g.outOfCombat() ? '' : ' disabled title="on their turn"') + '>' + itemVerb(it) + '</button>'
          : '<button data-inv="' + grp.indices[0] + '">' + itemVerb(it) + '</button>') +
        (it.kind === 'wand' && WEARABLE.includes(it.slot)
          ? '<button data-wield="' + grp.indices[0] + '">WIELD</button>' : '') +
        (free === undefined ? '' : '<button data-bind="' + free + '">BELT</button>') +
        (others.length ? '<button data-give-start="' + giveIdx + '">GIVE</button>' : '') +
        '<button data-drop="' + giveIdx + '">DROP</button>';
    return '<div class="eq-row"><span class="ico">' + itemIcon(it) + '</span>' +
      '<span class="i-name' + (cursedShow ? ' cursed' : magShow ? ' mag' : '') + '"' + flavorTitle(it) + '>' + esc(it.name) +
      (grp.indices.length > 1 ? ' <b class="qty">&times;' + grp.indices.length + '</b>' : '') + '</span>' +
      verbs + '</div>' +
      descRow(it, p);
  }).join('');
  els.inventoryBlock.innerHTML = '<h3 class="pane">' + whose.toUpperCase() + 'PACK (' + inv.length + '/' + PACK_LIMIT + ')</h3>' +
    (ih || '<div class="tiny">You carry nothing.</div>');

  let belt = '';
  const b = p.belt || [null, null, null, null];
  for (let i = 0; i < b.length; i++) {
    const it = g.beltItem(i, p);
    belt += '<div class="eq-row"><span class="slot">⇧' + (i + 1) + '</span>' +
      '<span class="ico">' + (it ? itemIcon(it) : '·') + '</span>' +
      '<span class="i-name">' + (it ? esc(it.name) : '—') + '</span>' +
      (it ? '<button data-use-belt="' + i + '"' + (own || g.outOfCombat() ? '' : ' disabled title="on their turn"') + '>USE</button><button data-belt="' + i + '">UNBIND</button>' : '') + '</div>';
  }
  els.beltBlock.innerHTML = '<h3 class="pane">' + whose.toUpperCase() + 'BELT <span class="tiny">shift + 1-4</span></h3>' + belt;
}

/* ---------------- codex ---------------- */

/* The chronicle opens as you go: two eras to begin with, one more per sanctum
 * conquered. A codex you have already read to the end is not a reward. */
function revealedHistory(g) {
  const cleared = g.baseDungeonIds().filter((id) => g.isDungeonCleared(id)).length;
  return WORLD.history.slice(0, 2 + cleared);
}

function codexSection(title, body) {
  return '<h3 class="pane">' + title + '</h3>' + (body || '<div class="tiny">Nothing is written here yet.</div>');
}

export function renderCodex(g) {
  if (!g || !g.state.player) { els.dungeonCodex.innerHTML = ''; return; }
  const p = g.state.player;

  let depths = '';
  for (const d of g.availableDungeons()) {
    if (!d) continue;
    const done = g.isDungeonCleared(d.id);
    const band = g.levelBand(d);
    depths += '<div class="codex-item' + (done ? '' : ' unread') + '"><b>' + esc(d.name) + '</b> <span class="tiny">' +
      (band ? '· lv ' + esc(band) + ' · ' : '· ') +
      (done ? 'conquered' : d.floors + ' floors') + '</span>' +
      '<p class="flavor">' + esc(d.flavor) + '</p></div>';
  }

  const eras = revealedHistory(g);
  let chronicle = eras.map((h) =>
    '<div class="codex-item"><b>' + esc(h.title) + '</b> <span class="tiny">· ' + esc(h.era) + '</span>' +
    '<p class="flavor">' + esc(h.text) + '</p></div>').join('');
  if (eras.length && eras.length < WORLD.history.length) {
    chronicle += '<div class="tiny">The later pages are still sealed. Conquer a sanctum to break the seal.</div>';
  }

  /* THE POWERS, and where you stand with them. The notes were always here;
   * what was missing was any sign that the seven orders had noticed you.
   * An order you have done right by says what that has bought — because a
   * standing you cannot feel is a number, and this game has enough of
   * those. */
  const FAVOURS = {
    'carriers-ubtao': 'The four families pay above scrap for everything you haul up.',
    'drowned-sisters': 'The Sisters have named you the safe channels: black water no longer costs you the ground.',
    'keepers-coils': 'Venn keeps the survey open to you: hidden seams give themselves up sooner.',
    'tallymen': 'The table counts you a friend: the scribes’ haul-back toll bends down from half your gold.',
    'drain-toll': 'The Drain Toll has you written down as paid: their wererat crews let you walk the Chute.',
    'standing-order': 'The garrison knows its own: the marching bones and the walking statues let you pass.',
    'lore-weavers': 'The Archive reads over your shoulder: whatever you lift, you can already name.',
  };
  const cleared = g.baseDungeonIds().filter((id) => g.isDungeonCleared(id)).length;
  const anyStanding = WORLD.factions.some((f) => g.standing(f.id) > 0);
  let powers = '';
  if (!cleared && !anyStanding) {
    powers = '<div class="tiny">You have not yet come to anyone\'s attention. Give it time.</div>';
  } else {
    powers = WORLD.factions.map((f) => {
      const n = g.standing(f.id);
      const rank = g.standingRank(f.id);
      const favour = n > 0 ? FAVOURS[f.id] : '';
      const rivals = g.rivalsOf(f.id)
        .map((id) => (WORLD.factions.find((x) => x.id === id) || {}).name)
        .filter(Boolean);
      return '<div class="codex-item' + (n > 0 ? '' : ' unread') + '"><b>' + esc(f.name) + '</b> ' +
        '<span class="tiny">· ' + esc(f.stance) + '</span>' +
        '<div class="tiny">They count you <b>' + esc(rank) + '</b>' +
        (n > 0 ? ' <span class="qty">&times;' + n + '</span>' : '') + '</div>' +
        (favour ? '<p class="flavor" style="color:var(--grn)">' + esc(favour) + '</p>' : '') +
        (rivals.length ? '<p class="flavor" style="color:var(--red)">At odds with ' + esc(rivals.join(', ')) + ' — every favour to you is a slight to them.</p>' : '') +
        '<p class="flavor">' + esc(f.note) + '</p></div>';
    }).join('');
  }

  const met = WORLD.npcs.filter((n) => p.npcsMet && p.npcsMet[n.id]);
  const cast = met.length
    ? met.map((n) => '<div class="codex-item"><b>' + esc(n.name) + '</b> <span class="tiny">· ' + esc(n.title) + '</span></div>').join('')
    : '<div class="tiny">You have spoken to no one down there. Walk into someone.</div>';

  /* THE JOURNAL: newest ink first, the campfire version of the run. */
  const jn = (g.state.journal || []).slice(-40).reverse().map((e) =>
    '<div class="codex-item"><span class="tiny">' + esc(e.where || '—') + ' · turn ' + (e.turn || 0) + '</span>' +
    '<p class="flavor">' + esc(e.text) + '</p></div>').join('')
    || '<div class="tiny">Nothing worth ink yet. It will come.</div>';

  /* THE UNDERTAKINGS: what has been taken on, what is still wanted, and
   * who is owed the telling. Above the journal, because it is the only
   * part of the codex that asks something of the player. */
  const und = [];
  for (const q of g.activeQuests()) {
    const giver = WORLD.npcs.find((n) => n.id === q.giver);
    const ready = g.questSatisfied(q);
    const times = (g.questLedger()[q.id] || {}).times || 0;
    und.push('<div class="codex-item' + (ready ? '' : ' unread') + '"><b>' + esc(q.name) + '</b> ' +
      '<span class="tiny">· ' + esc(objectiveText(q, g.questProgressOf(q))) +
      (q.repeatable ? ' · standing bounty' + (times ? ' · done ×' + times : '') : '') +
      (ready && giver ? ' · take it back to ' + esc(giver.name) : '') + '</span>' +
      '<p class="flavor">' + esc(q.accepted || '') + '</p>' +
      '<button class="mini" data-abandon="' + esc(q.id) + '">SET ASIDE</button></div>');
  }
  const closed = QUESTS.filter((q) => g.questState(q.id) === 'done');
  for (const q of closed) {
    und.push('<div class="codex-item"><b>' + esc(q.name) + '</b> <span class="tiny">· seen through</span></div>');
  }
  const undertakings = und.join('') ||
    '<div class="tiny">Nobody has asked anything of you yet. People who want things are found by talking to them.</div>';

  els.dungeonCodex.innerHTML =
    codexSection('THE UNDERTAKINGS', undertakings) +
    codexSection('THE JOURNAL', jn) +
    codexSection('KNOWN DEPTHS', depths) +
    codexSection('THE CHRONICLE', chronicle) +
    codexSection('POWERS OF THE WORLD', powers) +
    codexSection('THOSE YOU HAVE MET', cast);

  /* Setting an undertaking aside returns it to the offering rather than
   * refusing it forever — the list is one you can edit. */
  els.dungeonCodex.querySelectorAll('[data-abandon]').forEach((b) => {
    b.onclick = () => {
      if (g.abandonQuest(b.dataset.abandon)) { renderCodex(g); saveGame(); }
    };
  });
}

/* ---------------- library ---------------- */
function allThatCleared(clearedCount, reg) {
  const lines = [];
  if (clearedCount >= 3) lines.push('The Lore-Weavers have awakened.');
  const n = (reg.dungeons || []).filter((d) => d && d.type === 'dungeon').length;
  if (n) lines.push('They have spun ' + n + ' new depth' + (n > 1 ? 's' : '') + '.');
  return lines.length ? lines.join(' ') : null;
}

export function renderLibrary(g) {
  const p = g && g.state.player;
  if (!p) { els.libraryBlock.innerHTML = ''; return; }
  const done = (id) => g.isDungeonCleared(id);
  /* The engine knows which sanctums are founding ones; a list here would be
   * one more place to forget when the founding set changes. */
  const cleared = g.baseDungeonIds().filter(done).length;
  const scrambled = allThatCleared(cleared, registry);
  /* THE SIGNPOST. "No oracle is bound" was true, and useless: it named a
   * problem beside a button whose label ("OPEN THE BLACK LIBRARY") reads as
   * flavour rather than as the place the problem gets solved. Somebody who
   * wants to choose a model has no reason to think that door is the one.
   *
   * So the state says what to do, and the button says what it does. When an
   * oracle IS bound it says which one, because the other question this panel
   * never answered is "am I about to spend somebody's tokens, and whose". */
  const bound = oracle && oracle.ready;
  const who = bound
    ? [oracle.provider, oracle.model].filter(Boolean).join(' · ')
    : '';
  /* WHAT THE LIBRARY WANTS OF YOU. The Lore-Weavers keep no account of you,
   * so their undertakings are posted on the petition rather than spoken —
   * taken here, and read off the same ledger as any spoken quest. */
  let posted = '';
  for (const q of g.libraryQuestsOnOffer ? g.libraryQuestsOnOffer() : []) {
    posted += '<div class="quest-offer"><b>' + esc(q.name) + '</b>' +
      '<p class="flavor">' + esc(q.offer || '') + '</p>' +
      '<button data-library-take="' + esc(q.id) + '">PIN IT TO THE LEDGER</button></div>';
  }
  for (const q of g.activeQuests ? g.activeQuests().filter((x) => x.via === 'library') : []) {
    posted += '<div class="quest-offer done"><b>' + esc(q.name) + '</b>' +
      '<p class="flavor">' + esc(objectiveText(q, g.questProgressOf(q))) + '</p></div>';
  }
  els.libraryBlock.innerHTML =
    '<h3 class="pane">THE BLACK LIBRARY</h3>' +
    '<div class="lib-status">Base chronicle: ' + cleared + '/3 sanctums conquered. ' +
    (scrambled ? scrambled : 'Press the sigil below to petition the oracle.') +
    '</div>' +
    (bound
      ? '<div class="lib-status">Bound to <b>' + esc(who) + '</b>.</div>'
      : '<div class="lib-status"><b>No oracle is bound.</b> Choose which model writes the depths — ' +
        'a hosted one, or a machine on your own network.</div>') +
    posted +
    '<div class="row"><button id="btn-open-library">' +
    (bound ? 'OPEN THE BLACK LIBRARY' : 'CHOOSE A MODEL &rarr;') + '</button></div>';
  const b = els.libraryBlock.querySelector('#btn-open-library');
  if (b) b.onclick = () => openLibrary(!bound);
  els.libraryBlock.querySelectorAll('[data-library-take]').forEach((btn) => {
    btn.onclick = () => { if (g.acceptQuest(btn.dataset.libraryTake)) { renderLibrary(g); renderCodex(g); saveGame(); } };
  });
}


