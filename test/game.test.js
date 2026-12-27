import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

const PORT = 3977;
const base = `http://127.0.0.1:${PORT}`;
const root = path.join(import.meta.dirname, '..');

function client(hello) {
  const c = { last: null, closed: null, log: [] };
  c.ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  c.ws.on('open', () => c.ws.send(JSON.stringify(hello)));
  c.ws.on('message', (d) => { c.last = JSON.parse(d); c.log.push(c.last); });
  c.ws.on('close', (code) => { c.closed = code; });
  c.send = (m) => c.ws.send(JSON.stringify(m));
  return c;
}
async function until(fn, what) {
  for (let i = 0; i < 700; i++) { if (fn()) return; await new Promise((r) => setTimeout(r, 10)); }
  assert.fail(`timed out: ${what}`);
}
const call = (method, url, body, pw = 'pw') => fetch(base + url, { method, headers: { 'content-type': 'application/json', 'x-admin-password': pw }, body: body && JSON.stringify(body) });

test('full game', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'cq-'));
  const srv = spawn('node', ['server.js'], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, PORT, DATA_DIR: dir, ADMIN_PASSWORD: 'pw', READY_MS: '50' } });
  t.after(() => srv.kill());
  await new Promise((r) => srv.stdout.once('data', r));

  assert.equal((await call('GET', '/api/packs', null, 'nope')).status, 401);
  assert.equal((await call('POST', '/api/packs', { title: 'x', questions: [] })).status, 400);
  assert.equal((await fetch(`${base}/..%2fserver.js`)).status, 404);
  for (const page of ['/', '/join/ABCD', '/edit', '/test']) {
    const res = await fetch(base + page);
    assert.equal(res.headers.get('cache-control'), 'no-cache');
    const files = [...(await res.text()).matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)].map((m) => m[1]);
    assert.equal(files.length, 2);
    for (const f of files) {
      assert.match(f, /^\/v\/[a-f0-9]{12}\//);
      assert.match((await fetch(base + f)).headers.get('cache-control'), /immutable/);
    }
  }
  assert.equal((await fetch(`${base}/v/abc123/tv.js`)).headers.get('cache-control'), 'no-store');
  assert.equal((await fetch(`${base}/v/abc123/..%2f..%2fserver.js`)).status, 404);
  const q = { text: 'Pick B', answers: ['a', 'b'], correct: 1, seconds: 5 };
  const made = await (await call('POST', '/api/packs', { title: 'Mine', questions: [q, q] })).json();

  const tv = client({ type: 'tv', origin: 'http://10.0.0.5:3000' });
  await until(() => tv.last, 'tv');
  const code = tv.last.code;
  assert.equal(tv.last.joinUrl, `http://10.0.0.5:3000/join/${code}`);
  const ann = client({ type: 'join', code, name: 'Ann' });
  await until(() => ann.last, 'ann');
  const bob = client({ type: 'join', code: code.toLowerCase(), name: 'Bob' });
  await until(() => bob.last, 'bob');
  const dup = client({ type: 'join', code, name: 'ann' });
  await until(() => dup.last, 'dup');
  assert.equal(dup.last.code, 'name-taken');
  assert.ok(ann.last.isLeader && !bob.last.isLeader);

  bob.send({ type: 'next', phase: 'lobby' }); // not the leader: ignored
  bob.send({ type: 'face', face: ann.last.me.face }); // taken: ignored
  bob.send({ type: 'face', face: '<b>' }); // not on the list: ignored
  const free = bob.last.faces.find((f) => f !== ann.last.me.face && f !== bob.last.me.face);
  bob.send({ type: 'face', face: free });
  await until(() => bob.last.me.face === free && ann.last.taken[0] === free, 'icon');
  assert.ok(bob.log.every((s) => s.me.face !== ann.last.me.face && s.me.face !== '<b>'));
  assert.equal(tv.last.sound, true);
  bob.send({ type: 'sound', on: false }); // not the leader: ignored
  ann.send({ type: 'pick', id: made.id });
  await until(() => tv.last.pack.id === made.id, 'pick');
  assert.equal(tv.last.phase, 'lobby');
  assert.equal(tv.last.sound, true);
  ann.send({ type: 'sound', on: false });
  await until(() => tv.last.sound === false, 'mute');
  ann.send({ type: 'next', phase: 'lobby' });
  await until(() => ann.last.phase === 'answer' && bob.last.phase === 'answer', 'answer');
  ann.send({ type: 'answer', q: 0, choice: 1 });
  ann.send({ type: 'answer', q: 0, choice: 0 }); // second tap ignored
  await until(() => ann.last.me.choice !== null, 'locked');
  assert.equal(ann.last.me.choice, 1);
  bob.send({ type: 'answer', q: 0, choice: 0 });
  await until(() => tv.last.phase === 'reveal', 'reveal');
  for (const s of [...ann.log, ...bob.log]) if (s.phase !== 'reveal') assert.equal(s.correct, undefined);
  assert.deepEqual(tv.last.tally, [1, 1]);
  assert.ok(tv.last.players[0].name === 'Ann' && tv.last.players[0].score > 900 && tv.last.players[1].score === 0);

  // Double tap on Next must not skip a question. Then the leader drops and comes back.
  ann.send({ type: 'next', phase: 'reveal', q: 0 });
  ann.send({ type: 'next', phase: 'reveal', q: 0 });
  await until(() => tv.last.phase === 'answer', 'q2');
  assert.equal(tv.last.q, 1);
  const { token, me } = ann.last;
  ann.ws.terminate();
  await until(() => bob.last.isLeader, 'handover');
  const ann2 = client({ type: 'join', code, token });
  await until(() => ann2.last, 'rejoin');
  assert.equal(ann2.last.me.score, me.score);
  await until(() => tv.last.phase === 'reveal', 'timeout ends question');

  ann2.send({ type: 'next', phase: 'reveal', q: 1 });
  await until(() => tv.last.phase === 'final', 'final');
  ann2.send({ type: 'kick', id: bob.last.me.id });
  await until(() => bob.closed === 4000, 'kick');
  ann2.send({ type: 'next', phase: 'final' });
  await until(() => tv.last.phase === 'lobby', 'again');
  for (const c of [tv, ann2, dup]) c.ws.terminate();
});
