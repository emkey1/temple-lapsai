/* THE UNDERTAKINGS, AND STANDING WITH THE POWERS.
 *
 * Split from engine.js: quests offered, taken, tracked and closed; the
 * company's standing with the seven orders and the rivalries between them.
 * Game methods, installed on its prototype at the foot of engine.js, so
 * `this` is the game exactly as before. The quests themselves — who asks,
 * what for, and what they pay — are data in quests.js.
 */

import { QUESTS, questById, questsFrom, objectiveText } from './quests.js';
import { getFaction, getNPC } from './world.js';
import { getItemTemplate } from './base.js';
import { deepItem } from './dice.js';
import { PACK_LIMIT } from './party.js';

/* What a standing is called, at each step. The ladder is deliberately short:
 * a company climbs it by doing favours, and the repeatable bounties mean the
 * climb never dead-ends for want of a quest to take. */
const STANDING_RANKS = ['a stranger', 'noticed', 'owed a favour', 'a friend of the order', 'one of their own'];

/* WHO DISAGREES WITH WHOM. A favour to one order is an insult to its rival — a
 * company that breaks the toll for the Sisters is not the Drain Toll's friend,
 * and one that strips the hill for the four families is not the Keepers'. The
 * pairs are symmetric, so the rule reads the same from either side, and the
 * standing ledger stops being a ladder you can only climb. The Lore-Weavers
 * keep no account of you, and so keep no quarrel either. */
const RIVALS = {
  'drain-toll': 'drowned-sisters',
  'drowned-sisters': 'drain-toll',
  'carriers-ubtao': 'keepers-coils',
  'keepers-coils': 'carriers-ubtao',
  'tallymen': 'standing-order',
  'standing-order': 'tallymen',
};

/* THE STANDING ORDER'S OWN, by kind: the bones that remember marching orders
 * and the carved guards that stopped waiting. Listed rather than swept up by
 * prop, because the garrison is a specific set of creatures — not everything
 * undead answers to it; the flood's drowned dead are the Sisters' affair. */
const STANDING_ORDER_CREATURES = new Set([
  'skeleton', 'zombie', 'ghoul', 'ghast', 'mummy', 'wraith', 'spectre',
  'living-statue', 'gargoyle',
]);

export const undertakingMethods = {
  /* ---- THE UNDERTAKINGS ----
   *
   * A quest is the company's, like the purse and like what the company
   * knows: it does not live on a sheet, it does not travel with whoever
   * holds the reins, and it survives the death of the member who took it.
   * The ledger is one map on the state:
   *
   *   state.quests[id] = { state: 'active' | 'done', got: n, took: turn }
   *
   * `got` is progress toward the objective. A slay quest counts from the
   * moment it was ACCEPTED — counting kills already made would be a lie
   * the first time somebody takes a quest on a half-cleared floor — and a
   * gather quest reads the packs, so what you are already carrying counts
   * and nothing has to be dropped and picked up again. */
  questLedger() {
    if (!this.state.quests) this.state.quests = {};
    return this.state.quests;
  },

  questState(id) {
    const e = this.questLedger()[id];
    return (e && e.state) || 'unoffered';
  },

  /* What this NPC can put to the player right now: written order, minus
   * anything taken or finished, minus anything still gated. */
  questsOnOffer(npcId) {
    return questsFrom(npcId).filter((q) => {
      if (this.questState(q.id) !== 'unoffered') return false;
      if (q.requires && q.requires.quest && this.questState(q.requires.quest) !== 'done') return false;
      if (q.opens && q.opens.dungeonCleared && !this.isDungeonCleared(q.opens.dungeonCleared)) return false;
      return true;
    });
  },

  acceptQuest(id) {
    const q = questById(id);
    if (!q || this.questState(id) !== 'unoffered') return false;
    this.questLedger()[id] = { state: 'active', got: 0, took: this.turn || 0, parts: {}, seen: [] };
    this.log('Undertaken: ' + q.name + '.');
    this.journal('Took up an undertaking: ' + q.name + '.');
    /* A gather quest reads what is already in the packs; a cleared one reads
     * the chronicle. Both are live, so both are read on the way in. */
    this.refreshQuestProgress();
    return true;
  },

  activeQuests() {
    return QUESTS.filter((q) => this.questState(q.id) === 'active');
  },

  /* THE LEAVES. An objective is one leaf, or a bundle of them under `all`.
   * eachLeaf yields (leaf, key): key is null for a lone objective and the
   * sub-index for a bundled one, so every kind is evaluated in exactly one
   * place whatever shape the quest takes. */
  eachLeaf(q, fn) {
    const o = q.objective || {};
    if (o.kind === 'all' && Array.isArray(o.of)) o.of.forEach((leaf, i) => fn(leaf, i));
    else fn(o, null);
  },

  /* Progress on ONE leaf. Live kinds read the world as it stands — a gather
   * reads the packs, a cleared reads the chronicle — so they never lie about
   * what the company is already carrying or has already done. Counted kinds
   * read the ledger, which only moves when the trigger that owns them fires. */
  leafProgress(q, leaf, key) {
    if (!leaf || !leaf.kind) return 0;
    if (leaf.kind === 'gather') {
      return this.companyItems().filter((it) => it && it.id === leaf.item).length;
    }
    if (leaf.kind === 'cleared') {
      return (leaf.dungeons || []).filter((d) => this.isDungeonCleared(d)).length;
    }
    const e = this.questLedger()[q.id];
    if (!e) return 0;
    if (key === null || key === undefined) return e.got || 0;
    return (e.parts && e.parts[key]) || 0;
  },

  leafTarget(leaf) {
    if (!leaf) return 1;
    /* A delivery is a single act — its `count` is how many goods it takes to
     * make the drop, not how many drops there are. */
    if (leaf.kind === 'deliver') return 1;
    return leaf.count || (leaf.kind === 'cleared' ? (leaf.dungeons || []).length : 0) || 1;
  },

  leafSatisfied(q, leaf, key) {
    return this.leafProgress(q, leaf, key) >= this.leafTarget(leaf);
  },

  questProgressOf(q) {
    const o = q.objective || {};
    /* A bundle reports how many of its leaves are met, so the Undertakings
     * list can say "2 of 3 undertakings" instead of one bare number. */
    if (o.kind === 'all') {
      let n = 0;
      this.eachLeaf(q, (leaf, key) => { if (this.leafSatisfied(q, leaf, key)) n++; });
      return n;
    }
    return this.leafProgress(q, o, null);
  },

  questSatisfied(q) {
    const o = q.objective || {};
    if (o.kind === 'all') {
      let every = true;
      this.eachLeaf(q, (leaf, key) => { if (!this.leafSatisfied(q, leaf, key)) every = false; });
      return every;
    }
    return this.leafSatisfied(q, o, null);
  },

  bumpLeaf(q, key) {
    const e = this.questLedger()[q.id];
    if (!e) return;
    if (key === null || key === undefined) e.got = (e.got || 0) + 1;
    else { if (!e.parts) e.parts = {}; e.parts[key] = (e.parts[key] || 0) + 1; }
  },

  /* Hand over n of an item from across the company's packs — a gather quest's
   * goods at turn-in, a delivery's goods on arrival. Extracted because both
   * need it and only one had it. */
  consumeCompanyItems(itemId, n) {
    let owed = n;
    for (const m of (this.state.party && this.state.party.members) || []) {
      if (!m || owed <= 0) continue;
      for (let i = m.inventory.length - 1; i >= 0 && owed > 0; i--) {
        const it = m.inventory[i];
        if (!it || it.id !== itemId) continue;
        m.inventory.splice(i, 1);
        this.unbindItem(it, m);
        owed--;
      }
    }
  },

  /* Live kinds (gather, cleared) are read off the world, so this only has to
   * run where the packs or the chronicle change — and after a boss falls,
   * since that is the only way `cleared` ever moves. */
  refreshQuestProgress() {
    for (const q of this.activeQuests()) {
      let live = false;
      this.eachLeaf(q, (leaf) => { if (leaf.kind === 'gather' || leaf.kind === 'cleared') live = true; });
      if (live && this.questSatisfied(q)) this.noteQuestReady(q);
    }
  },

  noteQuestReady(q) {
    const e = this.questLedger()[q.id];
    if (!e || e.told) return;
    /* A field-closed undertaking (turnIn: false) needs no return trip: the
     * moment it is satisfied it pays out where the company stands, and `done`
     * is read as narration rather than as the giver's speech. */
    if (!q.turnIn) { this.completeQuest(q.id); return; }
    e.told = true;
    const who = getNPC(q.giver);
    this.log(q.name + ' — what was asked for is in hand' +
      (who ? '. Take it back to ' + who.name + '.' : '.'));
  },

  /* Called where the world changes in ways an objective might care about. */
  questKilled(monsterId) {
    for (const q of this.activeQuests()) {
      let changed = false;
      this.eachLeaf(q, (leaf, key) => {
        const isSlay = leaf.kind === 'slay' && leaf.monster === monsterId;
        const isCull = leaf.kind === 'slayAny' && (leaf.monsters || []).includes(monsterId);
        if (isSlay || isCull) { this.bumpLeaf(q, key); changed = true; }
      });
      if (!changed) continue;
      if (this.questSatisfied(q)) this.noteQuestReady(q);
      else this.log(q.name + ' — ' + objectiveText(q, this.questProgressOf(q)) + '.');
    }
  },

  questReached(dungeonId, floorIdx) {
    for (const q of this.activeQuests()) {
      let changed = false;
      this.eachLeaf(q, (leaf, key) => {
        if (leaf.kind === 'reach' && leaf.dungeon === dungeonId && floorIdx >= (leaf.floor || 0)) {
          const e = this.questLedger()[q.id];
          const cur = (key === null || key === undefined) ? e.got : (e.parts && e.parts[key]);
          if (!cur) { this.bumpLeaf(q, key); changed = true; }
        }
        /* A delivery is a reach that has to arrive carrying enough: the whole
         * consignment is handed over on the spot, not back at a counter. */
        if (leaf.kind === 'deliver' && leaf.dungeon === dungeonId && floorIdx >= (leaf.floor || 0)) {
          const e = this.questLedger()[q.id];
          const cur = (key === null || key === undefined) ? e.got : (e.parts && e.parts[key]);
          const carried = this.companyItems().filter((it) => it && it.id === leaf.item).length;
          if (!cur && carried >= (leaf.count || 1)) {
            this.consumeCompanyItems(leaf.item, leaf.count || 1);
            this.bumpLeaf(q, key);
            changed = true;
            const tpl = getItemTemplate(leaf.item);
            this.log('Delivered: ' + (tpl ? tpl.name : leaf.item) + (leaf.count > 1 ? ' ×' + leaf.count : '') + ', to where it was owed.');
          }
        }
      });
      if (!changed) continue;
      if (this.questSatisfied(q)) this.noteQuestReady(q);
      else this.log(q.name + ' — ' + objectiveText(q, this.questProgressOf(q)) + '.');
    }
  },

  /* An altar gives once, to one member; the undertaking cares about how many
   * DISTINCT altars the rite was kept at, so it keys them and counts each
   * once, whoever set their hands on it. */
  questAltarUsed(altarKey) {
    for (const q of this.activeQuests()) {
      let changed = false;
      this.eachLeaf(q, (leaf, key) => {
        if (leaf.kind !== 'altar') return;
        const e = this.questLedger()[q.id];
        if (!e.seen) e.seen = [];
        if (e.seen.includes(altarKey)) return;
        e.seen.push(altarKey);
        this.bumpLeaf(q, key);
        changed = true;
      });
      if (!changed) continue;
      if (this.questSatisfied(q)) this.noteQuestReady(q);
      else this.log(q.name + ' — ' + objectiveText(q, this.questProgressOf(q)) + '.');
    }
  },

  /* Anything this NPC is owed and can now be paid for. */
  questsToClose(npcId) {
    return this.activeQuests().filter((q) => q.giver === npcId && this.questSatisfied(q));
  },

  /* Undertakings that come from no person — the Black Library writes them on
   * a petition rather than speaking them. Offered where the Library is, not
   * where anyone stands. */
  libraryQuestsOnOffer() {
    return QUESTS.filter((q) => {
      if (q.via !== 'library') return false;
      if (this.questState(q.id) !== 'unoffered') return false;
      if (q.requires && q.requires.quest && this.questState(q.requires.quest) !== 'done') return false;
      if (q.opens && q.opens.dungeonCleared && !this.isDungeonCleared(q.opens.dungeonCleared)) return false;
      if (q.opens && q.opens.dungeonsCleared) {
        if (!q.opens.dungeonsCleared.every((d) => this.isDungeonCleared(d))) return false;
      }
      return true;
    });
  },

  /* Let one go. It returns to the offering rather than vanishing, so it can
   * be taken up again — setting an undertaking aside is not refusing it
   * forever, and the Undertakings list should not be a list you cannot edit. */
  abandonQuest(id) {
    const q = questById(id);
    if (!q || this.questState(id) !== 'active') return false;
    delete this.questLedger()[id];
    const who = getNPC(q.giver);
    this.log('Set aside: ' + q.name + '.' + (who ? ' ' + who.name + ' will ask again.' : ''));
    return true;
  },

  /* STANDING WITH THE POWERS OF THE WORLD.
   *
   * Seven factions were written at depth; five of them now have a person you
   * can actually meet, and every one of them means something — the Codex
   * prints where you stand and what it has bought. The two without a face are
   * the two that never wanted one: the garrison has had no one left to speak
   * for it in four hundred years, and the Weavers keep no account of you.
   *
   * The ledger lives on the STATE, not on a member. This is the seventh time
   * that distinction has mattered — healing, loot, the purse, expedition
   * knowledge, the standing cast, the quests — and the rule has not changed:
   * a company earns a reputation together, and a favour owed to the woman who
   * carried the idols is not owed to her alone. */
  standing(faction) {
    if (!faction) return 0;
    return (this.state.standing && this.state.standing[faction]) || 0;
  },

  /* What they call you, for anything that needs to print it. */
  standingRank(faction) {
    return STANDING_RANKS[Math.min(STANDING_RANKS.length - 1, this.standing(faction))];
  },

  earnStanding(faction, n = 1) {
    if (!faction || !n) return;
    if (!this.state.standing) this.state.standing = {};
    const was = this.standing(faction);
    this.state.standing[faction] = was + n;
    const f = getFaction(faction);
    if (f) {
      const rank = STANDING_RANKS[Math.min(STANDING_RANKS.length - 1, was + n)];
      this.log('Word travels: ' + f.name + ' now count you ' + rank + '.');
      this.journal(f.name + ' count you ' + rank + '.');
    }
    /* A favour to one order is an insult to its rival. */
    const rival = RIVALS[faction];
    const rf = rival ? getFaction(rival) : null;
    if (rf) {
      const rb = this.state.standing[rival] || 0;
      if (rb > 0) {
        const down = Math.max(0, rb - n);
        this.state.standing[rival] = down;
        if (down !== rb) {
          this.log('The ' + rf.name + ' hear of it, and cool toward you — ' + STANDING_RANKS[Math.min(STANDING_RANKS.length - 1, down)] + ' now.');
          this.journal('The ' + rf.name + ' cooled toward the company, for work done at ' + (f ? f.name : faction) + '\u2019s door.');
        }
      }
    }
  },

  rivalsOf(faction) {
    return RIVALS[faction] ? [RIVALS[faction]] : [];
  },

  /* Who a working of this kind answers to — the faction whose door the
   * favour was done at, or null for the quests nobody is behind. */
  factionOfNpc(npcId) {
    const n = npcId && getNPC(npcId);
    return (n && n.faction) || null;
  },

  /* WHAT A STANDING BUYS, for the orders that were written at depth but never
   * meant anything. Three factions already kept their promises (the Carriers'
   * price, the Sisters' channels, the Keepers' survey); these are the rest.
   *
   * Each effect reads the company ledger, like every other standing rule: a
   * favour owed to one delver is owed to the whole company. */

  /* THE TALLYMEN haul you back over the threshold for half your gold, because
   * half is the standing rate and rates are not negotiated. But a friend of
   * the table pays the friend's rate: it bends with standing, and it never
   * reaches nothing, because nothing is not a rate. */
  deathTollShare() {
    const owed = this.standing('tallymen');
    return Math.max(0.15, 0.5 - 0.10 * owed);
  },

  /* The garrison, by kind: the bones that remember marching orders and the
   * carved guards that stopped waiting. Kept as a list, not a prop sweep,
   * because the order is a specific set of creatures and not everything
   * undead answers to it — the flood's drowned dead are the Sisters' affair. */
  standingOrderCreatures() {
    return STANDING_ORDER_CREATURES;
  },

  /* THE STANDING TRUCES. A power you have done right by calls its own
   * creatures off. The Drain Toll would rather bill you than kill you, so
   * their wererat crews let a customer walk. The Standing Order knows its own
   * once the long arrears are closed — you are delivery, and the delivery is
   * made. A truce only stops a creature STARTING something: strike one and it
   * defends itself, as ever. Returns the faction the truce answers to, or
   * null. */
  pacifiedToward(m) {
    const id = m && m.t && m.t.id;
    if (!id) return null;
    if (id === 'wererat' && this.standing('drain-toll') > 0) return 'drain-toll';
    if (STANDING_ORDER_CREATURES.has(id) && this.standing('standing-order') > 0) return 'standing-order';
    return null;
  },

  completeQuest(id) {
    const q = questById(id);
    if (!q || this.questState(id) !== 'active' || !this.questSatisfied(q)) return false;
    /* Gather leaves hand the goods over — the whole company's, since they were
     * the company's to find. A bundle hands over every gather leaf in it; a
     * delivery already changed hands on arrival, so it is not taken twice. */
    this.eachLeaf(q, (leaf) => {
      if (leaf.kind === 'gather') this.consumeCompanyItems(leaf.item, leaf.count || 1);
    });
    /* A repeatable undertaking never leaves the list: it pays, hands over the
     * goods, and reopens at zero, so a faction can be stood with more than once
     * — the whole point of a standing bounty. */
    this.questLedger()[id] = q.repeatable
      ? { state: 'active', got: 0, told: false, took: this.turn || 0, parts: {}, seen: [], times: ((this.questLedger()[id] || {}).times || 0) + 1 }
      : { state: 'done', got: this.questProgressOf(q) };
    /* The favour lands with whoever the undertaking answers to — the order
     * named on it, or the giver's own order standing behind them. */
    this.earnStanding(q.faction || this.factionOfNpc(q.giver));
    const r = q.reward || {};
    if (r.gold) { this.earnGold(r.gold); this.log('Paid: ' + r.gold + ' gold.'); }
    if (r.xp) this.gainXP(r.xp);
    if (r.item) {
      const tpl = this.itemTemplate(r.item);
      const taker = this.state.player;
      if (tpl && taker && taker.inventory.length < PACK_LIMIT) {
        taker.inventory.push(deepItem(tpl));
        this.log('Given: ' + tpl.name + '.');
      }
    }
    this.log('Undertaking closed: ' + q.name + '.');
    this.journal(q.journal || (q.name + ' was seen through.'));
    return true;
  },

  introduceNpc(npcId) {
    const p = this.state.player;
    this.markCompany((m) => {
      if (!m.npcsMet) m.npcsMet = {};
      m.npcsMet[npcId] = true;
    });
    if (this.ui.flagNpcIntroduced) this.ui.flagNpcIntroduced(npcId);
  },
};
