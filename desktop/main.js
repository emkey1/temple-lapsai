/* TEMPLE LAPSAI, AS A DESKTOP APP. The game is a browser game with a tiny local
 * server behind it; this wraps both in one window, so it installs and runs like
 * any other app — no Node prerequisite, no separate browser.
 *
 * It launches the same server.js the launcher bundles use, on 127.0.0.1, then
 * points a window at it, and takes the server down with the window.
 */

import { app, BrowserWindow } from 'electron';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pickPort, waitForOurServer } from './port.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

let PORT = 0;
let URL = '';
let server = null;
let serverExited = false;
let win = null;
let quitting = false;

function startServer() {
  /* The Electron binary is a Node runtime when asked to be; run the very same
   * server the launcher bundles run, so there is one server to keep working. */
  server = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    env: { ...process.env, PORT: String(PORT), ELECTRON_RUN_AS_NODE: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (d) => process.stdout.write('[server] ' + d));
  server.stderr.on('data', (d) => process.stderr.write('[server] ' + d));
  server.on('exit', (code) => {
    serverExited = true;
    if (!quitting && code) console.error('[server] exited with code ' + code);
  });
}

function waitForServer(timeoutMs = 15000) {
  /* Our server, not merely something on the port — see port.js. */
  return waitForOurServer(URL, { timeoutMs, exited: () => serverExited });
}

async function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 640,
    backgroundColor: '#0a0a08',
    title: 'Temple Lapsai',
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });
  const up = await waitForServer();
  if (!up) {
    win.loadURL('data:text/html,<body style="background:%230a0a08;color:%23b88a3a;font:14px monospace;padding:2em">The local game server did not come up. Try closing and reopening Temple Lapsai.</body>');
    return;
  }
  win.loadURL(URL);
  win.on('closed', () => { win = null; });
}

function stopServer() {
  quitting = true;
  if (server && !server.killed) server.kill();
}

/* One app, one server: a second launch hands over to the window already
 * open, instead of starting a second server on a fallback port whose saves
 * (a page's saves live with its origin) the first window never sees. */
const primary = app.requestSingleInstanceLock();
if (!primary) app.quit();
app.on('second-instance', () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});

app.whenReady().then(async () => {
  if (!primary) return;
  /* A PORT in the environment still wins; otherwise the first free one of
   * 8080, 18080, 28080 — never one that another program already holds. */
  PORT = Number(process.env.PORT) || await pickPort();
  URL = `http://127.0.0.1:${PORT}/`;
  startServer();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => { stopServer(); app.quit(); });
app.on('before-quit', stopServer);
