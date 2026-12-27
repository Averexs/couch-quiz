// Quizzes are plain JSON files in DATA_DIR, so they are easy to back up or hand-edit.
import { mkdir, readdir, readFile, writeFile, rename, rm, copyFile, chown, access, constants } from 'node:fs/promises';
import { timingSafeEqual, createHash, randomBytes } from 'node:crypto';
import path from 'node:path';

const DIR = path.resolve(process.env.DATA_DIR ?? './data');
const PASSWORD = process.env.ADMIN_PASSWORD ?? '';
const ID = /^[a-z0-9-]{1,60}$/;

// Adds each starter quiz once. SEEN remembers which ones were already offered, so an update can
// bring new quizzes without overwriting edits or bringing back quizzes someone deleted.
const SEEN = path.join(DIR, 'starters.json');
const FIRST_RELEASE = ['animals.json', 'food-and-drink.json', 'general-knowledge.json'];

export async function init(starterDir) {
  const packsDir = path.join(DIR, 'packs');
  const isNew = !(await readdir(packsDir).catch(() => null));
  await mkdir(packsDir, { recursive: true });
  let seen;
  try { seen = JSON.parse(await readFile(SEEN, 'utf8')); } catch { /* new, or from before this file existed */ }
  if (!Array.isArray(seen)) seen = isNew ? [] : FIRST_RELEASE;
  const fresh = (await readdir(starterDir)).filter((f) => f.endsWith('.json') && !seen.includes(f));
  if (!fresh.length) return;
  for (const f of fresh) {
    await copyFile(path.join(starterDir, f), path.join(packsDir, f), constants.COPYFILE_EXCL)
      .catch((e) => { if (e.code !== 'EEXIST') throw e; });
  }
  await writeFile(SEEN, JSON.stringify([...seen, ...fresh], null, 2));
}

// The container starts as root only so it can take over a /data folder that Docker or the host
// created as root. After that it switches to an ordinary user for good.
export async function prepare(starterDir) {
  const uid = Number(process.env.PUID);
  const gid = Number(process.env.PGID ?? process.env.PUID);
  const packsDir = path.join(DIR, 'packs');
  if (process.getuid?.() === 0 && uid > 0 && gid > 0) {
    try {
      await init(starterDir);
      for (const f of await readdir(packsDir)) await chown(path.join(packsDir, f), uid, gid);
      await chown(packsDir, uid, gid);
      await chown(SEEN, uid, gid).catch(() => {});
      await chown(DIR, uid, gid);
    } catch { /* Some network shares refuse root. The checks below decide whether it matters. */ }
    process.setgroups([gid]);
    process.setgid(gid);
    process.setuid(uid);
  }
  try {
    await init(starterDir);
    await access(packsDir, constants.R_OK | constants.W_OK | constants.X_OK);
  } catch (e) {
    const who = `${process.getuid?.()}:${process.getgid?.()}`;
    console.error(`Can't write to ${DIR} as user ${who} (${e.code ?? e.message}).\nOn the server, run: sudo chown -R ${who} <the folder mounted at ${DIR}>`);
    process.exit(1);
  }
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
