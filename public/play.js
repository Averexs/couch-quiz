import { el, show, store, connect, timerBar, LETTERS } from './common.js';

const app = document.getElementById('app');
const offline = document.getElementById('offline');
const urlCode = (location.pathname.split('/')[2] || '').toUpperCase();
let net = null;
let state = null;
let drawn = '';
let picking = false; // Whether the leader has the icon list open

const saved = store.get('player');
if (saved && (!urlCode || saved.code === urlCode)) join(saved.code, saved.name, saved.token);
else form(urlCode);

function form(code, error, name) {
  net = null; state = null; drawn = '';
  offline.hidden = true;
  const codeBox = el('input', { class: 'field code', maxlength: '4', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', value: code || '' });
  const nameBox = el('input', { class: 'field', maxlength: '14', autocomplete: 'nickname', value: name || store.get('name') || '' });
  show(app, el('form', {
    class: 'stack',
    onsubmit(e) {
      e.preventDefault();
      const c = codeBox.value.trim().toUpperCase();
      const n = nameBox.value.trim();
      if (c.length !== 4) return form(c, 'Enter the 4-letter code on the TV.', n);
      if (!n) return form(c, 'Enter a name to join.');
      store.set('name', n);
      join(c, n);
    },
  }, el('h1', {}, 'Join the game'),
  el('label', {}, 'Code on the TV', codeBox),
  el('label', {}, 'Your name', nameBox),
  el('p', { class: 'err', role: 'alert' }, error || ''),
  el('button', { class: 'btn', type: 'submit' }, 'Join')));
  (code ? nameBox : codeBox).focus();
}

function join(code, name, token) {
  let tok = token;
  const mine = connect({
    hello: () => ({ type: 'join', code, name, token: tok, face: store.get('face') }),
    onstatus: (ok) => { offline.hidden = ok; },
    onmessage(m) {
      if (m.type === 'error') {
        mine.stop();
        store.del('player');
        return form(m.code === 'no-room' ? (code === urlCode ? '' : code) : code, m.message, name);
      }
      state = m;
      tok = m.token;
      store.set('player', { code, name: m.me.name, token: tok });
      draw();
    },
    onclose(e) {
      if (e.code === 4000) { store.del('player'); form(code, 'You left the game.', name); return true; }
      if (e.code === 4001) { show(app, el('div', { class: 'mid' }, el('h1', {}, 'Playing in another tab'), el('p', { class: 'muted' }, 'This game moved to a newer tab on this phone.'))); return true; }
      return false;
    },
  });
  net = mine;
}

const send = (m) => net.send(m);
const next = (label, disabled) => el('button', { class: 'btn', disabled, onclick: () => send({ type: 'next', phase: state.phase, q: state.q }) }, label);
const meta = () => el('div', { class: 'meta' }, el('span', {}, `${state.me.face} ${state.me.name}`), el('span', {}, state.me.score.toLocaleString()));
const faces = () => el('div', { class: 'faces', role: 'group', 'aria-label': 'Choose your icon' }, state.faces.map((f) => el('button', {
  class: f === state.me.face ? 'mine' : '',
  disabled: state.taken.includes(f),
  'aria-pressed': String(f === state.me.face),
  onclick: () => { store.set('face', f); picking = false; if (f === state.me.face) draw(); else send({ type: 'face', face: f }); },
}, f)));
const endGame = () => state.isLeader && el('button', { class: 'btn quiet', onclick: () => { if (confirm('End the game now and show the final scores?')) send({ type: 'end' }); } }, 'End game');
const soundToggle = () => state.isLeader && el('button', { class: 'btn quiet', onclick: () => send({ type: 'sound', on: !state.sound }) }, state.sound ? 'Turn TV sound off' : 'Turn TV sound on');
const ordinal = (n) => { const t = n % 100; return n + (t > 10 && t < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'); };

function draw() {
  // Redraw an open question only when it changed for this player, so taps never land on a moving button.
  const key = `${state.phase}/${state.q}/${state.me.choice}/${state.isLeader}`;
  if (state.phase === 'answer' && drawn === key) return;
  // Redrawing would close the quiz list while the leader is choosing from it.
  if (state.phase === 'lobby' && drawn === key && document.activeElement?.tagName === 'SELECT') return;
  drawn = key;
  show(app, screens[state.phase]());
}

const screens = {
  lobby() {
    const leave = el('button', { class: 'btn quiet', onclick: () => send({ type: 'leave' }) }, 'Leave game');
    if (!state.isLeader) {
      return [el('div', { class: 'mid' }, el('div', { class: 'big' }, state.me.face), el('h1', {}, `You’re in, ${state.me.name}`),
        el('p', { class: 'muted' }, `Waiting for ${state.leader} to start.`)),
        el('p', { class: 'pick' }, 'Choose your icon'), faces(), leave];
    }
    const pick = el('select', { class: 'field', onchange: (e) => { const { value } = e.target; e.target.blur(); send({ type: 'pick', id: value }); }, onblur: () => setTimeout(() => { if (state?.phase === 'lobby') draw(); }, 300) },
      state.packs.map((p) => el('option', { value: p.id, selected: p.id === state.pack?.id }, `${p.title} (${p.count})`)));
    return [el('div', { class: 'stack' },
      el('h1', {}, `${state.me.face} You’re running the game`),
      el('button', { class: 'btn quiet', 'aria-expanded': String(picking), onclick: () => { picking = !picking; draw(); } }, picking ? 'Close icons' : 'Change your icon'),
      picking && faces(),
      state.packs.length ? el('label', {}, 'Quiz', pick) : el('p', {}, 'There are no quizzes yet. Make one below.'),
      next('Start', !state.packs.length),
      el('p', { class: 'muted' }, state.others.length ? `${state.others.length + 1} players so far` : 'Others can still join. Start when everyone is in.'),
      el('ul', { class: 'people' }, state.others.map((p) => el('li', {}, `${p.face} ${p.name}`,
        el('button', { 'aria-label': `Remove ${p.name}`, onclick: () => send({ type: 'kick', id: p.id }) }, 'Remove'))))),
    el('a', { class: 'btn quiet', href: '/edit', target: '_blank', style: 'text-align:center' }, 'Make or edit quizzes'),
    el('button', { class: 'btn quiet', onclick: () => send({ type: 'refresh' }) }, 'Refresh quiz list'), soundToggle(), leave];
  },

  ready: () => [meta(), el('div', { class: 'mid' }, el('p', { class: 'muted' }, `Question ${state.q + 1} of ${state.total}`), el('h1', {}, 'Get ready'))],

  answer() {
    const picked = state.me.choice;
    return [meta(), timerBar(state.left, state.duration), el('p', { class: 'qtext' }, state.text),
      el('div', { class: 'pads' }, state.answers.map((a, i) => el('button', {
        class: `pad k${i} ${picked === null ? '' : picked === i ? 'picked' : 'dim'}`,
        disabled: picked !== null,
        onclick: () => { navigator.vibrate?.(30); send({ type: 'answer', q: state.q, choice: i }); },
      }, el('b', {}, LETTERS[i]), el('span', {}, a)))),
      el('p', { class: 'muted', role: 'status', style: 'text-align:center;margin-top:.9rem;min-height:1.4em' }, picked === null ? '' : 'Locked in. Waiting for the others.'),
      endGame()];
  },

  reveal() {
    const right = state.me.choice === state.correct;
    const missed = state.me.choice === null;
    return [meta(), el('div', { class: 'mid' },
      el('h1', {}, right ? `Correct, +${state.me.gained}` : missed ? 'Out of time' : 'Not this time'),
      right ? state.me.streak > 1 && el('p', {}, `${state.me.streak} in a row`)
        : el('p', {}, `It was ${LETTERS[state.correct]}: ${state.answers[state.correct]}`),
      el('p', { class: 'muted' }, `You’re ${ordinal(state.me.rank)} of ${state.count}`)),
    state.isLeader && next(state.q + 1 === state.total ? 'Final scores' : 'Next question'), soundToggle(), endGame()];
  },

  final: () => [el('div', { class: 'mid' }, el('div', { class: 'big' }, state.me.face),
    el('h1', {}, state.me.rank === 1 ? 'You won!' : `You came ${ordinal(state.me.rank)}`),
    el('p', {}, `${state.me.score.toLocaleString()} points`)),
  state.isLeader ? next('Play again') : el('p', { class: 'muted', style: 'text-align:center' }, `Waiting for ${state.leader}.`)],
};
