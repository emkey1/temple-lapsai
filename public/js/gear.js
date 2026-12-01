/* ITEMS AND GEAR: using, wearing, dropping and handing over what the company
 * carries; the belt; scrolls, draughts and wands; curses and reading; the purse.
 *
 * Split from engine.js. Game methods, installed on its prototype at the foot
 * of engine.js, so `this` is the game exactly as before.
 */

import { getItemTemplate, healFractionForItem, itemStackKey } from './base.js';
import { T, W, H, isTravelable } from './mapgen.js';
import { evaluateDice, rngIntId, dist8 } from './dice.js';
import { WEARABLE_SLOTS, isWorn } from './contract.js';
import { PACK_LIMIT } from './party.js';

/* How far a scroll or a wand reaches: Firebolt's seven paces, in sight. */
export const ITEM_RANGE = 7;

export const gearMethods = {
  /* ---- items & gear ---- */
  allItems() {
    return this.state.player ? this.state.player.inventory : [];
  },

  useItem(item) {
    if (!item) return;
    const user = this.state.player;
    const fx = item.effects || {};
    if (item.kind === 'potion' || item.kind === 'scroll' || item.slot === 'consumable') {
      /* A refused draught costs neither the flask nor the turn. */
      if (this.consumeItem(item, fx) === false) return;
    } else if (item.kind === 'wand') {
      /* A wand with nothing to point at is held, like a refused draught. */
      if (this.castWand(item) === false) return;
    } else if (isWorn(item)) {
      this.equip(item);
      return;
    } else {
      /* Terminal branch. useItem and equip used to hand anything they did not
       * recognise straight back to each other — a stack overflow waiting for
       * the first item with a misc slot, which is exactly what the validator
       * defaults an unknown kind to. */
      this.log('You turn the ' + item.name + ' over in your hands and learn nothing.');
      return;
    }
    this.endPlayerTurn(undefined, user);
  },

  consumeItem(item, fx) {
    const p = this.state.player;
    /* Drinking at full health spent the flask AND the turn for nothing. The
     * altar has always refused that trade; so does this now. */
    if (fx.heal && p.hp >= p.maxhp) { this.log('You are whole. The flask stays corked.'); return false; }
    if (fx.heal) { const v = this.applyHeal(evaluateDice(fx.heal, this.rngOfTurn()), healFractionForItem(item)); this.log('Sweet relief: +' + v + ' HP.'); }
    else if (fx.power) { const v = evaluateDice(fx.power, this.rngOfTurn()); p.power = Math.min(p.maxpower, p.power + v); this.log('Crackling force surges: +' + v + ' PWR.'); }
    else if (fx.buffStr) { p.buffs.str = fx.buffStr; this.log('Your arm bulges with borrowed might.'); }
    else if (fx.removeCurse) { this.removeAllCurses(); }
    else if (fx.identify) { this.identifyAll(); }
    else if (fx.teleport) { this.teleportRandom(); }
    else if (fx.map) { if (this.revealMap() === false) return false; }
    else if (fx.flame) { if (this.scrollFlame(fx.flame) === false) return false; }
    else if (fx.sanctuary) { p.buffs.sanctuary = fx.sanctuary; this.log('For a while, the dark forgets your name.'); }
    else if (fx.recall) { if (!this.scrollRecall()) return false; }
    else { this.log('It does nothing you can perceive.'); }
    const idx = p.inventory.indexOf(item);
    if (idx >= 0) p.inventory.splice(idx, 1);
    /* Drinking the potion that was in a belt loop used to empty the loop, even
     * with four more of the same in the pack — so every draught cost a trip to
     * the Gear tab. The loop refills itself from the rest of the stack. */
    const loop = p.belt.findIndex((e) => this.beltUid(e) === item.uid);
    this.unbindItem(item);
    if (loop >= 0) this.refillBeltLoop(loop, item);
  },

  /* The replacement has to be one nothing else is holding, or refilling one
   * loop would quietly empty another. */
  refillBeltLoop(loop, spent) {
    const p = this.state.player;
    const key = itemStackKey(spent);
    const bound = new Set(p.belt.map((e) => this.beltUid(e)).filter(Boolean));
    const next = p.inventory.find((it) => it && !bound.has(it.uid) && itemStackKey(it) === key);
    if (!next) return;
    if (!next.uid) next.uid = rngIntId();
    p.belt[loop] = next.uid;
  },

  /* WHAT A SCROLL OR A WAND CAN REACH: the nearest living thing in the light,
   * at Firebolt's seven paces — the same search the workings use. Both used to
   * take the nearest monster on the whole FLOOR, seen or not, dead or not, so
   * a Scroll of Flame read in a quiet room burned something twenty tiles off
   * through three walls. */
  itemTarget() {
    return this.damageTargets({ range: ITEM_RANGE })[0] || null;
  },

  scrollFlame(dice) {
    const target = this.itemTarget();
    /* Nothing to burn, nothing spent: the refused-draught law. */
    if (!target) { this.log('The flame finds nothing to burn — the scroll stays rolled.'); return false; }
    const dmg = evaluateDice(dice, this.rngOfTurn());
    this.log('The scroll ignites: the ' + target.t.name + ' burns for ' + dmg + '!');
    target.hp -= dmg;
    target.aggro = true;
    if (target.hp <= 0) this.killMonster(target);
  },

  castWand(item) {
    const p = this.state.player;
    const fx = item.effects || {};
    if ((fx.charges || 0) <= 0) { this.log('The ' + item.name + ' is spent.'); return false; }
    const spell = fx.spell;
    const aimed = spell === 'heal' ? null : this.itemTarget();
    if (spell !== 'heal' && !aimed) {
      this.log('The wand finds nothing in the light to point at — you hold it.');
      return false;
    }
    fx.charges--;
    const r = this.rngOfTurn();
    if (spell === 'heal') {
      /* Wands written before the heal was data still roll the old 1d6+3 —
       * and a healing wand, like a healing touch, favours whoever in reach
       * is worst hurt. */
      const mark = this.healTarget(null);
      const v = this.applyHeal(fx.heal ? evaluateDice(fx.heal, r) : r.d(6) + 3, healFractionForItem(item), mark);
      this.log('The wand warms ' + (mark === p ? 'you' : mark.name) + ': +' + v + ' HP. (' + fx.charges + ' charges)');
    } else {
      const target = aimed;
      const dmg = r.d(6) + 1;
      this.log('The wand of ' + spell + ' lances the ' + target.t.name + ' for ' + dmg + '!');
      target.hp -= dmg;
      target.aggro = true;
      if (spell === 'frost') target.stunned = 1;
      if (target.hp <= 0) this.killMonster(target);
    }
    if (fx.charges <= 0) {
      const idx = p.inventory.indexOf(item);
      if (idx >= 0) p.inventory.splice(idx, 1);
      this.unbindItem(item);
      if (p.equipment.weapon === item) p.equipment.weapon = null;
      this.log('The wand crumbles to ash.');
    }
  },

  /* A worn curse holds. unequip refused to remove one, but equip would happily
   * SWAP one out — so "will not come off" was a door with no wall around it.
   * Failing to shift it is also how a hidden curse announces itself. */
  curseHolds(cur, doing) {
    if (!cur || !cur.cursed) return false;
    const hidden = cur.identified === false;
    this.revealItem(cur);
    this.log(hidden
      ? 'You try to ' + doing + ' — and cannot. The ' + cur.name + ' is cursed! Seek a Draught of Unbinding, or an altar.'
      : 'The cursed ' + cur.name + ' will not come off! Seek a Draught of Unbinding.');
    return true;
  },

  /* Asked of the TEMPLATE as well as the item, because items in old saves —
   * including copies asleep in floor memories as dropped loot — are snapshots
   * from before the rule existed. A stamp-on-load migration missed those:
   * measured, an unflagged sword from a floor drop equipped beside a shield. */
  isTwoHandedItem(it) {
    if (!it) return false;
    if (it.twoHanded) return true;
    const t = it.id ? getItemTemplate(it.id) : null;
    return !!(t && t.twoHanded);
  },

  equip(item, who) {
    const p = who || this.state.player;
    const slot = item.slot;
    if (!WEARABLE_SLOTS.includes(slot)) { this.useItem(item); return; }
    const cur = p.equipment[slot];
    if (this.curseHolds(cur, 'swap it out')) return;

    /* Both hands are both hands: a two-handed weapon and a shield cannot be
     * held at once. Equipping either slings the other to your pack — with a
     * log line, since gear quietly vanishing reads as a bug — and refuses
     * cleanly when the pack is full or a curse has the conflicting hand. */
    if (slot === 'weapon' && this.isTwoHandedItem(item) && p.equipment.shield) {
      const shield = p.equipment.shield;
      if (this.curseHolds(shield, 'free your shield arm')) return;
      if (p.inventory.length >= PACK_LIMIT) { this.log('Your pack is too full to sling the ' + shield.name + '.'); return; }
      p.equipment.shield = null;
      p.inventory.push(shield);
      this.log('Both hands on the ' + item.name + ' — the ' + shield.name + ' goes on your back.');
    }
    if (slot === 'shield' && this.isTwoHandedItem(p.equipment.weapon)) {
      const w = p.equipment.weapon;
      if (this.curseHolds(w, 'put the ' + w.name + ' up')) return;
      if (p.inventory.length >= PACK_LIMIT) { this.log('Your pack is too full to sling the ' + w.name + '.'); return; }
      p.equipment.weapon = null;
      p.inventory.push(w);
      this.log('You sling the ' + w.name + ' to take up the ' + item.name + '.');
    }

    p.equipment[slot] = item;
    const idx = p.inventory.indexOf(item);
    if (idx >= 0) p.inventory.splice(idx, 1);
    this.unbindItem(item, p);   /* worn is not carried: it leaves the belt */
    if (cur) { p.inventory.push(cur); this.log('You swap the ' + cur.name + ' for the ' + item.name + '.'); }
    else { this.log('You ready the ' + item.name + '.'); }
    p.maxpower = this.computeMaxPower(p);
    p.power = Math.min(p.maxpower, p.power);
  },

  unequip(slot, who) {
    const p = who || this.state.player;
    const cur = p.equipment[slot];
    if (!cur) return;
    if (this.curseHolds(cur, 'set it down')) return;
    if (p.inventory.length >= PACK_LIMIT) { this.log('Your pack is full.'); return; }
    p.inventory.push(cur);
    p.equipment[slot] = null;
    p.maxpower = this.computeMaxPower(p);
    p.power = Math.min(p.maxpower, p.power);
    this.log('You set down the ' + cur.name + '.');
  },

  drop(item, who) {
    const p = who || this.state.player;
    const idx = p.inventory.indexOf(item);
    if (idx < 0) return;
    p.inventory.splice(idx, 1);
    this.unbindItem(item, p);
    if (this.currentFloor && this.currentFloor.items) {
      this.currentFloor.items.push({ i: item, x: p.x, y: p.y, auto: false });
      this.rememberDrop(item, p.x, p.y);
    }
    this.log('You drop the ' + item.name + '.');
  },

  /* The belt holds UIDs, not object references. save() is a deep JSON copy, so
   * a reference here survives serialisation as a duplicate object and every
   * identity test against the pack fails the moment the game is reloaded. */
  beltUid(entry) {
    if (!entry) return null;
    return typeof entry === 'string' ? entry : (entry.uid || null);
  },

  beltItem(index, who) {
    const p = who || this.state.player;
    const uid = this.beltUid(p.belt[index]);
    if (!uid) return null;
    return p.inventory.find((it) => it && it.uid === uid) || null;
  },

  unbindItem(item, who) {
    const p = who || this.state.player;
    if (!p || !item || !item.uid) return;
    for (let i = 0; i < p.belt.length; i++) {
      if (this.beltUid(p.belt[i]) === item.uid) p.belt[i] = null;
    }
  },

  setBelt(index, item, who) {
    const p = who || this.state.player;
    if (index < 0 || index >= p.belt.length) return;
    if (!item) { p.belt[index] = null; return; }
    if (p.inventory.indexOf(item) < 0) return;
    if (!item.uid) item.uid = rngIntId();
    this.unbindItem(item, p);   /* one loop per item: binding again moves it */
    p.belt[index] = item.uid;
    this.log('Bound to the belt: ' + item.name + '.');
  },

  /* The first free loop, so binding is one click rather than a puzzle. */
  bindToBelt(item, who) {
    const p = who || this.state.player;
    if (!item) return false;
    if (!item.uid) item.uid = rngIntId();
    if (p.belt.some((e) => this.beltUid(e) === item.uid)) {
      this.log(item.name + ' is already on your belt.');
      return false;
    }
    const free = p.belt.findIndex((x) => !x);
    if (free < 0) { this.log('Your belt is full. Unbind something first.'); return false; }
    this.setBelt(free, item, p);
    return true;
  },

  /* Belt loops were bindable only to null and usable by nothing: four empty
   * boxes rendered on the gear panel for every character ever made. */
  useBeltItem(index) {
    const p = this.state.player;
    if (index < 0 || index >= p.belt.length) return false;
    if (!p.belt[index]) { this.log('That belt loop is empty.'); return false; }
    const item = this.beltItem(index);
    if (!item) {
      p.belt[index] = null;
      this.log('That is no longer on your belt.');
      return false;
    }
    this.useItem(item);
    return true;
  },

  /* The moment a thing stops lying: the true name swaps in, curse and all. */
  revealItem(it) {
    if (!it || it.identified !== false) return false;
    it.identified = true;
    if (it.trueName) { it.name = it.trueName; delete it.trueName; }
    return true;
  },

  /* HANDING SOMETHING OVER. Free while the party is marching — they walk in
   * each other's pockets — but mid-fight it takes a hand in reach: the giver
   * and the taker must stand beside each other. Arranging straps is a free
   * action either way; DRINKING what you were handed still costs the turn of
   * whoever drinks it. */
  giveItem(item, to, from) {
    const giver = from || this.state.player;
    if (!giver || !to || to === giver) return false;
    const idx = giver.inventory.indexOf(item);
    if (idx < 0) { this.log('You are not carrying that.'); return false; }
    if (to.hp <= 0) { this.log(to.name + ' is in no state to carry anything.'); return false; }
    /* Reach matters only IN THE THICK OF IT. The gate used to be the
     * calm radius — nine tiles — so one woken thing across the room, or
     * behind a wall, made the whole company unable to pass a potion down
     * a quiet corridor. What the rule is actually for is stopping a
     * cross-room handoff while blades are out, so it asks the narrow
     * question: is anything hostile close enough to interrupt either of
     * them? If not, hands are free however far apart they stand. */
    const pressed = (this.currentFloor.monsters || []).some((m) =>
      m.hp > 0 && m.aggro && !m.submerged && !(m.stunned > 0) &&
      (dist8(m, giver) <= 2 || dist8(m, to) <= 2));
    if (pressed && dist8(giver, to) > 1) {
      this.log(to.name + ' is not in reach — not with something this close.');
      return false;
    }
    if (to.inventory.length >= PACK_LIMIT) { this.log(to.name + '\'s pack is full.'); return false; }
    giver.inventory.splice(idx, 1);
    this.unbindItem(item, giver);
    to.inventory.push(item);
    this.log(this.nameOf(giver) === 'you'
      ? 'You hand the ' + item.name + ' to ' + to.name + '.'
      : giver.name + ' hands the ' + item.name + ' to ' + this.nameOf(to) + '.');
    return true;
  },

  identifyAll() {
    const named = [];
    const held = this.companyItems();
    for (const it of held) { if (this.revealItem(it)) named.push(it.name); }
    if (named.length) {
      this.log('The letters settle and hold still: ' + named.join('; ') + '.');
      if (held.some((it) => it.cursed)) this.log('Some of what the company carries wishes you ill.');
    } else {
      this.log('You read by touch and firelight — all is known.');
    }
  },

  /* Every pack and every back in the company — the fallen included, their
   * gear travels with the rest. Reading and unbinding welded to the active
   * member was the heal-yourself bug wearing different clothes: a companion's
   * ring had to be handed over, read, and handed back. */
  companyItems() {
    const out = [];
    for (const m of (this.state.party && this.state.party.members) || []) {
      if (!m) continue;
      out.push(...(m.inventory || []), ...Object.values(m.equipment || {}));
    }
    return out.filter(Boolean);
  },

  /* THE COMPANY PURSE. Gold was stored on whichever member held the reins
   * and spent from the same place — which was invisible while the reins
   * never moved, and became "my 2000 gold turned into 25" the moment a
   * chip click could hand them over. Coin belongs to the expedition: one
   * purse, on the party, wherever the reins happen to be. */
  purse() {
    const party = this.state && this.state.party;
    return (party && party.gold) || 0;
  },

  earnGold(n) {
    const party = this.state && this.state.party;
    if (!party || !(n > 0)) return 0;
    party.gold = (party.gold || 0) + Math.round(n);
    return Math.round(n);
  },

  /* Returns false and spends nothing when the purse is short, so no caller
   * can half-pay for anything. */
  spendGold(n) {
    const party = this.state && this.state.party;
    const cost = Math.round(n || 0);
    if (!party || (party.gold || 0) < cost) return false;
    party.gold = (party.gold || 0) - cost;
    return true;
  },

  removeAllCurses() {
    let n = 0;
    /* Lifting a curse also names it: you should know what it was that had you. */
    for (const it of this.companyItems()) {
      if (it.cursed) { this.revealItem(it); it.cursed = false; n++; }
    }
    this.log(n ? 'The curses slip away like sweat (' + n + ').' : 'Nothing is bound to anyone here.');
  },

  /* THE WAY HOME. Climbing out by the stairs is walking the same emptied
   * halls twice — monsters do not respawn, so the trip up is pure toll.
   * Refusals follow the refused-draught law: no scroll spent, no turn. */
  scrollRecall() {
    if (this.inTown()) { this.log('You are already in town.'); return false; }
    if (!this.outOfCombat()) { this.log('Not with something awake this close.'); return false; }
    const p = this.state.player;
    this.log('The words lift off the page and take the company with them.');
    this.enterTown(p.dungeonId);
    return true;
  },

  teleportRandom() {
    const p = this.state.player;
    const floor = this.currentFloor;
    const r = this.rngOfTurn();
    for (let tries = 0; tries < 60; tries++) {
      const nx = r.int(2, W - 3), ny = r.int(2, H - 3);
      const t = floor.tiles[ny][nx];
      if (!isTravelable(t)) continue;
      if (floor.monsters.some((m) => m.x === nx && m.y === ny)) continue;
      p.x = nx; p.y = ny;
      this.log('The world wrenches — you stand somewhere else.');
      this.computeVisibility();
      return;
    }
    this.log('The recall wavers and fails.');
  },
};
