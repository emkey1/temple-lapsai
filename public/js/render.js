/* THE RENDERER: the sprite bridge (atlases, sheets, tilesets, the paper-doll
 * heroes), the classic top-down map, and the isometric scene.
 *
 * Split from main.js, which keeps the input, the panels and the flow. This
 * module owns the view's own state — which view, the camera, the zoom, the
 * walls up or down, the range rings — and main.js changes it only through
 * the setters at the foot of this file. It reads the game, the hover and the
 * walk route from main.js, where they live.
 */

import { cls, getTheme } from './base.js';
import { PLAYER_GLYPH, abilityReach, monsterTint } from './contract.js';
import { ISO, diamondPath, isoToScreen, makeViewTest, paintOrder } from './iso.js';
import { H, T, W, doorLeafFacesSouth } from './mapgen.js';
import { NPC_GLYPH } from './npc.js';
import { hashName } from './portraits.js';
import { HERO_HEADS, HERO_LAYERS, creatureDefUrl, creatureSheetUrl, heroDefUrl, heroLayerUrl, loadImage, monsterTokenSpec, parseAnimationDef, parseTilesetDef, sheetForMonster, tilesetDefUrl, tilesetUrl } from './sprites.js';
import {
  STORE, drawMouseOverlay, els, game, hoverLabel, hoverPath,
  hoverTile, monsterAtTile, routeDotStyles, tintOf, viewedMember, walkPath,
} from './main.js';

/* ---------------- the sprite bridge ----------------
 *
 * The Flare sheets drawn onto the old square grid, ahead of the isometric
 * renderer they were fetched for. Each sheet arrives lazily — image and
 * definition together — and until it does, or if it never does, the glyph
 * token underneath keeps the game playable. Bodies stand on tinted rings,
 * party colours and monster reds, which is where the colour coding lives
 * now that the sprites themselves cannot be tinted. */

const SPRITE_GRID = 32;    /* minicore's nominal tile, the scale sprites were made for */
const sheetCache = new Map();

function getSheet(kind, name, sex) {
  const key = kind + ':' + (sex ? sex + '/' : '') + name;
  if (sheetCache.has(key)) {
    const v = sheetCache.get(key);
    return v === 'pending' ? null : v;
  }
  sheetCache.set(key, 'pending');
  const imgUrl = kind === 'hero' ? heroLayerUrl(sex, name) : creatureSheetUrl(name);
  const defUrl = kind === 'hero' ? heroDefUrl(sex, name) : creatureDefUrl(name);
  Promise.all([
    loadImage(imgUrl),
    fetch(defUrl).then((r) => (r.ok ? r.text() : null)).catch(() => null),
  ]).then(([img, text]) => {
    sheetCache.set(key, img && text ? { img, def: parseAnimationDef(text) } : null);
    lastTiles = '';   /* so the next paint notices the art arrived */
  });
  return null;
}

/* The floor atlases, cached the same way as the creature sheets. */
function getTileset(name) {
  const key = 'tileset:' + name;
  if (sheetCache.has(key)) {
    const v = sheetCache.get(key);
    return v === 'pending' ? null : v;
  }
  sheetCache.set(key, 'pending');
  Promise.all([
    loadImage(tilesetUrl(name)),
    fetch(tilesetDefUrl(name)).then((r) => (r.ok ? r.text() : null)).catch(() => null),
  ]).then(([img, text]) => {
    sheetCache.set(key, img && text ? { name, img, def: parseTilesetDef(text) } : null);
    lastTiles = '';
  });
  return null;
}

/* A one-line status over the scene while a big atlas is still arriving, so a
 * slow load reads as loading rather than as broken. */
let assetNoteText = '';
function noteAsset(text) {
  if (!els.assetNote) return;
  const t = text || '';
  if (t === assetNoteText) return;
  assetNoteText = t;
  els.assetNote.textContent = t;
  els.assetNote.classList.toggle('hidden', !t);
}

/* AN ATLAS'S OWN SCALE. Flare's tilesets are drawn for a 192px diamond;
 * ours is 64. Floors get away with it — a ground piece painting three
 * tiles' worth of turf just bleeds over its neighbours, which is how the
 * texture reads continuous — but a PROP drawn at native size is a
 * three-times-lifesize anvil beside a correctly-sized house. Derived from
 * the atlas's own first tile rather than hardcoded, so a set authored at
 * another scale (the medieval kit, at 64) needs no special case. */
const atlasScaleCache = new Map();
function atlasScale(tset) {
  if (!tset || !tset.def) return 1;
  if (atlasScaleCache.has(tset.name)) return atlasScaleCache.get(tset.name);
  const first = Object.values(tset.def.tiles).find((r) => r && r.w > 0);
  const s = first ? ISO.TW / first.w : 1;
  atlasScaleCache.set(tset.name, s);
  return s;
}

/* THE BLACK IS NOT ROCK, SO IT SHOULD NOT BE PAINT.
 *
 * Flare's cliff and cavern pieces carry a large near-black margin — the
 * face that, in a continuous Flare cliff, the NEXT piece covers. This
 * renderer sets one piece per tile, so that margin stays visible and the
 * caverns read as slabs of void with a stripe of rock. The margin is
 * keyed OUT: near-black opaque pixels made transparent, hard below a
 * threshold and feathered above it so a crevice the artist meant as depth
 * does not become a hole.
 *
 * PER PIECE, not per atlas. The first version keyed the whole sheet —
 * 3072x5760 is seventeen million pixels, some seventy megabytes of canvas
 * per set, and because the context was opened `willReadFrequently` every
 * later drawImage came off a CPU-backed surface instead of the GPU. Three
 * atlases in and the whole scene crawled, worse the longer you played and
 * the more sets you had walked through. A wall vocabulary uses a handful
 * of pieces; keying just those costs well under a megabyte and draws at
 * full speed. */
const keyedPieces = new Map();
function getKeyedPiece(tset, id) {
  const key = tset.name + ':' + id;
  if (keyedPieces.has(key)) return keyedPieces.get(key);
  const r = tset.def.tiles[id];
  if (!r) { keyedPieces.set(key, null); return null; }
  /* Read on a scratch surface, then hand the result to a clean canvas the
   * compositor is happy to keep on the GPU. */
  const scratch = document.createElement('canvas');
  scratch.width = r.w; scratch.height = r.h;
  const sx = scratch.getContext('2d', { willReadFrequently: true });
  sx.drawImage(tset.img, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
  const px = sx.getImageData(0, 0, r.w, r.h);
  const d = px.data;
  let rs = 0, gs = 0, bs = 0, n = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 8) continue;
    const sum = d[i] + d[i + 1] + d[i + 2];
    if (sum < 42) { d[i + 3] = 0; continue; }
    if (sum < 96) d[i + 3] = Math.round(d[i + 3] * ((sum - 42) / 54));
    rs += d[i]; gs += d[i + 1]; bs += d[i + 2]; n++;
  }
  sx.putImageData(px, 0, 0);
  const out = document.createElement('canvas');
  out.width = r.w; out.height = r.h;
  out.getContext('2d').drawImage(scratch, 0, 0);
  const hex = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  const made = { img: out, w: r.w, h: r.h, ox: r.ox, oy: r.oy,
    avg: n ? '#' + hex(rs / n) + hex(gs / n) + hex(bs / n) : null };
  keyedPieces.set(key, made);
  return made;
}

/* The colour a faceless wall mass wears: the average of the stone this
 * set's own wall pieces are painted in, taken from the keyed pieces that
 * are already built. Cached per set, since it never changes. */
const rockTones = new Map();
function rockToneOf(tset) {
  if (!tset || !WALL_VOCAB[tset.name]) return null;
  if (rockTones.has(tset.name)) return rockTones.get(tset.name);
  const v = WALL_VOCAB[tset.name];
  const ids = [...(v.x || []), ...(v.y || []), ...(v.corner || []), ...(v.inner || [])];
  let rs = 0, gs = 0, bs = 0, n = 0;
  for (const id of ids) {
    const kp = getKeyedPiece(tset, id);
    if (!kp || !kp.avg) continue;
    const h = kp.avg;
    rs += parseInt(h.slice(1, 3), 16);
    gs += parseInt(h.slice(3, 5), 16);
    bs += parseInt(h.slice(5, 7), 16);
    n++;
  }
  const hex = (x) => Math.round(x).toString(16).padStart(2, '0');
  const tone = n ? '#' + hex(rs / n) + hex(gs / n) + hex(bs / n) : null;
  rockTones.set(tset.name, tone);
  return tone;
}

/* Which atlas dresses which theme: the masonry sets for built places, the
 * rough stone for grown ones. */
const THEME_TILESET = {
  temple: 'tileset_dungeon', tomb: 'tileset_dungeon', halls: 'tileset_dungeon',
  abyss: 'tileset_dungeon', arcane: 'tileset_dungeon',
  sewers: 'tileset_cave', cavern: 'tileset_cave', crystal: 'tileset_cave',
  fire: 'tileset_cave', ice: 'tileset_cave', jungle: 'tileset_cave',
};

/* Flare's floors: ids 16-19 are the plain stones, the higher ids the worn
 * and decorated ones. The hash is position, so a floor keeps its face. */
function floorPieceId(def, x, y) {
  const h = ((x * 73856093) ^ (y * 19349663)) >>> 0;
  let id = 16 + (h % 4);
  if (h % 19 === 0) {
    const decor = 36 + ((h >> 4) % 11);
    if (def.tiles[decor]) id = decor;
  }
  return def.tiles[id] ? id : 16;
}

/* Kenney's furniture: single images, no definitions — a piece is a
 * picture with its feet at the bottom. Cached like everything else. */
function getProp(piece) {
  const key = 'prop:' + piece;
  if (sheetCache.has(key)) {
    const v = sheetCache.get(key);
    return v === 'pending' ? null : v;
  }
  sheetCache.set(key, 'pending');
  loadImage('assets/props/kenney/' + piece + '.png').then((img) => {
    sheetCache.set(key, img || null);
    lastTiles = '';
  });
  return null;
}

/* Flare's compass: eight directions counted clockwise from west. If the art
 * ever disagrees with this table, this is the one line to argue with. */
function flareDir(dx, dy) {
  if (!dx && !dy) return 6;   /* facing the viewer */
  return Math.round((Math.atan2(dy, dx) + Math.PI) / (Math.PI / 4)) % 8;
}

function pickFrame(def, animName, dir, hold) {
  const anim = def.animations[animName] || def.animations.stance;
  if (!anim) return null;
  const frames = anim.frames[dir] || anim.frames[6] || anim.frames[0];
  if (!frames || !frames.length) return null;
  const n = frames.length;
  if (hold) return frames[n - 1];
  const dur = Math.max(100, anim.duration || 1000);
  let i = Math.floor(((performance.now() % dur) / dur) * n);
  if (anim.type === 'back_forth' && n > 1) {
    const cycle = 2 * n - 2;
    i = Math.floor(((performance.now() % (dur * 2)) / (dur * 2)) * cycle);
    if (i >= n) i = cycle - i;
  }
  return frames[Math.max(0, Math.min(n - 1, i))];
}

/* The tallest stance frame is what a creature's size means: the number the
 * artist actually drew, from the 12px antlion to the 114px wyrm. */
function stanceHeight(def) {
  let h = 0;
  const st = def.animations.stance || Object.values(def.animations)[0];
  if (st) for (const dir of st.frames) for (const f of dir || []) if (f && f.h > h) h = f.h;
  return h || SPRITE_GRID;
}

/* Draws one sheet's current frame with its feet on the tile. The frame's
 * offsets are relative to the entity's anchor, which is what keeps a hero's
 * six layers of gear standing inside each other rather than beside.
 *
 * Two scales: hero layers share one fixed scale, because they must agree
 * with each other; creatures are scaled from their own stance height along
 * a compressed curve, so a rat is small without being invisible and a wyrm
 * is enormous without being the whole room.
 *
 * Both read that curve in the art's own pixels, and the art no longer agrees
 * with itself about how big a pixel is: a repacked sheet carries six times
 * the detail in the same creature. So the height is divided back down to the
 * scale the curve was tuned against before it is asked how big a thing is,
 * and multiplied back up when the drawing happens. Sheets that were never
 * repacked declare a scale of one and pass through untouched. */
function drawFrameAt(ax, ay, unit, entry, animName, dir, opts = {}) {
  const f = pickFrame(entry.def, animName, dir, opts.hold);
  if (!f) return false;
  const ctx = els.ctx;
  const src = entry.def.scale || 1;
  let scale;
  if (opts.fit) {
    if (!entry.baseH) entry.baseH = stanceHeight(entry.def);
    const nominal = entry.baseH / src;
    const targetH = unit * Math.min(1.9, Math.max(0.7, 0.5 + 0.55 * nominal / 40));
    scale = (targetH / entry.baseH) * (opts.scale || 1);
  } else {
    scale = (unit / (28 * src)) * (opts.scale || 1);
  }
  if (opts.dim) ctx.globalAlpha = 0.55;
  ctx.drawImage(entry.img, f.x, f.y, f.w, f.h,
    ax - f.ox * scale, ay - f.oy * scale, f.w * scale, f.h * scale);
  ctx.globalAlpha = 1;
  return true;
}

function drawFrame(x, y, entry, animName, dir, opts = {}) {
  if (x < camX || y < camY || x >= camX + viewW || y >= camY + viewH) return false;
  const s = ts;
  return drawFrameAt((x - camX) * s + s / 2, (y - camY) * s + s * 0.85, s, entry, animName, dir, opts);
}

function drawRingAt(ax, ay, rx, ry, color, opts = {}) {
  const ctx = els.ctx;
  ctx.beginPath();
  ctx.ellipse(ax, ay, rx, ry, 0, 0, Math.PI * 2);
  if (opts.fill) { ctx.fillStyle = opts.fill; ctx.fill(); }
  ctx.strokeStyle = color;
  ctx.lineWidth = opts.bold ? 2 : 1;
  ctx.globalAlpha = opts.dim ? 0.5 : 0.9;
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.lineWidth = 1;
}

function drawRing(x, y, color, opts = {}) {
  if (x < camX || y < camY || x >= camX + viewW || y >= camY + viewH) return;
  const s = ts;
  drawRingAt((x - camX) * s + s / 2, (y - camY) * s + s * 0.82, s * 0.38, s * 0.17, color, opts);
}

/* Nothing on a member says man or woman, so the name decides, stably. */
export function heroSex(m) {
  return hashName(m.name) % 2 ? 'female' : 'male';
}

/* A member as a paper doll: bare body, then head, then everything worn over
 * it, in the order the lists in sprites.js were written. The fallen lie on
 * the last frame of their dying. Returns false if not one layer was ready,
 * so the caller can fall back to the glyph its renderer knows how to draw. */
function drawMemberAt(ax, ay, unit, rx, ry, m, tint, acting) {
  const sex = heroSex(m);
  const dead = m.hp <= 0;
  /* Facing where they last meant to go; a body with no history faces the
   * camera, because flareDir answers 6 for a zero delta. */
  const dir = flareDir(m.faceDx || 0, m.faceDy || 0);
  drawRingAt(ax, ay, rx, ry, dead ? '#7a3a30' : tint, {
    bold: acting,
    fill: acting ? 'rgba(255,255,255,0.10)' : undefined,
    dim: !acting && !dead,
  });
  const base = HERO_LAYERS[m.cls] || [];
  const layers = [...base.slice(0, 2), HERO_HEADS[sex], ...base.slice(2)];
  let drew = false;
  for (const layer of layers) {
    const entry = getSheet('hero', layer, sex);
    if (entry && drawFrameAt(ax, ay, unit, entry, dead ? 'die' : 'stance', dir, { dim: dead, hold: dead })) drew = true;
  }
  return drew;
}

function drawMember(m, tint, acting) {
  const s = ts;
  const ax = (m.x - camX) * s + s / 2, ay = (m.y - camY) * s + s * 0.85;
  const drew = drawMemberAt(ax, ay - s * 0.03, s, s * 0.38, s * 0.17, m, tint, acting);
  if (!drew) drawGlyph(m.x, m.y, PLAYER_GLYPH, m.hp <= 0 ? '#7a3a30' : tint, !acting && m.hp > 0, acting);
}

/* ---------------- canvas renderer ---------------- */
export let ts = 20;
export let viewW = W, viewH = H;   /* size of the visible window, in tiles */
export let camX = 0, camY = 0;     /* top-left tile of that window */
export let lastTiles = '';

/* How much floor to try to show before tiles are allowed to shrink further. */
const TARGET_COLS = 42;
const TARGET_ROWS = 27;

/* How many device pixels stand behind one CSS pixel of the canvas: the
 * page's own zoom times the display's density. The bitmap is allocated at
 * this scale and every renderer draws through it as a base transform, so
 * the artwork reaches the glass at true resolution instead of being
 * painted small and stretched blurry — which is what "the game looks very
 * low resolution" was. */
export let pixelScale = 1;

export function fitCanvas() {
  const vp = els.viewport;
  /* clientWidth/Height are in the same unzoomed CSS pixels that the canvas's
   * own style width uses, so the two agree under `html { zoom }`. Measuring
   * with getBoundingClientRect() instead is what oversized the canvas by 1.5x. */
  const w = Math.max(160, vp.clientWidth || 900);
  const h = Math.max(120, vp.clientHeight || 620);
  ts = Math.max(8, Math.min(24, Math.floor(Math.min(w / TARGET_COLS, h / TARGET_ROWS))));
  viewW = Math.max(12, Math.min(W, Math.floor(w / ts)));
  viewH = Math.max(9, Math.min(H, Math.floor(h / ts)));
  const zRaw = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
  const zoomF = zRaw > 10 ? zRaw / 100 : zRaw;   /* some engines answer in percent */
  pixelScale = (window.devicePixelRatio || 1) * zoomF;
  const cssW = viewW * ts, cssH = viewH * ts;
  els.canvas.width = Math.round(cssW * pixelScale);
  els.canvas.height = Math.round(cssH * pixelScale);
  els.canvas.style.width = cssW + 'px';
  els.canvas.style.height = cssH + 'px';
  els.ctx.imageSmoothingQuality = 'high';   /* reset with the bitmap, so re-set with it */
  vp.style.display = 'flex';
  vp.style.alignItems = 'center';
  vp.style.justifyContent = 'center';
  lastTiles = '';
}

/* Hold the player in the middle of the window, stopping at the floor's edges. */
function updateCamera(p) {
  camX = Math.max(0, Math.min(W - viewW, p.x - Math.floor(viewW / 2)));
  camY = Math.max(0, Math.min(H - viewH, p.y - Math.floor(viewH / 2)));
}

export function inView(x, y) {
  const g = game;
  if (!g || !g.vis || !g.vis[y]) return false;
  return g.vis[y][x];
}

export function renderGame(g) {
  const floor = g.currentFloor;
  if (!floor) return;
  const p = g.state.player;
  const sa = Math.floor(performance.now() / 700) % 2;
  /* The animation bucket: stances breathe at five frames a second, which is
   * as alive as a 200ms repaint interval can make them. */
  const ab = Math.floor(performance.now() / 200);
  const key = viewMode + ':' + isoZoom + ':' + wallMode + ':' + p.dungeonId + ':' + p.floorIdx + ':' + p.x + ',' + p.y +
    ':' + g.turn + ':' + sa + ':' + ab +
    ':' + (hoverTile ? hoverTile.x + ',' + hoverTile.y : '-') +
    ':' + (walkPath ? walkPath.length : 0);
  if (key === lastTiles && els.canvas.width) return;
  lastTiles = key;
  if (viewMode === 'iso') renderIsoScene(g, sa);
  else renderClassic(g, sa);
}

function renderClassic(g, sa) {
  const ctx = els.ctx;
  const floor = g.currentFloor;
  const p = g.state.player;
  const s = ts;
  const theme = getTheme(g.inTown && g.inTown() ? 'town' : (g.dungeonById(p.dungeonId) || {}).theme);
  updateCamera(p);

  ctx.setTransform(pixelScale, 0, 0, pixelScale, 0, 0);
  ctx.fillStyle = '#050705';
  ctx.fillRect(0, 0, viewW * s, viewH * s);
  ctx.font = 'bold ' + Math.max(12, Math.round(s * 0.75)) + 'px "Courier New", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  for (let y = camY; y < camY + viewH; y++) {
    for (let x = camX; x < camX + viewW; x++) {
      const t = floor.tiles[y][x];
      const seen = g.seen && g.seen[y] && g.seen[y][x];
      const vis = g.vis && g.vis[y] && g.vis[y][x];
      const px = (x - camX) * s, py = (y - camY) * s;
      if (!seen) {
        ctx.fillStyle = '#040503';
        ctx.fillRect(px, py, s, s);
        continue;
      }
      let fill = theme.floor, glyph = '', gcol = theme.accent;
      if (t === T.WALL) {
        fill = theme.wall;
        glyph = '';
        let hl = false;
        for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1]]) {
          const nx = x + dx, ny = y + dy;
          if (nx >= 0 && ny >= 0 && nx < W && ny < H) {
            const nt = floor.tiles[ny][nx];
            if ((nt === T.FLOOR || nt === T.DOWN || nt === T.UP || nt === T.DOOR_O) && g.vis[ny] && g.vis[ny][nx]) { hl = true; break; }
          }
        }
        fill = hl ? theme.wallHi : theme.wall;
      } else if (t === T.DOOR_C) {
        fill = theme.door;
      } else if (t === T.SECRET) {
        fill = theme.secret;
        if (vis && sa === 0) { glyph = '+'; gcol = theme.accent; }
      } else if (t === T.UP) {
        fill = vis ? theme.floor : theme.floorEdge;
        glyph = '<'; gcol = theme.accent;
      } else if (t === T.DOWN) {
        fill = vis ? theme.floor : theme.floorEdge;
        glyph = '>'; gcol = theme.accent;
      } else if (t === T.WATER) {
        fill = sa ? '#14202e' : '#18263a';
        if (vis) { glyph = '~'; gcol = '#3f6faa'; }
      } else if (t === T.ALTAR) {
        fill = theme.floorEdge;
        glyph = 'Ω'; gcol = '#e0c05a';
      } else if (t === T.DEN) {
        fill = theme.floorEdge;
        glyph = 'O'; gcol = theme.wallHi;
      } else {
        fill = theme.floor;
      }
      if (vis) {
        ctx.fillStyle = fill;
        ctx.fillRect(px, py, s, s);
        if (glyph) { ctx.fillStyle = gcol; ctx.fillText(glyph, px + s / 2, py + s / 2 + 1); }
      } else {
        const dim = shade(fill, 0.42);
        ctx.fillStyle = dim;
        ctx.fillRect(px, py, s, s);
        if (glyph) { ctx.fillStyle = shade(gcol, 0.5); ctx.fillText(glyph, px + s / 2, py + s / 2 + 1); }
      }
    }
  }

  for (const m of floor.monsters || []) {
    if (m.hp <= 0 || !m.t) continue;
    /* Under the surface, and not drawn until it breaks it — unless something
     * has revealed it, because Detect Evil promises every monster on the floor
     * and quietly missing the ones lying in the drains is a lie the player
     * would only find out about by dying to one. Drawn dim: you know it is
     * there, you cannot see it properly. */
    if (m.submerged && !m.revealed) continue;
    if (!inView(m.x, m.y) && !m.revealed) continue;
    /* Tinted by tier, never by name: red on this map is always something
     * alive. Loot is drawn from a palette with no red in it. */
    const tint = cls(monsterTint(m.t.tier, m.boss));
    const dim = !inView(m.x, m.y) || m.submerged;
    const sheet = sheetForMonster(m.t);
    const entry = sheet ? getSheet('creature', sheet) : null;
    if (entry) {
      drawRing(m.x, m.y, tint, { dim, bold: !!m.boss });
      /* Facing whoever holds the reins — a stance, not an intent. */
      if (drawFrame(m.x, m.y, entry, 'stance', flareDir(p.x - m.x, p.y - m.y), { dim, fit: true, scale: m.boss ? 1.3 : 1 })) continue;
    }
    /* No sheet, or one that would not draw: the procedural token, then the
     * glyph. A written beast is never left as a bare letter if it can help it. */
    drawTokenClassic(m, tint, dim);
    drawGlyph(m.x, m.y, m.t.glyph, tint, dim);
  }
  for (const it of floor.items || []) {
    if (!inView(it.x, it.y)) continue;
    const tpl = it.i;
    drawGlyph(it.x, it.y, tpl.glyph || '$', cls(tpl.color || 'gold'), false);
  }
  for (const n of floor.npcs || []) {
    if (!inView(n.x, n.y)) continue;
    /* The floor entry is {tpl,x,y} — the colour lives on the template, so this
     * drew every NPC in the same fallback amber. */
    drawGlyph(n.x, n.y, NPC_GLYPH, cls((n.tpl && n.tpl.color) || 'amber'), false);
  }
  if (game && p) {
    /* Every member on the board; the one at the reins is bright and boxed,
     * companions a step dimmer, the fallen a dark ember where they dropped. */
    g.state.party.members.forEach((m, i) => {
      if (!m || m === p) return;
      if (m.floorIdx !== p.floorIdx || m.dungeonId !== p.dungeonId) return;
      drawMember(m, tintOf(m, i), false);
    });
    drawMember(p, tintOf(p, g.state.party.members.indexOf(p)), true);
  }
  drawMouseOverlay(g);
}

/* ---------------- the isometric scene ----------------
 *
 * The same floor, stood up at Flare's angle: painterly ground pieces from
 * the tileset atlases, walls as shaded prisms until the wall art is
 * curated, and every body drawn by the same paper-doll and creature code
 * as the classic view, at pixel anchors the projection hands out. The
 * classic top-down grid stays one V away — it is the tactical map now,
 * not the whole game. */

/* WHICH WORKINGS ARE SHOWING THEIR REACH. A set of ability ids, remembered
 * across sessions, because a player who wants to see where Firebolt stops
 * wants to see it tomorrow as well. Ticked one at a time so a Mage can
 * compare two spells' reach at once without reading numbers. */
export let rangeRings = new Set();
export function saveRings() {
  try { STORE.setItem('lapsai-rings', JSON.stringify([...rangeRings])); } catch { /* private mode */ }
}

/* A stable colour per working, so a ring you learned to recognise keeps its
 * colour, and two rings on the ground at once can be told apart. Chosen to
 * sit on grass, rock and dark floor alike without reading as a monster tint
 * (nothing here is red — red on this map always means something alive). */
const RING_COLOURS = ['#e8b44a', '#5fd0e8', '#84dd7a', '#c98ae8', '#e8a06a'];
export function ringColour(id) {
  return RING_COLOURS[hashName(id) % RING_COLOURS.length];
}

export let viewMode = 'iso';
export let isoCamX = 0, isoCamY = 0;

/* The unexplored is UNKNOWN, not void: pure black beside carved stone
 * read as holes in the world (the playtest's walls-up complaint, at
 * root). A faint woven hatch makes the same darkness read as map-edge —
 * territory the torch has not reached — while staying dark enough that
 * everything lit sits above it. Built once, tiled by the canvas. */
let unknownPattern = null;
function getUnknownPattern(ctx) {
  if (unknownPattern) return unknownPattern;
  const pc = document.createElement('canvas');
  pc.width = 24; pc.height = 24;
  const c = pc.getContext('2d');
  c.fillStyle = '#070907';
  c.fillRect(0, 0, 24, 24);
  c.strokeStyle = 'rgba(120, 130, 100, 0.05)';
  c.lineWidth = 2;
  c.beginPath();
  c.moveTo(-6, 30); c.lineTo(30, -6);
  c.moveTo(6, 30); c.lineTo(30, 6);
  c.moveTo(-6, 18); c.lineTo(18, -6);
  c.stroke();
  unknownPattern = ctx.createPattern(pc, 'repeat');
  return unknownPattern;
}
export let isoZoom = 1;
/* THE CEILING IS THE ART'S OWN SIZE. Flare draws for a 192-pixel diamond
 * and this grid is 64, so every wall, floor and prop carries three times
 * the detail the default view asks of it — leaning all the way in to 3x
 * is drawing the art at exactly the size it was painted, not upscaling a
 * smaller picture. Which is the zoom a fight wants: bodies large enough
 * to read a stance at, and the same crispness the wide view has. */
const ZOOM_MIN = 0.4, ZOOM_MAX = 3;

/* Whether walls stand at their carved height ('up') or kneel to stubs
 * everywhere ('down') — ToEE's wall button, asked for by name in the
 * playtest. Occlusion still cuts the near walls in 'up'; 'down' is the
 * pure battle map. */
export let wallMode = 'up';

/* Straight back to a repaint per notch, because that is what was smooth.
 * Two attempts to "improve" this made it worse: coalescing to an
 * animation frame, then easing toward a target — the second rendered the
 * scene a dozen times per notch at intermediate scales and felt like mud.
 * A repaint measures under six milliseconds; it does not need help. Only
 * the preference write is deferred, since that touches disk. */
let zoomSave = null;
export function setIsoZoom(z) {
  isoZoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(z * 100) / 100));
  lastTiles = '';
  if (game) renderGame(game);
  clearTimeout(zoomSave);
  zoomSave = setTimeout(() => {
    try { STORE.setItem('lapsai-zoom', String(isoZoom)); } catch { /* private mode */ }
  }, 200);
}
const ISO_UNIT = 46;   /* what "one tile tall" means for a body in the scene */

function traceDiamond(ctx, sx, sy) {
  const pts = diamondPath(sx, sy);
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < 4; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
}

function fillDiamond(ctx, sx, sy, style, alpha) {
  traceDiamond(ctx, sx, sy);
  if (alpha !== undefined) ctx.globalAlpha = alpha;
  ctx.fillStyle = style;
  ctx.fill();
  ctx.globalAlpha = 1;
}

/* A wall as a prism: two faces down to the ground diamond's south corners
 * and a lid. The styles arrive ready-shaded, so dimming is the caller's. */
function drawPrism(ctx, sx, sy, h, topStyle, westStyle, eastStyle) {
  const hw = ISO.TW / 2, hh = ISO.TH / 2;
  ctx.fillStyle = eastStyle;
  ctx.beginPath();
  ctx.moveTo(sx + hw, sy);
  ctx.lineTo(sx, sy + hh);
  ctx.lineTo(sx, sy + hh - h);
  ctx.lineTo(sx + hw, sy - h);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = westStyle;
  ctx.beginPath();
  ctx.moveTo(sx - hw, sy);
  ctx.lineTo(sx, sy + hh);
  ctx.lineTo(sx, sy + hh - h);
  ctx.lineTo(sx - hw, sy - h);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = topStyle;
  traceDiamond(ctx, sx, sy - h);
  ctx.fill();
}

function drawIsoGlyph(x, y, ch, color, lift) {
  const { sx, sy } = isoToScreen(x, y);
  els.ctx.fillStyle = color;
  els.ctx.fillText(ch, sx - isoCamX, sy - isoCamY + (lift || 0));
}

/* GROUND ITEMS wear Flare's own icon art (assets/icons/icons.png, a 64px
 * grid, 8 icons per row) instead of a catalogue letter. The map is by item
 * id where the sheet has the exact thing — the potion row's colours happen
 * to match the catalogue's almost one for one — and by kind for anything
 * new. An id absent from both falls back to the letter, which is also the
 * safety net while the sheet is still loading. The Tarnished Crown keeps
 * its C: the sheet has no crown, and a wrong picture is worse than a
 * letter. */
const ITEM_ICONS = {
  dagger: 96, 'short-sword': 98, broadsword: 99, 'two-handed-sword': 100,
  mace: 111, staff: 104, 'hand-axe': 117, 'battle-axe': 119,
  'war-hammer': 102,
  /* No 107 for frost: that icon's starburst bleeds to the slab's edge, so
   * keyed onto the floor it stays a square block. The plain wand reads
   * better than the right wand read badly. */
  'wand-of-fire': 105, 'wand-of-healing': 106, 'wand-of-frost': 104,
  'padded-armor': 129, 'leather-armor': 137, 'studded-armor': 145,
  chainmail: 153, 'scale-armor': 145, plate: 161,
  'small-shield': 120, 'large-shield': 121, 'tower-shield': 123,
  'ring-protection': 202, 'ring-strength': 199, 'ring-regeneration': 205,
  'ring-arcana': 204,
  'amulet-ward': 214, 'amulet-seeing': 215, 'amulet-luck': 88,
  'potion-heal': 84, 'potion-major-heal': 85, 'potion-power': 81,
  'potion-strength': 82, 'potion-remove-curse': 83,
  'scroll-identify': 72, 'scroll-remove-curse': 73, 'scroll-teleport': 74,
  'scroll-recall': 75, 'scroll-reveal': 76, 'scroll-flame': 77,
  'scroll-sanctuary': 78,
  'gold-pile': 88, gem: 68, statuette: 216,
  'kind:weapon': 98, 'kind:wand': 104, 'kind:armor': 137,
  'kind:shield': 121, 'kind:ring': 199, 'kind:amulet': 214,
  'kind:potion': 84, 'kind:scroll': 72, 'kind:special': 88,
};

function itemIconIndex(i) {
  if (!i) return ITEM_ICONS['gold-pile'];   // bare gold drops
  const byId = ITEM_ICONS[i.id];
  if (byId !== undefined) return byId;
  const byKind = ITEM_ICONS['kind:' + i.kind];
  return byKind !== undefined ? byKind : null;
}

function getIconSheet() {
  const key = 'icons';
  if (sheetCache.has(key)) {
    const v = sheetCache.get(key);
    return v === 'pending' ? null : v;
  }
  sheetCache.set(key, 'pending');
  loadImage('assets/icons/icons.png').then((img) => {
    sheetCache.set(key, img || null);
    lastTiles = '';
  });
  return null;
}

/* The sheet's icons are INVENTORY art: each sits on an opaque pure-black
 * slot slab with only the corners transparent. On the floor that slab is a
 * black box stamped over the tiles, so the slab is keyed out once per icon:
 * a flood fill from the border erases connected near-black, and stops at
 * the art. Dark pixels INSIDE the art (outlines, a ring's shadowed hole)
 * are not border-connected and survive. */
const itemIconCache = new Map();

function keyedIcon(img, icon) {
  const hit = itemIconCache.get(icon);
  if (hit) return hit;
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const g = c.getContext('2d');
  g.drawImage(img, (icon % 8) * 64, Math.floor(icon / 8) * 64, 64, 64, 0, 0, 64, 64);
  const id = g.getImageData(0, 0, 64, 64);
  const d = id.data;
  const seen = new Uint8Array(64 * 64);
  const q = [];
  for (let x = 0; x < 64; x++) q.push(x, 63 * 64 + x);
  for (let y = 0; y < 64; y++) q.push(y * 64, y * 64 + 63);
  while (q.length) {
    const p = q.pop();
    if (seen[p]) continue;
    seen[p] = 1;
    const i = p * 4;
    /* The slab is pure black, so anything above near-zero is art; a tight
     * threshold keeps dark art (staff shafts, pendant cords) while the
     * slab and its anti-aliased edge still go. */
    if (d[i + 3] !== 0 && d[i] + d[i + 1] + d[i + 2] >= 10) continue;
    d[i + 3] = 0;
    const x = p % 64, y = (p / 64) | 0;
    if (x > 0) q.push(p - 1);
    if (x < 63) q.push(p + 1);
    if (y > 0) q.push(p - 64);
    if (y < 63) q.push(p + 64);
  }
  g.putImageData(id, 0, 0);
  itemIconCache.set(icon, c);
  return c;
}

/* An item lies ON its tile: the icon is drawn a whisker above the diamond's
 * centre, small enough that two adjacent drops never merge into a heap. */
/* A thing lying on the floor is a thing, not a monument. At 40 it stood
 * two-thirds the height of a tile and read as furniture — a gem on the
 * ground looked like a boulder of sapphire. Half that sits it in the
 * dirt at about the size of the hand that would pick it up. */
const ITEM_ICON_SIZE = 20;

function drawIsoItem(it) {
  const icon = itemIconIndex(it.i);
  const img = icon === null ? null : getIconSheet();
  if (icon === null || !img) {
    drawIsoGlyph(it.x, it.y, (it.i && it.i.glyph) || '$', cls((it.i && it.i.color) || 'gold'), 0);
    return;
  }
  const { sx, sy } = isoToScreen(it.x, it.y);
  const ax = sx - isoCamX, ay = sy - isoCamY;
  const S = ITEM_ICON_SIZE;
  /* Sat on the tile's own centre now rather than floating above it: the
   * old +12 lift was tuned to a sprite twice this tall. */
  els.ctx.drawImage(keyedIcon(img, icon), ax - S / 2, ay - S + 6, S, S);
}

/* STAIRS, drawn by hand in the scene's own prism language. The atlas
 * offered chains where the map statistics promised stairs, and a dais
 * where the eye wanted steps — so the steps are built here instead, from
 * the same flat-shaded stone as the stubs. A flight of four treads climbs
 * toward whichever wall the stairwell leans on; the way down is the same
 * flight sinking through the floor into the dark. */
function drawIsoStairs(g, t, theme, down) {
  const ctx = els.ctx;
  const vis = g.vis && g.vis[t.y] && g.vis[t.y][t.x];
  const { sx, sy } = isoToScreen(t.x, t.y);
  const ax = sx - isoCamX, ay = sy - isoCamY;
  const hw = ISO.TW / 2, hh = ISO.TH / 2;
  const N = [ax, ay - hh], E = [ax + hw, ay], S = [ax, ay + hh], W2 = [ax - hw, ay];
  const wallAt = (x, y) => x >= 0 && y >= 0 && x < W && y < H &&
    (g.currentFloor.tiles[y][x] === T.WALL || g.currentFloor.tiles[y][x] === T.SECRET);
  /* The flight climbs toward a wall when one stands beside it. */
  const toNE = wallAt(t.x, t.y - 1) || !wallAt(t.x - 1, t.y);
  const startA = toNE ? W2 : E, startB = S;
  const endA = N, endB = toNE ? E : W2;
  const lerp = (P, Q, fr) => [P[0] + (Q[0] - P[0]) * fr, P[1] + (Q[1] - P[1]) * fr];
  const steps = 4;
  const rise = down ? -26 : 22;
  const f = vis ? 1 : 0.7;
  if (down) fillDiamond(ctx, ax, ay, '#020302', 0.9);   /* the opening */
  for (let k = steps - 1; k >= 0; k--) {
    const f0 = k / steps, f1 = (k + 1) / steps;
    const h0 = (k / (steps - 1)) * rise;
    const hPrev = ((k - 1) / (steps - 1)) * rise;
    const A0 = lerp(startA, endA, f0), B0 = lerp(startB, endB, f0);
    const A1 = lerp(startA, endA, f1), B1 = lerp(startB, endB, f1);
    if (k > 0) {
      ctx.fillStyle = shade(theme.wall, (down ? Math.max(0.2, 0.6 - k * 0.1) : 0.72) * f);
      ctx.beginPath();
      ctx.moveTo(A0[0], A0[1] - hPrev);
      ctx.lineTo(B0[0], B0[1] - hPrev);
      ctx.lineTo(B0[0], B0[1] - h0);
      ctx.lineTo(A0[0], A0[1] - h0);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = shade(theme.wallHi, (down ? Math.max(0.25, 0.9 - k * 0.16) : 1.06 - k * 0.06) * f);
    ctx.beginPath();
    ctx.moveTo(A0[0], A0[1] - h0);
    ctx.lineTo(B0[0], B0[1] - h0);
    ctx.lineTo(B1[0], B1[1] - h0);
    ctx.lineTo(A1[0], A1[1] - h0);
    ctx.closePath();
    ctx.fill();
  }
}

/* GROUND YOU HAVE ONLY READ ABOUT.
 *
 * A chart tells you a room is there; it does not tell you what is on the
 * floor of it, and after reading one there was no way to tell the drawn part
 * of the map from the walked part — which for a floor you are halfway
 * through is the entire use of a map.
 *
 * So charted ground is not painted at all: no tileset art, no theme cast,
 * just the cold outline of the diamond on near-black, the way the log has
 * always described it ("ghost-lines crawl across the floor map"). Nothing
 * about it can be mistaken for a place you have stood, and the moment
 * anyone lays eyes on the tile the engine clears the flag and the real
 * floor arrives underfoot. */
const CHART_INK = '#6fa9c8';

function drawIsoChart(ctx, ax, ay) {
  fillDiamond(ctx, ax, ay, '#0a0f14', 0.85);
  const pts = diamondPath(ax, ay);
  ctx.save();
  ctx.strokeStyle = CHART_INK;
  ctx.globalAlpha = 0.42;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  ctx.stroke();
  ctx.restore();
}

function drawIsoGround(g, t, tset, theme, sa) {
  const ctx = els.ctx;
  const floor = g.currentFloor;
  const tile = floor.tiles[t.y][t.x];
  if (tile === T.WALL || tile === T.SECRET) return;   /* prisms, not ground */
  const vis = g.vis && g.vis[t.y] && g.vis[t.y][t.x];
  if (!vis && g.charted && g.charted[t.y] && g.charted[t.y][t.x]) {
    const c = isoToScreen(t.x, t.y);
    drawIsoChart(ctx, c.sx - isoCamX, c.sy - isoCamY);
    /* The stairs still announce themselves — knowing where the way down is
     * is most of why anyone reads a chart. */
    if (tile === T.DOWN || tile === T.UP) {
      ctx.fillStyle = CHART_INK;
      ctx.fillText(tile === T.DOWN ? '>' : '<', c.sx - isoCamX, c.sy - isoCamY);
    }
    return;
  }
  const { sx, sy } = isoToScreen(t.x, t.y);
  const ax = sx - isoCamX, ay = sy - isoCamY;
  let painted = false;
  if (tset && tile !== T.WATER) {
    const r = tset.def.tiles[floorPieceId(tset.def, t.x, t.y)];
    if (r) {
      ctx.drawImage(tset.img, r.x, r.y, r.w, r.h, ax - r.ox, ay - r.oy, r.w, r.h);
      painted = true;
    }
  }
  if (!painted && tile !== T.WATER) {
    fillDiamond(ctx, ax, ay, theme.floor);
  }
  if (tile === T.WATER) {
    fillDiamond(ctx, ax, ay, sa ? '#14202e' : '#18263a');
    if (vis) { ctx.fillStyle = '#3f6faa'; ctx.fillText('~', ax, ay); }
  } else if (painted) {
    /* the theme's cast, so eleven dungeons do not share one grey floor */
    fillDiamond(ctx, ax, ay, theme.floor, 0.18);
  }
  if (!vis) fillDiamond(ctx, ax, ay, '#000000', 0.38);
  if (tile === T.DOWN || tile === T.UP) {
    ctx.fillStyle = vis ? theme.accent : shade(theme.accent, 0.6);
    ctx.fillText(tile === T.DOWN ? '>' : '<', ax, ay);
  } else if (tile === T.ALTAR) {
    ctx.fillStyle = '#e0c05a';
    ctx.fillText('Ω', ax, ay);
  } else if (tile === T.DEN) {
    ctx.fillStyle = theme.wallHi;
    ctx.fillText('O', ax, ay);
  } else if (tile === T.DOOR_O) {
    traceDiamond(ctx, ax, ay);
    ctx.strokeStyle = theme.door;
    ctx.stroke();
  }
}

/* Which atlas pieces are walls, mined from Flare's own maps: the object
 * layer of every alpha_demo dungeon and cave was cross-checked against its
 * collision layer, and each blocking id classified by whether its placements
 * run along world x (broad face to the screen's lower left) or world y
 * (face to the lower right). The dungeon builds in low masonry you can see
 * over; the caves stand in crags, which is why their cutaway cone reaches
 * deeper. */
const WALL_VOCAB = {
  /* 81/80 are the TEXTURED low walls; 83/82/91/95, the statistically more
   * common picks, turned out on inspection to be Flare's shadow-bodied
   * variants — carved crown, pure black face, the source of every "black
   * slab where a wall should be" report since the masonry landed. A
   * corner shows BOTH textured faces, one piece over the other. */
  tileset_dungeon: { x: [81], y: [80], corner: [80, 81], rise: 145 },
  /* The caverns, from Flare's OWN GUIDE rather than from guessing.
   *
   * A tilesetdef carries no names, but the project ships Tiled
   * AUTOMAPPING rules — tiled/cave/rules/cave_ruleset1.tmx — whose
   * output layers say which piece answers which wall configuration.
   * Decoded (Tiled grid index + 16 = the def's id), the straight walls
   * come in two varieties of four directions each: 64/65/66/67 and
   * 68/69/70/71. That is also why half of them measured 97-99% black —
   * they are the two directions seen FROM BEHIND, which this camera
   * never shows and this renderer never asks for. The near pair of each
   * variety is what belongs here, and having two varieties is what stops
   * a long wall repeating one silhouette down its length. */
  tileset_cave: { x: [65, 69], y: [64, 68], corner: [96], inner: [100, 101], rise: 300, grounded: true, squash: 0.55 },
  /* tileset_cave WAS absent, and cave themes drew NO wall art
   * at all — the painted prisms in the theme's own colours are the walls.
   * Every art route was tried and audited first: the cave set's walls are
   * shadow-bodied slabs (one lit facet on pure black), and standing the
   * grassland's four clean bluffs one-per-tile made a forest of giant
   * monuments ("distractingly bad" — the playtest, correctly). Flare's
   * cliff art is authored for continuous composition this renderer does
   * not do. Clean geometry beats wrong art; the cave atlas lays FLOORS. */
  /* The bluffs, read out of Flare's OWN rules at last rather than picked
   * by how clean they measured — which is how the town ended up walled in
   * cones and flat tan sheets.
   *
   * tiled/grassland/rules/ holds four automapping rulesets. Decoded (the
   * grassland tileset's firstgid is 16, exactly where its def starts, so
   * a Tiled gid IS the def id here — no offset, unlike the cave's), their
   * output_object layers say it plainly: 48-51 and 52-55 are the STRAIGHT
   * runs, four directions in two varieties; 56-71 are the CORNERS.
   *
   * Every piece the old vocabulary used was therefore the wrong kind of
   * thing. 64 and 68 are corner outputs — they measured cleanest of the
   * range, which is why picking by measurement alone chose them, and they
   * were laid down the length of a straight wall, where a corner is a
   * spire. And 72 is not in any output layer at all: it is a ramp, which
   * is exactly what those flat tan quadrilaterals in the town were.
   *
   * Which of the four straights face this camera was settled on the
   * composition rig, not by eye: a run of four laid along world x and
   * again along world y, where the right piece reads as one continuous
   * rock face and the wrong one as a row of jagged teeth. 49 and 53
   * compose along x, 48 and 52 along y. The other two of each variety are
   * the same walls seen from behind (95% black, the same signature the
   * cave's 66/67/70/71 carry), which this camera never shows.
   *
   * Two varieties per axis so a long wall does not repeat one silhouette,
   * and the corner stacks one of each facing — the dungeon masonry's own
   * trick, and it means the corner needs no fifth measurement to trust. */
  tileset_grassland: { x: [49, 53], y: [48, 52], corner: [48, 49], rise: 245, grounded: true },
  /* The note that retired them, kept because the reasoning still holds for
   * the reason was MEASURED rather than eyeballed this time: counting
   * near-black opaque pixels per piece across the whole bluff range, the
   * two I had trusted as "fully painted broad caps" — 56 and 60 — are
   * 46% pure black, and only the spires 64/68 (6-7%) and the little
   * ramps 72-75 (0-3%) are actually clean. Flare's cliff art buries each
   * piece's black backside under the next piece of a continuous cliff;
   * standing them one to a tile shows it, in a hamlet exactly as in a
   * cavern. The treeline wears the painted prisms now, in the town
   * theme's own colours — the same verdict the dungeons got, applied to
   * the same art for the same reason. The grassland atlas keeps its real
   * gifts: the turf underfoot and the props standing on it. */
  /* The houses: Clint Bellanger's medieval building tiles — timber frame,
   * wattle, red tile roofs — made for OSARE on this exact 64x32 grid,
   * under the same CC-BY-SA as the rest of the Flare art. */
  medieval_building_tiles: { x: [13, 29], y: [12, 28], corner: [1], filler: [50], rise: 176 },
};

/* Which piece a wall tile wears — or null, and null is the ToEE cutaway
 * carried to its conclusion: a wall whose visible faces (south and east,
 * the ones this camera can see) touch no open floor is not drawn at all.
 * Rooms keep their far walls and lose their near ones, and the party is
 * never hidden behind masonry that exists only to be in the way. */
function wallPieceId(vocab, g, t) {
  const floor = g.currentFloor;
  const openAt = (x, y) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return false;
    const tt = floor.tiles[y][x];
    return tt !== T.WALL && tt !== T.SECRET && g.seen[y] && g.seen[y][x];
  };
  const openS = openAt(t.x, t.y + 1);
  const openE = openAt(t.x + 1, t.y);
  const h = ((t.x * 40503) ^ (t.y * 44417)) >>> 0;
  if (openS && openE) return vocab.corner || null;
  /* A thin wall between two north-south corridors is seen from BOTH sides:
   * its east face gets the lit piece, but the camera also sees its west
   * flank, which on a one-face piece is the artist's unpainted back — a
   * flat wash-coloured slab ("the unfinished sides of the artwork"). Layer
   * the two facings, the dungeon corner's own trick, so both flanks wear
   * rock. Only the west side can leak this way: a north back faces away
   * from this camera entirely. */
  if (openE && vocab.twoFaced && openAt(t.x - 1, t.y)) {
    return [vocab.x[h % vocab.x.length], vocab.y[h % vocab.y.length]];
  }
  /* SOME ART ONLY COMPOSES IN A RUN. The cave crags are painted on one
   * face with a dark margin the NEXT piece along the wall is meant to
   * cover — proven on the composition rig, where a run of four reads as
   * one continuous rock face and a single piece reads as a black slab
   * with a rock stripe. So a lone wall tile, or the end of a run, wears
   * the painted prism instead: honest geometry beats a black hole. */
  const sameAxis = (dx, dy) => {
    const nx = t.x + dx, ny = t.y + dy;
    if (nx < 0 || ny < 0 || nx >= W || ny >= H) return false;
    const tt = floor.tiles[ny][nx];
    return (tt === T.WALL || tt === T.SECRET) && g.seen[ny] && g.seen[ny][nx];
  };
  if (openS) {
    if (vocab.runsOnly && !(sameAxis(1, 0) && sameAxis(-1, 0))) return null;
    return [vocab.x[h % vocab.x.length]];
  }
  if (openE) {
    if (vocab.runsOnly && !(sameAxis(0, 1) && sameAxis(0, -1))) return null;
    return [vocab.y[h % vocab.y.length]];
  }
  /* THE INNY CORNER. Where two runs meet at an inside angle, the tile
   * shows no face south and none east — the open ground is DIAGONAL from
   * it — so it fell through to a faceless mass and left a notch of bare
   * block in an otherwise carved wall. Flare paints these: the automap
   * ruleset's other corner group, 100/101. */
  if (vocab.inner && openAt(t.x + 1, t.y + 1)) {
    return [vocab.inner[h % vocab.inner.length]];
  }
  /* A tile with no visible face: for building sets, the roof over the
   * body of the house; for dungeon masonry, nothing (the stub answers). */
  if (vocab.filler) return [vocab.filler[h % vocab.filler.length]];
  return null;
}

/* How tall a wall stands when it is cut down: enough to read as a wall
 * stump under any light, never enough to hide a tile of floor. */
const STUB_H = 13;

function drawIsoWall(g, t, tile, theme, sa, tset, stub) {
  const vis = g.vis && g.vis[t.y] && g.vis[t.y][t.x];
  /* Cut stone is still stone: a stub wears the colour of the set's own
   * rock, not the theme's swatch, or the cutaway leaves pale blocks
   * standing in a dark cavern — which is the whole complaint. */
  const tone = rockToneOf(tset) || theme.wall;
  const { sx, sy } = isoToScreen(t.x, t.y);
  const ax = sx - isoCamX, ay = sy - isoCamY;
  const ctx = els.ctx;
  const door = tile === T.DOOR_C;
  /* THE CUT WALL. Not removed, not turned to glass — cut down to a stub,
   * the way ToEE actually did it. Removal left black voids nobody could
   * read as anything ("cannot tell what is going on, or which direction I
   * can walk" — the playtest, verbatim), and glass stacked into milk where
   * pieces overlapped. A stub is opaque, short, and honest: wall here,
   * room behind it, floor everywhere the stub is not. */
  if (stub) {
    const sf = vis ? 1 : 0.7;
    /* A DOOR KNEELS TOO. It stood at full height while every wall around
     * it lay down, which is the one thing T exists to prevent — but a
     * door cut to a stub is indistinguishable from wall, so it keeps its
     * timber colour and wears a mark: the threshold, drawn as a bar
     * across the opening. */
    if (door) {
      drawPrism(ctx, ax, ay, Math.round(STUB_H * 0.55),
        shade('#6b4a2a', 1.15 * sf), shade('#6b4a2a', 0.9 * sf), shade('#4e351d', 0.75 * sf));
      if (vis) {
        ctx.fillStyle = shade('#c8a34a', sf);
        ctx.fillRect(ax - 5, ay - Math.round(STUB_H * 0.55) - 1, 10, 2);
      }
      return;
    }
    drawPrism(ctx, ax, ay, STUB_H,
      shade(tone, 0.72 * sf), shade(tone, 0.55 * sf), shade(tone, 0.4 * sf));
    if (tile === T.SECRET && vis && sa === 0) {
      ctx.fillStyle = theme.accent;
      ctx.fillText('+', ax, ay - STUB_H);
    }
    return;
  }
  const f = vis ? 1 : 0.45;
  if (!door && tset) {
    const vocab = WALL_VOCAB[tset.name];
    if (vocab) {
      const ids = wallPieceId(vocab, g, t);
      if (ids !== null) {
        let drew = false;
        const ga = ctx.globalAlpha;
        /* Unlit stone dims but stays legible: walls are the shape of the
         * map, and the floor's own darkness already says "not lit". */
        ctx.globalAlpha = ga * (vis ? 1 : 0.5);
        /* THE WALLS WERE THREE TIMES LIFE, ALL ALONG. Flare draws for a
         * 192-pixel diamond and ours is 64: every wall sprite is ~178
         * wide, so each piece sprawled across three tiles. A continuous
         * run of masonry survived it — like the bleeding floor, overlap
         * reads as texture — but standing pieces one to a tile turned the
         * caverns into a black mountain range and the bluffs into a
         * forest of monuments. The props were scaled to the grid; the
         * walls never were. */
        const s = atlasScale(tset);
        /* NO PRISM UNDER THE ART. One was drawn here to fill whatever the
         * keyed sprite left transparent — and since a wall sprite is
         * taller and narrower than its tile's box, what actually showed
         * was the box: a row of flat pink blocks standing behind the
         * stone. Where the art paints, the art is the wall; where it does
         * not, the tile behind it is the honest answer. */
        for (const id of ids) {
          const kp = getKeyedPiece(tset, id);
          if (!kp) continue;
          /* grounded: the piece's base may not cross its tile's front
           * vertex (ay + TH/2) — see the vocab comment. Lift, never sink. */
          /* Flare's crags stand four tiles tall on a 192px grid, which is
           * right for its camera and reads as double height on ours — the
           * scene is a room, not a canyon. `squash` shortens the piece
           * without narrowing it, so the stone keeps its width and its
           * footing and only loses the cliff. */
          const q = vocab.squash || 1;
          const sy = s * q;
          const lift = vocab.grounded ? Math.max(0, (kp.h - kp.oy) * sy - ISO.TH / 2) : 0;
          ctx.drawImage(kp.img, 0, 0, kp.w, kp.h,
            ax - kp.ox * s, ay - kp.oy * sy - lift, kp.w * s, kp.h * sy);
          drew = true;
        }
        ctx.globalAlpha = ga;
        if (drew) {
          if (tile === T.SECRET && vis && sa === 0) {
            ctx.fillStyle = theme.accent;
            ctx.fillText('+', ax, ay - ISO.WALL_H);
          }
          return;
        }
      }
      /* No visible face from this side: the stub again, never a void.
       * (Its own shade, named apart from the wall's `f` above — a second
       * `const f` in this block put the whole block in the dead zone.) */
      const sf = vis ? 1 : 0.7;
      drawPrism(ctx, ax, ay, STUB_H,
        shade(tone, 0.2 * sf), shade(tone, 0.15 * sf), shade(tone, 0.11 * sf));
      return;
    }
  }
  if (door) { drawIsoDoor(ctx, ax, ay, theme, f, g, t); return; }
  drawPrism(ctx, ax, ay, ISO.WALL_H, shade(tone, 0.8 * f), shade(tone, 0.62 * f), shade(tone, 0.45 * f));
  if (tile === T.SECRET && vis && sa === 0) {
    ctx.fillStyle = theme.accent;
    ctx.fillText('+', ax, ay - ISO.WALL_H);
  }
}

/* A DOOR THAT LOOKS LIKE A DOOR.
 *
 * There is none in the atlas — Flare keeps its doors in event tilesets we
 * never extracted — and the fallback was a prism one shade off the wall
 * and a little shorter, which read as "wall, slightly wrong" ("no door
 * graphic"). So it is drawn: a stone jamb at wall height, a timber leaf
 * standing in it, plank seams down the grain, and a handle. Same trick as
 * the stairs, and for the same reason. */
function drawIsoDoor(ctx, ax, ay, theme, f, g, t) {
  const hw = ISO.TW / 2, hh = ISO.TH / 2;
  const H_ = ISO.WALL_H;
  /* Which way the passage runs, so the leaf hangs in it. A door drew a
   * leaf on BOTH visible faces before, which read as two doors meeting at
   * a corner — a doorway has one door, and it faces the way you walk. */
  let west = true;
  if (g && t && g.currentFloor) {
    /* Screen-left is the tile's SOUTH face, screen-right its EAST: a passage
     * running north-south (an east-west wall) hangs its leaf on the south
     * face, the left one. See doorLeafFacesSouth — reading it off the
     * north/south neighbours alone put the leaf on the wall in the middle of
     * a run of doors. */
    west = doorLeafFacesSouth(g.currentFloor.tiles, t.x, t.y);
  }
  /* The jamb: the masonry the door is set into, at full wall height so the
   * wall line stays unbroken from across the room. */
  drawPrism(ctx, ax, ay, H_, shade(theme.wallHi, f), shade(theme.wall, 0.8 * f), shade(theme.wall, 0.55 * f));
  const leafH = Math.round(H_ * 0.76);
  const inset = 0.2;
  const dx = west ? -hw : hw;                  /* the face the leaf hangs on */
  const x0 = ax + dx * (1 - inset);
  const y0 = ay + Math.abs(dx * (1 - inset)) * (hh / hw) * (dx < 0 ? -1 : -1);
  /* The quad from the tile's side vertex to its front vertex, inset. */
  const nearY = ay + hh * (1 - inset);
  ctx.fillStyle = shade(west ? '#6b4a2a' : '#5d3f24', f);
  ctx.beginPath();
  ctx.moveTo(x0, ay + (y0 - ay) * 0);
  ctx.lineTo(ax, nearY);
  ctx.lineTo(ax, nearY - leafH);
  ctx.lineTo(x0, ay - leafH);
  ctx.closePath();
  ctx.fill();
  /* Plank seams down the grain. */
  ctx.strokeStyle = shade('#2e1e10', f);
  ctx.lineWidth = 1;
  for (let i = 1; i <= 2; i++) {
    const tt = i / 3;
    const px = x0 + (ax - x0) * tt;
    const py = ay + (nearY - ay) * tt;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(px, py - leafH);
    ctx.stroke();
  }
  /* The handle, at hand height near the leading edge. */
  ctx.fillStyle = shade('#c8a34a', f);
  const hxp = x0 + (ax - x0) * 0.8;
  const hyp = ay + (nearY - ay) * 0.8 - Math.round(leafH * 0.45);
  ctx.beginPath();
  ctx.arc(hxp, hyp, 1.7, 0, Math.PI * 2);
  ctx.fill();
}

function drawIsoMonster(g, m, p) {
  const dim = !inView(m.x, m.y) || m.submerged;
  const tint = cls(monsterTint(m.t.tier, m.boss));
  const { sx, sy } = isoToScreen(m.x, m.y);
  const ax = sx - isoCamX, ay = sy - isoCamY + 4;
  const sheet = sheetForMonster(m.t);
  const entry = sheet ? getSheet('creature', sheet) : null;
  if (entry) {
    drawRingAt(ax, ay, ISO.TW * 0.30, ISO.TW * 0.15, tint, { dim, bold: !!m.boss });
    if (drawFrameAt(ax, ay, ISO_UNIT, entry, 'stance', flareDir(p.x - m.x, p.y - m.y), { dim, fit: true, scale: m.boss ? 1.3 : 1 })) return;
  }
  drawTokenIso(ax, ay, m, tint, dim);
  drawIsoGlyph(m.x, m.y, m.t.glyph, dim ? shade(tint, 0.7) : tint, 0);
}

/* The tiles a working reaches, as a test rather than a list, so the caller
 * can ask about a tile's neighbour without building the set twice. */
function reachTest(g, p, reach) {
  if (reach.shape === 'sight') {
    return (x, y) => !!(g.vis && g.vis[y] && g.vis[y][x]);
  }
  const r = reach.radius;
  if (reach.metric === 'manhattan') {
    return (x, y) => Math.abs(x - p.x) + Math.abs(y - p.y) <= r;
  }
  return (x, y) => Math.max(Math.abs(x - p.x), Math.abs(y - p.y)) <= r;
}

function drawIsoReach(g, p) {
  if (!rangeRings.size || !p) return;
  const ctx = els.ctx;
  const floor = g.currentFloor;
  if (!floor) return;
  for (const a of g.allAbilities(p)) {
    if (!rangeRings.has(a.id)) continue;
    const reach = abilityReach(a);
    if (!reach) continue;
    const inside = reachTest(g, p, reach);
    /* Only as far as the ring could possibly go: the whole floor for a
     * sight-bounded working, a box around the caster for the rest. */
    const rad = reach.shape === 'sight' ? Math.max(W, H) : reach.radius + 1;
    const x0 = Math.max(0, p.x - rad), x1 = Math.min(W - 1, p.x + rad);
    const y0 = Math.max(0, p.y - rad), y1 = Math.min(H - 1, p.y + rad);
    ctx.save();
    ctx.strokeStyle = ringColour(a.id);
    ctx.lineWidth = 1.5;
    ctx.globalAlpha = 0.85;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (!inside(x, y)) continue;
        const s = isoToScreen(x, y);
        const c = diamondPath(s.sx - isoCamX, s.sy - isoCamY);
        /* The diamond's corners run top, right, bottom, left — so the edge
         * shared with the neighbour one step along world x is right-to-
         * bottom, and along world y is bottom-to-left. */
        if (!inside(x + 1, y)) { ctx.moveTo(c[1][0], c[1][1]); ctx.lineTo(c[2][0], c[2][1]); }
        if (!inside(x, y + 1)) { ctx.moveTo(c[2][0], c[2][1]); ctx.lineTo(c[3][0], c[3][1]); }
        if (!inside(x - 1, y)) { ctx.moveTo(c[3][0], c[3][1]); ctx.lineTo(c[0][0], c[0][1]); }
        if (!inside(x, y - 1)) { ctx.moveTo(c[0][0], c[0][1]); ctx.lineTo(c[1][0], c[1][1]); }
      }
    }
    ctx.stroke();
    ctx.restore();
  }
}

function renderIsoScene(g, sa) {
  const ctx = els.ctx;
  const floor = g.currentFloor;
  const p = g.state.player;
  const dungeon = g.dungeonById(p.dungeonId) || {};
  const town = g.inTown && g.inTown();
  const theme = getTheme(town ? 'town' : dungeon.theme);
  /* The scene is drawn in its own pixels; the zoom and the device's pixel
   * density are one transform over the lot — the viewport just covers more
   * or less of it, and every source pixel of the art reaches the glass. */
  const view = pixelScale * isoZoom;
  const cw = els.canvas.width / view, ch = els.canvas.height / view;
  const centre = isoToScreen(p.x, p.y);
  isoCamX = centre.sx - cw / 2;
  isoCamY = centre.sy - ch / 2;
  const tset = getTileset(town ? 'tileset_grassland' : (THEME_TILESET[dungeon.theme] || 'tileset_dungeon'));
  /* The atlas is megabytes; until it arrives the walls are painted prisms. Say
   * so, rather than leaving a player staring at geometry that never grows its
   * skin and assuming the game is broken. */
  noteAsset(tset ? '' : 'streaming the stone\u2026');

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = getUnknownPattern(ctx);
  ctx.fillRect(0, 0, els.canvas.width, els.canvas.height);
  ctx.setTransform(view, 0, 0, view, 0, 0);
  ctx.font = 'bold 15px "Courier New", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const test = makeViewTest(isoCamX, isoCamY, isoCamX + cw, isoCamY + ch);
  const seenTiles = [];
  for (let y = 0; y < H; y++) {
    const row = g.seen && g.seen[y];
    if (!row) continue;
    for (let x = 0; x < W; x++) {
      if (row[x] && test(x, y)) seenTiles.push({ x, y });
    }
  }
  seenTiles.sort(paintOrder);

  /* Ground known only from a chart. Nothing that belongs to the real floor
   * may be drawn on it — not the stair art, not the bones in the corners,
   * not the rock caps that seal a wall mass — or the chart quietly starts
   * claiming to know things a chart cannot tell you. */
  const hearsay = (t) => !!(g.charted && g.charted[t.y] && g.charted[t.y][t.x]) &&
    !(g.vis && g.vis[t.y] && g.vis[t.y][t.x]);

  for (const t of seenTiles) drawIsoGround(g, t, tset, theme, sa);

  /* The stairs draw AFTER all the ground: the painterly floor pieces bleed
   * over their neighbours by design, and a flight drawn in the ground pass
   * was buried under the next tile's stone. Still under every body. */
  for (const t of seenTiles) {
    if (hearsay(t)) continue;
    const tt = floor.tiles[t.y][t.x];
    if (tt === T.UP || tt === T.DOWN) drawIsoStairs(g, t, theme, tt === T.DOWN);
  }

  /* Flat props — the worn paths — lie on the ground the same way, under
   * every foot that walks them. */
  for (const pr of floor.props || []) {
    if (!pr.flat) continue;
    const img = getProp(pr.piece);
    if (!img) continue;
    const a = isoToScreen(pr.x, pr.y);
    const sc = (ISO.TW / 256) * 1.05;
    ctx.globalAlpha = 0.85;
    ctx.drawImage(img, a.sx - isoCamX - (img.width * sc) / 2,
      a.sy - isoCamY + ISO.TH / 2 - img.height * sc, img.width * sc, img.height * sc);
    ctx.globalAlpha = 1;
  }

  /* THE DEAD OF THE TEMPLE. Flare's bone pieces — looked at before being
   * wired in, a lesson the chains taught — scattered on about one floor
   * tile in twenty-five, position-hashed so the same corpse lies in the
   * same doorway for ever. Dungeon masonry only; the caves keep their own
   * counsel until their set is curated. */
  if (tset && tset.name === 'tileset_dungeon' && !town) {
    const BONES = [176, 177, 180, 181, 182, 183];
    for (const t of seenTiles) {
      if (hearsay(t)) continue;
      if (floor.tiles[t.y][t.x] !== T.FLOOR) continue;
      const h = ((t.x * 92821) ^ (t.y * 68917)) >>> 0;
      if (h % 25 !== 0) continue;
      const r = tset.def.tiles[BONES[(h >> 5) % BONES.length]];
      if (!r) continue;
      const a = isoToScreen(t.x, t.y);
      const vis = g.vis[t.y] && g.vis[t.y][t.x];
      const ga = ctx.globalAlpha;
      ctx.globalAlpha = ga * (vis ? 0.95 : 0.5);
      const bs = atlasScale(tset);
      ctx.drawImage(tset.img, r.x, r.y, r.w, r.h,
        a.sx - isoCamX - r.ox * bs, a.sy - isoCamY - r.oy * bs, r.w * bs, r.h * bs);
      ctx.globalAlpha = ga;
    }
  }

  /* THE REACH OF A WORKING, on the ground where the decision is made.
   *
   * Outlined, never filled: a filled disc of nine tiles' radius washes out
   * the floor it is supposed to help you read, and the only line that
   * carries information is the last one — where the working stops. So the
   * region is walked and an edge drawn wherever a tile inside it touches a
   * tile outside, which draws the true shape of whatever metric the
   * ability measures with, diagonals and all, rather than an ellipse that
   * happens to be about right.
   *
   * Centred on the member whose card is open, since that is whose reach
   * you ticked — not on whoever holds the reins. */
  drawIsoReach(g, viewedMember(g));

  /* the route, drawn on the ground so the standing world occludes it */
  const preview = !(walkPath && walkPath.length) && hoverPath && hoverPath.length;
  const dots = (walkPath && walkPath.length) ? walkPath
    : (preview ? hoverPath.slice(0, -1) : null);
  if (dots) {
    const styles = preview ? routeDotStyles(g, hoverPath) : null;
    dots.forEach((st, i) => {
      const d = isoToScreen(st.x, st.y);
      ctx.fillStyle = styles && styles[i] ? 'rgba(224, 96, 80, 0.85)' : 'rgba(230, 220, 160, 0.45)';
      ctx.beginPath();
      ctx.arc(d.sx - isoCamX, d.sy - isoCamY, 3, 0, Math.PI * 2);
      ctx.fill();
    });
  }
  const hovered = hoverTile && g.seen && g.seen[hoverTile.y] && g.seen[hoverTile.y][hoverTile.x]
    ? hoverTile : null;
  const hostileHover = hovered && monsterAtTile(g, hovered.x, hovered.y);
  if (hovered) {
    const hc = isoToScreen(hovered.x, hovered.y);
    traceDiamond(ctx, hc.sx - isoCamX, hc.sy - isoCamY);
    ctx.strokeStyle = hostileHover ? 'rgba(224, 96, 80, 0.9)' : 'rgba(230, 220, 160, 0.8)';
    ctx.stroke();
  }

  /* everything that stands, painted back to front */
  const standers = [];
  /* Walls that would hide a member of the company turn to glass instead —
   * the ToEE cutaway. The cone: anything standing up to four rows in front
   * of a body and within two files of it. */
  /* The cutaway, computed as occlusion: every wall piece tall enough to
   * stand between the camera and any floor the party has SEEN is cut down
   * to a stub. The depth of the shadow comes from the art itself — how many
   * screen rows a piece's height reaches back over. Explored ground stays
   * legible everywhere; the walls the camera looks at from the north keep
   * their full carved height, because they hide nothing. */
  /* The hamlet builds in timber and tile: houses draw from the medieval
   * building set; the treeline keeps the grassland's rock. */
  const wtset = town ? getTileset('medieval_building_tiles') : tset;
  /* What colour a faceless wall mass wears: the average of the stone the
   * set actually paints, so a block reads as the same rock seen without
   * its lit face — never as a swatch from a different palette. */
  const rockTone = rockToneOf(wtset) || theme.wall;
  /* The cutaway's reach is a screen distance, so it scales with the art. */
  const riseRaw = (wtset && WALL_VOCAB[wtset.name] && WALL_VOCAB[wtset.name].rise) || ISO.WALL_H;
  const rise = wtset && WALL_VOCAB[wtset.name]
    ? riseRaw * atlasScale(wtset) * (WALL_VOCAB[wtset.name].squash || 1)
    : riseRaw;
  const depth = Math.ceil(rise / (ISO.TH / 2));
  /* THE CUTAWAY CUTS FOR THE COMPANY, NOT FOR THE FLOOR.
   *
   * Every seen tile of ground used to cast the cone, which meant nearly
   * every wall facing the camera was cut to a stub — a room of standing
   * stone read as a room of kerbs, and walls vanished for no reason the
   * player could see ("if it is on screen, it should be visible"). Only
   * bodies need to be seen through a wall: the company, and whatever is
   * awake and looking at them. Everything else keeps its full height. */
  const shadow = new Set();
  const watchers = [];
  for (const m of g.state.party.members) {
    if (m && m.hp > 0 && m.floorIdx === p.floorIdx && m.dungeonId === p.dungeonId) watchers.push(m);
  }
  for (const mo of floor.monsters || []) {
    if (mo.hp > 0 && !mo.submerged && g.vis[mo.y] && g.vis[mo.y][mo.x]) watchers.push(mo);
  }
  for (const w of watchers) {
    const sum = w.x + w.y, diff = w.x - w.y;
    for (let s = 1; s <= depth; s++) {
      for (let d = -1; d <= 1; d++) shadow.add((sum + s) * 512 + (diff + d));
    }
  }
  const ghosts = (wx, wy) => shadow.has((wx + wy) * 512 + (wx - wy));
  for (const t of seenTiles) {
    const tile = floor.tiles[t.y][t.x];
    if (tile !== T.WALL && tile !== T.SECRET && tile !== T.DOOR_C) continue;
    /* Only the shell: a wall with no walkable neighbour in the light is the
     * void, and the void is already the colour of the background. */
    let faces = false;
    for (let dy = -1; dy <= 1 && !faces; dy++) {
      for (let dx = -1; dx <= 1 && !faces; dx++) {
        const nx = t.x + dx, ny = t.y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const nt = floor.tiles[ny][nx];
        if (nt !== T.WALL && nt !== T.SECRET && g.seen[ny] && g.seen[ny][nx]) faces = true;
      }
    }
    /* THE HOUSES, assembled from the two-column kit worked out on the
     * test rig: a building's west column wears the even pieces, the east
     * column their odd mirrors, doors where the map says, windows and
     * plank variety by position hash. Drawn whole — the cutaway never
     * applies to a cottage, and the x-ray rings carry anyone behind one. */
    /* T kneels the cottages with everything else: with the walls down a
     * house is its footprint in stubs, same as any dungeon wall. */
    const hKey = t.y * W + t.x;
    /* THE GATE. Same kit as the cottages and the same rule about T: with
     * the walls down it kneels with everything else. Two leaves that meet
     * at a ridge, a turret either side, and no way through — there is
     * nothing on the far side of it yet. */
    if (town && wallMode !== 'down' && floor.gateDoors &&
        (floor.gateDoors.has(hKey) || floor.gateTowers.has(hKey))) {
      const med = getTileset('medieval_building_tiles');
      if (med) {
        const id = floor.gateTowers.has(hKey) ? 10
          : (floor.gateDoors.has(t.y * W + (t.x + 1)) ? 14 : 15);
        const r = med.def.tiles[id];
        if (r) {
          standers.push({ x: t.x, y: t.y, draw: () => {
            const a = isoToScreen(t.x, t.y);
            ctx.drawImage(med.img, r.x, r.y, r.w, r.h,
              a.sx - isoCamX - r.ox, a.sy - isoCamY - r.oy, r.w, r.h);
          } });
          continue;
        }
      }
    }
    if (town && wallMode !== 'down' && floor.houseWalls && floor.houseWalls.has(hKey)) {
      const med = getTileset('medieval_building_tiles');
      if (med) {
        const eastIn = floor.houseWalls.has(t.y * W + (t.x + 1));
        const h = ((t.x * 40503) ^ (t.y * 44417)) >>> 0;
        const id = (floor.houseDoors && floor.houseDoors.has(hKey))
          ? (eastIn ? 14 : 15)
          : (eastIn ? [12, 16, 28] : [13, 17, 29])[h % 3];
        const r = med.def.tiles[id];
        if (r) {
          standers.push({ x: t.x, y: t.y, draw: () => {
            const a = isoToScreen(t.x, t.y);
            ctx.drawImage(med.img, r.x, r.y, r.w, r.h,
              a.sx - isoCamX - r.ox, a.sy - isoCamY - r.oy, r.w, r.h);
          } });
          continue;
        }
      }
    }
    /* A wall you have only read about is a line on a chart, not masonry —
     * the same rule the ground follows, so a charted room reads as an
     * outline rather than as somewhere you have walked the perimeter of. */
    if (!town && g.charted && g.charted[t.y] && g.charted[t.y][t.x] &&
        !(g.vis && g.vis[t.y] && g.vis[t.y][t.x])) {
      standers.push({ x: t.x, y: t.y, draw: () => {
        const c = isoToScreen(t.x, t.y);
        drawIsoChart(ctx, c.sx - isoCamX, c.sy - isoCamY);
      } });
      continue;
    }
    if (faces) {
      /* In town the cutaway does not apply: daylight makes every tile
       * "seen", which stubbed every building into a flat ring — a hamlet
       * of foundations. The treeline wears the grassland's rock bluffs. */
      const stub = wallMode === 'down' || (!town && ghosts(t.x, t.y));
      standers.push({ x: t.x, y: t.y, draw: () => drawIsoWall(g, t, tile, theme, sa, town ? tset : wtset, stub) });
    } else {
      /* The interior of a wall mass: no face to show, but a hole would lie.
       * A low dark prism, not a flat shadow — the mass tiles into a stone
       * plateau with visible sides, instead of a cliff of background. */
      const vis = g.vis && g.vis[t.y] && g.vis[t.y][t.x];
      standers.push({ x: t.x, y: t.y, draw: () => {
        const a = isoToScreen(t.x, t.y);
        const f = vis ? 1 : 0.75;
        /* THE BACK OF A WALL IS ROCK, NOT UPHOLSTERY. This mass used to
         * wear the theme's own wall colour at half strength, which beside
         * real painted stone read as slabs of pink furniture standing in
         * the cavern. Unlit rock is nearly black with a hint of the
         * theme, which is what the back of a wall looks like. */
        drawPrism(ctx, a.sx - isoCamX, a.sy - isoCamY, STUB_H,
          shade(rockTone, 0.2 * f), shade(rockTone, 0.15 * f), shade(rockTone, 0.11 * f));
      } });
    }
  }
  /* THE SEALED UNKNOWN. An unexplored tile right behind a seen wall used
   * to render as background — a black gap between the wall's crown and
   * the ground that read as a hole in the world. Cap it as rock: the
   * claim "the wall has thickness here" is always plausible, reveals
   * nothing real about the layout, and closes the voids that made
   * walls-up illegible. */
  const sealed = new Set();
  for (const t of seenTiles) {
    if (hearsay(t)) continue;
    const tt = floor.tiles[t.y][t.x];
    if (tt !== T.WALL && tt !== T.SECRET) continue;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = t.x + dx, ny = t.y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        if (g.seen[ny] && g.seen[ny][nx]) continue;
        const k = ny * W + nx;
        if (sealed.has(k)) continue;
        sealed.add(k);
        standers.push({ x: nx, y: ny, draw: () => {
          const a = isoToScreen(nx, ny);
          drawPrism(ctx, a.sx - isoCamX, a.sy - isoCamY, STUB_H,
            shade(rockTone, 0.3), shade(rockTone, 0.24), shade(rockTone, 0.18));
        } });
      }
    }
  }

  for (const pr of floor.props || []) {
    if (pr.flat) continue;   /* the paths were laid with the ground */
    /* T kneels the WORLD, not only its masonry. A gravestone, a column or
     * a tree stands as tall as a wall and hides as much — a town with its
     * roofs knelt and its churchyard still standing was the same
     * complaint the walls got, wearing different stone. Flat props (the
     * worn paths) are ground and stay. */
    if (wallMode === 'down') continue;
    /* An `atlas` prop is a piece of the floor's own tileset — fences,
     * anvils, gravestones — drawn with the offsets its definition gives. */
    if (pr.atlas) {
      const r = tset && tset.def.tiles[pr.atlas];
      if (!r) continue;
      /* Scaled to the grid, offsets and all: `pr.scale` lets one prop be
       * deliberately bigger than life — a market cross, a standing stone
       * — without lying about the rest. */
      const s = atlasScale(tset) * (pr.scale || 1);
      standers.push({ x: pr.x, y: pr.y, draw: () => {
        const a = isoToScreen(pr.x, pr.y);
        ctx.drawImage(tset.img, r.x, r.y, r.w, r.h,
          a.sx - isoCamX - r.ox * s, a.sy - isoCamY - r.oy * s, r.w * s, r.h * s);
      } });
      continue;
    }
    const img = getProp(pr.piece);
    if (!img) continue;
    standers.push({ x: pr.x, y: pr.y, draw: () => {
      const a = isoToScreen(pr.x, pr.y);
      /* Kenney's pieces were made for a 256px diamond; ours is 64. The
       * picture's own ground sits at its bottom edge. */
      const sc = (ISO.TW / 256) * 1.15;
      ctx.drawImage(img, a.sx - isoCamX - (img.width * sc) / 2,
        a.sy - isoCamY + ISO.TH / 2 - img.height * sc, img.width * sc, img.height * sc);
    } });
  }
  for (const it of floor.items || []) {
    if (!inView(it.x, it.y)) continue;
    standers.push({ x: it.x, y: it.y, draw: () => drawIsoItem(it) });
  }
  for (const n of floor.npcs || []) {
    if (!inView(n.x, n.y)) continue;
    standers.push({ x: n.x, y: n.y, draw: () => drawIsoGlyph(n.x, n.y, NPC_GLYPH, cls((n.tpl && n.tpl.color) || 'amber'), -8) });
  }
  for (const m of floor.monsters || []) {
    if (m.hp <= 0 || !m.t) continue;
    if (m.submerged && !m.revealed) continue;
    if (!inView(m.x, m.y) && !m.revealed) continue;
    standers.push({ x: m.x, y: m.y, draw: () => drawIsoMonster(g, m, p) });
  }
  g.state.party.members.forEach((m, i) => {
    if (!m) return;
    if (m.floorIdx !== p.floorIdx || m.dungeonId !== p.dungeonId) return;
    standers.push({ x: m.x, y: m.y, draw: () => {
      const a = isoToScreen(m.x, m.y);
      const drew = drawMemberAt(a.sx - isoCamX, a.sy - isoCamY + 4, ISO_UNIT, ISO.TW * 0.30, ISO.TW * 0.15, m, tintOf(m, i), m === p);
      if (!drew) drawIsoGlyph(m.x, m.y, PLAYER_GLYPH, m.hp > 0 ? tintOf(m, i) : '#7a3a30', 0);
    } });
  });
  standers.sort(paintOrder);
  for (const sd of standers) sd.draw();

  /* THE X-RAY RING, straight out of ToEE: whatever stands between the
   * camera and a member of the company, their circle rides above it. The
   * body may duck behind a wall stub or a stair; where they ARE never
   * does. */
  g.state.party.members.forEach((m, i) => {
    if (!m || m.hp <= 0) return;
    if (m.floorIdx !== p.floorIdx || m.dungeonId !== p.dungeonId) return;
    const a = isoToScreen(m.x, m.y);
    drawRingAt(a.sx - isoCamX, a.sy - isoCamY + 4, ISO.TW * 0.30, ISO.TW * 0.15,
      tintOf(m, i), { dim: true, bold: m === p });
  });

  /* WHOSE TURN IT IS, on the board: in a fight a chevron hangs over the
   * head of the member holding the reins, in their own tint — the same
   * colour as their ring, their nameplate and their name in the top bar.
   * The strip and the bar say it in the margins; this says it where your
   * eyes already are. */
  if (!g.outOfCombat() && p && p.hp > 0) {
    const a = isoToScreen(p.x, p.y);
    const ax = a.sx - isoCamX, ay = a.sy - isoCamY;
    ctx.beginPath();
    ctx.moveTo(ax - 7, ay - 44);
    ctx.lineTo(ax + 7, ay - 44);
    ctx.lineTo(ax, ay - 33);
    ctx.closePath();
    ctx.fillStyle = tintOf(p, g.state.party.members.indexOf(p));
    ctx.fill();
    ctx.strokeStyle = 'rgba(5, 7, 5, 0.85)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  /* the name of what the cursor rests on, above everything */
  if (hovered) {
    const label = hoverLabel(g, hovered.x, hovered.y);
    if (label) {
      const hc = isoToScreen(hovered.x, hovered.y);
      ctx.font = '13px "Courier New", monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const wLabel = ctx.measureText(label).width + 8;
      const lh = 18;
      let lx = hc.sx - isoCamX + ISO.TW / 2 + 4;
      let ly = hc.sy - isoCamY - ISO.TH - lh / 2;
      if (lx + wLabel > cw) lx = hc.sx - isoCamX - ISO.TW / 2 - wLabel - 4;
      if (ly < 0) ly = hc.sy - isoCamY + ISO.TH / 2 + 2;
      ctx.fillStyle = 'rgba(5, 7, 5, 0.85)';
      ctx.fillRect(lx, ly, wLabel, lh);
      ctx.strokeStyle = 'rgba(230, 220, 160, 0.4)';
      ctx.strokeRect(lx + 0.5, ly + 0.5, wLabel - 1, lh - 1);
      ctx.fillStyle = hostileHover ? '#e0aa60' : '#cfe0c0';
      ctx.fillText(label, lx + 4, ly + lh / 2 + 1);
    }
    ctx.textAlign = 'center';
  }

  /* Stairs are destinations: their mark rides above everything, so no
   * masonry, however tall, can lose them. */
  ctx.font = 'bold 15px "Courier New", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const t of seenTiles) {
    const tile = floor.tiles[t.y][t.x];
    if (tile !== T.UP && tile !== T.DOWN) continue;
    /* This marker is the one thing a chart SHOULD carry over — where the
     * stairs are is most of why anyone reads one — so it stays, in the
     * chart's own ink until somebody has actually stood on it. */
    const known = !hearsay(t);
    const a = isoToScreen(t.x, t.y);
    const ax = a.sx - isoCamX, ay = a.sy - isoCamY;
    ctx.beginPath();
    ctx.arc(ax, ay - 24, 11, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(5, 7, 5, 0.75)';
    ctx.fill();
    ctx.strokeStyle = known ? theme.accent : CHART_INK;
    ctx.stroke();
    ctx.fillStyle = known ? theme.accent : CHART_INK;
    ctx.fillText(tile === T.DOWN ? '>' : '<', ax, ay - 23);
    /* A town mouth wears its NAME, always — a second descent that opened
     * five tiles south of the first went unfound behind a hover. */
    const mouthHere = floor.mouths && floor.mouths.find((mm) => mm.x === t.x && mm.y === t.y);
    if (mouthHere) {
      ctx.font = '12px "Courier New", monospace';
      ctx.textAlign = 'left';
      const wl = ctx.measureText(mouthHere.name).width + 8;
      ctx.fillStyle = 'rgba(5, 7, 5, 0.8)';
      ctx.fillRect(ax + 15, ay - 41, wl, 17);
      ctx.strokeStyle = 'rgba(230, 220, 160, 0.35)';
      ctx.strokeRect(ax + 15.5, ay - 40.5, wl - 1, 16);
      ctx.fillStyle = theme.accent;
      ctx.fillText(mouthHere.name, ax + 19, ay - 32);
      ctx.textAlign = 'center';
      ctx.font = 'bold 15px "Courier New", monospace';
    }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

function shade(hex, f) {
  const h = parseInt(hex.slice(1), 16);
  const r = Math.round(((h >> 16) & 255) * f), gg = Math.round(((h >> 8) & 255) * f), b = Math.round((h & 255) * f);
  return 'rgb(' + r + ',' + gg + ',' + b + ')';
}

function drawGlyph(x, y, ch, color, dim, pulse) {
  if (x < camX || y < camY || x >= camX + viewW || y >= camY + viewH) return;
  const ctx = els.ctx;
  const s = ts;
  ctx.fillStyle = dim ? shade(color, 0.7) : color;
  if (pulse && Math.floor(performance.now() / 400) % 2) ctx.globalAlpha = 0.85;
  ctx.fillText(ch, (x - camX) * s + s / 2, (y - camY) * s + s / 2 + 1);
  ctx.globalAlpha = 1;
}

/* THE PROCEDURAL TOKEN, for a creature no sheet fits — a written beast the
 * oracle could not match to the commons, or a founding oddity like the cube
 * or the fire elemental. A dark disc, a tinted rim notched by name, the glyph
 * on top, and a mark for each of its props. Deterministic and offline: no
 * image, no wait, and never a bare letter. The spec is pure (sprites.js);
 * this only paints it. */
function paintToken(cx, cy, r, squash, m, tint, dim) {
  const ctx = els.ctx;
  const spec = monsterTokenSpec(m.t);
  ctx.save();
  ctx.globalAlpha = dim ? 0.5 : 1;
  ctx.fillStyle = 'rgba(4,6,4,0.62)';
  ctx.strokeStyle = tint;
  ctx.lineWidth = m.boss ? 2 : 1;
  ctx.beginPath();
  ctx.ellipse(cx, cy, r, r * squash, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  /* Notches on the rim: a count the name chooses, so no two read alike. */
  for (let i = 0; i < spec.notches; i++) {
    const a = (i / spec.notches) * Math.PI * 2 - Math.PI / 2;
    const ux = Math.cos(a), uy = Math.sin(a) * squash;
    ctx.beginPath();
    ctx.moveTo(cx + ux * r * 0.86, cy + uy * r * 0.86);
    ctx.lineTo(cx + ux * r * 1.08, cy + uy * r * 1.08);
    ctx.stroke();
  }
  /* Prop marks, at four fixed points on the rim, at most four. */
  const spots = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  spec.marks.slice(0, 4).forEach((mk, i) => {
    const [ux, uy] = spots[i];
    const px = cx + ux * r * 0.60, py = cy + uy * r * squash * 0.60;
    const d = Math.max(1.5, r * 0.22);
    ctx.beginPath();
    switch (mk) {
      case 'wings': ctx.moveTo(px - d, py + d * 0.6); ctx.lineTo(px, py - d); ctx.lineTo(px + d, py + d * 0.6); break;
      case 'fins': ctx.moveTo(px - d, py - d * 0.6); ctx.lineTo(px, py + d); ctx.lineTo(px + d, py - d * 0.6); break;
      case 'hollow': ctx.moveTo(px - d, py); ctx.lineTo(px + d, py); break;
      case 'ranged': ctx.moveTo(px, py - d); ctx.lineTo(px + d, py); ctx.lineTo(px, py + d); ctx.lineTo(px - d, py); ctx.closePath(); break;
      case 'regen': ctx.moveTo(px - d, py); ctx.lineTo(px + d, py); ctx.moveTo(px, py - d); ctx.lineTo(px, py + d); break;
      case 'curse': ctx.moveTo(px - d, py - d); ctx.lineTo(px + d, py + d); ctx.moveTo(px + d, py - d); ctx.lineTo(px - d, py + d); break;
      case 'spikes': ctx.moveTo(px - d, py + d); ctx.lineTo(px, py - d); ctx.lineTo(px + d, py + d); break;
      case 'brow': ctx.moveTo(px - d, py + d * 0.5); ctx.lineTo(px + d, py + d * 0.5); break;
      case 'pack': ctx.moveTo(px - d, py - d * 0.6); ctx.lineTo(px - d, py + d * 0.6); ctx.moveTo(px + d, py - d * 0.6); ctx.lineTo(px + d, py + d * 0.6); break;
      default: ctx.arc(px, py, d * 0.5, 0, Math.PI * 2);   /* venom, and any other */
    }
    ctx.stroke();
  });
  ctx.restore();
}

function drawTokenClassic(m, tint, dim) {
  const x = m.x, y = m.y;
  if (x < camX || y < camY || x >= camX + viewW || y >= camY + viewH) return;
  const s = ts;
  paintToken((x - camX) * s + s / 2, (y - camY) * s + s / 2, s * 0.36, 1, m, tint, dim);
}

function drawTokenIso(ax, ay, m, tint, dim) {
  paintToken(ax, ay, ISO.TW * 0.30, 0.5, m, tint, dim);
}

export function setViewMode(v) { viewMode = v; }

export function setWallMode(v) { wallMode = v; }

export function invalidateScene() { lastTiles = ''; }

/* Read at boot, not at import: the store belongs to main.js, which this
 * module is imported by and so evaluates before. */
export function initRenderPrefs() {
  try { rangeRings = new Set(JSON.parse(STORE.getItem('lapsai-rings') || '[]')); } catch { /* private mode */ }
  try { viewMode = STORE.getItem('lapsai-view') || 'iso'; } catch { /* private mode */ }
  try { isoZoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Number(STORE.getItem('lapsai-zoom')) || 1)); } catch { /* private mode */ }
  try { wallMode = STORE.getItem('lapsai-walls') === 'down' ? 'down' : 'up'; } catch { /* private mode */ }
}
