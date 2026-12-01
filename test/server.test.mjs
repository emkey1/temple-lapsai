/* THE SERVER, over a real socket.
 *
 * Everything else in the server is tested as pure functions; these start the
 * actual server.js and talk HTTP to it, because the bugs worth catching here
 * live in how a request is answered — or not answered at all.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
    s.on('error', reject);
  });
}

function get(port, path, timeoutMs = 3000) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path }, (res) => {
      res.resume();
      res.on('end', () => resolve({ status: res.statusCode }));
    });
    req.setTimeout(timeoutMs, () => { req.destroy(); resolve({ status: 'timeout' }); });
    req.on('error', (e) => resolve({ status: 'error:' + e.code }));
  });
}

async function startServer() {
  const port = await freePort();
  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '', ORACLE_API_KEY: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let errors = '';
  child.stderr.on('data', (d) => { errors += d; });
  for (let i = 0; i < 50; i++) {
    const r = await get(port, '/api/status', 500);
    if (r.status === 200) return { port, child, errors: () => errors };
    await new Promise((r2) => setTimeout(r2, 100));
  }
  child.kill();
  throw new Error('the server never came up: ' + errors);
}

test('a malformed address is answered, not left hanging', async () => {
  const s = await startServer();
  try {
    const bad = await get(s.port, '/%zz');
    assert.equal(bad.status, 400, 'a malformed path got: ' + bad.status);
    const fine = await get(s.port, '/index.html');
    assert.equal(fine.status, 200, 'the page itself stopped being served');
    assert.doesNotMatch(s.errors(), /unhandledRejection/, 'the server logged an unhandled rejection');
  } finally {
    s.child.kill();
  }
});

test('nothing outside public/ is served', async () => {
  const s = await startServer();
  try {
    for (const path of ['/../server.js', '/%2e%2e/server.js', '/..%2fserver.js', '/../config.json']) {
      const r = await get(s.port, path);
      assert.notEqual(r.status, 200, path + ' was served');
    }
  } finally {
    s.child.kill();
  }
});
