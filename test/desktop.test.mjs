/* The desktop app's port choice and its "is this our server?" check
 * (desktop/port.js). Before these, the app loaded whatever answered on 8080. */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { pickPort, isOurServer, waitForOurServer } from '../desktop/port.js';

function serve(handler) {
  return new Promise((resolve) => {
    const s = http.createServer(handler);
    s.listen(0, '127.0.0.1', () => resolve(s));
  });
}
const origin = (s) => `http://127.0.0.1:${s.address().port}/`;
const close = (s) => new Promise((r) => s.close(r));

test('pickPort skips a port something else holds and takes the next free one', async () => {
  const holder = net.createServer();
  await new Promise((r) => holder.listen(0, '127.0.0.1', r));
  const taken = holder.address().port;
  const spare = net.createServer();
  await new Promise((r) => spare.listen(0, '127.0.0.1', r));
  const free = spare.address().port;
  await new Promise((r) => spare.close(r));
  try {
    assert.equal(await pickPort([taken, free]), free);
    assert.equal(await pickPort([free, taken]), free, 'the first free one in order');
    const any = await pickPort([taken]);
    assert.ok(Number.isInteger(any) && any > 0 && any !== taken, 'all taken: one the OS picks');
  } finally { await new Promise((r) => holder.close(r)); }
});

test('a foreign page on the port is not taken for the game', async () => {
  const decoy = await serve((q, r) => { r.writeHead(200, { 'Content-Type': 'text/html' }); r.end('<title>Somebody Else</title>'); });
  const jsonButNotUs = await serve((q, r) => { r.writeHead(200, { 'Content-Type': 'application/json' }); r.end('{"ok":true}'); });
  try {
    assert.equal(await isOurServer(origin(decoy)), false);
    assert.equal(await isOurServer(origin(jsonButNotUs)), false, 'ok alone is not enough');
    assert.equal(await isOurServer('http://127.0.0.1:1/'), false, 'nothing listening');
  } finally { await close(decoy); await close(jsonButNotUs); }
});

test('the game status reply is recognised', async () => {
  const ours = await serve((q, r) => {
    if (q.url !== '/api/status') { r.writeHead(404); return r.end(); }
    r.writeHead(200, { 'Content-Type': 'application/json' });
    r.end(JSON.stringify({ ok: true, llmConfigured: false, expansions: 0 }));
  });
  try {
    assert.equal(await isOurServer(origin(ours)), true);
    assert.equal(await waitForOurServer(origin(ours), { timeoutMs: 2000 }), true);
  } finally { await close(ours); }
});

test('waiting gives up at once when the server process has already exited', async () => {
  const began = Date.now();
  const up = await waitForOurServer('http://127.0.0.1:1/', { timeoutMs: 10000, exited: () => true });
  assert.equal(up, false);
  assert.ok(Date.now() - began < 1000, 'no full timeout spent on a dead server');
});
