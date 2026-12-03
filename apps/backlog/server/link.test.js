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
