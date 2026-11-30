import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// A database of its own in a temporary folder (db.js opens DATA_DIR when it's imported)
const dataDir = mkdtempSync(join(tmpdir(), 'regal-link-'));
process.env.DATA_DIR = dataDir;
const store = await import('./db.js');
const { mountLinkApi } = await import('./link.js');
const { createAuth } = await import('./kit/auth.js');
const { createApp, mountAccount } = await import('./kit/http.js');

after(() => {
  store.db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const TOKEN = 'a'.repeat(64);
const day = (n) => `2026-11-${String(n).padStart(2, '0')}T10:00:00.000Z`;

// Ten books being read, each touched a day later than the one before; the last has a Lesehilfe
const reading = [];
for (let i = 1; i <= 10; i++) {
  reading.push(store.insertBook({ title: `Buch ${i}`, authors: ['Ada Autorin'], status: 'reading', pages: 200, current_page: 50 }, { at: day(i) }));
}
const lesehilfe = reading.at(-1);
store.updateBook(reading[8], { cover_file: '9-abc.jpg', pages: null });
// …which makes book 9 the newest; put it back in its place
store.db.prepare('UPDATE books SET updated_at = ? WHERE id = ?').run(day(9), reading[8]);
store.db.prepare(`INSERT INTO reader_books (book_id, state, words, position, created_at, updated_at) VALUES (?, 'ready', 1000, 450, ?, ?)`)
  .run(lesehilfe, day(10), day(10));
const addChapter = store.db.prepare('INSERT INTO reader_chapters (book_id, idx, title, start, words) VALUES (?, ?, ?, ?, ?)');
for (let i = 0; i < 4; i++) addChapter.run(lesehilfe, i, `Kapitel ${i + 1}`, i * 250, 250);
// Not being read: never in the answer, however new
for (const status of ['want', 'unread', 'read', 'dropped']) store.insertBook({ title: status, status }, { at: day(30) });

// The app as server.js puts it together: the link API first, then the login for the rest
async function start({ token = TOKEN } = {}) {
  const app = createApp();
  mountLinkApi(app, { token, books: store.readingNow });
  mountAccount(app, { auth: createAuth({ users: store.users, cookie: 'regal_session' }), users: store.users, protect: ['/api', '/covers'] });
  app.get('/api/books', (req, res) => res.json(store.listBooks()));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (path, headers = {}) => fetch(base + path, { headers });
  return { call, close: () => server.close() };
}

async function withApp(options, fn) {
  const s = await start(options);
  try {
    await fn(s.call);
  } finally {
    s.close();
  }
}

test('without LINK_TOKEN the endpoint is not there', () =>
  withApp({ token: '' }, async (call) => {
    assert.equal((await call('/api/link/today')).status, 404);
    assert.equal((await call('/api/link/today', { authorization: `Bearer ${TOKEN}` })).status, 404);
  }));

test('a missing or wrong token gets a 401', () =>
  withApp({}, async (call) => {
    for (const authorization of [undefined, '', 'Bearer ', `Bearer ${TOKEN.slice(1)}`, `Bearer ${'b'.repeat(64)}`, TOKEN]) {
      const res = await call('/api/link/today?user=felix', authorization === undefined ? {} : { authorization });
      assert.equal(res.status, 401, `authorization: ${authorization}`);
      assert.deepEqual(await res.json(), { error: 'wrong_token' });
    }
  }));

test('the books being read, the last touched first, at most 8, with only these fields', () =>
  withApp({ token: `other-token ${TOKEN}` }, async (call) => {
    const res = await call('/api/link/today?user=felix', { authorization: `Bearer ${TOKEN}` });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const { books, ...rest } = await res.json();
    assert.deepEqual(rest, {});
    assert.deepEqual(books.map((b) => b.id), reading.slice(2).reverse());
    for (const b of books) assert.deepEqual(Object.keys(b).sort(), ['authors', 'cover', 'id', 'path', 'progress', 'title']);
    // The Lesehilfe knows the chapter: 450 of 1000 words is in the second of four
    assert.deepEqual(books[0], {
      id: lesehilfe, title: 'Buch 10', authors: ['Ada Autorin'], cover: null, path: `/book/${lesehilfe}`,
      progress: { percent: 45, chapter: 2, chapters: 4 },
    });
    // A cover Regal serves; no page count, no progress
    assert.deepEqual(books[1], {
      id: reading[8], title: 'Buch 9', authors: ['Ada Autorin'], cover: '/covers/9-abc.jpg', path: `/book/${reading[8]}`, progress: null,
    });
    // Otherwise the page: 50 of 200
    assert.deepEqual(books[2].progress, { percent: 25, chapter: null, chapters: null });
  }));

test('the page on the book counts for the Lesehilfe too, once its position is cleared', () => {
  store.db.prepare('UPDATE reader_books SET position = NULL WHERE book_id = ?').run(lesehilfe);
  // 50 of 200 pages: a quarter of the words, the end of the first chapter → the second
  assert.deepEqual(store.readingNow()[0].progress, { percent: 25, chapter: 2, chapters: 4 });
  assert.equal(store.readingNow(3).length, 3);
});

test('the link API sits before the login, and the token opens nothing else', () =>
  withApp({}, async (call) => {
    assert.equal((await call('/api/books', { authorization: `Bearer ${TOKEN}` })).status, 401);
    assert.equal((await call('/covers/9-abc.jpg', { authorization: `Bearer ${TOKEN}` })).status, 401);
  }));
