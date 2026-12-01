/* THE COMPANY: the shape of the party on the state, the live accessor onto
 * whoever holds the reins, each member's colour, and the one purse.
 *
 * Split from engine.js so the save code can use it without importing the
 * whole engine; engine.js re-exports all of it, so every existing import
 * still works.
 */

/* How much the pack holds. Named because the Gear tab shows it, and a limit
 * the player only discovers by hitting it is not a limit, it is a surprise. */
export const PACK_LIMIT = 32;

/* THE PARTY.
 *
 * `state.player` stops being a field and becomes the character whose turn it
 * is — an accessor onto the party — so the ninety-odd places in the engine and
 * the seventeen in the UI that read it keep working unchanged while there
 * stops being exactly one of them.
 *
 * It is deliberately NOT enumerable. save() is a JSON round trip of state, and
 * a `player` that serialised alongside the party would come back as a second,
 * divergent copy of the same character — the belt bug of Phase 0 all over
 * again, one level up.
 */
export function installParty(state) {
  if (!state.party || !Array.isArray(state.party.members)) {
    state.party = { members: [], active: 0 };
  }
  if (!(state.party.active >= 0) || state.party.active >= state.party.members.length) {
    state.party.active = 0;
  }
  Object.defineProperty(state, 'player', {
    configurable: true,
    enumerable: false,
    get() {
      const party = this.party;
      if (!party || !party.members.length) return null;
      return party.members[party.active] || null;
    },
    /* Assigning still works, because foundAdventurer does it: it fills the
     * active slot rather than shadowing the accessor with a field. */
    set(who) {
      if (!this.party || !Array.isArray(this.party.members)) this.party = { members: [], active: 0 };
      if (!this.party.members.length) this.party.members.push(who);
      else this.party.members[this.party.active] = who;
    },
  });
  return state;
}

/* THE COMPANY PURSE, and the shim that keeps one truth.
 *
 * Gold sat on each sheet and was spent from whichever sheet held the reins —
 * invisible while the reins never moved, and "my two thousand gold turned
 * into twenty-five" the moment a chip click could hand them over. Coin is
 * the expedition's, so it lives on the party.
 *
 * Every member keeps a `gold` accessor onto that one purse, for the same
 * reason `state.player` is an accessor onto the active member: the model
 * changes underneath while the forty-odd places that read and write
 * `p.gold` keep saying what they meant. Non-enumerable, so save()'s JSON
 * round trip stores the purse ONCE, on the party, and never as a copy per
 * sheet that could drift.
 */
/* A MEMBER'S COLOUR IS THEIRS, NOT THEIR SLOT'S.
 *
 * The tint was taken from the roster index, so dragging a nameplate into
 * a different place in the line repainted half the company — the ring on
 * the map, the chip, the name in the top bar — and the one thing the
 * colours exist to answer ("which of these is which") stopped being
 * answerable. Each member claims the lowest free tint when they join and
 * keeps it for life. */
export function assignTints(state) {
  const list = (state.party && state.party.members) || [];
  const taken = new Set(list.filter(Boolean).map((m) => m.tint).filter((t) => Number.isInteger(t)));
  for (const m of list) {
    if (!m || Number.isInteger(m.tint)) continue;
    let t = 0;
    while (taken.has(t)) t++;
    m.tint = t;
    taken.add(t);
  }
  return state;
}

export function linkPurse(state) {
  const party = state.party;
  if (!party) return state;
  /* Pool whatever the save carried on the sheets, once, before the
   * accessors shadow it — most of it on the old leader, a founding
   * handful on everyone else. No coin lost, none counted twice. */
  let pooled = Number.isFinite(party.gold) ? party.gold : 0;
  for (const m of party.members || []) {
    if (!m) continue;
    const own = Object.getOwnPropertyDescriptor(m, 'gold');
    if (own && 'value' in own) { pooled += own.value || 0; delete m.gold; }
  }
  party.gold = pooled;
  for (const m of party.members || []) {
    if (!m) continue;
    Object.defineProperty(m, 'gold', {
      configurable: true,
      enumerable: false,
      get() { return party.gold || 0; },
      set(v) { party.gold = Math.max(0, Math.round(v || 0)); },
    });
  }
  return state;
}

/* Takes a state from anywhere — freshly built, restored from a save written
 * today, or restored from one written before the party existed — and leaves it
 * with a party and a working accessor. A save from before carries a plain
 * `player` object and no party; that character becomes a party of one. */
export function adoptParty(state) {
  const own = Object.getOwnPropertyDescriptor(state, 'player');
  const legacy = own && 'value' in own ? own.value : null;
  if (own && 'value' in own) delete state.player;
  if (!state.party || !Array.isArray(state.party.members)) {
    state.party = { members: legacy ? [legacy] : [], active: 0 };
  }
  installParty(state);
  assignTints(state);
  return linkPurse(state);
}
