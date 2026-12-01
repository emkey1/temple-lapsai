/* Temple Lapsai — main.js: UI controller.
 * Owns the DOM/canvas; every engine callback is routed through the `ui` object.
 */

import { Game, rollStats, initialStats, PACK_LIMIT } from './engine.js';
import {
  CLASSES, getTheme, abilityMod, XP_FOR_LEVEL, cls, itemStackKey, getDungeon,
  BACKGROUNDS, backgroundById, SKILLS, skillById, skillDetail,
} from './base.js';
import { T, W, H, doorLeafFacesSouth } from './mapgen.js';
import { QUESTS, objectiveText } from './quests.js';
import { dialogue, NPC_GLYPH } from './npc.js';
import { WORLD, loreBriefing } from './world.js';
import { WEARABLE_SLOTS as WEARABLE, isWorn, abilityReach, monsterTint, PLAYER_GLYPH, partyTint } from './contract.js';
import { PROVIDERS, providerById } from './providers.js';
import {
  sheetForMonster, monsterTokenSpec,
  HERO_LAYERS, HERO_HEADS, parseAnimationDef, parseTilesetDef,
  creatureSheetUrl, creatureDefUrl, heroLayerUrl, heroDefUrl,
  tilesetUrl, tilesetDefUrl, loadImage,
} from './sprites.js';
import { routeTo, attackStations } from './route.js';
import { esc, num } from './html.js';
import { mergeRegistry, sanitizeRegistry, installExpansion as installInto } from './registry.js';
import { memberPortrait, npcPortrait, hashName } from './portraits.js';
import { ISO, isoToScreen, screenToIso, diamondPath, paintOrder, makeViewTest } from './iso.js';
import {
  PRICES, PARTY_LIMIT, shopStock, buyItem, sellPrice, sellItem,
  unreadItems, knownCurses, identifyItem, unbindCurse,
  raiseCost, fallenMembers, raiseMember,
  identifyCost, unbindCost, musterRoster, hireMember, innCost, takeRoom,
  RITES, enchantCost, enchantItem,
  haggleNote,
} from './town.js';
import { itemDescription, abilityHealNote, abilityPowerNote, abilityDamageNote } from './describe.js';
import {
  LEGACY_SLOT, SLOT_PREFIX, newCharId, summarise, rememberCharacter, readCharacter,
  forgetCharacter, markFallen, pickLast, playable, adoptLegacySave, planImport,
  readAccounts, recordAccount, openStore, storeKeys,
} from './roster.js';
import {
  camX, camY, fitCanvas, heroSex, inView, initRenderPrefs,
  invalidateScene, isoCamX, isoCamY, isoZoom, lastTiles, pixelScale,
  rangeRings, renderGame, ringColour, saveRings, setIsoZoom, setViewMode,
  setWallMode, ts, viewH, viewMode, viewW, wallMode,
} from './render.js';

/* ---------------- constants ---------------- */
const REGISTRY_KEY = 'lapsai-registry';
/* Every save, setting and record goes through this one store: the browser's
 * own when it will give one, a memory one when site data is blocked (reading
 * STORE itself throws there, and used to leave a blank page). */
export const STORE = openStore(() => window.localStorage);
/* The game has been renamed before and may be again. Rather than naming the
 * old keys — which would keep a retired name alive in the source — adopt any
 * save or registry left behind under a previous one, then clear it away. */
function migrateLegacyStorage() {
  try {
    for (const suffix of ['-save', '-registry']) {
      const current = suffix === '-save' ? LEGACY_SLOT : REGISTRY_KEY;
      for (const key of storeKeys(STORE)) {
        if (key === current || key.startsWith(SLOT_PREFIX) || !key.endsWith(suffix)) continue;
        const carried = STORE.getItem(key);
        if (carried !== null && STORE.getItem(current) === null) {
          STORE.setItem(current, carried);
        }
        STORE.removeItem(key);
      }
    }
    /* And the single slot the game kept before it kept several becomes the
     * first name in the ledger rather than the thing the next adventurer
     * writes over. Resolve the dungeon's real name here, where the content is
     * in reach — the ledger itself only stores strings. */
    const old = JSON.parse(STORE.getItem(LEGACY_SLOT) || 'null');
    const was = old && old.state && old.state.player;
    const d = was && getDungeon(was.dungeonId);
    adoptLegacySave(STORE, newCharId(Date.now(), Math.random()),
      was ? summarise(was, d && d.name) : null, Date.now());
  } catch (e) { /* private mode, quota, an indifferent browser */ }
}

const $ = (id) => document.getElementById(id);
export const els = {
  canvas: $('game'),
  assetNote: $('asset-note'),
  ctx: $('game').getContext('2d'),
  iniBar: $('initiative-bar'),
  location: $('location'),
  topstatus: $('topstatus'),
  log: $('log'),
  hpFill: $('hp-fill'),
  hpWound: $('hp-wound'),
  hpText: $('hp-text'),
  powFill: $('pow-fill'),
  powText: $('pow-text'),
  overlay: $('overlay'),
  boot: $('boot'),
  saveNote: $('save-note'),
  btnNew: $('btn-new'),
  btnContinue: $('btn-continue'),
  charcreate: $('charcreate'),
  classPicker: $('class-picker'),
  btnReroll: $('btn-reroll'),
  attrGrid: $('attr-grid'),
  classBonus: $('class-bonus'),
  charName: $('char-name'),
  btnEnter: $('btn-enter'),
  statBlock: $('stat-block'),
  abilitiesBlock: $('abilities-block'),
  equipmentBlock: $('equipment-block'),
  inventoryBlock: $('inventory-block'),
  beltBlock: $('belt-block'),
  dungeonCodex: $('dungeon-codex'),
  libraryBlock: $('library-block'),
  libOverlay: $('library-overlay'),
  regionOverlay: $('region-overlay'),
  regionMap: $('region-map'),
  regionSub: $('region-sub'),
  btnRegionClose: $('btn-region-close'),
  libStatus: $('lib-status'),
  libActions: $('lib-actions'),
  libFocus: $('lib-focus'),
  libSource: $('lib-source'),
  oraclePanel: $('oracle-panel'),
  oracleProvider: $('oracle-provider'),
  oracleModel: $('oracle-model'),
  oracleModels: $('oracle-models'),
  oracleBase: $('oracle-base'),
  oracleKey: $('oracle-key'),
  oracleNote: $('oracle-note'),
  btnOracleSave: $('btn-oracle-save'),
  btnOracleTest: $('btn-oracle-test'),
  btnOracleModels: $('btn-oracle-models'),
  btnOracleForget: $('btn-oracle-forget'),
  libResult: $('lib-result'),
  btnLibClose: $('btn-library-close'),
  itemDetail: $('item-detail'),
  death: $('death'),
  deathMsg: $('death-msg'),
  btnResurrect: $('btn-resurrect'),
  btnRoster: $('btn-roster'),
  arrival: $('dungeon-arrival'),
  arrivalTitle: $('arrival-title'),
  arrivalFlavor: $('arrival-flavor'),
  arrivalLevel: $('arrival-level'),
  btnArrivalOk: $('btn-arrival-ok'),
  victory: $('victory'),
  victoryMsg: $('victory-msg'),
  btnVictoryOk: $('btn-victory-ok'),
  dialogue: $('dialogue'),
  dlgName: $('dlg-name'),
  dlgLog: $('dlg-log'),
  dlgInput: $('dlg-input'),
  dlgSend: $('dlg-send'),
  dlgLeave: $('dlg-leave'),
  dlgQuests: $('dlg-quests'),
  viewport: $('viewport'),
  help: $('help'),
  helpKeys: $('help-keys'),
  btnHelp: $('btn-help'),
  btnSaves: $('btn-saves'),
  btnView: $('btn-view'),
  btnHelpClose: $('btn-help-close'),
  partyStrip: $('party-strip'),
  ledger: $('ledger'),
  ledgerList: $('ledger-list'),
  ledgerNote: $('ledger-note'),
  btnLedger: $('btn-ledger'),
  btnLedgerNew: $('btn-ledger-new'),
  btnLedgerImport: $('btn-ledger-import'),
  ledgerImportFile: $('ledger-import-file'),
  btnLedgerClose: $('btn-ledger-close'),
};

/* The one list of controls: the help card is built from it, so what the game
 * tells you and what the game does cannot drift apart. */
const CONTROLS = [
  ['Getting about', [
    ['W A S D  ·  arrows', 'Walk one tile. Walk into a monster to attack it, into a door to open it, into a person to talk.'],
    ['Y U B N  ·  numpad', 'Walk a diagonal — Y and U up, B and N down. The numpad works too, with 5 to wait. You cannot cut a corner where two walls meet.'],
    ['Space  ·  X', 'Wait where you are and let the turn pass.'],
    ['R', 'Rest. Sit until your wounds close and your power comes back, or until something wakes.'],
    ['<  ·  >', 'Stairs. Step onto them to climb or descend — you cannot leave with something at your heels.'],
    ['Mouse', 'Click somewhere seen and the company walks there; click a monster to close and strike; hover to see the route and name what waits. In a fight, one click is one action. Any key takes the reins back.'],
    ['V', 'Turn the view: the isometric scene, or the flat tactical map.'],
    ['+ − · wheel', 'Lean in or out of the scene.'],
    ['T', 'Kneel the walls: every stone cut to a stub, until you raise them again. For when the masonry is in the way of the war.'],
    ['In combat', 'A turn is ground AND a blow: move up to your speed, strike when you choose — the strike, or SPACE, ends the turn. Leaving a monster\'s reach gives it a free blow, except one single careful step. Stand on opposite sides of a thing and you flank it: +2 to hit, for them as for you.'],
  ]],
  ['Reading the dark', [
    ['Anything red', 'Alive, and interested in you. The duller the red the milder the thing — rust and dark red are vermin, bright red and orange are trouble, and something the colour of a hot coal will kill you.'],
    ['@', 'You. Nothing else on the map is drawn this way.'],
    ['Everything else', 'Loot, doors, stairs and people. Nothing you can pick up is ever red.'],
  ]],
  ['Things on the ground', [
    ['G', 'Take what is underfoot. With nothing there, look around instead and see what lies within reach.'],
    ['F', 'Search the walls around you for a hidden seam. Walking into a wall searches that one too.'],
    ['$ ! ? = &  and other glyphs', 'Loot waiting to be picked up. Coins and treasure are taken automatically as you step on them.'],
    ['GEAR panel', 'Every item lists what it actually does under its name. Identical things stack.'],
  ]],
  ['Your character', [
    ['1 – 9', 'Use the matching power from the STAT SHEET.'],
    ['I  ·  E', 'Gear: wear, use, and drop what you are carrying. Right-click an item to drop it.'],
    ['Shift + 1 – 4', 'Use what is on that belt loop. Bind something to the belt with BELT in the gear panel.'],
    ['C', 'Codex: the depths you know about.'],
    ['L', 'The Black Library, where new depths get written.'],
    ['M', 'The region: where you are, and the roads out of it.'],
    ['O  ·  SAVES', 'The ledger, from anywhere in a run: EXPORT an adventurer to a file, or IMPORT one back.'],
    ['Tab', 'Cycle those four panels.'],
  ]],
  ['Talking and dialogs', [
    ['Enter', 'Start the game, or send a line of dialogue.'],
    ['OTHER ADVENTURERS', 'On the title card: everyone you have sent down. Play any of them, EXPORT one to a file, IMPORT one back, or erase one. Whoever went down last is who CONTINUE opens.'],
    ['Esc', 'Leave a conversation.'],
    ['?  ·  H', 'This card.'],
  ]],
];

/* ---------------- state ---------------- */
export let game = null;
let currentTab = 'stats';
/* A member's colour follows the MEMBER. `partyTint` still maps a slot to a
 * hue, but which slot belongs to whom is decided once, when they join, and
 * carried on the character — so redrawing the line does not repaint the
 * company. Falls back to position for anything that predates the field. */
export function tintOf(m, fallbackIdx) {
  const slot = m && Number.isInteger(m.tint) ? m.tint : fallbackIdx;
  return partyTint(slot || 0);
}

/* Which member the sheets show. null follows whoever holds the reins; a
 * number is the player having pinned someone — arranging a companion's straps
 * mid-round is exactly what the strip is for. */
let viewedIdx = null;
let givingUid = null;   /* the pack item mid-hand-over, if any */

export function viewedMember(g) {
  const members = g.state.party.members;
  if (viewedIdx !== null && members[viewedIdx] && members[viewedIdx].hp > 0) return members[viewedIdx];
  return g.state.player;
}
let selClass = 'fighter';
let selBackground = 'unremarked';
let rolled = null;

// Expansion registry merged into every Game; persists locally and is
// re-hydrated from the server on boot.
let registry = {
  items: [],
  monsters: [],
  dungeons: [],
  abilities: [],
};

/* mergeRegistry lives in registry.js, beside the checks it applies. */
function loadRegistry() {
  try {
    const raw = STORE.getItem(REGISTRY_KEY);
    if (raw) registry = sanitizeRegistry(JSON.parse(raw));
  } catch (e) { /* ignore */ }
  return registry;
}
function persistRegistry() {
  try { STORE.setItem(REGISTRY_KEY, JSON.stringify(registry)); } catch (e) { /* ignore */ }
}

function makeGame() {
  const g = new Game({
    registry,
    ui: makeUI(),
    onAllBaseCleared() {
      logLine('The founding chronicle is complete. The Black Library stands ready to write new depths.', 'gold');
    },
  });
  return g;
}

/* ---------------- log ---------------- */
function logLine(text, kind) {
  if (!text) return;
  const d = document.createElement('div');
  d.className = 'l' + (kind ? ' ' + kind : '');
  d.textContent = text;
  els.log.appendChild(d);
  while (els.log.childElementCount > 140) els.log.firstElementChild.remove();
  els.log.scrollTop = els.log.scrollHeight;
}

function logByKind(text) {
  const s = String(text);
  let kind = 'info';
  if (/slain|strike|blast|blows|hit|damage|burn|bite|wound|cursed| slain/i.test(s)) kind = 'combat';
  else if (/gold|treasure|loot|stripped|'gold'/i.test(s)) kind = 'gold';
  else if (/heal|relief|knit|warmth|rest|wise|strong/i.test(s)) kind = 'heal';
  else if (/new|unlock|opened|arrives|remember/i.test(s)) kind = 'good';
  logLine(s, kind);
}

/* ---------------- UI factory (engine -> UI) ---------------- */
function makeUI() {
  const self = {
    log: logByKind,
    /* The handle on window is a dev tool, the way the console always is in a
     * single-player game: it is how a bug report becomes a reproduction. */
    render: (g) => {
      game = g; window.lapsaiGame = g;
      /* The console's window into module scope: what tile a mouse event
       * lands on, and the route the click would take. Debugging surface
       * only — nothing in the game calls this. */
      window.lapsaiUI = { tileFromEvent, routeTo: (x, y) => routeTo(g, x, y), dialogueUp: () => dialogueOpen };
      renderGame(g); renderInitiative(g);
    },
    refreshHud: (g) => renderHud(g),
    refreshStats: (g) => { if (currentTab === 'stats') renderStats(g); },
    setLocation: (s) => { els.location.textContent = s; },
    showFloor: () => {},
    showArrival: (d) => showArrival(d),
    showWelcome: () => showWelcome(),
    openDialogue: (npc) => openDialogue(npc),
    showCamp: (g) => showCamp(g),
    showDeath: (msg) => showDeath(msg),
    showVictory: (run) => showVictoryCard(run),
    showBeat: (beat) => showBeat(beat),
    unlock: (d) => {
      logLine('A new path is opened: ' + d.name + ' — its mouth stands in the Whetstone\u2019s east field.', 'good');
      renderCodex(game);
      renderLibrary(game);
    },
    flagNpcIntroduced: () => { if (currentTab === 'codex') renderCodex(game); },
    prepareTransition: () => { els.topstatus.textContent = '…descending…'; },
    /* WHERE TO COME IN. The stairs remember the deepest floor, which saves
     * re-walking swept halls — but the people who ask things of you live
     * near the entrance, and dropping in four floors below them turned
     * every hand-in into a climb. Ask. */
    askDepth: (d, known, go) => {
      const box = townCard('depth-card', esc(d.name.toUpperCase()),
        'The stairs are known as far as floor ' + (known + 1) + '. The upper halls are swept — but the living are near the door.',
        '<div class="row">' +
          '<button id="btn-depth-deep">DOWN TO FLOOR ' + (known + 1) + '</button>' +
          '<button id="btn-depth-top">IN AT THE ENTRANCE</button>' +
        '</div>', 'NOT YET');
      box.querySelector('#btn-depth-deep').onclick = () => { overlayHideAll(); box.remove(); go(known); };
      box.querySelector('#btn-depth-top').onclick = () => { overlayHideAll(); box.remove(); go(0); };
    },
  };
  return self;
}

/* ---------------- overlays -------------*/
function overlayShow(el) {
  /* One card at a time. Showing a card without hiding the others is what put
   * the Black Library on screen beside a story beat, and four CAMP cards in a
   * row — every path that shows a card comes through here, so the rule belongs
   * here rather than in each of them. */
  for (const card of els.overlay.querySelectorAll('.overlay-card')) {
    if (card !== el) card.classList.add('hidden');
  }
  els.overlay.classList.remove('hidden');
  el.classList.remove('hidden');
}
function overlayHideAll() {
  els.overlay.classList.add('hidden');
  // Query rather than list ids: the camp card is built at runtime, and a card
  // left visible reappears under the next overlay that opens.
  for (const card of els.overlay.querySelectorAll('.overlay-card')) card.classList.add('hidden');
  /* getElementById finds one. Anything that ever managed to build a second
   * town card would leave it on screen forever. */
  for (const card of els.overlay.querySelectorAll('#camp-card, #shop-card, #sage-card, #muster-card')) card.remove();
}

/* Narrative cards queue instead of racing. Arriving in a dungeon, the beat for
 * the floor you land on, and the ending can all want the screen in the same
 * tick — and showArrival and showBeat write to the SAME card, so without this
 * the second silently overwrites the first. */
let cardQueue = [];
let cardShowing = false;
/* The story card on screen. Help, the ledger and the region map can open over
 * it (they hide every other card), and closing them used to leave it hidden
 * with cardShowing still true — so every arrival and beat after that queued
 * behind a card nobody could see, until death cleared the queue. */
let cardEl = null;

/* Put the story card back after something opened over it. Every close path
 * for those cards ends here instead of in a bare overlayHideAll(). */
function resumeOrHide() {
  if (cardShowing && cardEl) { overlayShow(cardEl); return; }
  overlayHideAll();
  canvasFocus();
}

function enqueueCard(render) {
  cardQueue.push(render);
  if (!cardShowing) nextCard();
}

function nextCard() {
  const render = cardQueue.shift();
  if (!render) {
    cardShowing = false;
    cardEl = null;
    overlayHideAll();
    canvasFocus();
    return;
  }
  cardShowing = true;
  overlayHideAll();
  render();
  cardEl = els.overlay.querySelector('.overlay-card:not(.hidden)');
}

function clearCards() {
  cardQueue = [];
  cardShowing = false;
  cardEl = null;
}

function showArrival(d) {
  enqueueCard(() => {
    els.arrivalTitle.textContent = String(d.name || '').toUpperCase();
    els.arrivalFlavor.textContent = d.flavor || '';
    const lv = game && game.levelLabel ? game.levelLabel(d) : '';
    els.arrivalLevel.textContent = lv ? 'Written for a company of ' + lv + '.' : '';
    overlayShow(els.arrival);
  });
}

/* THE FIRST ENTRY. The welcome the game owed a stranger — what the loop is,
 * said once, before the first dungeon says its line. It reuses the arrival
 * card rather than adding a second card to keep in step. */
function showWelcome() {
  enqueueCard(() => {
    els.arrivalTitle.textContent = 'THE FIRST ENTRY';
    els.arrivalFlavor.textContent =
      'You go down for the oldest reason there is: something under the old sanctums is owed, and somebody has to collect. ' +
      'Descend, take what you can carry, and climb back to the Whetstone — the Provisioner buys what you haul up, the Lector reads what you dare not, and the inn mends what resting will not. ' +
      'Clear the boss at the bottom of each of the three sanctums and the founding account is settled. ' +
      'Everything hostile is drawn in red; nothing worth taking is. Press ? for the keys whenever you want them.';
    els.arrivalLevel.textContent = '';
    overlayShow(els.arrival);
  });
}

function showBeat(beat) {
  if (!beat) return;
  enqueueCard(() => {
    els.arrivalTitle.textContent = String(beat.title || 'THE DARK SPEAKS');
    els.arrivalFlavor.textContent = beat.text || '';
    els.arrivalLevel.textContent = '';
    overlayShow(els.arrival);
  });
}

function showHelp() {
  els.helpKeys.innerHTML = CONTROLS.map(([group, rows]) =>
    '<h3 class="pane">' + group + '</h3><table class="keys">' +
    rows.map(([k, what]) => '<tr><td class="k"><kbd>' + k + '</kbd></td><td class="v">' + what + '</td></tr>').join('') +
    '</table>').join('');
  overlayShow(els.help);
  helpOpen = true;
}

function buildVictory(run) {
  const c = CLASSES[run.cls] || CLASSES.fighter;
  els.victoryMsg.innerHTML =
    '<p class="flavor">Three sanctums are quiet. Whatever was owed down there, you have collected on it, ' +
    'and the dark has learned your name well enough to stop using it.</p>' +
    '<table class="stats">' +
    '<tr><td class="k">Name</td><td class="v">' + esc(run.name) + '</td></tr>' +
    '<tr><td class="k">Standing</td><td class="v">' + esc(c.name) + ', level ' + run.level + '</td></tr>' +
    '<tr><td class="k">Purse</td><td class="v">' + run.gold + ' gp</td></tr>' +
    '<tr><td class="k">Slain</td><td class="v">' + run.kills + '</td></tr>' +
    '</table>' +
    '<p class="flavor">The Black Library is open to you now. Ask it for somewhere new to die.</p>';
}

function showVictoryCard(run) {
  /* The account is closed: lay it in the Hall so the run outlives the save it
   * was played in. */
  recordAccount(STORE, {
    name: run.name, cls: run.cls, level: run.level, gold: run.gold,
    kills: run.kills, cleared: run.cleared, deepest: run.deepest,
    party: run.party, won: true, when: Date.now(),
  });
  enqueueCard(() => { buildVictory(run); overlayShow(els.victory); });
}

function showDeath(msg) {
  clearCards();
  /* Recorded on the ledger rather than in the save, which is deliberately not
   * written on the killing blow. Rising again clears it, and so does opening
   * the record from the ledger — at the same price. */
  markFallen(STORE, charId, true);
  overlayHideAll();
  els.deathMsg.textContent = msg || 'You were laid low in the dark.';
  overlayShow(els.death);
}

/* THE WHETSTONE. Camp grew a town around it: the Provisioner buys and sells,
 * the Lector reads and unbinds, and gold finally has somewhere to go besides
 * the resurrection ledger. The card is rebuilt on every open so the purse and
 * the shelves are always current. */
function townCard(id, title, sub, bodyHtml, backLabel, face) {
  for (const old of els.overlay.querySelectorAll('#' + id)) old.remove();
  const box = document.createElement('div');
  box.id = id;
  box.className = 'overlay-card';
  box.innerHTML = (face ? '<img class="portrait-md" src="' + face + '" alt="">' : '') +
    '<h2>' + title + '</h2><p class="sub">' + sub + '</p>' + bodyHtml +
    '<div class="row"><button class="mini" data-town-back>' + backLabel + '</button></div>';
  els.overlay.appendChild(box);
  overlayShow(box);
  /* Every card gets a WORKING way back from birth; callers with somewhere
   * specific to go override this. The inn shipped without wiring its own,
   * and with the movement keys refused behind a card, the only way back
   * to the street was a page reload. */
  box.querySelector('[data-town-back]').onclick = () => {
    box.remove();
    if (game && game.inTown && game.inTown()) { overlayHideAll(); canvasFocus(); }
    else if (game) showCamp(game);
    else overlayHideAll();
  };
  return box;
}

function purseLine(g) {
  /* ONE PURSE for the company: it does not change hands when the reins
   * do, and the picker below chooses a PACK, never a wallet. */
  return '<div class="lib-status">Your purse: ' + g.purse() + ' gold.</div>';
}

function showCamp(g) {
  const company = g.state.party.members.filter(Boolean)
    .map((m) => esc(m.name) + ' <span class="tiny">' + esc((CLASSES[m.cls] || {}).name || m.cls) + ' ' + m.level +
      (m.hp <= 0 ? ' · fallen' : '') + '</span>').join(' &nbsp;·&nbsp; ');
  const box = townCard('camp-card', 'THE WHETSTONE',
    'Lamplight on wet cobbles, a ledger open on a table, and the stairs down. Nothing here is ancient — it is only poor.',
    purseLine(g) +
    '<div class="lib-status">The company: ' + company + '</div>' +
    '<div class="row">' +
      '<button id="btn-town-shop">THE PROVISIONER</button>' +
      '<button id="btn-town-sage">THE LECTOR</button>' +
      '<button id="btn-town-muster">THE MUSTER</button>' +
    '</div>' +
    '<h3 class="pane">THE STAIRS DOWN</h3><div id="camp-list"></div>',
    'ROAM AGAIN');
  const list = box.querySelector('#camp-list');
  for (const d of g.availableDungeons()) {
    const b = document.createElement('button');
    b.textContent = (g.isDungeonCleared(d.id) ? '[DONE] ' : '') + d.name + ' · ' + d.floors + ' floors';
    b.style.margin = '3px';
    b.onclick = () => { overlayHideAll(); box.remove(); g.enterDungeon(d.id); };
    list.appendChild(b);
  }
  box.querySelector('#btn-town-shop').onclick = () => { box.remove(); showShop(g); };
  box.querySelector('#btn-town-sage').onclick = () => { box.remove(); showSage(g); };
  box.querySelector('#btn-town-muster').onclick = () => { box.remove(); showMuster(g); };
  box.querySelector('[data-town-back]').onclick = () => { overlayHideAll(); box.remove(); g.loadFloor(g.state.player.floorIdx, 'keep'); };
}

function showShop(g, sellIdx) {
  const p = g.state.player;
  const party = g.state.party.members;
  if (sellIdx === undefined || !party[sellIdx]) sellIdx = Math.max(0, party.indexOf(p));
  const seller = party[sellIdx];
  const stock = shopStock(g).map((r) =>
    '<div class="eq-row"><span class="i-name">' + esc(r.name) + '</span>' +
    '<button data-buy="' + esc(r.id) + '"' + (g.purse() < r.price ? ' disabled' : '') + '>BUY · ' + r.price + ' gp</button></div>').join('');
  /* Whose pack is on the scale: any member's, the fallen included — their
   * gear travels with the company. The coin still lands in the purse at
   * the counter. */
  const chips = party.map((m, i) => m
    ? '<button class="mini" data-seller="' + i + '"' + (i === sellIdx ? ' disabled' : '') +
      ' style="color:' + tintOf(m, i) + ';border-color:' + tintOf(m, i) + '">' +
      esc(m.name) + (m.hp > 0 ? '' : ' †') + '</button>'
    : '').join(' ');
  /* Grouped like the pack: eight healing draughts are one row — sell one,
   * or the lot at once. Same stack key means same price, so the lot is
   * plain multiplication. */
  const groups = stackInventory(seller.inventory || []);
  const goods = groups.map((grp, gi) => {
    const it = grp.item, n = grp.indices.length;
    const price = sellPrice(it, g);
    return '<div class="eq-row"><span class="i-name' + (it.cursed && it.identified !== false ? ' cursed' : '') + '">' +
      esc(it.name) + (n > 1 ? ' <span class="tiny">×' + n + '</span>' : '') + '</span>' +
      '<span><button data-sell="' + gi + '">SELL' + (n > 1 ? ' 1' : '') + ' · ' + price + ' gp</button>' +
      (n > 1 ? ' <button data-sell-all="' + gi + '">ALL · ' + (price * n) + ' gp</button>' : '') + '</span></div>';
  }).join('');
  const box = townCard('shop-card', 'THE PROVISIONER',
    'Shelves of what the dungeon is stingy with, and a scale that weighs what you hauled up.',
    purseLine(g) +
    (haggleNote(g) ? '<div class="lib-status">' + esc(haggleNote(g)) + '</div>' : '') +
    /* WHOSE PACK IS ON THE SCALE, decided before anything is read: the
     * picker sat in the GOODS header, below a shelf long enough to push
     * it off the card. It belongs at the top, where a choice is made. */
    (party.length > 1 ? '<div class="picker"><span class="tiny">On the scale:</span> ' + chips + '</div>' : '') +
    '<h3 class="pane">FOR SALE</h3><div class="scrolly" style="max-height:170px">' + stock + '</div>' +
    '<h3 class="pane">GOODS <span class="tiny">' + esc(seller.name) + '\u2019s pack</span></h3>' +
    '<div class="scrolly" style="max-height:170px">' +
      (goods || '<div class="tiny">' + (seller === p ? 'You carry' : esc(seller.name) + ' carries') + ' nothing worth weighing.</div>') + '</div>',
    'BACK TO THE STREET', npcPortrait('provisioner', 'female'));
  box.addEventListener('click', (e) => {
    const buy = e.target.closest('[data-buy]');
    if (buy) { buyItem(g, buy.dataset.buy, seller); saveGame(); renderHud(g); renderStats(g); box.remove(); showShop(g, sellIdx); return; }
    const who = e.target.closest('[data-seller]');
    if (who) { box.remove(); showShop(g, Number(who.dataset.seller)); return; }
    const all = e.target.closest('[data-sell-all]');
    if (all) {
      const grp = stackInventory(seller.inventory || [])[Number(all.dataset.sellAll)];
      if (grp) {
        /* The objects first, then the selling — each sale reshuffles the
         * indices under the group. */
        for (const it of grp.indices.map((i) => seller.inventory[i])) sellItem(g, it, seller);
      }
      saveGame(); renderHud(g); box.remove(); showShop(g, sellIdx); return;
    }
    const sell = e.target.closest('[data-sell]');
    if (sell) {
      const grp = stackInventory(seller.inventory || [])[Number(sell.dataset.sell)];
      if (grp) sellItem(g, grp.item, seller);
      saveGame(); renderHud(g); box.remove(); showShop(g, sellIdx);
    }
  });
  box.querySelector('[data-town-back]').onclick = () => {
    box.remove();
    /* From the walkable town you step back onto the green; the camp card
     * only exists where the town does not. */
    if (g.inTown && g.inTown()) { overlayHideAll(); canvasFocus(); } else showCamp(g);
  };
}

function showMuster(g) {
  const p = g.state.player;
  const full = g.state.party.members.length >= PARTY_LIMIT;
  const rows = full
    ? '<div class="tiny">The company is full — ' + PARTY_LIMIT + ' is as many as the stairs allow.</div>'
    : musterRoster(g).map((r) =>
        '<div class="eq-row"><span class="i-name"><b>' + esc(r.name) + '</b> <span class="tiny">' + esc(r.desc) + '</span></span>' +
        '<button data-hire="' + esc(r.id) + '"' + (g.purse() < r.cost ? ' disabled' : '') + '>HIRE · ' + r.cost + ' gp</button></div>').join('');
  const box = townCard('muster-card', 'THE MUSTER',
    'Sword-arms and scholars between engagements, seasoned to your own measure and priced for it.',
    purseLine(g) + '<div class="scrolly" style="max-height:280px">' + rows + '</div>',
    'BACK TO THE STREET', npcPortrait('muster', 'female'));
  box.addEventListener('click', (e) => {
    const hire = e.target.closest('[data-hire]');
    if (!hire) return;
    hireMember(g, hire.dataset.hire);
    saveGame(); renderHud(g); renderStats(g);
    box.remove(); showMuster(g);
  });
  box.querySelector('[data-town-back]').onclick = () => {
    box.remove();
    /* From the walkable town you step back onto the green; the camp card
     * only exists where the town does not. */
    if (g.inTown && g.inTown()) { overlayHideAll(); canvasFocus(); } else showCamp(g);
  };
}

function showInn(g) {
  const box = townCard('inn-card', 'THE DROWNED LANTERN',
    'Three rooms, one price, and the lamps kept lit until morning. The lantern over the door was pulled from the flooded floor.',
    purseLine(g) +
    '<div class="row"><button id="btn-inn-room">A ROOM FOR THE NIGHT · ' + innCost(g) + ' gp</button></div>' +
    '<div class="tiny">Beds and board: the whole company wakes healed, rested, and mended — wounds and all.</div>',
    'BACK TO THE STREET', npcPortrait('innkeep', 'male'));
  box.querySelector('#btn-inn-room').onclick = () => {
    if (takeRoom(g)) {
      saveGame();
      renderHud(g);
      renderStats(g);
      box.remove();
      showInn(g);
    }
  };
}

/* THE HIGH CROSSING. The toll is real — pay it and the road opens, or wade the
 * ford for nothing. A counter has no conversation, so the card carries the
 * toll-man's own voice. */
function showToll(g, npc) {
  const paid = !!(g.currentFloor && g.currentFloor.tollPaid);
  const cost = g.tollCost();
  const poor = g.purse() < cost;
  const body = paid
    ? purseLine(g) + '<div class="tiny">Paid. The crossing is open and the road ahead charted; the toll-man has stepped aside.</div>'
    : purseLine(g) +
      '<div class="tiny">The toll is <b>' + cost + ' gp</b>: a dry crossing, and the road ahead shown plain.</div>' +
      '<div class="row"><button id="btn-pay-toll"' + (poor ? ' disabled' : '') + '>PAY THE TOLL · ' + cost + ' GP</button></div>' +
      '<div class="tiny">' + (poor ? 'Your purse is light. The ford is right there, and free, if colder.' : 'Or wade the ford for nothing. He will not stop you; he only watches.') + '</div>';
  const box = townCard('toll-card', 'THE HIGH CROSSING',
    (npc && npc.intro) || 'A toll-man stands where the road crosses the water.',
    body, 'WALK AWAY', npcPortrait((npc && npc.id) || 'tollman', (npc && npc.sex) || 'male'));
  const btn = box.querySelector('#btn-pay-toll');
  if (btn) btn.onclick = () => {
    if (g.payToll()) { saveGame(); renderHud(g); renderStats(g); box.remove(); showToll(g, npc); }
  };
}

function showSage(g) {
  const unread = unreadItems(g);
  /* The Lector READS. The loosening moved up the lane to the Little
   * Temple — a reader who also unbinds is a temple with worse lighting. */
  const cursed = knownCurses(g);
  const rows =
    unread.map((it, i) =>
      '<div class="eq-row"><span class="i-name mag">' + esc(it.name) + '</span>' +
      '<button data-read="' + i + '">READ · ' + identifyCost(g) + ' gp</button></div>').join('');
  const known = cursed.length
    ? '<div class="tiny">Of the curses you carry: “not my trade any longer — take them up the lane, the vicar rings them loose.”</div>'
    : '';
  /* THE BACK ROOM. The reader also deepens what a thing already is, for gold,
   * and the price climbs each time it is laid again — a build bought a rite at
   * a time. */
  const wearable = g.companyItems().filter((it) => it && it.identified !== false && RITES.some((r) => r.on(it)));
  const forge = wearable.length
    ? '<h3 class="pane">THE BACK ROOM <span class="tiny">a rite, a coin, a keener thing</span></h3>' +
      '<div class="scrolly" style="max-height:200px">' + wearable.map((it, i) => {
        const opts = RITES.filter((r) => r.on(it)).map((r) => {
          const cost = enchantCost(it, g, r);
          return '<button data-enchant="' + i + '|' + r.id + '"' + (g.purse() < cost ? ' disabled' : '') + '>' +
            esc(r.name) + ' · ' + cost + ' gp</button>';
        }).join(' ');
        return '<div class="eq-row"><span class="i-name">' + esc(it.name) + '</span> ' + opts + '</div>';
      }).join('') + '</div>'
    : '';
  const box = townCard('sage-card', 'THE LECTOR',
    'A reader of runes who has outlived four of the things people brought in to be read.',
    purseLine(g) +
    (haggleNote(g) ? '<div class="lib-status">' + esc(haggleNote(g)) + '</div>' : '') +
    '<div class="scrolly" style="max-height:280px">' +
      (rows || '<div class="tiny">Nothing you carry has anything left to tell.</div>') + '</div>' + known + forge,
    'BACK TO THE STREET', npcPortrait('lector', 'male'));
  box.addEventListener('click', (e) => {
    const read = e.target.closest('[data-read]');
    if (read) { identifyItem(g, unread[Number(read.dataset.read)]); saveGame(); renderHud(g); if (currentTab === 'gear') renderGear(g); box.remove(); showSage(g); return; }
    const ench = e.target.closest('[data-enchant]');
    if (ench) {
      const [i, riteId] = ench.dataset.enchant.split('|');
      if (enchantItem(g, wearable[Number(i)], riteId)) {
        saveGame(); renderHud(g); if (currentTab === 'gear') renderGear(g);
        box.remove(); showSage(g);
      }
    }
  });
  box.querySelector('[data-town-back]').onclick = () => {
    box.remove();
    /* From the walkable town you step back onto the green; the camp card
     * only exists where the town does not. */
    if (g.inTown && g.inTown()) { overlayHideAll(); canvasFocus(); } else showCamp(g);
  };
}

/* THE LITTLE TEMPLE: a bell, a basin, and the loosening of what the dark
 * ties on. The vicar works through every pack and back in the company —
 * the same law as the Lector's ledger. */
function showTemple(g) {
  const cursed = knownCurses(g);
  /* The bell answers two kinds of trouble: what is bound, and who is
   * beyond binding. A single companion falling used to have no answer at
   * all — the inn mends only the living. */
  const fallen = fallenMembers(g);
  const raises = fallen.map((m, i) =>
    '<div class="eq-row"><span class="i-name"><b>' + esc(m.name) + '</b> <span class="tiny">' +
    esc((CLASSES[m.cls] || {}).name || m.cls) + ' ' + m.level + ' · fallen</span></span>' +
    '<button data-raise="' + i + '"' + (g.purse() < raiseCost(m) ? ' disabled' : '') +
    '>RAISE · ' + raiseCost(m) + ' gp</button></div>').join('');
  const rows = cursed.map((it, i) =>
    '<div class="eq-row"><span class="i-name cursed">' + esc(it.name) + '</span>' +
    '<button data-unbind="' + i + '">UNBIND · ' + unbindCost(g) + ' gp</button></div>').join('');
  const box = townCard('temple-card', 'THE LITTLE TEMPLE',
    'Candle-smoke and old stone. The vicar reads nothing and asks nothing; she rings the bell, and what has hold of a thing lets go.',
    purseLine(g) +
    (raises ? '<h3 class="pane">THE FALLEN</h3><div class="scrolly" style="max-height:150px">' + raises + '</div>' : '') +
    '<h3 class="pane">WHAT IS BOUND</h3>' +
    '<div class="scrolly" style="max-height:200px">' +
      (rows || '<div class="tiny">Nothing the company carries is bound. The bell stays still.</div>') + '</div>',
    'BACK TO THE STREET', npcPortrait('vicar', 'female'));
  box.addEventListener('click', (e) => {
    const up = e.target.closest('[data-raise]');
    if (up) {
      raiseMember(g, fallen[Number(up.dataset.raise)]);
      saveGame(); renderHud(g); renderStats(g); renderGame(g);
      box.remove(); showTemple(g);
      return;
    }
    const un = e.target.closest('[data-unbind]');
    if (un) { unbindCurse(g, cursed[Number(un.dataset.unbind)]); saveGame(); renderHud(g); if (currentTab === 'gear') renderGear(g); box.remove(); showTemple(g); }
  });
}

/* ---------------- character creation ---------------- */
/* The preview's stats: the roll with the class laid on, and the past laid on
 * after it — so clicking a background MOVES the numbers. The real character
 * gets the same treatment in engine.applyBackground; the creation path below
 * passes the class-adjusted roll and lets the engine add the background, so
 * the adjustment lands exactly once. */
function appliedStats(s, clsId, bgId) {
  const c = CLASSES[clsId] || CLASSES.fighter;
  const bg = bgId ? backgroundById(bgId) : null;
  const out = {};
  for (const k of ['str', 'dex', 'con', 'int', 'wis', 'cha']) {
    out[k] = Math.max(3, Math.min(18, (s[k] || 10) + (c.statAdj[k] || 0) + ((bg && bg.statAdj[k]) || 0)));
  }
  return out;
}

function paintClassPicker() {
  els.classPicker.innerHTML = '';
  for (const id of ['fighter', 'thief', 'mage', 'cleric']) {
    const c = CLASSES[id];
    const el = document.createElement('div');
    el.className = 'class-opt' + (id === selClass ? ' sel' : '');
    el.innerHTML = '<b>' + c.name + '</b> <span class="tiny">' + c.glyph + '</span><div class="d">' + c.desc + '</div>';
    el.onclick = () => { selClass = id; paintClassPicker(); paintAttrs(); };
    els.classPicker.appendChild(el);
  }
}

/* Who you were before the stairs: every past trades something away, and
 * the card says exactly what. */
function bgLine(bg) {
  const adj = Object.entries(bg.statAdj || {})
    .map(([k, v]) => k.toUpperCase() + ' ' + (v > 0 ? '+' : '') + v).join(', ');
  const perk = bg.perks.skill ? '+1 ' + (skillById(bg.perks.skill) || {}).name
    : bg.perks.sight ? 'sees further'
    : bg.perks.goldMul ? 'finds more coin'
    : bg.perks.regen ? 'mends quicker'
    : bg.perks.undeadResist ? 'the unhallowed bite shallower'
    : '';
  return [adj, perk].filter(Boolean).join(' · ');
}

function paintBgPicker() {
  const box = document.getElementById('bg-picker');
  if (!box) return;
  box.innerHTML = '';
  for (const bg of BACKGROUNDS) {
    const el = document.createElement('div');
    el.className = 'class-opt' + (bg.id === selBackground ? ' sel' : '');
    const line = bgLine(bg);
    el.innerHTML = '<b>' + bg.name + '</b>' + (line ? ' <span class="tiny">' + line + '</span>' : '') +
      '<div class="d">' + bg.blurb + '</div>';
    el.onclick = () => { selBackground = bg.id; paintBgPicker(); paintAttrs(); };
    box.appendChild(el);
  }
}

function paintAttrs() {
  const c = CLASSES[selClass] || CLASSES.fighter;
  const eff = rolled ? appliedStats(rolled, selClass, selBackground) : initialStats(selClass);
  els.attrGrid.innerHTML = '';
  const KEY = { str: 'STR', dex: 'DEX', con: 'CON', int: 'INT', wis: 'WIS', cha: 'CHA' };
  for (const k of ['str', 'dex', 'con', 'int', 'wis', 'cha']) {
    const el = document.createElement('div');
    el.className = 'lbl';
    const m = abilityMod(eff[k]);
    el.innerHTML = KEY[k] + ' <span class="mod">' + (m >= 0 ? '+' : '') + m + '</span><b>' + eff[k] + '</b>';
    els.attrGrid.appendChild(el);
  }
  const hpDie = Math.max(1, c.hpDie + abilityMod(eff.con));
  els.classBonus.textContent =
    'HP ' + (c.hpBase + hpDie) + ' · base AC ' + (10 + c.acBonus) + ' · to-hit ' + (c.toHitBonus >= 0 ? '+' : '') + c.toHitBonus +
    ' · melee ' + c.dmgBonus + ' · power ' + c.powerBase + (c.powerPerInt ? '+INT' : c.powerPerChr ? '+CHA' : '') +
    ' · start: ' + c.weapon;
}

function beginCreate() {
  overlayHideAll();
  /* A fresh record. Without this, rolling someone new saved over whoever the
   * last save belonged to — which is the whole of what this replaces. */
  charId = null;
  rolled = rollStats();
  paintClassPicker();
  paintBgPicker();
  paintAttrs();
  els.charName.value = '';
  overlayShow(els.charcreate);
  setTimeout(() => els.charName.focus(), 30);
}

function doEnter() {
  const name = (els.charName.value || '').trim();
  if (!name) { els.charName.focus(); return; }
  /* Class only, deliberately: foundAdventurer lays the background on top, so
   * the adjustment lands exactly once. The preview above adds both to show it. */
  const eff = appliedStats(rolled, selClass);
  overlayHideAll();
  const g = makeGame();
  g.foundAdventurer(name, selClass, eff, selBackground);
  logLine('The shadows part for ' + name + ', a ' + CLASSES[selClass].name + ' of the expedition.', 'good');
  startGame(g);
  saveGame();
}

function startGame(g) {
  game = g;
  els.boot.classList.add('hidden');
  els.topstatus.textContent = g.state.player.name + ' · Lv ' + g.state.player.level;
  fitCanvas();
  g.computeVisibility();
  renderAll(g);
  setTab('stats');
  canvasFocus();
}

/* ---------------- tabs ---------------- */
function setTab(tab, force) {
  currentTab = tab;
  document.querySelectorAll('#sheets-tabs .tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === tab));
  for (const id of ['tab-stats', 'tab-gear', 'tab-codex', 'tab-library']) {
    $(id).classList.toggle('active', id === 'tab-' + tab);
  }
  if (!game) return;
  if (tab === 'stats') renderStats(game);
  else if (tab === 'gear') renderGear(game);
  else if (tab === 'codex') renderCodex(game);
  else renderLibrary(game);
}

function renderAll(g) {
  renderGame(g);
  renderHud(g);
  renderStats(g);
  renderGear(g);
  renderCodex(g);
  renderLibrary(g);
}

/*__UI2__*/

/* ---------------- the mouse ----------------
 *
 * Click a tile the party has seen and they walk there; click a monster and
 * they walk to it and strike; click a townsfolk and they walk over and talk;
 * click your own feet and you loot them. Hovering previews the route as a
 * line of dots and names what the cursor rests on. The keyboard loses
 * nothing — any keypress cancels the walk and takes over.
 *
 * Out of combat a click walks the whole route, one round per step, on a
 * short leash: the walk stops the moment combat starts, anyone loses blood,
 * a card comes up, or the floor changes underfoot. In combat a click is one
 * action — one step, or one swing — because walking across a fight on
 * autopilot is how autopilots die. */

export let hoverTile = null;   /* {x, y} under the cursor, in floor coordinates */
export let hoverPath = null;   /* the previewed route to it, or null */
let walkDest = null;    /* where the click is taking the company */
export let walkPath = null;    /* the route being walked — recomputed every tick, kept for the dots */
let walkTimer = null;
let walkLastLen = Infinity;   /* the stall breaker: a walk that stops shrinking is going nowhere */
let walkStall = 0;

function cancelWalk() {
  walkPath = null;
  walkDest = null;
  walkLastLen = Infinity;
  walkStall = 0;
  if (walkTimer) { clearTimeout(walkTimer); walkTimer = null; }
}

function tileFromEvent(e) {
  if (!game || !game.currentFloor) return null;
  /* Mouse coordinates arrive in screen pixels, and the page is drawn under
   * `html { zoom }` — so measure the canvas as the mouse sees it and scale
   * back to bitmap pixels. Robust against any zoom or stretching. */
  const rect = els.canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const ox = (e.clientX - rect.left) * (els.canvas.width / rect.width) / pixelScale;
  const oy = (e.clientY - rect.top) * (els.canvas.height / rect.height) / pixelScale;
  let x, y;
  if (viewMode === 'iso') {
    ({ x, y } = screenToIso(ox / isoZoom + isoCamX, oy / isoZoom + isoCamY));
  } else {
    x = camX + Math.floor(ox / ts);
    y = camY + Math.floor(oy / ts);
    if (x < camX || y < camY || x >= camX + viewW || y >= camY + viewH) return null;
  }
  if (x < 0 || y < 0 || x >= W || y >= H) return null;
  return { x, y };
}

/* What stands where the click landed — only what the player could name too:
 * visible monsters (or revealed ones), visible townsfolk, remembered tiles. */
export function monsterAtTile(g, x, y) {
  return (g.currentFloor.monsters || []).find((m) =>
    m.hp > 0 && m.x === x && m.y === y &&
    ((inView(x, y) && !m.submerged) || m.revealed));
}
function npcAtTile(g, x, y) {
  return (g.currentFloor.npcs || []).find((n) => n.x === x && n.y === y && inView(x, y));
}




/* One step of the route: the same keypress the keyboard would have made,
 * with the same bookkeeping after it. */
function takeStep(step, next) {
  const g = game, p = g.state.player;
  const dx = step.x - p.x, dy = step.y - p.y;
  if (Math.abs(dx) > 1 || Math.abs(dy) > 1 || (!dx && !dy)) return false;
  /* Where the route CONTINUES after this tile — so a slip past a companion
   * ejects along the route instead of blindly straight through. */
  const flags = { dx, dy };
  if (next) { flags.exitDx = next.x - step.x; flags.exitDy = next.y - step.y; }
  const acted = g.handleKey(null, flags);
  /* A step can pick something up on landing, so the pack repaints too. */
  renderGear(g);
  saveGame();
  return acted;
}

function walkTick() {
  walkTimer = null;
  const g = game;
  if (!walkDest || !g || g.dying) { cancelWalk(); return; }
  if (!els.overlay.classList.contains('hidden')) { cancelWalk(); return; }
  const p = g.state.player;
  if (p.x === walkDest.x && p.y === walkDest.y) { cancelWalk(); return; }
  /* Re-routed from WHERE YOU NOW STAND, every tick. A queue of steps laid
   * at click time went stale the moment a step slipped past a companion
   * (two tiles covered, not one) or the van re-took its station in front
   * of the leader — and a stale queue cancelled the walk on its second
   * step. The destination is the promise; the route is disposable. */
  walkPath = routeTo(g, walkDest.x, walkDest.y);
  if (!walkPath || !walkPath.length) { cancelWalk(); return; }
  /* Clicking a friend is not an order to trample them: when the destination
   * is a companion on plain ground, arriving beside them is arriving. */
  const destAlly = g.livingMembers().find((m) => m !== p && m.x === walkDest.x && m.y === walkDest.y);
  if (destAlly && Math.max(Math.abs(p.x - walkDest.x), Math.abs(p.y - walkDest.y)) <= 1) {
    const dt = g.currentFloor.tiles[walkDest.y][walkDest.x];
    const special = dt === T.UP || dt === T.DOWN || dt === T.ALTAR ||
      (g.currentFloor.items || []).some((it) => it.x === walkDest.x && it.y === walkDest.y);
    if (!special) { cancelWalk(); return; }
  }
  /* The stall breaker: three ticks without the route getting shorter means
   * the walk is fighting the world — a shuffle, a shove, a slip that gave
   * the ground back. Stop rather than shake the screen. */
  if (walkPath.length >= walkLastLen) {
    if (++walkStall >= 3) { cancelWalk(); return; }
  } else {
    walkStall = 0;
  }
  walkLastLen = walkPath.length;
  const floorBefore = p.floorIdx + ':' + p.dungeonId;
  const bloodBefore = g.livingMembers().reduce((s, m) => s + m.hp, 0);
  if (!takeStep(walkPath[0], walkPath[1])) { cancelWalk(); return; }
  walkPath.shift();
  const stillCalm = g.outOfCombat();
  const bloodAfter = g.livingMembers().reduce((s, m) => s + m.hp, 0);
  if ((p.x === walkDest.x && p.y === walkDest.y) || !stillCalm || bloodAfter < bloodBefore ||
      floorBefore !== p.floorIdx + ':' + p.dungeonId ||
      !els.overlay.classList.contains('hidden')) {
    cancelWalk();
    return;
  }
  walkTimer = setTimeout(walkTick, 110);
}

function onCanvasClick(e) {
  const g = game;
  canvasFocus();
  if (!g || g.dying || !g.currentFloor) return;
  if (!els.overlay.classList.contains('hidden') || dialogueOpen) return;
  cancelWalk();
  const t = tileFromEvent(e);
  if (!t) return;
  /* THE GATE. The north gate is a wall, not a road — but it is the way out of
   * town, so a click on it opens the region map, exactly as M does. */
  const townGate = g.currentFloor.gate;
  if (townGate && g.inTown() && t.y === townGate.y && t.x >= townGate.x && t.x <= townGate.x + 1) {
    openRegion();
    return;
  }
  const p = g.state.player;
  if (t.x === p.x && t.y === p.y) {
    /* your own feet: loot them (into the focused character's pack), or
     * hear what is here. Repaint the pack: this was the ONE loot path
     * that left an open gear tab stale, and a Battle Axe "vanished" into
     * an inventory the screen refused to re-read. */
    g.handleKey('g', { lootTo: viewedIdx === null ? undefined : viewedIdx });
    if (currentTab === 'gear') renderGear(g);
    renderStats(g);
    saveGame();
    return;
  }
  if (!(g.seen && g.seen[t.y] && g.seen[t.y][t.x])) return;   /* the dark is not clickable */
  const path = routeTo(g, t.x, t.y);
  if (!path || !path.length) { g.log('No way there that you have seen.'); return; }
  if (g.outOfCombat()) {
    walkDest = { x: t.x, y: t.y };
    walkTick();
  } else {
    /* In combat one click is one TURN'S worth: walk toward the tile while
     * this member's ground lasts, re-routing after every step — a step can
     * slip past a companion and cover two tiles, and a queue laid at click
     * time goes stale. If the next step is something hostile, the blow
     * lands too, ground or none — ToEE's move-and-strike on one click.
     * Openings given along the way are given; the preview showed them red. */
    const me = p;
    const turn0 = g.turn;   /* one click never spends a second round */
    /* CLICKING A MONSTER ASKS FOR A FIGHT, NOT A SHOVING MATCH. If a
     * companion already holds the square in front of it, go round: any
     * free tile touching the target will do, and the walk avoids the
     * company while a way round exists. Only when nothing beside the
     * target is both free and reachable does anyone get displaced —
     * which is the difference between "take the flank" and "get out of
     * my way". */
    const target = monsterAtTile(g, t.x, t.y);
    let dest = { x: t.x, y: t.y };
    let avoid = null;
    if (target) {
      const allies = g.livingMembers().filter((m) => m !== me);
      avoid = new Set(allies.map((m) => m.x + ',' + m.y));
      if (Math.max(Math.abs(me.x - target.x), Math.abs(me.y - target.y)) > 1) {
        let best = null;
        for (const s of attackStations(g, target)) {
          const r = routeTo(g, s.x, s.y, avoid);
          if (!r) continue;
          /* A station a companion is standing on is no station at all; a
           * route that has to walk through one is a last resort. */
          const throughAlly = r.some((st) => avoid.has(st.x + ',' + st.y));
          const cost = r.length + (throughAlly ? 100 : 0);
          if (!best || cost < best.cost) best = { cost, x: s.x, y: s.y };
        }
        if (best) dest = { x: best.x, y: best.y };
      }
    }
    let guard = 32;
    while (guard-- > 0) {
      if (g.dying || g.state.player !== me || g.outOfCombat() || g.turn !== turn0) break;
      if (me.x === dest.x && me.y === dest.y) break;
      const route = routeTo(g, dest.x, dest.y, avoid);
      if (!route || !route.length) break;
      const step = route[0];
      const hostile = monsterAtTile(g, step.x, step.y);
      if (!hostile && (g.actorTurn(me).moved || 0) >= g.memberSpeed(me)) break;
      if (!takeStep(step, route[1])) break;
      if (hostile) break;
    }
    /* Arrived beside it with the blow still owed: strike. */
    if (target && target.hp > 0 && g.state.player === me && g.turn === turn0 &&
        Math.max(Math.abs(me.x - target.x), Math.abs(me.y - target.y)) === 1) {
      g.handleKey(null, { dx: Math.sign(target.x - me.x), dy: Math.sign(target.y - me.y) });
      saveGame();
    }
  }
}

function onCanvasMove(e) {
  const t = tileFromEvent(e);
  const changed = !t !== !hoverTile || (t && hoverTile && (t.x !== hoverTile.x || t.y !== hoverTile.y));
  if (!changed) return;
  hoverTile = t;
  hoverPath = null;
  if (game && t && game.seen && game.seen[t.y] && game.seen[t.y][t.x] && !game.dying) {
    const p = game.state.player;
    if (t.x !== p.x || t.y !== p.y) hoverPath = routeTo(game, t.x, t.y);
    els.canvas.style.cursor = (hoverPath && hoverPath.length) || (t.x === p.x && t.y === p.y) ? 'pointer' : 'default';
  } else {
    els.canvas.style.cursor = 'default';
  }
  invalidateScene();
}

function onCanvasLeave() {
  hoverTile = null;
  hoverPath = null;
  els.canvas.style.cursor = 'default';
  invalidateScene();
}

/* THE INITIATIVE BAR: the round, made visible. Party chips in their tints,
 * everything hostile in red, the chip whose turn it is burning brighter,
 * and the turn readout beside them — because with a company on the board,
 * "whose turn is it and how far can they still go" belongs on the screen. */
function renderInitiative(g) {
  const bar = els.iniBar;
  if (!bar) return;
  const r = g._round;
  if (!g.currentFloor || !r || g.outOfCombat() || g.dying) {
    bar.classList.add('hidden');
    return;
  }
  bar.classList.remove('hidden');
  const p = g.state.player;
  const at = g.actorTurn(p);
  const out = [];
  r.order.forEach((e, i) => {
    if (!e.ref || e.ref.hp <= 0) return;
    const now = e.member && e.ref === p && !at.acted;
    const done = i < r.idx && !now;
    if (e.member) {
      const idx = g.state.party.members.indexOf(e.ref);
      out.push('<span class="ini-chip' + (now ? ' now' : done ? ' done' : '') +
        '" style="color:' + tintOf(e.ref, idx) + ';border-color:' + tintOf(e.ref, idx) + '">' +
        esc(e.ref.name) + '</span>');
    } else {
      out.push('<span class="ini-chip hostile' + (done ? ' done' : '') + '">' +
        esc(e.ref.t.name) + '</span>');
    }
  });
  /* GROUND LEFT, not ground spent. It counted upward from zero, so a turn
   * opened reading "moves 0/5" — which says "no moves" to every eye that
   * has ever read a health bar, at the exact moment the character has all
   * five. Count down, like everything else that can run out. */
  const speed = g.memberSpeed(p);
  const left = Math.max(0, speed - (at.moved || 0));
  out.push('<span class="ini-turn">moves ' + left + '/' + speed +
    ' · strike or SPACE ends</span>');
  bar.innerHTML = out.join('');
}

/* Would this step draw blood on the way out? Leaving a square a woken
 * monster threatens provokes — except the turn's single free shift. The
 * preview paints those steps red, which is the threat display ToEE put on
 * the battle map: you see the cost before you spend it. */
function leavesThreat(g, fromX, fromY) {
  return g.leavingProvokes(fromX, fromY);
}

/* The colour of each previewed step: red where the route would draw blood
 * on the way out. A route of one single step is the free shift and stays
 * calm; any longer and every threatened departure shows its price. */
export function routeDotStyles(g, path) {
  if (!path || g.outOfCombat()) return null;
  const p = g.state.player;
  const moved = g.actorTurn(p).moved || 0;
  if (moved + path.length <= 1) return null;   /* the shift */
  const styles = [];
  let fx = p.x, fy = p.y;
  for (const st of path) {
    styles.push(leavesThreat(g, fx, fy));
    fx = st.x; fy = st.y;
  }
  return styles;
}

/* What the cursor rests on, named. Only what the party could name too. */
export function hoverLabel(g, x, y) {
  const m = monsterAtTile(g, x, y);
  if (m) {
    const hurt = m.hp >= m.t.hpMax ? '' : m.hp > m.t.hpMax / 2 ? ', wounded' : ', badly hurt';
    return (m.boss ? '☠ ' : '') + m.t.name + hurt;
  }
  const n = npcAtTile(g, x, y);
  if (n) return (n.tpl && n.tpl.name) || 'Someone';
  if (inView(x, y)) {
    const here = (g.currentFloor.items || []).filter((it) => it.x === x && it.y === y);
    if (here.length) return here.map((it) => (it.i && it.i.name) || 'something').join(', ');
  }
  const t = g.currentFloor.tiles[y][x];
  if (t === T.DOWN) {
    const mouth = (g.currentFloor.mouths || []).find((mm) => mm.x === x && mm.y === y);
    if (mouth) return 'Down: ' + mouth.name;
    return 'Stairs down';
  }
  if (t === T.UP) return 'Stairs up';
  if (t === T.ALTAR) return 'An altar';
  if (t === T.WATER) return 'Black water';
  if (t === T.DOOR_C) return 'A closed door';
  return '';
}

export function drawMouseOverlay(g) {
  const ctx = els.ctx, s = ts;
  if (hoverPath && hoverPath.length && !walkPath) {
    const styles = routeDotStyles(g, hoverPath);
    for (let i = 0; i < hoverPath.length - 1; i++) {
      const st = hoverPath[i];
      ctx.fillStyle = styles && styles[i] ? 'rgba(224, 96, 80, 0.8)' : 'rgba(230, 220, 160, 0.5)';
      ctx.beginPath();
      ctx.arc((st.x - camX) * s + s / 2, (st.y - camY) * s + s / 2, Math.max(1.5, s * 0.09), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  if (walkPath && walkPath.length) {
    ctx.fillStyle = 'rgba(230, 220, 160, 0.35)';
    for (const st of walkPath) {
      ctx.beginPath();
      ctx.arc((st.x - camX) * s + s / 2, (st.y - camY) * s + s / 2, Math.max(1.5, s * 0.09), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  if (!hoverTile) return;
  const { x, y } = hoverTile;
  if (x < camX || y < camY || x >= camX + viewW || y >= camY + viewH) return;
  if (!(g.seen && g.seen[y] && g.seen[y][x])) return;
  const px = (x - camX) * s, py = (y - camY) * s;
  const hostile = monsterAtTile(g, x, y);
  ctx.strokeStyle = hostile ? 'rgba(224, 96, 80, 0.9)' : 'rgba(230, 220, 160, 0.8)';
  ctx.lineWidth = 1;
  ctx.strokeRect(px + 0.5, py + 0.5, s - 1, s - 1);
  const label = hoverLabel(g, x, y);
  if (label) {
    ctx.font = Math.max(10, Math.round(s * 0.55)) + 'px "Courier New", monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const wLabel = ctx.measureText(label).width + 8;
    const lh = Math.max(14, Math.round(s * 0.8));
    let lx = px + s + 3, ly = py - lh / 2 - 1;
    if (lx + wLabel > viewW * s) lx = px - wLabel - 3;
    if (ly < 0) ly = py + s + 1;
    ctx.fillStyle = 'rgba(5, 7, 5, 0.85)';
    ctx.fillRect(lx, ly, wLabel, lh);
    ctx.strokeStyle = 'rgba(230, 220, 160, 0.4)';
    ctx.strokeRect(lx + 0.5, ly + 0.5, wLabel - 1, lh - 1);
    ctx.fillStyle = hostile ? '#e0aa60' : '#cfe0c0';
    ctx.fillText(label, lx + 4, ly + lh / 2 + 1);
    ctx.textAlign = 'center';   /* the renderer's standing alignment */
  }
}

/* ---------------- HUD ---------------- */
function bar(fill, text, pct) {
  fill.style.width = Math.max(0, Math.min(100, pct)) + '%';
  text.textContent = Math.round(pct) + '%';
}

function renderHud(g) {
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

function renderStats(g) {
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
function stackInventory(inv) {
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

function renderGear(g) {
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

function renderCodex(g) {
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

function renderLibrary(g) {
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

/* ---------------- keyboard & actions ---------------- */
function canvasFocus() { els.canvas.focus(); }

/* One place that switches the view, so the key, the top-bar button and the
 * saved preference can never disagree — a player was left in the top-down map
 * with no way back but a key they did not know. */
function setView(mode) {
  setViewMode(mode === 'classic' ? 'classic' : 'iso');
  try { STORE.setItem('lapsai-view', viewMode); } catch { /* private mode */ }
  invalidateScene();
  if (els.btnView) {
    els.btnView.textContent = viewMode === 'iso' ? 'ISO' : 'TOP';
    els.btnView.title = 'Switch to the ' + (viewMode === 'iso' ? 'top-down map' : 'isometric scene') + ' (V)';
  }
  if (game) renderGame(game);
}

function onKey(e) {
  /* The keyboard outranks the autopilot: any key stops the walk. */
  if (walkPath || walkDest) cancelWalk();
  /* Tab cycles the panels only when the keyboard is in the game itself. On a
   * form field, inside an open card, or before there is a game at all, Tab is
   * the browser's — it was taken everywhere, so nobody could tab from the name
   * field to ENTER, or through the Oracle form, without a mouse. */
  if (e.key === 'Tab') {
    const t = e.target;
    const inForm = t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || '') || (t.closest && t.closest('.overlay-card')));
    const cardUp = !els.overlay.classList.contains('hidden');
    if (game && !inForm && !cardUp) { e.preventDefault(); setTab(nextTab()); }
    return;
  }
  if (!game) return;
  const tag = (e.target && e.target.tagName) || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  const k = String(e.key).toLowerCase();
  const cardUp = !els.overlay.classList.contains('hidden');
  if (e.shiftKey && e.code && /^Digit[1-4]$/.test(e.code) && !cardUp) {
    const beltWho = viewedMember(game);
    if (beltWho && beltWho !== game.state.player) game.useBeltItemAs(beltWho, Number(e.code.slice(5)) - 1);
    else game.handleKey(null, { belt: Number(e.code.slice(5)) - 1 });
    renderGear(game); renderStats(game); saveGame();
    e.preventDefault();
    return;
  }
  const NUMPAD = {
    Numpad1: [-1, 1], Numpad2: [0, 1], Numpad3: [1, 1],
    Numpad4: [-1, 0], Numpad6: [1, 0],
    Numpad7: [-1, -1], Numpad8: [0, -1], Numpad9: [1, -1],
  };
  if (e.code && NUMPAD[e.code] && !cardUp) {
    const [ndx, ndy] = NUMPAD[e.code];
    game.handleKey(null, { dx: ndx, dy: ndy });
    if (currentTab === 'gear') renderGear(game);
    e.preventDefault();
    saveGame();
    return;
  }
  if (e.code === 'Numpad5' && !cardUp) { game.handleKey(' ', {}); e.preventDefault(); saveGame(); return; }

  /* The digit ROW, by where the key is rather than what it types: on an
   * AZERTY keyboard the unshifted top row types & é " ' ( and never fired an
   * ability at all. e.code names the physical key on every layout. */
  const digit = /^Digit([1-9])$/.test(e.code || '') && !e.shiftKey ? e.code.slice(5)
    : (k >= '1' && k <= '9' ? k : null);
  if (digit && !cardUp) {
    /* The digits fire the powers of whoever the SHEET shows — the numbers
     * on screen are the numbers that fire. For the member at the reins that
     * is the classic path; for a companion, between fights, it is the
     * standing cast. Mid-fight a pinned companion sheet refuses rather than
     * blowing the wrong ability: this is exactly how a backstab got spent
     * by someone aiming a fireball. */
    const shown = viewedMember(game);
    if (shown && shown !== game.state.player) {
      if (!game.outOfCombat()) {
        game.log('It is ' + game.state.player.name + '’s turn — the sheet is open on ' + shown.name + '. Click a chip to follow the round.');
        e.preventDefault();
        return;
      }
      const abTheirs = game.allAbilities(shown);
      const their = abTheirs[Number(digit) - 1];
      if (their && their.kind !== 'passive') {
        game.castAs(shown, their.id);
        renderStats(game);
        if (currentTab === 'gear') renderGear(game);
        saveGame();
        e.preventDefault();
      }
      return;
    }
    const idx = Number(digit) - 1;
    const ab = game.allAbilities();
    if (ab[idx] && ab[idx].kind !== 'passive') {
      game.handleKey(null, { ability: ab[idx].id });
      /* This branch never saved, so every power spent, cooldown started and
       * wound healed by an ability was lost on the next reload. */
      if (currentTab === 'gear') renderGear(game);
      saveGame();
      e.preventDefault();
    }
    return;
  }
  if ((k === '+' || k === '=' || k === '-') && viewMode === 'iso' && !cardUp) {
    /* Proportional, like the wheel: a flat step of 0.15 is a third of the
     * way in at the near end and a twentieth at the far end, so the keys
     * felt broken at exactly the range this ceiling opened up. */
    setIsoZoom(k === '-' ? isoZoom / 1.15 : isoZoom * 1.15);
    e.preventDefault();
    return;
  }
  if (k === 'g' && !cardUp && game) {
    /* Loot lands in the pack of the character whose sheet is in focus.
     * Both panels repaint whichever tab is up: a scroll that is really in
     * a pack but absent from the open panel is indistinguishable from one
     * that was never taken, and that mystery has now cost two reports. */
    game.handleKey('g', { lootTo: viewedIdx === null ? undefined : viewedIdx });
    renderGear(game);
    renderStats(game);
    saveGame();
    e.preventDefault();
    return;
  }
  if (k === 't' && viewMode === 'iso' && !cardUp) {
    setWallMode(wallMode === 'down' ? 'up' : 'down');
    try { STORE.setItem('lapsai-walls', wallMode); } catch { /* private mode */ }
    if (game) {
      game.log(wallMode === 'down' ? 'The walls kneel: every stone cut to a stub.' : 'The walls stand at their height again.');
      invalidateScene();
      renderGame(game);
    }
    e.preventDefault();
    return;
  }
  if (k === 'v' && !cardUp) {
    setView(viewMode === 'iso' ? 'classic' : 'iso');
    e.preventDefault();
    return;
  }
  if (k === '?' || k === 'h') { helpOpen ? closeHelp() : showHelp(); e.preventDefault(); return; }
  if ((k === 'i' || k === 'e') && !cardUp) { setTab('gear'); e.preventDefault(); return; }
  if (k === 'c' && !cardUp) { setTab('codex'); e.preventDefault(); return; }
  if (k === 'l' && !cardUp) { setTab('library'); e.preventDefault(); return; }
  if (k === 'm') { if (!cardUp) openRegion(); e.preventDefault(); return; }
  if (k === 'o') {
    /* The ledger, from wherever you are — the save you want to export is
     * usually the one you are in the middle of. */
    if (els.ledger && !els.ledger.classList.contains('hidden')) closeLedger();
    else if (!cardUp) openLedger(!!game);
    e.preventDefault();
    return;
  }
  if (k === 'escape') {
    if (els.regionOverlay && !els.regionOverlay.classList.contains('hidden')) closeRegion();
    else if (helpOpen) closeHelp();
    else closeDialogue();
    return;
  }
  if (k === 'enter') {
    if (dialogueOpen) { dlgSend(); }
    return;
  }
  /* Every branch above this one already refused to fire behind a card; this
   * one did not, so arrow keys walked the player around underneath the camp,
   * arrival and death overlays — taking real turns you could not see. On the
   * up-stairs that meant a second CAMP card for every step. */
  if (cardUp) return;
  if (game) {
    game.handleKey(e.key, {});
    /* Picking something up from the keyboard changed the pack and left the
     * gear panel showing the pack from before. */
    if (currentTab === 'gear') renderGear(game);
    e.preventDefault();
    saveGame();
  }
}

function nextTab() {
  const tabs = ['stats', 'gear', 'codex', 'library'];
  return tabs[(tabs.indexOf(currentTab) + 1) % tabs.length];
}

let dialogueOpen = false;
let activeNpc = null;
let helpOpen = false;

function closeHelp() {
  helpOpen = false;
  resumeOrHide();
}

function openDialogue(npc) {
  const tpl = npc && npc.tpl ? npc.tpl : npc;
  /* The town's keepers are counters, not conversationalists: walking into
   * one opens their trade, the same functions the camp card used to hold. */
  if (tpl && tpl.service && game) {
    if (tpl.service === 'shop') showShop(game);
    else if (tpl.service === 'sage') showSage(game);
    else if (tpl.service === 'muster') showMuster(game);
    else if (tpl.service === 'inn') showInn(game);
    else if (tpl.service === 'temple') showTemple(game);
    else if (tpl.service === 'toll') showToll(game, tpl);
    return;
  }
  if (game && tpl && tpl.id) game.introduceNpc(tpl.id);
  activeNpc = tpl;
  dialogueOpen = true;
  els.dlgName.innerHTML = '<img class="portrait-sm" src="' + npcPortrait(tpl.id || tpl.name, tpl.sex) + '" alt=""> ' +
    esc(tpl.name) + ' — ' + esc(tpl.title || 'a denizen of the dark');
  els.dlgLog.innerHTML = '';
  /* How their order counts the company decides how they open their mouth. */
  const faction = game ? game.factionOfNpc(tpl.id) : null;
  const rank = faction && game ? game.standing(faction) : 0;
  const hist = dialogue.start(tpl, rank);
  for (const m of hist) appendDlg(m);
  els.dlgInput.value = '';
  renderQuestOffers();
  overlayShow(els.dialogue);
  setTimeout(() => els.dlgInput.focus(), 30);
}

/* WHAT THIS PERSON WANTS OF YOU. Offers and payments ride above the input
 * box, so a quest is taken and closed in the same conversation it is
 * spoken of rather than through a menu somewhere else. */
function renderQuestOffers() {
  const host = els.dlgQuests;
  if (!host) return;
  host.innerHTML = '';
  if (!game || !activeNpc || !activeNpc.id) return;
  const owed = game.questsToClose(activeNpc.id);
  const offers = game.questsOnOffer(activeNpc.id);
  let html = '';
  for (const q of owed) {
    html += '<div class="quest-offer done"><b>' + esc(q.name) + '</b>' +
      '<p class="flavor">' + esc(q.done || '') + '</p>' +
      '<button data-quest-done="' + esc(q.id) + '">HAND IT OVER</button></div>';
  }
  for (const q of offers) {
    html += '<div class="quest-offer"><b>' + esc(q.name) + '</b>' +
      '<p class="flavor">' + esc(q.offer || '') + '</p>' +
      '<button data-quest-take="' + esc(q.id) + '">TAKE IT ON</button></div>';
  }
  host.innerHTML = html;
  host.querySelectorAll('[data-quest-take]').forEach((b) => {
    b.onclick = () => {
      const q = game.questsOnOffer(activeNpc.id).find((x) => x.id === b.dataset.questTake);
      if (game.acceptQuest(b.dataset.questTake) && q && q.accepted) appendDlg({ role: 'npc', text: q.accepted });
      renderQuestOffers(); renderCodex(game); saveGame();
    };
  });
  host.querySelectorAll('[data-quest-done]').forEach((b) => {
    b.onclick = () => {
      const q = game.questsToClose(activeNpc.id).find((x) => x.id === b.dataset.questDone);
      if (game.completeQuest(b.dataset.questDone) && q && q.done) appendDlg({ role: 'npc', text: q.done });
      renderQuestOffers(); renderCodex(game); renderStats(game); renderGear(game); renderHud(game); saveGame();
    };
  });
}

function appendDlg(m) {
  const d = document.createElement('div');
  d.className = 'msg ' + (m.role === 'npc' ? 'n' : 'c');
  d.textContent = (m.role === 'npc' ? (activeNpc ? activeNpc.name + ': ' : '') : 'You: ') + m.text;
  els.dlgLog.appendChild(d);
  els.dlgLog.scrollTop = els.dlgLog.scrollHeight;
}

function closeDialogue() {
  if (!dialogueOpen) return;
  dialogueOpen = false;
  activeNpc = null;
  els.dialogue.classList.add('hidden');
  els.overlay.classList.add('hidden');
  canvasFocus();
}

async function dlgSend() {
  const input = (els.dlgInput.value || '').trim();
  if (!input || !activeNpc) return;
  els.dlgInput.value = '';
  /* A bound oracle can take seconds to answer. If the player has walked off
   * and opened somebody else by then, the late reply belongs to the first
   * conversation — it used to be painted into the second, under the new
   * person's name. */
  const npc = activeNpc;
  const hist = await dialogue.talk(npc, game.state.player, input);
  if (activeNpc !== npc || !dialogueOpen) return;
  els.dlgLog.innerHTML = '';
  for (const m of hist) appendDlg(m);
}

/* ---------------- save / load ---------------- */

/* Whose record the next save writes to. Set when an adventurer is rolled and
 * when one is opened; a save with nobody named would be the old single-slot
 * behaviour wearing a new key. */
let charId = null;

function saveGame() {
  if (!game || !game.state || !game.state.player) return;
  /* Not mid-death. The save fires on the keystroke that kills you, so writing
   * it here is what let a reload resume alive at zero hit points. */
  if (game.dying) return;
  if (!charId) charId = newCharId(Date.now(), Math.random());
  let ok = false;
  try {
    const p = game.state.player;
    const d = game.dungeonById(p.dungeonId);
    const data = { v: 2, id: charId, saved: Date.now(), state: game.save(), registry };
    ok = !!rememberCharacter(STORE, charId, data, summarise(p, d && d.name), data.saved);
  } catch (e) { ok = false; }
  /* A save that did not land is said out loud, once per run of failures — not
   * on every keystroke, and not never, which is what it used to be. */
  if (STORE.persistent === false && !ephemeralNoted) {
    ephemeralNoted = true;
    logLine('This browser is keeping nothing: site storage is blocked, so this adventurer lives only as long as the tab. EXPORT from SAVES keeps a copy.', 'combat');
  }
  if (!ok && !saveFailNoted) {
    saveFailNoted = true;
    logLine('The save did not fit — this browser\'s storage for the game is full. Erase an old adventurer from the ledger, or EXPORT this one from SAVES.', 'combat');
  } else if (ok) {
    saveFailNoted = false;
  }
  return ok;
}
let saveFailNoted = false;
let ephemeralNoted = false;

function doContinue() {
  const id = pickLast(STORE);
  if (!id) { beginCreate(); return; }
  openCharacter(id);
}

/* Opening someone's record. A fallen adventurer is hauled back the same way
 * the death card does it — half their gold — because the save was written
 * before the killing blow, so simply loading one would be a free rise. */
function openCharacter(id) {
  const entry = playable(STORE).find((c) => c.id === id);
  const data = readCharacter(STORE, id);
  if (!data || !data.state) {
    logLine('That record is gone from the ledger.', 'combat');
    setBootNote();
    return;
  }
  try {
    if (data.registry) registry = mergeRegistry(registry, data.registry);
    persistRegistry();
    const g = makeGame();
    g.restore(data.state);
    charId = id;
    overlayHideAll();
    startGame(g);
    if (entry && entry.fallen) {
      markFallen(STORE, id, false);
      g.returnToCamp(true);
    } else {
      /* Resuming, not arriving: a reload used to put you back on the stairs,
       * which lost your place and — since a floor rebuilds its monsters from
       * the seed — was a way to walk out of a fight you were losing. */
      g.loadFloor(g.state.player.floorIdx, 'keep');
    }
    saveGame();
  } catch (e) {
    logLine('The record is lost: ' + (e.message || 'cannot read the ledger'), 'combat');
    beginCreate();
  }
}

function doResurrect() {
  overlayHideAll();
  markFallen(STORE, charId, false);
  game.returnToCamp(true);
  saveGame();
}

function doRoster() {
  overlayHideAll();
  els.boot.classList.remove('hidden');
  els.overlay.classList.remove('hidden');
  setBootNote();
}

/* ---------------- the ledger ---------------- */

function whenSaved(ms) {
  if (!ms) return 'never';
  const mins = Math.floor((Date.now() - ms) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return mins + ' minute' + (mins === 1 ? '' : 's') + ' ago';
  const hours = Math.floor(mins / 60);
  if (hours < 24) return hours + ' hour' + (hours === 1 ? '' : 's') + ' ago';
  const days = Math.floor(hours / 24);
  return days + ' day' + (days === 1 ? '' : 's') + ' ago';
}

function renderLedger() {
  if (els.ledgerNote) els.ledgerNote.textContent = '';
  const chars = playable(STORE);
  const rows = chars.length ? chars.map((c) => {
    const cls = (CLASSES[c.cls] || {}).name || c.cls;
    const here = c.where ? esc(c.where) + ' · floor ' + num(c.floor, 1) : 'not yet gone down';
    return '<div class="ledger-row' + (c.fallen ? ' fallen' : '') + '">' +
      '<span class="who"><b>' + esc(c.name) + '</b> <span class="tiny">' + esc(cls) + ' · level ' + num(c.level, 1) +
      (c.fallen ? ' · <b>FALLEN</b>' : '') + '</span>' +
      '<span class="where">' + here + ' · ' + num(c.gold) + ' gp · saved ' + whenSaved(c.savedAt) + '</span></span>' +
      '<button data-open="' + esc(c.id) + '">' + (c.fallen ? 'RAISE (half your gold)' : 'PLAY') + '</button>' +
      '<button class="mini" data-export="' + esc(c.id) + '" title="Download this adventurer as a file">EXPORT</button>' +
      '<button data-forget="' + esc(c.id) + '">ERASE</button>' +
      '</div>';
  }).join('') : '<div class="tiny">Nobody has gone down yet.</div>';
  /* THE CLOSED ACCOUNTS. Runs that are over — the chronicle settled, or a
   * company written off — so a good death is remembered past the save. */
  const accounts = readAccounts(STORE);
  const closed = accounts.length
    ? '<h3 class="pane">CLOSED ACCOUNTS</h3>' + accounts.map((a) => {
      const cls = (CLASSES[a.cls] || {}).name || a.cls;
      const fate = a.won ? 'the founding account settled' : (a.writtenOff ? 'written off' : 'closed');
      const bits = [fate,
        a.deepest ? 'deepest floor ' + a.deepest : '',
        a.kills ? a.kills + ' slain' : '',
        a.gold ? a.gold + ' gp' : ''].filter(Boolean).join(' · ');
      return '<div class="ledger-row' + (a.won ? ' won' : '') + '">' +
        '<span class="who"><b>' + esc(a.name) + '</b> <span class="tiny">' + esc(cls) + ' · level ' + (a.level || 1) + '</span>' +
        '<span class="where">' + esc(bits) + ' · ' + whenSaved(a.when) + '</span></span></div>';
    }).join('')
    : '';
  els.ledgerList.innerHTML = rows + closed;
  overlayShow(els.ledger);
}

/* The ledger is reachable from the title AND from the middle of a run — the
 * SAVES button in the top bar, or `O` — because the save you want to export
 * is usually the one you are in the middle of. Opened mid-run it comes back to
 * the game rather than the title. */
let ledgerMidGame = false;
function openLedger(midGame) {
  ledgerMidGame = !!midGame && !!game;
  renderLedger();
}
function closeLedger() {
  if (ledgerMidGame && game) { ledgerMidGame = false; resumeOrHide(); return; }
  ledgerMidGame = false;
  doRoster();
}

/* ---------------- export & import ----------------
 *
 * A save lives in the browser's own storage, which is tied to one origin: the
 * browser link and the desktop app never see each other's characters, and a
 * second machine sees neither. A file carries one across. */

function setLedgerNote(msg) {
  if (els.ledgerNote) els.ledgerNote.textContent = msg || '';
}

function fileSlug(name) {
  return String(name || 'adventurer').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'adventurer';
}

function exportCharacter(id) {
  const data = readCharacter(STORE, id);
  if (!data) { setLedgerNote('That record is gone from the ledger.'); return; }
  const entry = playable(STORE).find((c) => c.id === id);
  const name = (entry && entry.name) || 'adventurer';
  const payload = { app: 'temple-lapsai', format: 1, exportedAt: Date.now(), character: data };
  try {
    const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'temple-lapsai-' + fileSlug(name) + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => { try { URL.revokeObjectURL(url); } catch { /* fine */ } }, 2000);
  } catch (e) {
    setLedgerNote('Could not write the save file.');
    return;
  }
  setLedgerNote('Exported ' + name + '. Keep the file somewhere safe.');
}

async function importCharacterFile(file) {
  if (!file) return;
  let payload = null;
  try {
    payload = JSON.parse(await file.text());
  } catch {
    setLedgerNote('That file is not a Temple Lapsai save.');
    return;
  }
  /* The rule for a file that carries an id already in the ledger — give it a
   * fresh one — lives in the roster, where it can be tested without a browser. */
  const planned = planImport(STORE, payload, Date.now(), Math.random());
  if (!planned) { setLedgerNote('That file is not a Temple Lapsai save.'); return; }
  const { id, data } = planned;
  let summary = { name: 'Imported adventurer', cls: 'fighter', level: 1, gold: 0, floor: 1, where: '' };
  try {
    /* A throwaway game, only to read the summary off — with no UI of its
     * own. It was built by makeGame, wired to the live session, so the
     * import's load-time repairs ("the shield goes to your pack") were
     * written into the log of whatever game was being played. */
    const g = new Game({ registry, ui: {} });
    g.restore(data.state);
    const p = g.state.player;
    const d = g.dungeonById(p.dungeonId);
    summary = summarise(p, d && d.name) || summary;
  } catch { /* keep the placeholder; the record is still stored and can be opened */ }
  /* rememberCharacter answers rather than throws: a refusal used to fall
   * straight through to "Imported …" with nothing stored at all. */
  let stored = null;
  try { stored = rememberCharacter(STORE, id, data, { ...summary, id }, data.saved || Date.now()); } catch { stored = null; }
  if (!stored) {
    setLedgerNote('The browser refused to store the import — storage may be full.');
    return;
  }
  if (data.registry) { try { registry = mergeRegistry(registry, data.registry); persistRegistry(); } catch { /* non-fatal */ } }
  renderLedger();
  setLedgerNote('Imported ' + (summary.name || 'an adventurer') + '.');
}

function ledgerClick(e) {
  const open = e.target.closest('[data-open]');
  if (open) { openCharacter(open.dataset.open); return; }
  const exp = e.target.closest('[data-export]');
  if (exp) { exportCharacter(exp.dataset.export); return; }
  const forget = e.target.closest('[data-forget]');
  if (!forget) return;
  const id = forget.dataset.forget;
  const row = forget.closest('.ledger-row');
  /* Erasing is the one thing here that cannot be undone, so it asks. And the
   * company's account is closed in the Hall first, so erasing the save does
   * not erase the memory of them. */
  if (row && row.dataset.sure !== '1') {
    row.dataset.sure = '1';
    forget.textContent = 'ERASE FOR GOOD?';
    return;
  }
  const entry = playable(STORE).find((c) => c.id === id);
  if (entry) {
    recordAccount(STORE, {
      name: entry.name, cls: entry.cls, level: entry.level, gold: entry.gold,
      deepest: entry.floor, won: false, writtenOff: true, when: Date.now(),
    });
  }
  forgetCharacter(STORE, id);
  if (charId === id) charId = null;
  renderLedger();
  setBootNote();
}

/* ---------------- library overlay & expansions ---------------- */
const EXP_ACTIONS = [
  ['dungeon', 'FOUND A NEW DUNGEON'],
  ['monster', 'SPEAK A MONSTER'],
  ['item', 'ENCHANT AN ITEM'],
  ['ability', 'GRANT AN ABILITY'],
];

/* ---------------- the region map ---------------- *
 *
 * The world from above: the hill and its stairs, the town at the foot, and the
 * names the stories keep promising. Click a place to take the road there, if
 * you have found the way and are not already standing in it. */

function openRegion() {
  if (!game) return;
  renderRegionMap(game);
  overlayShow(els.regionOverlay);
}

function closeRegion() {
  /* Hide the whole overlay, not just the card: the dark backdrop is a separate
   * element, and leaving it up keeps the world both dimmed and click-dead. */
  resumeOrHide();
}

/* A place's map glyph: a roof for a town, a cave for a sanctum, a flight of
 * steps for the stair that does not stop. */
function regionGlyph(kind) {
  if (kind === 'town') {
    return '<svg viewBox="0 0 24 24"><path d="M3 12 12 4l9 8"/><path d="M5 12v8h14v-8"/><path d="M10 20v-5h4v5"/></svg>';
  }
  if (kind === 'endless') {
    return '<svg viewBox="0 0 24 24"><path d="M6 20h12M7.5 16h9M9 12h6M10.5 8h3M12 4v4"/></svg>';
  }
  if (kind === 'written') {
    /* A quill: a place the Library wrote rather than the stories. */
    return '<svg viewBox="0 0 24 24"><path d="M4 20c6-2 12-8 16-16-8 4-14 10-16 16Z"/><path d="M4 20c2-3 5-5 8-6"/></svg>';
  }
  return '<svg viewBox="0 0 24 24"><path d="M3 20 9 6l5 9 3-5 4 10Z"/></svg>';
}

/* Hills and trees, in the chart's own percent coordinates but drawn at a fixed
 * size so they do not smear when the map stretches. */
const REGION_FEATURES = [
  ['hill', 39, 41], ['hill', 43, 38], ['hill', 47, 41], ['hill', 43, 45],
  ['hill', 40, 32], ['hill', 46, 31], ['hill', 52, 32],
  ['tree', 22, 56], ['tree', 25, 60], ['tree', 19, 61], ['tree', 28, 64],
  ['tree', 58, 60], ['tree', 62, 56], ['tree', 66, 61],
  ['tree', 30, 32], ['tree', 70, 52],
];
function regionFeature(kind, x, y) {
  const svg = kind === 'tree'
    ? '<svg viewBox="0 0 16 24"><path d="M8 2 3 12h3L2 20h12l-4-8h3Z"/><path d="M8 20v3"/></svg>'
    : '<svg viewBox="0 0 40 24"><path d="M2 22 12 4l8 18"/><path d="M16 22 26 8l12 14"/></svg>';
  return '<span class="rg-feat rg-' + kind + '" style="left:' + x + '%;top:' + y + '%">' + svg + '</span>';
}

function renderRegionMap(g) {
  const places = g.regionPlaces();
  const lands = g.regionLandmarks();
  const here = g.state.player.dungeonId;
  const where = here === 'the-whetstone' ? 'the Whetstone' : ((g.dungeonById(here) || {}).name || 'down below');
  const byId = Object.fromEntries(places.map((p) => [p.id, p]));
  /* A landmark standing where a place already does is not inked twice. */
  const onPlace = (l) => places.some((p) => Math.abs(p.x - l.x) < 4 && Math.abs(p.y - l.y) < 4);
  const landLabels = lands.filter((l) => !onPlace(l)).map((l) =>
    '<div class="rg-land" style="left:' + l.x + '%;top:' + l.y + '%">' + esc(l.name) + '</div>').join('');

  /* The roads the company walks, drawn between the places they join. */
  const whet = byId['the-whetstone'];
  const far = byId['far-reach'] || lands.find((l) => /Far Reach/i.test(l.name));
  const road = (whet && far)
    ? '<path class="rg-road" d="M' + whet.x + ' ' + whet.y +
      ' C' + (whet.x + 12) + ' ' + (whet.y - 5) + ' ' + (far.x - 14) + ' ' + (far.y + 3) + ' ' + far.x + ' ' + far.y + '"/>'
    : '';
  const track = whet
    ? '<path class="rg-track" d="M' + whet.x + ' ' + whet.y + ' C' + (whet.x - 6) + ' ' + (whet.y - 8) + ' 40 58 36 54"/>'
    : '';

  const terr = '' +
    '<svg class="rg-terrain" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">' +
      '<defs>' +
        '<pattern id="rg-grid" width="8.333" height="8.333" patternUnits="userSpaceOnUse">' +
          '<path d="M8.333 0H0V8.333" fill="none" stroke="rgba(216,176,74,.10)" stroke-width=".18"/>' +
        '</pattern>' +
      '</defs>' +
      '<rect x="0" y="0" width="100" height="100" fill="url(#rg-grid)"/>' +
      /* the sea the coast gives up, along the whole south */
      '<path class="rg-sea" d="M0 100V82C11 78 21 86 32 82 44 77 53 85 65 82 77 79 89 86 100 81V100Z"/>' +
      '<path class="rg-coast" d="M0 82C11 78 21 86 32 82 44 77 53 85 65 82 77 79 89 86 100 81"/>' +
      '<path class="rg-river" d="M73 16C77 28 71 38 74 50 77 62 70 72 74 82"/>' +
      track + road +
    '</svg>';

  const feats = REGION_FEATURES.map(([k, x, y]) => regionFeature(k, x, y)).join('');

  const nodes = places.map((p) => {
    const cls = 'region-node ' + p.kind + (p.here ? ' here' : '');
    const lv = p.level ? 'lv ' + esc(p.level) : (p.kind === 'town' ? 'safe' : '');
    return '<button class="' + cls + '" data-travel="' + esc(p.id) + '"' +
      ' style="left:' + p.x + '%;top:' + p.y + '%"' + (p.here ? ' disabled' : '') +
      ' title="' + esc((p.note || '') + (p.level ? ' \u2014 for ' + p.level : '')) + '">' +
      '<span class="pin">' + regionGlyph(p.kind) + '</span>' +
      '<span class="nm">' + esc(p.name) + '</span>' +
      '<span class="lv">' + lv + '</span>' +
      '<span class="you">' + (p.here ? 'you are here' : '') + '</span>' +
    '</button>';
  }).join('');

  els.regionMap.innerHTML = terr + feats + landLabels + nodes +
    '<div class="rg-compass" aria-hidden="true">' +
      '<svg viewBox="0 0 64 64">' +
        '<circle cx="32" cy="32" r="24"/><circle cx="32" cy="32" r="17"/>' +
        '<path class="rg-n" d="M32 4 37 32 32 60 27 32Z"/>' +
        '<path class="rg-e" d="M4 32 32 27 60 32 32 37Z"/>' +
        '<text x="32" y="14">N</text>' +
      '</svg>' +
    '</div>' +
    '<div class="rg-cartouche">The Hill &amp; the Reach</div>' +
    '<div class="rg-scale"><i></i>ten leagues</div>';

  if (els.regionSub) {
    els.regionSub.textContent = 'You are in ' + where + '. Click a name to take the road there; the rest wait to be found.';
  }
}

function openLibrary(openTheOracle) {
  els.libResult.innerHTML = '';
  els.libActions.innerHTML = EXP_ACTIONS.map(([a, label]) =>
    '<button data-act="' + a + '">' + label + '</button>').join('');
  paintOracle();
  overlayShow(els.libOverlay);
  /* Arriving with nothing bound, the fold opens itself: the settings ARE the
   * errand, and a collapsed <details> is one more thing to find. */
  if (openTheOracle && els.oraclePanel) els.oraclePanel.open = true;
  /* Ask again on the way in: the oracle may have been bound from a different
   * tab, or the server restarted since boot. */
  refreshOracle();
}

/* ---------------- the oracle ---------------- *
 *
 * The panel used to be one line of text telling you to set an environment
 * variable and restart, above four buttons that would fail if you had not.
 * Everything it needs is here now, and nothing it changes needs a restart.
 */

/* What the server last told us. `null` means we have not managed to ask.
 * `serverReachable` is set false only when the ask itself failed — which is the
 * difference between a bound Oracle and the static build that has no server. */
let oracle = null;
let serverReachable = null;

/* The Oracle is the server's job. With no server to ask, disable the controls
 * rather than let someone type a key that cannot possibly work. */
function disableOracleControls(off) {
  for (const el of [els.oracleProvider, els.oracleBase, els.oracleModel, els.oracleKey,
    els.btnOracleSave, els.btnOracleTest, els.btnOracleModels, els.btnOracleForget]) {
    if (el) el.disabled = !!off;
  }
}

function fillProviderMenu() {
  if (els.oracleProvider.options.length) return;
  els.oracleProvider.innerHTML = PROVIDERS.map((p) =>
    '<option value="' + p.id + '">' + esc(p.label) + '</option>').join('');
}

/* Picking a provider fills in its endpoint and a model to start from, but only
 * over fields the player has not already made their own — retyping the model
 * every time you glance at the menu would be its own small hell. */
function onProviderPicked() {
  const p = providerById(els.oracleProvider.value);
  if (!p) return;
  const prev = oracle && oracle.current;
  const sameAsBound = prev && prev.provider === p.id;
  els.oracleBase.value = sameAsBound ? prev.baseUrl : p.baseUrl;
  els.oracleModel.value = sameAsBound ? prev.model : (p.models[0] || '');
  paintProviderHints(p, sameAsBound ? prev : null);
}

function paintProviderHints(p, current) {
  els.oracleModels.innerHTML = (p.models || []).map((m) =>
    '<option value="' + esc(m) + '"></option>').join('');
  const needsKey = p.keyRequired !== false;
  els.oracleKey.disabled = !needsKey;
  els.oracleKey.placeholder = !needsKey
    ? 'not needed'
    : (current && current.hasKey ? 'kept (' + current.keyTail + ') — type to replace' : 'paste your key');
  els.oracleBase.readOnly = false;
  note(p.keyHint ? 'Keys: ' + p.keyHint : '', '');
}

function note(text, kind) {
  els.oracleNote.textContent = text || '';
  els.oracleNote.className = 'tiny' + (kind ? ' ' + kind : '');
}

/* One sentence in the summary line, because that is all you see when the panel
 * is folded away — and folded away is where it lives once it works. */
/* WHEN AN ORACLE IS BOUND, the cast stop reading from the wall and answer in
 * character, through the server. With none, the written lines in npc.js are
 * all that answer. */
function syncDialogueAdapter() {
  if (!oracle || !oracle.ready) { dialogue.setAdapter(null); return; }
  dialogue.setAdapter(async ({ npc, history, input }) => {
    const g = game;
    const p = g && g.state && g.state.player;
    let standing = 'a stranger';
    let where = '';
    if (g && p) {
      if (npc.faction && g.standing && g.standingRank) standing = g.standingRank(npc.faction);
      const d = g.dungeonById ? g.dungeonById(p.dungeonId) : null;
      where = d ? (d.name + ' · floor ' + ((p.floorIdx || 0) + 1)) : (g.inTown && g.inTown() ? 'the Whetstone' : '');
    }
    const res = await fetch('/api/dialogue', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      /* Send the person too, not just their id: the town's residents are not in
       * the lore the server holds (they are built in mapgen), so an id-only
       * lookup 404s them straight back to their written lines. */
      body: JSON.stringify({
        npcId: npc.id,
        npc: { id: npc.id, name: npc.name, title: npc.title, intro: npc.intro, topics: npc.topics, faction: npc.faction },
        history, input, standing, where,
      }),
    });
    if (!res.ok) throw new Error('the oracle is silent');
    const data = await res.json();
    if (!data || !data.reply) throw new Error('no answer');
    return data.reply;
  });
}

function paintOracle() {
  syncDialogueAdapter();
  fillProviderMenu();
  const cur = oracle && oracle.current;
  if (!cur) {
    /* No /api/oracle to ask. On the static browser build (GitHub Pages) there
     * is no server at all, so say that plainly rather than inviting a key that
     * cannot work — a bound Oracle is the one thing the browser link lacks. */
    els.libStatus.textContent = serverReachable === false
      ? 'offline in this build — no local server here'
      : 'not reachable — is the server running?';
    els.libStatus.className = 'lib-status unbound';
    note(serverReachable === false
      ? 'The Oracle needs the little local server, which the browser build does not have. Play from the download bundle or the desktop app to bind one — the game is complete without it.'
      : 'Waiting on the local server. If you bound an Oracle it may just be starting; press TEST IT once it answers.', serverReachable === false ? 'warn' : '');
    disableOracleControls(true);
    setExpandEnabled(false);
    return;
  }
  disableOracleControls(false);
  els.oracleProvider.value = cur.provider;
  els.oracleBase.value = cur.baseUrl;
  els.oracleModel.value = cur.model;
  els.oracleKey.value = '';
  paintProviderHints(providerById(cur.provider) || PROVIDERS[0], cur);

  const ready = oracle.ready;
  const from = cur.source === 'environment' ? ' · from the environment' : '';
  els.libStatus.textContent = ready
    ? cur.label + ' · ' + cur.model + from
    : (cur.keyRequired && !cur.hasKey ? 'no key yet — bind one to wake it' : 'not bound yet');
  els.libStatus.className = 'lib-status ' + (ready ? 'bound' : 'unbound');
  els.oraclePanel.open = !ready;
  setExpandEnabled(ready);
}

function setExpandEnabled(on) {
  els.libActions.querySelectorAll('button').forEach((b) => { b.disabled = !on; });
  els.libFocus.disabled = !on;
  els.libSource.disabled = !on;
}

/* A request to the local server with a deadline. boot() waits on two of
 * these before it wires a single button, and a server that accepted the
 * connection and never answered left the title screen dead for good. On
 * GitHub Pages there is no server at all, which answers fast (a 404); this is
 * for the one that hangs. */
function fetchWithin(url, opts = {}, ms = 4000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  return fetch(url, { ...opts, signal: ctl.signal }).finally(() => clearTimeout(timer));
}

async function refreshOracle() {
  try {
    const res = await fetchWithin('/api/oracle', { headers: { 'Content-Type': 'application/json' } });
    serverReachable = res.ok;
    oracle = res.ok ? await res.json() : null;
  } catch {
    serverReachable = false;
    oracle = null;
  }
  paintOracle();
}

async function postOracle(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText || 'the Library refused that');
  return data;
}

async function bindOracle() {
  note('binding…', '');
  try {
    oracle = await postOracle('/api/oracle', {
      provider: els.oracleProvider.value,
      model: els.oracleModel.value.trim(),
      baseUrl: els.oracleBase.value.trim(),
      apiKey: els.oracleKey.value,
    });
    paintOracle();
    note('Bound. Test it, or commission a work.', 'good');
  } catch (e) {
    note(e.message || String(e), 'bad');
  }
}

/* BIND only writes down what you typed; TEST is the one that finds out whether
 * the key is real, the model name exists and the local server is running. */
async function testOracle() {
  note('asking…', '');
  try {
    const data = await postOracle('/api/oracle/test', {});
    if (data.ok) note('It answers: "' + String(data.reply || '').slice(0, 60) + '"', 'good');
    else note(data.error || 'no answer', 'bad');
  } catch (e) {
    note(e.message || String(e), 'bad');
  }
}

/* ASK THE ENDPOINT WHAT IT SERVES.
 *
 * Binding a hosted provider is a menu choice. Binding a box on your own
 * network is not: nobody remembers the exact id a local server files a model
 * under, and one character wrong reads as a dead endpoint rather than as a
 * typo. So type the host, press this, and pick the model off the machine's
 * own list — the answers land in the MODEL field's suggestions, and if there
 * is only one it is filled in for you.
 *
 * Sent from the form rather than from what is bound, so it works BEFORE you
 * commit to anything. It costs no tokens; it is a listing, not a call. */
async function askWhatItServes() {
  note('asking the endpoint…', '');
  try {
    const data = await postOracle('/api/oracle/models', {
      provider: els.oracleProvider.value,
      model: els.oracleModel.value.trim(),
      baseUrl: els.oracleBase.value.trim(),
      apiKey: els.oracleKey.value,
    });
    if (!data.ok) { note(data.error || 'the endpoint did not answer', 'bad'); return; }
    const models = data.models || [];
    els.oracleModels.innerHTML = models.map((m) =>
      '<option value="' + esc(m) + '"></option>').join('');
    /* A machine serving exactly one model does not need you to choose. */
    if (models.length === 1) els.oracleModel.value = models[0];
    else if (!models.includes(els.oracleModel.value.trim())) els.oracleModel.value = '';
    note(models.length === 1
      ? 'It serves ' + models[0] + ' — filled in for you.'
      : 'It serves ' + models.length + ' models: open the MODEL field and pick one.', 'good');
  } catch (e) {
    note(e.message || String(e), 'bad');
  }
}

async function forgetOracle() {
  note('forgetting…', '');
  try {
    oracle = await postOracle('/api/oracle', { reset: true });
    paintOracle();
    note('Forgotten. Back to whatever the environment says.', '');
  } catch (e) {
    note(e.message || String(e), 'bad');
  }
}

/* installExpansion lives in registry.js, so the robot delver folds a Library
 * file through the very same code; this only says what level the company is
 * at, which caps the gate a written sanctum opens at. */
function installExpansion(exp) {
  return installInto(registry, exp, { companyLevel: game ? game.companyLevel() : undefined });
}

async function fetchExpansions() {
  try {
    const res = await fetchWithin('/api/expansions', { headers: { 'Content-Type': 'application/json' } });
    if (!res.ok) return;
    const list = await res.json();
    let changed = false;
    for (const e of list) changed = installExpansion(e) || changed;
    if (changed) persistRegistry();
  } catch (e) { /* offline */ }
}

/* Where a freshly written dungeon's mouth is, and what it asks of you — said
 * at the moment it is certified, so nobody commissions a sanctum and is left
 * to discover the gate on their own. */
function dungeonGateNote(d) {
  if (!d || !game) return '';
  const reqs = d.requires || d.unlockAfter;
  const list = Array.isArray(reqs) ? reqs : (reqs ? [reqs] : []);
  const unmet = list.filter((r) => !game.isDungeonCleared(r));
  if (unmet.length) {
    const names = unmet.map((r) => (game.dungeonById(r) || {}).name || r).join(' and ');
    return 'Its mouth will open in the Whetstone’s east field once ' + names + ' is conquered.';
  }
  let note = 'Its mouth stands in the Whetstone’s east field';
  const band = game.levelBand ? game.levelBand(d) : '';
  if (band) {
    note += ', cut for a company of ' + game.levelLabel(d);
    if (game.companyLevel() < (d.minLevel || 0)) note += ' — too deep for you yet';
  }
  return note + '.';
}

async function doExpand(action) {
  els.libResult.innerHTML = '<div class="lib-status">The quills are scraping…</div>';
  const focus = (els.libFocus.value || '').trim();
  const source = (els.libSource.value || '').trim();
  try {
    const p = game && game.state.player;
    const bodyContext = { focus };
    if (source) bodyContext.source = source;
    /* THE WORLD IT IS WRITING INTO. Built from the lore itself rather than
     * from a copy of it, so a briefing cannot go stale when the writing
     * grows — and sent every time, because the register is the part a model
     * gets wrong first. */
    /* A written sanctum may not be gentler than the last thing the company
     * cleared — the model does not know what that was, so the floor is sent
     * rather than asked for. */
    if (game) {
      const cleared = game.availableDungeons().filter((d) => d && game.isDungeonCleared(d.id));
      bodyContext.minThreat = cleared.reduce((n, d) => Math.max(n, (d.threat || 0) + 2), 0);
    }
    bodyContext.lore = loreBriefing({
      dungeons: game ? game.availableDungeons().map((x) => x && x.name).filter(Boolean) : [],
      places: game ? game.regionPlaces().filter((p) => p.kind === 'town').map((p) => p.name) : [],
    });
    /* Tell the oracle who is asking, so what it writes is worth meeting. */
    if (p) {
      bodyContext.depth = p.level;
      if (action === 'ability') bodyContext.cls = p.cls;
      const d = game.dungeonById(p.dungeonId);
      if (d && d.theme) bodyContext.theme = d.theme;
      bodyContext.existing = game.availableDungeons().map((x) => x && x.name).filter(Boolean).join(', ');
    }
    const res = await fetch('/api/expand', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, context: bodyContext }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      els.libResult.innerHTML = '<div class="lib-status" style="color:var(--red)">The oracle is silent: ' + esc(data.error || res.statusText || 'unknown error') + '</div>' +
        (res.status === 503 ? '<p class="tiny">Open THE ORACLE above and bind a provider — no restart needed.</p>' : '');
      if (res.status === 503) { els.oraclePanel.open = true; refreshOracle(); }
      return;
    }
    const exp = data.expansion;
    const installedId = installExpansion(exp);
    if (installedId) {
      persistRegistry();
      /* Into the character's own record too, so the next CONTINUE carries it
       * even if the server file is ever cleared. */
      saveGame();
      logLine('The Library certifies a new work: ' + (exp.name || exp.type || 'a binding'), 'good');
      const dung = exp.type === 'dungeon'
        ? (registry.dungeons || []).find((x) => x.id === (typeof installedId === 'string' ? installedId : exp.id))
        : null;
      const gate = dung ? dungeonGateNote(dung) : '';
      els.libResult.innerHTML = '<div class="expansion-card"><b>' + esc(exp.name || 'New ' + (exp.type || 'content')) + '</b>' +
        '<p class="flavor">' + esc(exp.flavor || exp.description || '') + '</p>' +
        (gate ? '<p class="tiny">' + esc(gate) + '</p>' : '') + '</div>';
      if (exp.type === 'dungeon') {
        logLine('A dungeon unfolds on the map: ' + (dung ? dung.name : exp.name) + '. ' + gate, 'gold');
        /* A mouth is only ever laid when the town floor is built, so a sanctum
         * commissioned while standing in the Whetstone used to stay invisible
         * until the next climb down and back up. Rebuild the field now and the
         * mouth is there when the Library closes. */
        if (game && game.inTown && game.inTown()) game.loadTown('keep');
      }
    } else {
      els.libResult.innerHTML = '<div class="lib-status">The worked page is blank.</div>';
    }
    if (game) { renderCodex(game); renderLibrary(game); if (currentTab === 'gear') renderGear(game); }
  } catch (e) {
    els.libResult.innerHTML = '<div class="lib-status" style="color:var(--red)">Scribes fumbled: ' + esc(e.message || e) + '</div>';
  }
}

/* ---------------- boot & init ---------------- */
function setBootNote() {
  const chars = playable(STORE);
  const last = chars.find((c) => c.id === pickLast(STORE));
  els.saveNote.textContent = !chars.length
    ? 'No archive yet. Forge a new soul.'
    : (last ? 'Last down: ' + last.name + ', ' + ((CLASSES[last.cls] || {}).name || last.cls) +
        ' of level ' + (last.level || 1) + (last.fallen ? ', fallen.' : '.') : '') +
      (chars.length > 1 ? '  ' + chars.length + ' in the ledger.' : '');
  els.btnContinue.style.display = chars.length ? '' : 'none';
  els.btnLedger.style.display = chars.length ? '' : 'none';
}

async function boot() {
  initRenderPrefs();
  migrateLegacyStorage();
  loadRegistry();
  /* Both at once: each has its own deadline, and waiting on them in turn
   * doubled the worst case. */
  await Promise.all([refreshOracle(), fetchExpansions()]);

  els.btnNew.onclick = () => beginCreate();
  els.btnContinue.onclick = () => doContinue();
  els.btnReroll.onclick = () => { rolled = rollStats(); paintAttrs(); };
  els.btnEnter.onclick = () => doEnter();
  els.charName.addEventListener('keydown', (e) => { if (e.key === 'Enter') doEnter(); });
  els.btnResurrect.onclick = () => doResurrect();
  els.btnRoster.onclick = () => doRoster();
  els.btnArrivalOk.onclick = () => nextCard();
  els.btnVictoryOk.onclick = () => { clearCards(); doRoster(); };
  els.btnLibClose.onclick = () => { overlayHideAll(); canvasFocus(); };
  els.btnLedger.onclick = () => openLedger(false);
  els.btnLedgerNew.onclick = () => beginCreate();
  els.btnLedgerClose.onclick = () => closeLedger();
  els.btnSaves.onclick = () => openLedger(true);
  els.btnView.onclick = () => setView(viewMode === 'iso' ? 'classic' : 'iso');
  if (els.btnView) {
    els.btnView.textContent = viewMode === 'iso' ? 'ISO' : 'TOP';
    els.btnView.title = 'Switch to the ' + (viewMode === 'iso' ? 'top-down map' : 'isometric scene') + ' (V)';
  }
  els.btnLedgerImport.onclick = () => els.ledgerImportFile.click();
  els.ledgerImportFile.onchange = () => {
    const f = els.ledgerImportFile.files && els.ledgerImportFile.files[0];
    importCharacterFile(f).finally(() => { els.ledgerImportFile.value = ''; });
  };
  els.ledgerList.addEventListener('click', ledgerClick);
  /* DRAGGING A NAMEPLATE REORDERS THE COMPANY. The roster decides who
   * stands where on arrival and who inherits the reins, so the player
   * gets to say what it is: pick a plate up, drop it on another, and the
   * two trade places in the line. */
  let dragFrom = null;
  els.partyStrip.addEventListener('dragstart', (e) => {
    const b = e.target.closest('[data-view]');
    if (!b) return;
    dragFrom = Number(b.dataset.view);
    b.classList.add('dragging');
    if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', String(dragFrom)); } catch { /* some browsers refuse */ } }
  });
  els.partyStrip.addEventListener('dragend', () => {
    dragFrom = null;
    els.partyStrip.querySelectorAll('.dragging, .drop-target')
      .forEach((el) => el.classList.remove('dragging', 'drop-target'));
  });
  els.partyStrip.addEventListener('dragover', (e) => {
    const b = e.target.closest('[data-view]');
    if (dragFrom === null || !b) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    els.partyStrip.querySelectorAll('.drop-target').forEach((el) => el.classList.remove('drop-target'));
    if (Number(b.dataset.view) !== dragFrom) b.classList.add('drop-target');
  });
  els.partyStrip.addEventListener('drop', (e) => {
    const b = e.target.closest('[data-view]');
    if (dragFrom === null || !b || !game) return;
    e.preventDefault();
    const to = Number(b.dataset.view);
    if (game.reorderParty(dragFrom, to)) {
      const order = game.state.party.members.filter(Boolean).map((m) => m.name).join(', ');
      game.log('The company falls in: ' + order + '.');
      /* A pinned view follows its character through the shuffle. */
      viewedIdx = null;
      renderStats(game); renderGear(game); renderHud(game); renderGame(game); saveGame();
    }
    dragFrom = null;
  });

  els.partyStrip.addEventListener('click', (e) => {
    const b = e.target.closest('[data-view]');
    if (!b || !game) return;
    const i = Number(b.dataset.view);
    const m = game.state.party.members[i];
    /* Between fights, focusing a member HANDS THEM THE REINS — you steer
     * who you are looking at, which is what "I put the focus on the
     * fighter before moving" was always meant to do. Mid-fight the round
     * decides who acts, and a chip click only picks whose sheet shows. */
    if (game.handReins(i)) {
      viewedIdx = null;   /* the sheets follow the reins */
      renderGame(game); renderHud(game);
    } else {
      viewedIdx = m === game.state.player ? null : i;
    }
    givingUid = null;
    renderStats(game); renderGear(game);
  });
  els.btnHelp.onclick = () => showHelp();
  els.btnHelpClose.onclick = () => closeHelp();
  els.dlgSend.onclick = () => dlgSend();
  els.dlgInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); dlgSend(); }
    /* The input has the focus while you talk, and the page's own key handler
     * steps aside for inputs — so the ESC the placeholder promises never
     * arrived. It is answered here. */
    else if (e.key === 'Escape') { e.preventDefault(); closeDialogue(); }
  });
  if (els.dlgLeave) els.dlgLeave.onclick = () => closeDialogue();

  els.libActions.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]');
    if (b && !b.disabled) doExpand(b.dataset.act);
  });
  els.oracleProvider.onchange = () => onProviderPicked();
  els.btnOracleSave.onclick = () => bindOracle();
  els.btnOracleTest.onclick = () => testOracle();
  els.btnOracleModels.onclick = () => askWhatItServes();
  els.btnOracleForget.onclick = () => forgetOracle();

  if (els.btnRegionClose) els.btnRegionClose.onclick = () => closeRegion();
  if (els.regionMap) els.regionMap.addEventListener('click', (e) => {
    const b = e.target.closest('[data-travel]');
    if (!b || !game || b.disabled) return;
    /* Close the chart FIRST. Travelling to a dungeon you have been in raises the
     * floor-choice card, and hiding the overlay afterwards swallowed that card
     * and stranded the company on the old floor with the new place's name. */
    closeRegion();
    if (game.travelTo(b.dataset.travel)) { renderAll(game); saveGame(); }
    else openRegion();
  });

  document.querySelectorAll('#sheets-tabs .tab').forEach((t) => {
    t.onclick = () => setTab(t.dataset.tab);
  });

  els.equipmentBlock.addEventListener('click', equipmentClick);
  els.inventoryBlock.addEventListener('click', inventoryClick);
  /* A right-click drops; a long press on a phone ALSO fires contextmenu,
   * and dropped whatever the thumb rested on. Only a mouse drops this way. */
  let lastPointer = 'mouse';
  els.inventoryBlock.addEventListener('pointerdown', (e) => { lastPointer = e.pointerType || 'mouse'; });
  els.inventoryBlock.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (lastPointer === 'touch') return;
    inventDrop(e);
  });
  /* The touch bar: each button is the key printed on it, through the same
   * handler the keyboard uses, so the two cannot disagree. */
  const touchBar = document.getElementById('touch-bar');
  if (touchBar) {
    touchBar.addEventListener('click', (e) => {
      const b = e.target.closest('[data-key]');
      if (!b || !game) return;
      onKey({ key: b.dataset.key, code: '', shiftKey: false, target: document.body, preventDefault() {} });
    });
  }
  els.beltBlock.addEventListener('click', beltClick);

  window.addEventListener('resize', () => { fitCanvas(); if (game) renderGame(game); });
  els.canvas.addEventListener('click', onCanvasClick);
  els.canvas.addEventListener('mousemove', onCanvasMove);
  els.canvas.addEventListener('mouseleave', onCanvasLeave);
  els.canvas.addEventListener('wheel', (e) => {
    if (viewMode !== 'iso') return;
    e.preventDefault();
    setIsoZoom(isoZoom * (e.deltaY < 0 ? 1.1 : 0.9));
  }, { passive: false });
  document.addEventListener('keydown', onKey);
  /* THE BREATHING PAUSES WHEN NOBODY IS THERE. The idle stances animate at
   * five frames a second, and each frame is a full redraw of the scene —
   * measured at about 4% of a core in a browser left open on a quiet floor.
   * After fifteen seconds with no key, click, wheel or touch, the frames
   * stop (the scene stays drawn, still) until the next input. */
  let lastInput = performance.now();
  const woke = () => { lastInput = performance.now(); };
  for (const ev of ['keydown', 'pointerdown', 'pointermove', 'wheel', 'touchstart']) {
    window.addEventListener(ev, woke, { passive: true, capture: true });
  }
  const IDLE_MS = 15000;
  const anim = setInterval(() => {
    if (!game || document.hidden) return;
    if (performance.now() - lastInput > IDLE_MS) return;
    renderGame(game);
  }, 200);
  document.addEventListener('keydown', (e) => { if (e.key === 'F5' || (e.key === 's' && (e.metaKey || e.ctrlKey))) saveGame(); });

  setBootNote();
  els.overlay.classList.remove('hidden');
  els.boot.classList.remove('hidden');
}

/* ---------------- gear click handlers ---------------- */
function equipmentClick(e) {
  const b = e.target.closest('[data-act]');
  if (!b || !game) return;
  if (b.dataset.act === 'unequip') { game.unequip(b.dataset.slot, viewedMember(game)); renderGear(game); renderStats(game); saveGame(); canvasFocus(); }
}

function inventoryClick(e) {
  const b = e.target.closest('button');
  if (!b || !game || b.disabled) return;
  const p = viewedMember(game);
  if (b.dataset.giveStart !== undefined) {
    const it = p.inventory[Number(b.dataset.giveStart)];
    givingUid = it && it.uid;
  } else if (b.dataset.giveCancel !== undefined) {
    givingUid = null;
  } else if (b.dataset.giveTo !== undefined) {
    const to = game.state.party.members[Number(b.dataset.giveTo)];
    game.giveItem(p.inventory[Number(b.dataset.give)], to, p);
    givingUid = null;
  } else if (b.dataset.drop !== undefined) {
    game.drop(p.inventory[Number(b.dataset.drop)], p);
  } else if (b.dataset.bind !== undefined) {
    game.bindToBelt(p.inventory[Number(b.dataset.bind)], p);
  } else if (b.dataset.inv !== undefined) {
    const it = p.inventory[Number(b.dataset.inv)];
    /* Wearing is arranging straps — free, anyone's. Drinking spends the
     * turn of whoever drinks: at the reins, the classic path; a companion
     * between fights, the standing swig (refused with a line mid-fight). */
    if (isWorn(it)) game.equip(it, p);
    else if (p !== game.state.player) game.useItemAs(p, it);
    else game.useItem(it);
  } else if (b.dataset.wield !== undefined) {
    /* A wand is the one thing worth both verbs: fire it for the working it
     * carries, or hold it, which lends its damage to the arm and — if it is
     * a focus — its power back to the reserve. One button could only ever
     * be a lie about the other. */
    game.equip(p.inventory[Number(b.dataset.wield)], p);
  }
  renderGear(game); renderStats(game); saveGame(); canvasFocus();
}

function inventDrop(e) {
  /* data-inv lives on one button in the row, so closest() from the row, the
   * name or either other button used to find nothing at all. */
  if (!game || !e.target || !e.target.closest) return;
  const row = e.target.closest('.eq-row');
  const b = row && row.querySelector('button[data-inv]');
  if (!b) return;
  game.drop(viewedMember(game).inventory[Number(b.dataset.inv)], viewedMember(game));
  renderGear(game); renderStats(game); saveGame();
}

function beltClick(e) {
  const use = e.target.closest('[data-use-belt]');
  if (use && game && !use.disabled) {
    const who = viewedMember(game);
    if (who !== game.state.player) game.useBeltItemAs(who, Number(use.dataset.useBelt));
    else game.useBeltItem(Number(use.dataset.useBelt));
    renderGear(game); renderStats(game); saveGame(); canvasFocus();
    return;
  }
  const b = e.target.closest('[data-belt]');
  if (!b || !game) return;
  game.setBelt(Number(b.dataset.belt), null, viewedMember(game));
  renderGear(game); saveGame(); canvasFocus();
}

boot();

