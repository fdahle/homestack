import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// A database of its own, set before db.js opens one
const dataDir = mkdtempSync(join(tmpdir(), 'stapel-link-'));
process.env.DATA_DIR = dataDir;
const store = await import('./db.js');
const { mountLinkApi } = await import('./link.js');
const { createApp, errorHandler } = await import('./kit/http.js');

const TOKEN = 'd'.repeat(64);
const app = createApp();
mountLinkApi(app, { store, token: TOKEN });
app.use(errorHandler());
const server = await new Promise((resolve) => {
  const s = app.listen(0, () => resolve(s));
});
const base = `http://127.0.0.1:${server.address().port}`;
const headers = { authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' };
const get = async () => (await fetch(`${base}/api/link/today`, { headers })).json();
const post = async (path, body) => {
  const res = await fetch(base + path, { method: 'POST', headers, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};

after(() => {
  server.close();
  store.db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const at = '2026-11-01T00:00:00.000Z';
const series = (name) => Number(store.db.prepare('INSERT INTO series (name, collected_at, created_at) VALUES (?, ?, ?)').run(name, at, at).lastInsertRowid);
const issue = (seriesId, position, { owned = at, read = null, cover = null } = {}) => Number(store.db.prepare(
  'INSERT INTO issues (series_id, position, number, title, owned_at, read_at, cover_file, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
).run(seriesId, position, String(position), `Band ${position}`, owned, read, cover, at).lastInsertRowid);

const asterix = series('Asterix');
issue(asterix, 1, { read: '2026-11-20T00:00:00.000Z' });
const second = issue(asterix, 2, { cover: 'a2.jpg' });
issue(asterix, 3);
const lucky = series('Lucky Luke');
issue(lucky, 1, { owned: null });
const luckyTwo = issue(lucky, 2);

test('per series the first issue owned and not read, the one read in last first', async () => {
  const card = await get();
  assert.deepEqual(card.next.map((i) => [i.series, i.number]), [['Asterix', '2'], ['Lucky Luke', '2']]);
  assert.deepEqual(card.next[0], { id: second, series: 'Asterix', number: '2', title: 'Band 2', cover: '/covers/a2.jpg', path: `/issue/${second}` });
  assert.equal(card.next[1].cover, null);
  assert.equal(card.unread_owned, 3);
});

test('marking one read moves on to the next; undo takes it back', async () => {
  const done = await post('/api/link/done', { id: second });
  assert.deepEqual(done.body.undo, { id: second });
  assert.equal(done.body.next[0].number, '3');
  assert.equal((await post('/api/link/done', { id: second })).body.error, 'bad_issue');
  const back = await post('/api/link/undo', { undo: done.body.undo });
  assert.equal(back.body.next[0].id, second);
  assert.equal((await post('/api/link/done', { id: 0 })).body.error, 'bad_issue');
  assert.ok((await get()).next.some((i) => i.id === luckyTwo));
});

// --- Start's search ---

const search = async (q, authorization = `Bearer ${TOKEN}`) => {
  const res = await fetch(`${base}/api/link/search${q === undefined ? '' : `?q=${encodeURIComponent(q)}`}`, { headers: { authorization } });
  return { status: res.status, body: await res.json() };
};
const addIssue = (seriesId, position, title, { number = String(position), owned = null, wanted = null, variant = 0, cover = null } = {}) => Number(store.db.prepare(
  'INSERT INTO issues (series_id, position, number, title, is_variant, owned_at, wanted_at, cover_file, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
).run(seriesId, position, number, title, variant, owned, wanted, cover, at).lastInsertRowid);

test('search: series by name and issues by title, the name starting with it first, then a word in it, then anywhere', async () => {
  const krieger = series('Sternenkrieger');
  store.db.prepare("UPDATE series SET publisher_name = 'Carlsen', year_began = 1980, year_ended = 1990 WHERE id = ?").run(krieger);
  const licht = addIssue(asterix, 7, 'Im Sternenlicht', { cover: 'a7.jpg' });
  const fall = addIssue(krieger, 1, 'Morgensternenfall');
  addIssue(krieger, 2, 'Sternenkrieger, Variante', { number: '1', variant: 1 });
  // Not in the collection: the series, and its issues unless owned or wanted
  const away = Number(store.db.prepare('INSERT INTO series (name, created_at) VALUES (?, ?)').run('Sternenstaub', at).lastInsertRowid);
  addIssue(away, 1, 'Sternenstaub 1');
  const wanted = addIssue(away, 2, 'Sternenstaub 2', { wanted: at });

  const { status, body } = await search('STERNEN');
  assert.equal(status, 200);
  assert.deepEqual(body.hits.map((h) => h.id), [`series-${krieger}`, `issue-${wanted}`, `issue-${licht}`, `issue-${fall}`]);
  assert.equal(body.more, 0);
  assert.deepEqual(body.hits[0], { id: `series-${krieger}`, title: 'Sternenkrieger', detail: 'Carlsen · 1980–1990', path: `/series/${krieger}` });
  assert.deepEqual(body.hits[2], { id: `issue-${licht}`, title: 'Im Sternenlicht', detail: 'Asterix #7', path: `/issue/${licht}`, image: '/covers/a7.jpg' });
  assert.deepEqual(body.hits[3], { id: `issue-${fall}`, title: 'Morgensternenfall', detail: 'Sternenkrieger #1', path: `/issue/${fall}` });
});

test('search: case, accents and umlauts don\'t matter, on either side; a number alone finds nothing', async () => {
  const issue = addIssue(lucky, 3, 'Die Rückkehr der Müllers ins Café Straße', { number: '4242' });
  for (const q of ['mullers', 'RÜCKKEHR', 'cafe', 'CAFÉ', 'strasse', 'Straße']) {
    assert.deepEqual((await search(q)).body.hits.map((h) => h.id), [`issue-${issue}`], q);
  }
  assert.deepEqual((await search('4242')).body, { hits: [], more: 0 });
});

test('search: at most 6, and how many more there are', async () => {
  const quoppel = series('Quoppel');
  for (let i = 1; i <= 9; i++) addIssue(quoppel, i, `Quoppel Teil ${i}`);
  const { body } = await search('quoppel');
  assert.deepEqual(body.hits.map((h) => h.title), ['Quoppel', ...[1, 2, 3, 4, 5].map((i) => `Quoppel Teil ${i}`)]);
  assert.equal(body.more, 4);
});

test('search: no, too short or too long a query is a 400; the token is still the key', async () => {
  for (const q of [undefined, '', 'a', '  b  ', 'x'.repeat(101)]) {
    assert.deepEqual(await search(q), { status: 400, body: { error: 'bad_query' } }, `q: ${q}`);
  }
  assert.equal((await search('x'.repeat(100))).status, 200);
  assert.equal((await search('sternen', `Bearer ${'b'.repeat(64)}`)).status, 401);
});
