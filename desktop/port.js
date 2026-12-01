/* WHERE THE DESKTOP APP'S SERVER LISTENS, and how the app knows it is its own.
 *
 * The app always used port 8080 and only waited for "something" to answer
 * there. With another program already on 8080 the app's own server died
 * (EADDRINUSE) and the window loaded whatever that other program served —
 * measured with a decoy: the window titled itself "Somebody Else On 8080".
 *
 * So: prefer 8080 (a page's saves live with its origin, and 8080 is where
 * every desktop save so far was written), fall back through a short fixed
 * list rather than a random port (so a fallback, too, finds its saves again
 * next time), and only accept a server that answers like this game's.
 *
 * Plain Node, no Electron, so it can be tested without one.
 */

import net from 'node:net';
import http from 'node:http';

export const PREFERRED_PORTS = [8080, 18080, 28080];

function free(port, host) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.listen(port, host, () => s.close(() => resolve(true)));
  });
}

/* The first preferred port nothing holds; failing all of them, one the OS
 * picks. */
export async function pickPort(preferred = PREFERRED_PORTS, host = '127.0.0.1') {
  for (const p of preferred) if (await free(p, host)) return p;
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, host, () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

/* Is the thing answering at this origin THIS game's server? Its status
 * route answers JSON with ok and an expansions count; nothing else is
 * likely to. */
export function isOurServer(origin, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const req = http.get(origin.replace(/\/$/, '') + '/api/status', (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; if (body.length > 65536) req.destroy(); });
      res.on('end', () => {
        try {
          const j = JSON.parse(body);
          resolve(j && j.ok === true && Number.isFinite(j.expansions));
        } catch { resolve(false); }
      });
    });
    req.setTimeout(timeoutMs, () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
  });
}

/* Wait until our server answers, or give up — early, if the server process
 * has already exited (`exited()` says so). */
export async function waitForOurServer(origin, { timeoutMs = 15000, exited = () => false } = {}) {
  const began = Date.now();
  while (Date.now() - began < timeoutMs) {
    if (exited()) return false;
    if (await isOurServer(origin)) return true;
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}
