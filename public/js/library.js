/* THE BLACK LIBRARY'S PANEL: binding an oracle (the provider menu, the key
 * field, TEST and the model listing), commissioning a work, and installing
 * what the server has already written.
 *
 * Split from main.js. The oracle itself — which model answers, and how —
 * is the server's (lib/oracle.js); this is the page's side of it.
 */

import { esc } from './html.js';
import { dialogue } from './npc.js';
import { PROVIDERS, providerById } from './providers.js';
import { installExpansion as installInto } from './registry.js';
import { loreBriefing } from './world.js';
import {
  currentTab, els, game, logLine, overlayShow, persistRegistry,
  registry, saveGame,
} from './main.js';
import { renderCodex, renderGear, renderLibrary } from './panels.js';

/* ---------------- library overlay & expansions ---------------- */
export const EXP_ACTIONS = [
  ['dungeon', 'FOUND A NEW DUNGEON'],
  ['monster', 'SPEAK A MONSTER'],
  ['item', 'ENCHANT AN ITEM'],
  ['ability', 'GRANT AN ABILITY'],
];

/* ---------------- the oracle ---------------- *
 *
 * The panel used to be one line of text telling you to set an environment
 * variable and restart, above four buttons that would fail if you had not.
 * Everything it needs is here now, and nothing it changes needs a restart.
 */

/* What the server last told us. `null` means we have not managed to ask.
 * `serverReachable` is set false only when the ask itself failed — which is the
 * difference between a bound Oracle and the static build that has no server. */
export let oracle = null;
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
export function onProviderPicked() {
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

export function paintOracle() {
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

export async function refreshOracle() {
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

export async function bindOracle() {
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
export async function testOracle() {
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
export async function askWhatItServes() {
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

export async function forgetOracle() {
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
export function installExpansion(exp) {
  return installInto(registry, exp, { companyLevel: game ? game.companyLevel() : undefined });
}

export async function fetchExpansions() {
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

export async function doExpand(action) {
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

/* Open the Library overlay: the commissions, and the oracle fold — opened
 * by itself when nothing is bound yet. (It sat among the region-map code.) */
export function openLibrary(openTheOracle) {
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
