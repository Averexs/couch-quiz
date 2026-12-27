import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const starters = path.join(import.meta.dirname, '..', 'packs');
const dir = await mkdtemp(path.join(os.tmpdir(), 'cq-'));
process.env.DATA_DIR = dir;
const packs = await import('../packs.js');

test('every starter quiz is valid', async () => {
  for (const f of await readdir(starters)) packs.validate(JSON.parse(await readFile(path.join(starters, f), 'utf8')));
});

test('updating an older install adds new quizzes but respects edits and deletions', async () => {
  // First-release install: "animals" deleted, "food-and-drink" edited, own quiz called "movies".
  const mine = JSON.stringify({ title: 'Mine', questions: [{ text: 'q', answers: ['a', 'b'], correct: 0 }] });
  await mkdir(path.join(dir, 'packs'));
  for (const f of ['food-and-drink', 'general-knowledge', 'movies']) await writeFile(path.join(dir, 'packs', `${f}.json`), mine);
  await packs.init(starters);
  let list = await packs.list();
  const total = (await readdir(starters)).length;
  assert.equal(list.length, total - 1);
  assert.ok(!list.some((p) => p.id === 'animals'));
  assert.equal(list.find((p) => p.id === 'food-and-drink').title, 'Mine');
  assert.equal(list.find((p) => p.id === 'movies').title, 'Mine');
  await packs.remove('music');
  await packs.init(starters);
  list = await packs.list();
  assert.ok(!list.some((p) => p.id === 'music'));
});

test('a new install gets everything', async () => {
  await rm(dir, { recursive: true });
  await packs.init(starters);
  assert.equal((await packs.list()).length, (await readdir(starters)).length);
});
