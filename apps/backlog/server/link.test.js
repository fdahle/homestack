import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// A database of its own, set before db.js opens one
const dataDir = mkdtempSync(join(tmpdir(), 'backlog-link-'));
process.env.DATA_DIR = dataDir;
const store = await import('./db.js');
const { mountLinkApi } = await import('./link.js');
const { createApp, errorHandler } = await import('./kit/http.js');

const TOKEN = 'c'.repeat(64);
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

// Two blogs, imported on Nov 1st; posts found later are new
const blog = (name) => {
  const id = store.createBlog({ name, url: `https://${name.toLowerCase()}.example.com`, strategy: 'feed', config: {} });
  store.db.prepare("UPDATE blogs SET backfilled_at = '2026-11-01T00:00:00.000Z' WHERE id = ?").run(id);
  return id;
};
const article = (blogId, title, { published, discovered = '2026-10-01T00:00:00.000Z', read = null, starred = 0 } = {}) => Number(store.db.prepare(`
  INSERT INTO articles (blog_id, url, norm_url, title, published, discovered_at, read_at, starred) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
  .run(blogId, `https://x.example.com/${title}`, `x.example.com/${title}`, title, published ?? null, discovered, read, starred).lastInsertRowid);

const a = blog('Alpha');
const b = blog('Beta');
article(a, 'a1', { published: '2026-01-01', read: '2026-11-20T10:00:00.000Z' });
const a2 = article(a, 'a2', { published: '2026-02-01' });
article(a, 'a3', { published: '2026-03-01' });
const b1 = article(b, 'b1', { published: '2026-11-25', discovered: '2026-11-25T00:00:00.000Z' });
article(b, 'b2', { published: '2026-11-28', discovered: '2026-11-28T00:00:00.000Z' });
article(b, 'b3', { published: '2025-05-01', starred: 1 });

test('where you left off, new posts newest first, read-later; each post once', async () => {
  const card = await get();
  assert.deepEqual(card.next, { id: a2, title: 'a2', blog: 'Alpha', published: '2026-02-01', url: 'https://x.example.com/a2' });
  assert.deepEqual(card.fresh.map((p) => p.title), ['b2', 'b1']);
  assert.equal(card.fresh_count, 2);
  assert.deepEqual(card.starred.map((p) => p.title), ['b3']);
  assert.equal(card.starred_count, 1);
});

test('marking a post read from Start, and taking it back', async () => {
  const done = await post('/api/link/done', { id: b1 });
  assert.deepEqual(done.body.undo, { id: b1 });
  assert.deepEqual(done.body.fresh.map((p) => p.title), ['b2']);
  // Beta is now the blog read last: "Weiterlesen" goes on there
  assert.equal(done.body.next.blog, 'Beta');
  assert.equal((await post('/api/link/done', { id: b1 })).body.error, 'bad_post');
  const back = await post('/api/link/undo', { undo: done.body.undo });
  assert.deepEqual(back.body.fresh.map((p) => p.title), ['b2', 'b1']);
  assert.equal((await post('/api/link/done', { id: 'x' })).body.error, 'bad_post');
});

// --- Start's search ---

const search = async (q, authorization = `Bearer ${TOKEN}`) => {
  const res = await fetch(`${base}/api/link/search${q === undefined ? '' : `?q=${encodeURIComponent(q)}`}`, { headers: { authorization } });
  return { status: res.status, body: await res.json() };
};

test('search: blogs by name and posts by title, the name starting with it first, then a word, then anywhere; unread before read', async () => {
  const garten = blog('Gartenzwerg');
  const read = article(garten, 'Gartenarbeit im Herbst', { published: '2026-01-01', read: '2026-11-02T00:00:00.000Z' });
  const unread = article(garten, 'Gartenarbeit im Winter', { published: '2026-02-01' });
  const word = article(a, 'Mein Garten', { published: '2026-03-01' });
  const inside = article(a, 'Schrebergarten', { published: '2026-04-01' });
  const ignored = article(a, 'Garten, ignoriert');
  store.setArticleFlags(ignored, { ignored: true });
  store.db.prepare("UPDATE articles SET url = 'javascript:alert(1)' WHERE id = ?").run(inside);

  const { status, body } = await search('GARTEN');
  assert.equal(status, 200);
  assert.deepEqual(body.hits.map((h) => h.id), [`blog-${garten}`, `post-${unread}`, `post-${read}`, `post-${word}`, `post-${inside}`]);
  assert.equal(body.more, 0);
  assert.deepEqual(body.hits[0], { id: `blog-${garten}`, title: 'Gartenzwerg', detail: '1 ungelesen', path: `/blog/${garten}` });
  assert.deepEqual(body.hits[1], {
    id: `post-${unread}`, title: 'Gartenarbeit im Winter', detail: 'Gartenzwerg', path: `/blog/${garten}`, url: 'https://x.example.com/Gartenarbeit im Winter',
  });
  assert.equal(body.hits[2].detail, 'Gartenzwerg · gelesen');
  // Only http(s) addresses go out
  assert.deepEqual(body.hits[4], { id: `post-${inside}`, title: 'Schrebergarten', detail: 'Alpha', path: `/blog/${a}` });
  // A blog with nothing unread: its host
  store.setArticleFlags(unread, { read: true });
  assert.equal((await search('gartenzwerg')).body.hits[0].detail, 'gartenzwerg.example.com');
});

test('search: case, accents and umlauts don\'t matter, on either side', async () => {
  const post = article(b, 'Über Müller, Cafés und die Straße');
  for (const q of ['uber', 'MÜLLER', 'cafes', 'CAFÉ', 'strasse', 'Straße']) {
    assert.deepEqual((await search(q)).body.hits.map((h) => h.id), [`post-${post}`], q);
  }
});

test('search: at most 6, and how many more there are', async () => {
  for (let i = 1; i <= 8; i++) article(b, `Quoppel ${i}`, { published: `2026-06-0${i}` });
  const { body } = await search('quoppel');
  assert.deepEqual(body.hits.map((h) => h.title), [1, 2, 3, 4, 5, 6].map((i) => `Quoppel ${i}`));
  assert.equal(body.more, 2);
  assert.deepEqual((await search('nichtsdergleichen')).body, { hits: [], more: 0 });
});

test('search: no, too short or too long a query is a 400; the token is still the key', async () => {
  for (const q of [undefined, '', 'a', '  b  ', 'x'.repeat(101)]) {
    assert.deepEqual(await search(q), { status: 400, body: { error: 'bad_query' } }, `q: ${q}`);
  }
  assert.equal((await search('x'.repeat(100))).status, 200);
  assert.equal((await search('garten', `Bearer ${'b'.repeat(64)}`)).status, 401);
});
