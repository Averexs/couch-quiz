import http from 'node:http';
import { createHash } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import * as packs from './packs.js';
import { Room, rooms, createRoom } from './game.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT ?? 3000);
const PUBLIC_URL = (process.env.PUBLIC_URL ?? '').replace(/\/+$/, '');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8',
};

// Pages load their scripts and styles from /v/<hash>/, and the hash changes with every release.
// CDNs such as Cloudflare tell browsers to keep those files for hours, so a refresh alone could
// otherwise leave a TV running an old version. Imports inside the scripts are relative and follow along.
const VERSION = await (async () => {
  const h = createHash('sha256');
  for (const f of (await readdir(PUBLIC, { recursive: true })).sort()) {
    const full = path.join(PUBLIC, f);
    if ((await stat(full)).isFile()) h.update(f).update(await readFile(full));
  }
  return h.digest('hex').slice(0, 12);
})();

await packs.prepare(path.join(ROOT, 'packs'));

function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  // Requiring JSON makes browsers preflight cross-site writes, which we never allow.
  if (!(req.headers['content-type'] ?? '').startsWith('application/json')) throw new Error('Expected JSON');
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > 1_000_000) throw new Error('Quiz is too large');
    chunks.push(c);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function api(req, res, url) {
  if (url.pathname === '/api/health') return json(res, 200, { ok: true, rooms: rooms.size });
  const m = url.pathname.match(/^\/api\/packs(?:\/([a-z0-9-]{1,60}))?$/);
  if (!m) return json(res, 404, { error: 'Not found' });
  if (!packs.authorised(req.headers['x-admin-password'])) return json(res, 401, { error: 'Password required' });
  const id = m[1];
  try {
    if (req.method === 'GET' && !id) return json(res, 200, await packs.list());
    if (req.method === 'GET') {
      const p = await packs.get(id);
      return p ? json(res, 200, p) : json(res, 404, { error: 'Quiz not found' });
    }
    if (req.method === 'POST' && !id) return json(res, 201, await packs.create(await readBody(req)));
    if (req.method === 'PUT' && id) return json(res, 200, await packs.save(id, await readBody(req)));
    if (req.method === 'DELETE' && id) { await packs.remove(id); return json(res, 200, { ok: true }); }
    return json(res, 405, { error: 'Method not allowed' });
  } catch (e) {
    return json(res, 400, { error: e.message });
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    res.setHeader('x-content-type-options', 'nosniff');
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'Method not allowed' });

    let file = decodeURIComponent(url.pathname);
    const asked = file.match(/^\/v\/([a-f0-9]+)(\/.+)$/);
    if (asked) file = asked[2];
    if (file === '/') file = '/tv.html';
    else if (file === '/edit') file = '/edit.html';
    else if (file === '/test') file = '/soundtest.html';
    else if (/^\/join(\/[A-Za-z]*)?\/?$/.test(file)) file = '/play.html';
    const full = path.join(PUBLIC, path.normalize(file));
    if (!full.startsWith(PUBLIC + path.sep) || !(await stat(full).catch(() => null))?.isFile()) {
      return json(res, 404, { error: 'Not found' });
    }
    const ext = path.extname(full);
    const cache = asked?.[1] === VERSION ? 'public, max-age=31536000, immutable' : asked ? 'no-store' : 'no-cache';
    res.writeHead(200, { 'content-type': TYPES[ext] ?? 'application/octet-stream', 'cache-control': cache });
    let body = await readFile(full);
    if (ext === '.html') body = body.toString().replace(/(src|href)="\/([\w-]+\.(?:js|css))"/g, `$1="/v/${VERSION}/$2"`);
    res.end(body);
  } catch {
    if (!res.headersSent) json(res, 400, { error: 'Bad request' });
  }
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 8 * 1024 });

function baseUrl(origin) {
  if (PUBLIC_URL) return PUBLIC_URL;
  try {
    const u = new URL(origin);
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.origin;
  } catch { /* fall through */ }
  return `http://localhost:${PORT}`;
}

const fail = (ws, code, message) => ws.send(JSON.stringify({ type: 'error', code, message }));

wss.on('connection', (ws) => {
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});
  let room = null;
  let role = null; // 'tv' or a player object

  ws.on('message', async (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    try {
      if (!room) {
        if (msg.type === 'tv') {
          const old = rooms.get(String(msg.code ?? ''));
          const r = old && old.tvToken === msg.token ? old : await createRoom(baseUrl(msg.origin));
          if (!r) return fail(ws, 'full', 'This server is running too many games. Try again later.');
          if (ws.readyState !== 1) return;
          room = r; role = 'tv';
          room.attachTv(ws);
        } else if (msg.type === 'join') {
          const r = rooms.get(String(msg.code ?? '').toUpperCase());
          if (!r) return fail(ws, 'no-room', 'No game with that code. Check the TV and try again.');
          const result = r.join(ws, msg.name, msg.token, msg.face);
          if (result.error) return fail(ws, result.code, result.error);
          room = r; role = result.player;
        }
        return;
      }
      await room.handle(role, msg);
    } catch (e) {
      console.error(e);
    }
  });

  ws.on('close', () => { room?.detach(ws, role); });
});

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false;
    ws.ping();
  }
  Room.sweep();
}, 15_000);

server.listen(PORT, () => console.log(`Couch Quiz is running on port ${PORT}${PUBLIC_URL ? `, join links use ${PUBLIC_URL}` : ''}`));

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    clearInterval(heartbeat);
    for (const ws of wss.clients) ws.terminate();
    server.close(() => process.exit(0));
  });
}
