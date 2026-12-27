// Quizzes are plain JSON files in DATA_DIR, so they are easy to back up or hand-edit.
import { mkdir, readdir, readFile, writeFile, rename, rm, copyFile } from 'node:fs/promises';
import { timingSafeEqual, createHash, randomBytes } from 'node:crypto';
import path from 'node:path';

const DIR = path.resolve(process.env.DATA_DIR ?? './data');
const PASSWORD = process.env.ADMIN_PASSWORD ?? '';
const ID = /^[a-z0-9-]{1,60}$/;

export async function init(starterDir) {
  try {
    await readdir(DIR + '/packs');
    return; // Already set up: never bring back starter quizzes someone deleted.
  } catch { /* first run */ }
  await mkdir(DIR + '/packs', { recursive: true });
  for (const f of await readdir(starterDir)) await copyFile(path.join(starterDir, f), path.join(DIR, 'packs', f));
}

const hash = (s) => createHash('sha256').update(String(s)).digest();
export const authorised = (given) => !PASSWORD || timingSafeEqual(hash(given ?? ''), hash(PASSWORD));

const file = (id) => path.join(DIR, 'packs', `${id}.json`);

export function validate(input) {
  const text = (v, max, what) => {
    const s = typeof v === 'string' ? v.trim() : '';
    if (!s) throw new Error(`${what} is empty`);
    if (s.length > max) throw new Error(`${what} is longer than ${max} characters`);
    return s;
  };
  const title = text(input?.title, 60, 'The title');
  if (!Array.isArray(input.questions) || !input.questions.length) throw new Error('Add at least one question');
  if (input.questions.length > 100) throw new Error('A quiz can have up to 100 questions');
  const questions = input.questions.map((q, i) => {
    const n = `Question ${i + 1}`;
    const answers = q?.answers;
    if (!Array.isArray(answers) || answers.length < 2 || answers.length > 4) throw new Error(`${n} needs 2 to 4 answers`);
    if (!Number.isInteger(q.correct) || q.correct < 0 || q.correct >= answers.length) throw new Error(`${n} has no correct answer marked`);
    const seconds = q.seconds ?? 20;
    if (!Number.isInteger(seconds) || seconds < 5 || seconds > 120) throw new Error(`${n} needs a time between 5 and 120 seconds`);
    return {
      text: text(q.text, 200, n),
      answers: answers.map((a, j) => text(a, 80, `${n}, answer ${'ABCD'[j]}`)),
      correct: q.correct,
      seconds,
    };
  });
  return { title, questions };
}

export async function get(id) {
  if (!ID.test(id ?? '')) return null;
  try { return { id, ...validate(JSON.parse(await readFile(file(id), 'utf8'))) }; } catch { return null; }
}

export async function list() {
  const out = [];
  for (const f of (await readdir(path.join(DIR, 'packs'))).sort()) {
    if (!f.endsWith('.json')) continue;
    const p = await get(f.slice(0, -5));
    if (p) out.push({ id: p.id, title: p.title, count: p.questions.length });
  }
  return out;
}

export async function save(id, input) {
  if (!ID.test(id)) throw new Error('Bad quiz id');
  const p = validate(input);
  const tmp = `${file(id)}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(tmp, JSON.stringify(p, null, 2));
  await rename(tmp, file(id));
  return { id, ...p };
}

export async function create(input) {
  const { title } = validate(input);
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'quiz';
  return save(`${slug}-${randomBytes(3).toString('hex')}`, input);
}

export const remove = (id) => rm(file(id), { force: true });
