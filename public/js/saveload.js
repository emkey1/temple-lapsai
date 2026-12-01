/* SAVE AND LOAD, and the migrations between them.
 *
 * Split from engine.js. These are Game methods — installed on its prototype
 * (see the foot of engine.js) — so `this` is the game, exactly as before.
 *
 * Two kinds of fix live here, and they are kept apart on purpose:
 *
 *   REPAIRS (repairOnLoad, settleOnLoad) are idempotent and run on every
 *   load, for every member: a number made a number, a both-hands rule
 *   enforced, a maximum recomputed. Running one twice changes nothing.
 *
 *   MIGRATIONS are one-shot changes of shape or of rule, numbered, run in
 *   order and recorded in state.version so none ever runs twice. The save's
 *   version field was written as 2 from the start and never read; it is the
 *   ledger now. To change what a save means, add an entry with the next
 *   number and bump SAVE_VERSION — never edit one that has shipped.
 */

import { CLASSES, abilityMod, XP_FOR_LEVEL, getItemTemplate } from './base.js';
import { GEN_VERSION } from './mapgen.js';
import { adoptParty } from './party.js';

export const SAVE_VERSION = 3;

/* When experience stopped being divided by the size of the company: the
 * commit that removed the split (7b36715), 2026-08-30 13:31:32 UTC. */
export const SPLIT_REMOVED_AT = Date.UTC(2026, 7, 30, 13, 31, 32);

export const MIGRATIONS = [
  {
    to: 3,
    what: 'experience was never meant to be divided: the back pay',
    run(game) {
      /* THE BACK PAY.
       *
       * Experience used to be divided by the size of the company, and the
       * tier bands were never fitted for that — so every save written
       * under the old rule holds a party stranded below the ground it is
       * standing on, with no way out: the monsters that would pay for the
       * levels cannot be beaten at the level the split delivered. Fixing
       * the rule going forward does not rescue a character already stuck.
       *
       * So the split is refunded, once, on load. The leader's lifetime
       * earnings are multiplied by the company they were divided among,
       * and the whole company is brought to the level that buys — the
       * muster's own rule, that a companion stands at the leader's
       * measure. Marked on the state so it can never run twice. */
      /* A save that never had the flag is not necessarily old. Companies
       * founded after the split was removed carried no flag either (newState
       * did not set it), and paying them was the bug. They can be told apart
       * by when they were founded: every save records `created`, and one
       * founded after the rule changed was earning unsplit from its first
       * kill. A save with no `created` at all predates the field, and is old. */
      const bornUnsplit = Number(game.state.created) >= SPLIT_REMOVED_AT;
      if (!game.state.xpUnsplit && bornUnsplit) game.state.xpUnsplit = true;
      if (!game.state.xpUnsplit) {
        game.state.xpUnsplit = true;
        const party3 = game.state.party;
        const roster = ((party3 && party3.members) || []).filter(Boolean);
        const lifetime = (m) => {
          let sum = m.xp || 0;
          for (let l = 1; l < (m.level || 1); l++) sum += XP_FOR_LEVEL(l);
          return sum;
        };
        if (roster.length > 1) {
          const leader = game.state.player || roster[0];
          /* The BEST-TRAVELLED member sets the mark, not whoever happens
           * to hold the reins: a company can be led by a fresh face with
           * veterans behind them, and keying off the leader would refund
           * that company nothing at all. */
          const owed = Math.max(...roster.map(lifetime)) * roster.length;
          /* What that buys, walked up the same ladder gainXP climbs. */
          let target = 1, left = owed;
          while (left >= XP_FOR_LEVEL(target)) { left -= XP_FOR_LEVEL(target); target++; }
          let raised = 0;
          for (const m of roster) {
            while ((m.level || 1) < target) { game.levelUp(m); raised++; }
            if (m === leader) m.xp = left;
            /* A raised character stands up whole: being handed levels at
             * the bottom of a dungeon you cannot leave is no favour if
             * you are still at two hit points. */
            if (m.hp > 0) { m.hp = m.maxhp; m.power = m.maxpower; }
          }
          if (raised) {
            game.log('The ledger is corrected: experience was never meant to be divided by the size of the company. The expedition stands at level ' + target + '.');
            game.journal('The reckoning was recounted — the company came into the levels its work had already earned.');
          }
        }
      }
    },
  },
];

/* Run every migration the save has not seen, in order, and record each. A
 * save with no version at all is from before the field was read: version 2. */
export function runMigrations(game) {
  const state = game.state;
  const from = Number.isInteger(state.version) ? state.version : 2;
  for (const m of MIGRATIONS) {
    if (from >= m.to) continue;
    m.run(game);
    state.version = m.to;
  }
  if (!(state.version >= SAVE_VERSION)) state.version = SAVE_VERSION;
}

/* A SAVE IS A FILE A STRANGER CAN WRITE, and "level": "<img onerror=…>" is
 * valid JSON. The UI prints these numbers into its panels as they are, so a
 * loaded save has every number it carries made a number first. Text (names,
 * flavour) is escaped where it is shown; numbers are made true here. */
function toNum(v, dflt = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : dflt;
}
const MEMBER_NUMBERS = ['level', 'xp', 'hp', 'maxhp', 'power', 'maxpower', 'wounds', 'skillPoints', 'x', 'y', 'floorIdx'];
const MEMBER_TABLES = ['stats', 'buffs', 'buffLevels', 'deepest', 'skills', 'cooldowns'];
const ITEM_NUMBERS = ['value', 'tier', 'count'];
const EFFECT_NUMBERS = ['toHit', 'acBonus', 'charges', 'regen', 'resist', 'undeadResist', 'luck'];
function coerceItemNumbers(it) {
  if (!it || typeof it !== 'object') return;
  for (const k of ITEM_NUMBERS) if (k in it) it[k] = toNum(it[k]);
  const fx = it.effects;
  if (!fx || typeof fx !== 'object') return;
  for (const k of EFFECT_NUMBERS) if (k in fx) fx[k] = toNum(fx[k]);
  if (fx.damage && typeof fx.damage === 'object') {
    for (const k of ['dice', 'sides', 'bonus']) fx.damage[k] = toNum(fx.damage[k], k === 'bonus' ? 0 : 1);
  }
  if (fx.statBonus && typeof fx.statBonus === 'object') {
    for (const k of Object.keys(fx.statBonus)) fx.statBonus[k] = toNum(fx.statBonus[k]);
  }
}
export function coerceMemberNumbers(m) {
  if (!m || typeof m !== 'object') return;
  for (const k of MEMBER_NUMBERS) if (k in m) m[k] = toNum(m[k], k === 'level' ? 1 : 0);
  for (const t of MEMBER_TABLES) {
    const tab = m[t];
    if (!tab || typeof tab !== 'object') continue;
    for (const k of Object.keys(tab)) tab[k] = toNum(tab[k]);
  }
  for (const it of Array.isArray(m.inventory) ? m.inventory : []) coerceItemNumbers(it);
  for (const it of Object.values(m.equipment || {})) coerceItemNumbers(it);
}

export const saveLoadMethods = {
  /* ---- save ---- */
  save() {
    this.snapshotFloor();
    return JSON.parse(JSON.stringify(this.state));
  },

  restore(state) {
    /* Whatever shape it arrives in — a save written today, or one written
     * before there was a party — comes out with a party and a live accessor. */
    this.state = adoptParty(state);
    /* Saves written before floor memory existed simply have none. */
    if (!this.state.floors) this.state.floors = {};
    /* A floor memory says "monster 4 is dead" by index, which only means
     * anything against the generator that produced it. When the generator
     * changes shape, keep the character and forget the floors. */
    if (this.state.genVersion !== GEN_VERSION) {
      /* Everything a memo says by index or by tile is void — but what the
       * company put DOWN exists nowhere else. A dropped item is a real thing,
       * not a fact about the old generator, so it is carried over and laid on
       * the nearest open ground when the floor is next walked. */
      const old = this.state.floors || {};
      const had = Object.keys(old).length;
      const kept = {};
      let carried = 0;
      for (const [key, memo] of Object.entries(old)) {
        const dropped = memo && Array.isArray(memo.dropped) ? memo.dropped.filter((d) => d && d.i) : [];
        if (!dropped.length) continue;
        kept[key] = { killed: [], taken: [], doors: [], dropped, seen: null, charted: null };
        carried += dropped.length;
      }
      this.state.floors = kept;
      this.state.genVersion = GEN_VERSION;
      if (had) {
        this.log('The depths have been re-cut since you were last down. What you mapped is no longer true' +
          (carried ? ' — but what you left lying down there is still there, near where you left it.' : '.'));
      }
    }
    for (const k of ['totalKills', 'created']) this.state[k] = toNum(this.state[k]);
    if (this.state.party) {
      this.state.party.gold = toNum(this.state.party.gold);
      this.state.party.active = Math.max(0, Math.floor(toNum(this.state.party.active)));
    }
    for (const m of ((this.state.party && this.state.party.members) || [])) coerceMemberNumbers(m);
    const p = this.state.player;
    if (p) {
      if (p.hp <= 0) p.hp = 1;   /* a save caught mid-death resumed at zero */
      /* EVERY MEMBER IS REPAIRED, not only whoever held the reins when the
       * save was written. These repairs were written for a game of one and
       * kept reading `p`, so a companion came back from a reload still
       * holding a two-handed sword AND a shield, with wounds of -5 and a
       * maximum power of 99. (The mid-death rule above stays the leader's:
       * a companion at zero is fallen, and a reload must not raise them.) */
      const roster0 = ((this.state.party && this.state.party.members) || []).filter(Boolean);
      for (const m of roster0) this.repairOnLoad(m);
    }
    this.restoreCompany();
    this.currentFloor = null;
    this.dying = false;
  },

  /* One member's load-time repairs: what a save written under an older rule
   * may be carrying, put right for whoever is carrying it. */
  repairOnLoad(p) {
    const who = p === this.state.player ? 'You' : (p.name || 'A companion');
    {
      if (!p.deepest) p.deepest = {};
      if (!Number.isFinite(p.wounds) || p.wounds < 0) p.wounds = 0;
      /* Items in a save are copies of their template as it stood then. A rule
       * added to the template since — two-handedness — is re-stamped by id, and
       * the both-hands invariant is enforced on what the save was carrying. */
      const stamp = (it) => {
        if (!it) return;
        /* Enchanted under the old scheme: the name already says "+3 ... of the
         * Whetstone" but identified is false, so the card would show base
         * stats and an unread rune under a name that has spilled everything.
         * Nothing hidden remains to reveal — mark it read. */
        if (it.identified === false && !it.trueName) it.identified = true;
        if (!it.id) return;
        const t = getItemTemplate(it.id);
        if (t && t.twoHanded) it.twoHanded = true;
      };
      (p.inventory || []).forEach(stamp);
      Object.values(p.equipment || {}).forEach(stamp);
      if (p.equipment && this.isTwoHandedItem(p.equipment.weapon) && p.equipment.shield) {
        p.inventory.push(p.equipment.shield);
        this.log(who + ' cannot hold the ' + p.equipment.weapon.name + ' and the ' + p.equipment.shield.name + ' at once — the shield goes to ' + (who === 'You' ? 'your' : 'the') + ' pack.');
        p.equipment.shield = null;
      }
      if (!p.buffLevels) p.buffLevels = {};
      if (!p.beatsSeen) p.beatsSeen = {};
      if (!p.npcsMet) p.npcsMet = {};
    }
  },

  /* The company-wide half of a load: what is owed or pooled across members,
   * then each member's numbers settled against the rules as they stand. */
  restoreCompany() {
    const p = this.state.player;
    if (!p) return;
    {
      /* Characters from before the Arcanum turn: no background to invent
       * for them, but the learning their levels earned is owed in full. */
      for (const m of (this.state.party && this.state.party.members) || []) {
        if (!m) continue;
        if (!m.skills) m.skills = {};
        if (!Number.isFinite(m.skillPoints)) {
          m.skillPoints = Math.max(0, (m.level || 1) - 1);
          if (m.skillPoints > 0) this.log((m.name || 'A member') + ' has ' + m.skillPoints + ' unspent learning — the stat sheet takes it.');
        }
        /* The blink scroll gave up the name 'Recall' to the scroll that goes
         * home; copies already in a pack take the new name with them. */
        for (const it of m.inventory || []) {
          if (it && it.id === 'scroll-teleport' && it.name === 'Scroll of Recall') it.name = 'Scroll of Blinking';
        }
        /* Turn state is runtime-only — a save written mid-round restores
         * members already "acted", and the first march (and the form-up's
         * free step) skips them for a phantom round. */
        m.turnState = {};
      }
      /* NUMBERED MIGRATIONS run here, in order, once each — where the back
       * pay used to sit inline, so nothing around it moves. */
      runMigrations(this);
      /* Expedition knowledge recorded before it was company-wide sits on
       * whichever sheet was active at the time — the demon fell to the
       * fighter and the town never heard. Pool it, and deal it back out. */
      {
        const members2 = (this.state.party && this.state.party.members) || [];
        const pool = { bossesSlain: {}, visitedDungeons: {}, explored: {}, deepest: {}, beatsSeen: {}, npcsMet: {} };
        for (const m of members2) {
          if (!m) continue;
          Object.assign(pool.bossesSlain, m.bossesSlain || {});
          Object.assign(pool.visitedDungeons, m.visitedDungeons || {});
          Object.assign(pool.explored, m.explored || {});
          Object.assign(pool.beatsSeen, m.beatsSeen || {});
          Object.assign(pool.npcsMet, m.npcsMet || {});
          for (const k in (m.deepest || {})) pool.deepest[k] = Math.max(pool.deepest[k] || 0, m.deepest[k]);
        }
        for (const m of members2) {
          if (!m) continue;
          m.bossesSlain = { ...pool.bossesSlain };
          m.visitedDungeons = { ...pool.visitedDungeons };
          m.explored = { ...pool.explored };
          m.deepest = { ...pool.deepest };
          m.beatsSeen = { ...pool.beatsSeen };
          m.npcsMet = { ...pool.npcsMet };
        }
      }
      for (const m of ((this.state.party && this.state.party.members) || []).filter(Boolean)) this.settleOnLoad(m);
    }
  },

  /* One member's numbers, settled against the rules as they stand now. */
  settleOnLoad(p) {
    const me = p === this.state.player;
    {
      /* A class whose base health was raised should raise it for the character
       * who reported the problem, not only for freshly rolled ones. */
      const c = CLASSES[p.cls];
      if (c && Number.isInteger(p.level)) {
        const floorHp = c.hpBase + Math.max(1, c.hpDie + abilityMod(p.stats.con));
        if (p.maxhp < floorHp) {
          const credit = floorHp - p.maxhp;
          p.maxhp += credit;
          if (p.hp > 0) p.hp = Math.min(p.maxhp, p.hp + credit);
          this.log((me ? 'You are' : (p.name || 'A companion') + ' is') + ' steadier on ' + (me ? 'your' : 'their') + ' feet than you remember. (+' + credit + ' max HP)');
        }
      }
      /* A character part-way to the next level under an older, steeper curve
       * should not have to earn that ground twice. */
      while (Number.isInteger(p.level) && p.xp >= XP_FOR_LEVEL(p.level)) {
        p.xp -= XP_FOR_LEVEL(p.level);
        this.levelUp(p);
      }
      /* Two numbers claimed to be the maximum power: the one stored on the
       * player, which the bar and every "is it full" test read, and the one
       * derived() computes fresh from class, level and gear, which the
       * regeneration clamps to. A save carrying a stale stored one therefore
       * filled past its own brim and showed 26/20. One of them has to be the
       * answer, and it is the derived one. */
      p.maxpower = this.computeMaxPower(p);
      if (!(p.power <= p.maxpower)) p.power = p.maxpower;
      /* Belts used to hold object references, which a JSON round-trip turns
       * into copies that match nothing. Rewrite them as uids. */
      if (Array.isArray(p.belt)) {
        p.belt = p.belt.map((e) => {
          if (!e) return null;
          if (typeof e === 'string') return e;
          if (!e.uid) return null;
          return p.inventory.some((it) => it && it.uid === e.uid) ? e.uid : null;
        });
      }
    }
  },
};
