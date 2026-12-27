// One Room per TV. The server owns all timing and scoring; screens only draw the state they are sent.
import { randomBytes, randomInt } from 'node:crypto';
import QRCode from 'qrcode';
import * as packs from './packs.js';

const MAX_ROOMS = Number(process.env.MAX_ROOMS ?? 50);
const MAX_PLAYERS = Number(process.env.MAX_PLAYERS ?? 40);
const READY_MS = Number(process.env.READY_MS ?? 3500);
const IDLE_MS = 10 * 60_000;
const LETTERS = 'BCDFGHJKLMNPQRSTVWXZ'; // No vowels, so codes never spell anything.
const FACES = ['🦊', '🐸', '🐙', '🦉', '🐝', '🦄', '🐢', '🦁', '🐧', '🐼', '🦖', '🐳', '🐯', '🐨', '🦩', '🐷', '🦔', '🐵', '🦜', '🐹',
  '🐲', '🦈', '🦋', '🐌', '🦀', '🤖', '👽', '👻', '🤠', '🧙', '🧛', '🍕', '🌮', '🍩', '🥑', '🍉', '🌵', '🚀', '⚡', '🎸'];

export const rooms = new Map();
const token = () => randomBytes(16).toString('hex');

export async function createRoom(base) {
  if (rooms.size >= MAX_ROOMS) return null;
  let code;
  do code = Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
  while (rooms.has(code));
  const room = new Room(code, base);
  rooms.set(code, room);
  room.qr = await QRCode.toString(room.joinUrl, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' });
  const all = await packs.list();
  room.packId = all[0]?.id ?? null;
  room.packList = all;
  return room;
}

export class Room {
  constructor(code, base) {
    this.code = code;
    this.joinUrl = `${base}/join/${code}`;
    this.tvToken = token();
    this.tvs = new Set();
    this.players = [];
    this.phase = 'lobby';
    this.q = -1;
    this.quiz = null;
    this.packList = [];
    this.sound = true;
    this.timer = null;
    this.endsAt = 0;
    this.lastActive = Date.now();
  }

  static sweep() {
    for (const r of rooms.values()) {
      if (r.tvs.size || r.players.some((p) => p.ws)) r.lastActive = Date.now();
      else if (Date.now() - r.lastActive > IDLE_MS) { clearTimeout(r.timer); rooms.delete(r.code); }
    }
  }

  // --- people coming and going ---

  attachTv(ws) { this.tvs.add(ws); this.push(); }

  join(ws, rawName, tok, face) {
    let p = tok && this.players.find((x) => x.token === tok);
    if (p) {
      const old = p.ws;
      p.ws = ws;
      old?.close(4001, 'replaced');
    } else {
      const name = String(rawName ?? '').replace(/[\p{C}]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 14);
      if (!name) return { code: 'need-name', error: 'Enter a name to join.' };
      if (this.players.length >= MAX_PLAYERS) return { code: 'full', error: 'This game is full.' };
      if (this.players.some((x) => x.name.toLowerCase() === name.toLowerCase())) {
        return { code: 'name-taken', error: 'Someone already has that name. Pick another.' };
      }
      const used = new Set(this.players.map((x) => x.face));
      const free = FACES.filter((f) => !used.has(f));
      const pool = free.length ? free : FACES;
      p = { id: randomBytes(4).toString('hex'), token: token(), ws, name, face: free.includes(face) ? face : pool[randomInt(pool.length)], score: 0, streak: 0, answer: null, gained: 0 };
      this.players.push(p);
    }
    this.push();
    return { player: p };
  }

  detach(ws, role) {
    this.tvs.delete(ws);
    if (role && role !== 'tv' && role.ws === ws) {
      role.ws = null;
      if (this.phase === 'answer') this.checkAllIn();
    }
    this.lastActive = Date.now();
    this.push();
  }

  // The first connected player runs the game from their phone, so the TV needs no keyboard.
  get leader() { return this.players.find((p) => p.ws) ?? null; }

  // --- actions ---

  async handle(role, msg) {
    this.lastActive = Date.now();
    if (msg.type === 'answer') {
      if (role === 'tv' || this.phase !== 'answer' || role.answer || msg.q !== this.q) return;
      const n = this.quiz.questions[this.q].answers.length;
      if (!Number.isInteger(msg.choice) || msg.choice < 0 || msg.choice >= n) return;
      role.answer = { choice: msg.choice, left: Math.max(0, this.endsAt - Date.now()) };
      if (!this.checkAllIn()) this.push();
      return;
    }
    if (msg.type === 'leave' && role !== 'tv') return this.kick(role);

    if (msg.type === 'face' && role !== 'tv') {
      if (this.phase !== 'lobby' || !FACES.includes(msg.face) || this.players.some((x) => x.face === msg.face)) return;
      role.face = msg.face;
      return this.push();
    }

    if (role !== 'tv' && role !== this.leader) return;
    if (msg.type === 'refresh' && this.phase === 'lobby') {
      this.packList = await packs.list();
      if (!this.packList.some((p) => p.id === this.packId)) this.packId = this.packList[0]?.id ?? null;
      this.push();
    } else if (msg.type === 'pick' && this.phase === 'lobby') {
      if (this.packList.some((p) => p.id === msg.id)) { this.packId = msg.id; this.push(); }
    } else if (msg.type === 'sound') {
      this.sound = !!msg.on;
      this.push();
    } else if (msg.type === 'kick') {
      const p = this.players.find((x) => x.id === msg.id);
      if (p && p !== role) this.kick(p);
    } else if (msg.type === 'next') {
      // The phase guards against a double tap skipping a screen.
      if (msg.phase !== this.phase || (msg.q ?? this.q) !== this.q) return;
      if (this.phase === 'lobby') await this.start();
      else if (this.phase === 'reveal') this.nextQuestion();
      else if (this.phase === 'final') this.toLobby();
    } else if (msg.type === 'end' && ['ready', 'answer', 'reveal'].includes(this.phase)) {
      this.finish();
    }
  }

  kick(p) {
    this.players = this.players.filter((x) => x !== p);
    p.ws?.close(4000, 'removed');
    p.ws = null;
    if (this.phase === 'answer' && this.checkAllIn()) return;
    this.push();
  }

  async start() {
    if (!this.leader) return;
    const quiz = await packs.get(this.packId);
    if (!quiz || this.phase !== 'lobby') return;
    this.quiz = quiz;
    this.q = -1;
    for (const p of this.players) Object.assign(p, { score: 0, streak: 0, gained: 0, answer: null });
    this.nextQuestion();
  }

  after(ms, fn) {
    clearTimeout(this.timer);
    this.endsAt = Date.now() + ms;
    this.timer = setTimeout(fn, ms);
  }

  nextQuestion() {
    if (this.q + 1 >= this.quiz.questions.length) return this.finish();
    this.q += 1;
    for (const p of this.players) { p.answer = null; p.gained = 0; }
    this.phase = 'ready';
    this.after(READY_MS, () => {
      this.phase = 'answer';
      this.after(this.quiz.questions[this.q].seconds * 1000, () => this.reveal());
      this.push();
    });
    this.push();
  }

  checkAllIn() {
    const here = this.players.filter((p) => p.ws);
    if (!here.length || !here.every((p) => p.answer)) return false;
    this.reveal();
    return true;
  }

  reveal() {
    clearTimeout(this.timer);
    const q = this.quiz.questions[this.q];
    for (const p of this.players) {
      if (p.answer?.choice === q.correct) {
        const bonus = Math.min(p.streak, 5) * 50; // Rewards runs without burying everyone else.
        p.gained = 500 + Math.round(500 * (p.answer.left / (q.seconds * 1000))) + bonus;
        p.streak += 1;
        p.score += p.gained;
      } else {
        p.gained = 0;
        p.streak = 0;
      }
    }
    this.phase = 'reveal';
    this.push();
  }

  finish() { clearTimeout(this.timer); this.phase = 'final'; this.push(); }

  async toLobby() {
    this.phase = 'lobby';
    this.players = this.players.filter((p) => p.ws);
    this.packList = await packs.list();
    if (!this.packList.some((p) => p.id === this.packId)) this.packId = this.packList[0]?.id ?? null;
    this.push();
  }

  // --- what each screen sees ---

  ranking() {
    const sorted = [...this.players].sort((a, b) => b.score - a.score);
    return sorted.map((p) => ({
      id: p.id, name: p.name, face: p.face, score: p.score, gained: p.gained, online: !!p.ws,
      answered: !!p.answer, rank: 1 + sorted.filter((x) => x.score > p.score).length,
    }));
  }

  shared() {
    const s = { type: 'state', phase: this.phase, code: this.code, q: this.q, sound: this.sound };
    if (this.phase === 'lobby') {
      s.pack = this.packList.find((p) => p.id === this.packId) ?? null;
      return s;
    }
    s.title = this.quiz.title;
    s.total = this.quiz.questions.length;
    if (this.phase === 'final') return s;
    const q = this.quiz.questions[this.q];
    s.text = q.text;
    if (this.phase !== 'ready') s.answers = q.answers;
    if (this.phase === 'reveal') s.correct = q.correct; // Never sent earlier, so phones can't peek.
    else { s.left = Math.max(0, this.endsAt - Date.now()); s.duration = this.phase === 'ready' ? READY_MS : q.seconds * 1000; }
    return s;
  }

  push() {
    const shared = this.shared();
    const ranking = this.ranking();
    const leader = this.leader;
    const send = (ws, extra) => { if (ws.readyState === 1) ws.send(JSON.stringify({ ...shared, ...extra })); };

    const tv = { role: 'tv', token: this.tvToken, joinUrl: this.joinUrl, leader: leader?.name ?? null, players: this.phase === 'lobby' ? this.players.map((p) => ({ id: p.id, name: p.name, face: p.face, online: !!p.ws })) : ranking };
    if (this.phase === 'lobby') tv.qr = this.qr;
    if (this.phase === 'reveal') tv.tally = shared.answers.map((_, i) => this.players.filter((p) => p.answer?.choice === i).length);
    for (const ws of this.tvs) send(ws, tv);

    for (const p of this.players) {
      if (!p.ws) continue;
      const me = ranking.find((r) => r.id === p.id);
      const extra = { role: 'player', token: p.token, me: { ...me, streak: p.streak, choice: p.answer?.choice ?? null }, count: this.players.length, isLeader: p === leader, leader: leader?.name };
      if (this.phase === 'lobby') {
        extra.faces = FACES;
        extra.taken = this.players.filter((x) => x !== p).map((x) => x.face);
      }
      if (p === leader && this.phase === 'lobby') {
        extra.packs = this.packList;
        extra.others = this.players.filter((x) => x !== p).map((x) => ({ id: x.id, name: x.name, face: x.face }));
      }
      send(p.ws, extra);
    }
  }
}
