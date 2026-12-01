/* A lint with no dependencies, because "no npm install required" is a promise
 * this project makes in its README and an eslint devDependency would break it.
 *
 * Checks what actually goes wrong in a codebase like this one: files that do
 * not parse, imports that point at nothing, debris left behind after a debug
 * session, and the two conventions the game's own content depends on.
 */

import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
/* Build output, downloaded upstream art and the player's own data are not
 * source, and a stale bundle in dist/ should not fail the lint. */
const SKIP = new Set(['node_modules', '.git', '.claude', 'dist', 'dist-desktop', '.art-cache', 'data']);

function jsFiles(dir = ROOT, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) jsFiles(full, out);
    else if (/\.(m?js)$/.test(name)) out.push(full);
  }
  return out;
}

const problems = [];

/* What a module exports, by reading it: declarations, export lists (renames
 * counted by their outward name), and `export * from` followed through. Good
 * enough for this codebase, which never builds an export name at runtime. */
const exportCache = new Map();
function exportsOf(file, seen = new Set()) {
  if (exportCache.has(file)) return exportCache.get(file);
  if (seen.has(file)) return new Set();
  seen.add(file);
  const names = new Set();
  let src = '';
  try { src = readFileSync(file, 'utf8'); } catch { return names; }
  src = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  for (const m of src.matchAll(/\bexport\s+(?:async\s+)?(?:function\*?|class)\s+([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
  /* `export let a = 0, b = 0;` exports both, so read the whole declaration
   * list — splitting on the commas that are not inside brackets. */
  for (const m of src.matchAll(/\bexport\s+(?:const|let|var)\s+([^;]+)/g)) {
    let depth = 0, part = '';
    const parts = [];
    for (const ch of m[1]) {
      if ('([{'.includes(ch)) depth++;
      else if (')]}'.includes(ch)) depth--;
      if (ch === ',' && depth === 0) { parts.push(part); part = ''; } else part += ch;
    }
    parts.push(part);
    for (const p of parts) {
      const id = p.trim().match(/^([A-Za-z_$][\w$]*)/);
      if (id) names.add(id[1]);
    }
  }
  for (const m of src.matchAll(/\bexport\s+default\b/g)) names.add('default');
  for (const m of src.matchAll(/\bexport\s*\{([^}]*)\}/g)) {
    for (const part of m[1].split(',')) {
      const bits = part.trim().split(/\s+as\s+/);
      const name = (bits[1] || bits[0] || '').trim();
      if (name) names.add(name);
    }
  }
  for (const m of src.matchAll(/\bexport\s*\*\s*from\s*(['"])(\.[^'"]+)\1/g)) {
    for (const n of exportsOf(path.resolve(path.dirname(file), m[2]), seen)) names.add(n);
  }
  exportCache.set(file, names);
  return names;
}
const rel = (f) => path.relative(ROOT, f);

function report(file, line, msg) {
  problems.push(`${rel(file)}${line ? ':' + line : ''}  ${msg}`);
}

const files = jsFiles();

for (const file of files) {
  const src = readFileSync(file, 'utf8');
  const lines = src.split('\n');

  // 1. It has to parse.
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (err) {
    report(file, null, 'does not parse: ' + String(err.stderr || err).split('\n').slice(0, 2).join(' ').trim());
    continue;
  }

  // 2. Relative imports have to point at a file that exists — in either
  //    quote, and in a dynamic import() too. A typo here fails silently in the
  //    browser and takes the whole module graph with it.
  for (const m of src.matchAll(/(?:\bfrom\s+|\bimport\s*\(\s*)(['"])(\.[^'"]+)\1/g)) {
    const target = path.resolve(path.dirname(file), m[2]);
    if (!existsSync(target)) {
      const line = src.slice(0, m.index).split('\n').length;
      report(file, line, `imports '${m[2]}', which does not exist`);
    }
  }

  // 2b. And every NAME imported from one has to be a name it exports. A
  //     misspelled named import is a SyntaxError for the whole module graph
  //     in the browser — and main.js, which nothing headless imports, would
  //     pass every test with one.
  for (const m of src.matchAll(/\bimport\s*\{([^}]*)\}\s*from\s*(['"])(\.[^'"]+)\2/g)) {
    const target = path.resolve(path.dirname(file), m[3]);
    if (!existsSync(target)) continue;
    const exported = exportsOf(target);
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/)[0].trim();
      if (!name) continue;
      if (!exported.has(name)) {
        const line = src.slice(0, m.index).split('\n').length;
        report(file, line, `imports { ${name} } from '${m[3]}', which does not export it`);
      }
    }
  }

  lines.forEach((text, i) => {
    const n = i + 1;
    // 3. Debug debris.
    if (/^\s*debugger\b/.test(text)) report(file, n, 'debugger statement left in');
    if (/\bconsole\.log\(/.test(text) && file.includes(`${path.sep}public${path.sep}`)) {
      report(file, n, 'console.log in client code — use the in-game log');
    }
    // 4. Tabs, in a file set that is spaces throughout.
    if (/^\t/.test(text)) report(file, n, 'indented with a tab');
    // 5. Trailing whitespace.
    if (/[ \t]+$/.test(text)) report(file, n, 'trailing whitespace');
  });

  if (src.length && !src.endsWith('\n')) report(file, null, 'no trailing newline');
}

/* 2c. MODULES THAT IMPORT EACH OTHER must import every name they borrow.
 *     main.js and the UI modules split from it import one another, and a
 *     name one of them declares and the other merely MENTIONS — unimported —
 *     parses, passes every test that does not reach it, and throws in the
 *     browser the first time it runs (the first draft of the renderer split
 *     left main.js reading camY, viewH and isoCamY that way). For every pair
 *     of modules that import each other: a top-level name one declares
 *     that the other mentions must be imported there or declared there. */
const stripSrc = (t) => t.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ')
  .replace(/`(?:\\.|[^`\\])*`/g, '""').replace(/'(?:\\.|[^'\\\n])*'/g, '""').replace(/"(?:\\.|[^"\\\n])*"/g, '""');
function topDecls(code) {
  const out = new Set();
  for (const m of code.matchAll(/^(?:export\s+)?(?:async\s+)?(?:function|class)\s+([A-Za-z_$][\w$]*)/gm)) out.add(m[1]);
  for (const m of code.matchAll(/^(?:export\s+)?(?:const|let|var)\s+([^;]+)/gm)) {
    let depth = 0, part = '';
    const parts = [];
    for (const ch of m[1]) {
      if ('([{'.includes(ch)) depth++;
      else if (')]}'.includes(ch)) depth--;
      if (ch === ',' && depth === 0) { parts.push(part); part = ''; } else part += ch;
    }
    parts.push(part);
    for (const q of parts) { const id = q.trim().match(/^([A-Za-z_$][\w$]*)/); if (id) out.add(id[1]); }
  }
  return out;
}
function importedNames(code) {
  const out = new Set();
  for (const m of code.matchAll(/import\s*\{([^}]*)\}/g)) for (const q of m[1].split(',')) { const n = q.trim().split(/\s+as\s+/).pop(); if (n) out.add(n); }
  return out;
}
const clientDir = path.join(ROOT, 'public', 'js');
const clientFiles = files.filter((f) => path.dirname(f) === clientDir);
const parsed = new Map(clientFiles.map((f) => {
  const raw = readFileSync(f, 'utf8');
  const code = stripSrc(raw);
  const targets = new Set([...raw.matchAll(/from\s*['"](\.[^'"]+)['"]/g)].map((m) => path.resolve(path.dirname(f), m[1])));
  return [f, { code, body: code.replace(/^import[\s\S]*?;$/gm, ''), decls: topDecls(code), imports: importedNames(code), targets }];
}));
for (const [a, A] of parsed) {
  for (const [b, B] of parsed) {
    /* Only where the two import EACH OTHER: across a one-way import a local
     * of the same name as the other module's export is ordinary and fine. */
    if (a === b || !(A.targets.has(b) && B.targets.has(a))) continue;
    for (const n of B.decls) {
      if (A.decls.has(n) || A.imports.has(n)) continue;
      if (new RegExp('(?<![.\\w$])' + n.replace(/\$/g, '\\$') + '(?![\\w$])(?!\\s*:(?!:))').test(A.body)) {
        report(a, null, `mentions ${n}, which ${rel(b)} declares, without importing it`);
      }
    }
  }
}

/* 6. The two conventions the content depends on. Both of these have already
 *    broken the game once. */
const lore = path.join(ROOT, 'public', 'js', 'lore.js');
if (existsSync(lore)) {
  const src = readFileSync(lore, 'utf8');
  src.split('\n').forEach((text, i) => {
    // A straight apostrophe inside a single-quoted literal ends it early.
    if (/'[^']*\w'\w/.test(text)) report(lore, i + 1, 'straight apostrophe inside a single-quoted string');
  });
}

const contract = path.join(ROOT, 'public', 'js', 'contract.js');
/* The validators live in public/js/expansion.js (lib/expansion.js only
 * re-exports them for the server), so that is the file to hold to it. */
const server = path.join(ROOT, 'public', 'js', 'expansion.js');
if (existsSync(contract) && existsSync(server)) {
  const s = readFileSync(server, 'utf8');
  // The validator must take its vocabulary from the contract, not redefine it.
  if (/const\s+(ITEM_KINDS|MONSTER_PROPS|DUNGEON_THEMES|ABILITY_KINDS)\s*=\s*\[/.test(s)) {
    report(server, null, 'redefines a vocabulary that belongs to contract.js');
  }
}

/* 7. THE ORACLE'S BINDING NEVER GOES IN THE REPO.
 *
 * config.json holds the endpoint and, for a hosted provider, an API key. It
 * is in .gitignore, which is necessary and not sufficient: `git add -f` beats
 * an ignore file, and a file that was tracked BEFORE being ignored stays
 * tracked for ever. Both mistakes are silent and both are unfixable after a
 * push — a key in a public history is a key that has to be rotated, not
 * deleted. So the check is against git's own index rather than against the
 * ignore rules, and it runs on every `npm run check`. */
try {
  const tracked = execFileSync('git', ['ls-files', 'config.json'], { cwd: ROOT, stdio: 'pipe' })
    .toString().trim();
  if (tracked) {
    report(path.join(ROOT, 'config.json'), null,
      'is TRACKED by git — it holds the oracle endpoint and key. `git rm --cached config.json`');
  }
} catch { /* not a git checkout, or no git: nothing to check */ }

/* And nothing that IS tracked may carry a bound key: the oracle records one
 * as a JSON string field, and a non-empty value in a tracked file is a
 * credential heading for a push. (This comment is deliberately free of the
 * shape it describes — the first draft flagged the linter twice over.) */
for (const file of [...files, ...['config.json', 'data/expansions.json'].map((f) => path.join(ROOT, f))]) {
  if (!existsSync(file)) continue;
  let tracked = true;
  try {
    tracked = Boolean(execFileSync('git', ['ls-files', path.relative(ROOT, file)], { cwd: ROOT, stdio: 'pipe' })
      .toString().trim());
  } catch { /* assume tracked, and check anyway */ }
  if (!tracked) continue;
  const src = readFileSync(file, 'utf8');
  /* The key name is split so that this rule cannot match its own source —
   * the first draft flagged the linter itself, which is funny once. */
  const m = src.match(/["'](?:api)(?:Key)["']\s*:\s*["']([^"']+)["']/);
  if (m) report(file, src.slice(0, m.index).split('\n').length, 'a tracked file carries a bound key');
}

if (problems.length) {
  console.error(`lint: ${problems.length} problem${problems.length === 1 ? '' : 's'}\n`);
  for (const p of problems) console.error('  ' + p);
  process.exit(1);
}
console.log(`lint: ${files.length} files, no problems`);
