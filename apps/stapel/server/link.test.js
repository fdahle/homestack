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
