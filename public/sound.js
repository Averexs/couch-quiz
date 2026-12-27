// All sounds are synthesised here, so there are no audio files to load or license.
// Only the TV makes noise: a room full of phones chiming at once is chaos.

const Ctx = window.AudioContext || window.webkitAudioContext;
let ctx = null;
let master = null;
let bus = null; // Everything belonging to the current screen, so it can be cut off cleanly.
let loop = null;
let noise = null;
let enabled = true;
let current = null; // { state, deadline } of the screen being shown
let onchange = () => {};

const VOLUME = 1.7;
let lastTry = 0;
let greeted = false;

function build() {
  const old = ctx;
  try { ctx = new Ctx(); } catch { return; }
  old?.close().catch(() => {});
  bus = null;
  noise = null;
  const limit = ctx.createDynamicsCompressor(); // Stops overlapping sounds from distorting
  limit.threshold.value = -14;
  master = ctx.createGain();
  master.gain.value = enabled ? VOLUME : 0;
  master.connect(limit);
  const trim = ctx.createGain(); // Keeps the loudest moment, the fanfare, below clipping
  trim.gain.value = 0.8;
  limit.connect(trim);
  trim.connect(ctx.destination);
  const mine = ctx;
  ctx.onstatechange = () => {
    if (mine !== ctx) return;
    onchange();
    if (!running()) return;
    begin();
    if (!greeted) { greeted = true; if (!current || current.state.phase === 'lobby') chime(); }
  };
}

export function init(changed) {
  onchange = changed;
  if (Ctx) build();
}

const running = () => ctx?.state === 'running';

// Browsers keep a page silent until someone clicks or presses a key on it.
export const blocked = () => !!ctx && enabled && !running();
export const status = () => (!Ctx ? 'not supported' : ctx ? ctx.state : 'failed to start');

// Call from inside a click or key press. If resuming didn't work last time, start afresh.
export function unlock() {
  if (!Ctx || running()) return;
  const now = performance.now();
  if (lastTry && now - lastTry > 600) build();
  lastTry = now;
  ctx?.resume().catch(() => {});
}

export function chime() {
  if (!running()) return;
  const now = ctx.currentTime + 0.03;
  [67, 72, 76, 84].forEach((m, i) => note(m, now + i * 0.12, { len: i === 3 ? 0.9 : 0.3, vol: 0.4, out: master }));
}

const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);

function note(midi, at, { len = 0.2, vol = 0.3, type = 'triangle', out = bus, slide = 0 } = {}) {
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(hz(midi), at);
  if (slide) osc.frequency.exponentialRampToValueAtTime(hz(midi + slide), at + len);
  env.gain.setValueAtTime(0.0001, at);
  env.gain.exponentialRampToValueAtTime(vol, at + 0.012);
  env.gain.exponentialRampToValueAtTime(0.0001, at + len);
  osc.connect(env);
  env.connect(out);
  osc.start(at);
  osc.stop(at + len + 0.03);
}

function hit(at, { len = 0.05, vol = 0.2, freq = 6000, out = bus } = {}) {
  if (!noise) {
    noise = ctx.createBuffer(1, ctx.sampleRate / 2, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const src = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  const env = ctx.createGain();
  src.buffer = noise;
  filter.type = 'bandpass';
  filter.frequency.value = freq;
  env.gain.setValueAtTime(vol, at);
  env.gain.exponentialRampToValueAtTime(0.0001, at + len);
  src.connect(filter); filter.connect(env); env.connect(out);
  src.start(at);
  src.stop(at + len + 0.02);
}

function clearScreen() {
  clearInterval(loop);
  loop = null;
  if (bus) {
    const old = bus;
    old.gain.setTargetAtTime(0, ctx.currentTime, 0.03);
    setTimeout(() => old.disconnect(), 300);
  }
  bus = ctx.createGain();
  bus.connect(master);
}

// A quiet plucked groove while people think. Four bars, one chord each.
const BARS = [[45, 60, 64, 67], [41, 60, 65, 69], [48, 60, 64, 67], [43, 59, 62, 67]];
const PLUCK = [1, 0, 2, 3, 0, 2, 1, 3]; // 0 is a rest

function think(deadline) {
  const STEP = 0.25;
  const start = ctx.currentTime + 0.05;
  let i = 0;
  let nextTick = Math.min(5, Math.floor(deadline - ctx.currentTime));
  const fill = () => {
    const horizon = ctx.currentTime + 0.5;
    for (let at = start; (at = start + i * STEP) < horizon && at < deadline; i++) {
      if (at < ctx.currentTime) continue; // The tab was asleep; don't play the backlog.
      const bar = BARS[Math.floor(i / 8) % 4];
      const s = i % 8;
      if (s === 0 || s === 3) note(bar[0], at, { len: 0.4, vol: 0.3 });
      if (PLUCK[s]) note(bar[PLUCK[s]] + 12, at, { len: 0.22, vol: 0.16 });
      if (s % 2) hit(at, { len: 0.04, vol: 0.06 });
    }
    // One tick a second for the last five, rising as time runs out.
    while (nextTick > 0 && deadline - nextTick < horizon) {
      const at = deadline - nextTick;
      if (at >= ctx.currentTime) note(89 - nextTick, at, { len: 0.12, vol: 0.28, type: 'square' });
      nextTick--;
    }
  };
  fill();
  loop = setInterval(fill, 120);
}

const screens = {
  lobby() {},
  ready(now, left) {
    for (let s = 3; s > 0; s--) if (left >= s) note(67, now + left - s, { len: 0.15, vol: 0.3 });
  },
  answer(now, left) {
    [72, 76, 79].forEach((m) => note(m, now, { len: 0.45, vol: 0.18 }));
    think(ctx.currentTime + left);
  },
  reveal(now) {
    [67, 72, 76, 84].forEach((m, i) => note(m, now + i * 0.09, { len: i === 3 ? 0.8 : 0.25, vol: 0.28 }));
  },
  final(now) {
    // Lands with the podium: third place rises first, the winner last.
    [[0.1, 60], [0.5, 64], [0.9, 67]].forEach(([t, m]) => { note(m - 12, now + t, { len: 0.35, vol: 0.4 }); note(m, now + t, { len: 0.35, vol: 0.25 }); });
    [[1.5, 72], [1.65, 72], [1.8, 72], [1.95, 76], [2.25, 74], [2.4, 76], [2.55, 79]].forEach(([t, m]) => {
      const last = m === 79;
      note(m, now + t, { len: last ? 1.4 : 0.2, vol: 0.3 });
      note(m - 12, now + t, { len: last ? 1.4 : 0.2, vol: 0.2 });
    });
    [60, 64, 67].forEach((m) => note(m, now + 2.55, { len: 1.6, vol: 0.18 }));
    for (let i = 0; i < 10; i++) hit(now + 2.55 + i * 0.07, { len: 0.12, vol: 0.12, freq: 3000 + i * 500 });
  },
};

function begin() {
  if (!running() || !current) return;
  clearScreen();
  screens[current.state.phase](ctx.currentTime + 0.02, Math.max(0, (current.deadline - performance.now()) / 1000));
}

// Compare each update with the one before it to work out what just happened.
export function update(state) {
  if (!ctx) return;
  const before = current?.state;
  if (enabled !== state.sound) {
    enabled = state.sound;
    master.gain.setTargetAtTime(enabled ? VOLUME : 0, ctx.currentTime, 0.03);
    onchange();
  }
  const newScreen = !before || before.phase !== state.phase || before.q !== state.q || before.code !== state.code;
  current = newScreen ? { state, deadline: performance.now() + (state.left ?? 0) } : { ...current, state };
  if (newScreen) {
    // A page opened mid-game shouldn't replay the fanfare, but should pick up the music.
    if (before || state.phase === 'answer') begin();
    return;
  }
  if (!running()) return;
  const now = ctx.currentTime + 0.01;
  if (state.phase === 'lobby') {
    const known = new Set(before.players.map((p) => p.id));
    if (state.players.some((p) => !known.has(p.id))) {
      const m = 64 + [0, 3, 5, 7, 10, 12][(state.players.length - 1) % 6];
      note(m, now, { len: 0.14, vol: 0.35, slide: 5, out: master });
      note(m + 12, now + 0.09, { len: 0.2, vol: 0.18, out: master });
    }
  } else if (state.phase === 'answer') {
    const count = (s) => s.players.filter((p) => p.answered).length;
    if (count(state) > count(before)) note(76 + Math.min(count(state), 12), now, { len: 0.1, vol: 0.28, type: 'sine', slide: 3, out: master });
  }
}
