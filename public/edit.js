import { el, show, LETTERS } from './common.js';

const app = document.getElementById('app');
let password = '';
let dirty = false;
window.addEventListener('beforeunload', (e) => { if (dirty) e.preventDefault(); });

async function api(method, url, body) {
  const headers = { 'x-admin-password': encodeURIComponent(password) === password ? password : '' };
  if (body) headers['content-type'] = 'application/json';
  const res = await fetch(url, { method, headers, body: body && JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error), { status: res.status });
  return data;
}

async function home(message) {
  dirty = false;
  let list;
  try { list = await api('GET', '/api/packs'); } catch (e) {
    if (e.status === 401) return login();
    return show(app, el('h1', {}, 'Couldn’t load your quizzes'), el('p', {}, e.message));
  }
  show(app, el('h1', {}, 'Your quizzes'),
    message && el('p', { role: 'status' }, message),
    list.map((p) => el('button', { class: 'quiz', onclick: async () => editor(await api('GET', `/api/packs/${p.id}`)) }, p.title, el('span', {}, `${p.count} question${p.count === 1 ? '' : 's'}`))),
    el('button', { class: 'btn', style: 'margin-top:1.5rem', onclick: () => editor({ title: '', questions: [blank()] }) }, 'New quiz'));
}

function login() {
  const box = el('input', { class: 'field', type: 'password', autocomplete: 'current-password' });
  const wrong = password !== '';
  show(app, el('form', { class: 'stack', onsubmit: (e) => { e.preventDefault(); password = box.value; home(); } },
    el('h1', {}, 'Quiz editor'), el('label', {}, 'Editor password', box),
    wrong && el('p', { class: 'err', role: 'alert' }, 'That password didn’t work.'),
    el('button', { class: 'btn' }, 'Open')));
  box.focus();
}

const blank = () => ({ text: '', answers: ['', '', '', ''], correct: 0, seconds: 20 });

function editor(quiz) {
  const edit = (fn) => (e) => { dirty = true; fn(e.target.value); };
  const err = el('p', { class: 'err', role: 'alert' });
  const list = el('div');

  const drawList = () => show(list, quiz.questions.map((q, i) => {
    while (q.answers.length < 4) q.answers.push('');
    return el('fieldset', {}, el('legend', {}, `Question ${i + 1}`),
      el('label', {}, 'Question', el('input', { class: 'field', maxlength: '200', value: q.text, oninput: edit((v) => { q.text = v; }) })),
      el('p', { class: 'hint' }, 'Mark the correct answer. Leave C and D empty if you only need two.'),
      q.answers.map((a, j) => el('div', { class: 'ans' },
        el('input', { type: 'radio', name: `q${i}`, checked: q.correct === j, 'aria-label': `${LETTERS[j]} is correct`, onchange: () => { dirty = true; q.correct = j; } }),
        el('b', { class: `k${j}` }, LETTERS[j]),
        el('input', { class: 'field', maxlength: '80', 'aria-label': `Answer ${LETTERS[j]}`, value: a, oninput: edit((v) => { q.answers[j] = v; }) }))),
      el('div', { class: 'line' },
        el('label', {}, 'Seconds', el('input', { class: 'field', type: 'number', min: '5', max: '120', value: String(q.seconds), oninput: edit((v) => { q.seconds = Number(v); }) })),
        quiz.questions.length > 1 && el('button', { class: 'btn quiet', onclick: () => { dirty = true; quiz.questions.splice(i, 1); drawList(); } }, 'Remove question')));
  }));

  async function save() {
    err.textContent = '';
    try {
      const questions = quiz.questions.map((q, i) => {
        // Drop empty answers, keeping "correct" pointed at the same one.
        const kept = q.answers.map((a, j) => ({ a: a.trim(), j })).filter((x) => x.a);
        const correct = kept.findIndex((x) => x.j === q.correct);
        if (kept.length >= 2 && correct < 0) throw new Error(`Question ${i + 1}: the answer marked correct is empty`);
        return { text: q.text, answers: kept.map((x) => x.a), correct, seconds: q.seconds };
      });
      const body = { title: quiz.title, questions };
      if (quiz.id) await api('PUT', `/api/packs/${quiz.id}`, body); else await api('POST', '/api/packs', body);
      home(`Saved “${quiz.title.trim()}”.`);
      window.scrollTo(0, 0);
    } catch (e) { err.textContent = e.message; }
  }

  drawList();
  show(app, el('h1', {}, quiz.id ? 'Edit quiz' : 'New quiz'),
    el('label', {}, 'Title', el('input', { class: 'field', maxlength: '60', value: quiz.title, oninput: edit((v) => { quiz.title = v; }) })),
    list,
    el('button', { class: 'btn quiet', onclick: () => { dirty = true; quiz.questions.push(blank()); drawList(); list.lastChild.querySelector('input').focus(); } }, 'Add a question'),
    el('div', { class: 'bar' }, err,
      el('button', { class: 'btn', onclick: save }, 'Save'),
      el('button', { class: 'btn quiet', onclick: () => { if (!dirty || confirm('Leave without saving your changes?')) home(); } }, 'Back'),
      quiz.id && el('button', { class: 'btn quiet', onclick: async () => {
        if (!confirm(`Delete “${quiz.title}”? This can’t be undone.`)) return;
        try { await api('DELETE', `/api/packs/${quiz.id}`); home('Quiz deleted.'); } catch (e) { err.textContent = e.message; }
      } }, 'Delete')));
  window.scrollTo(0, 0);
}

home();
