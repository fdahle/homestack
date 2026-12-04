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
const { createApp, errorHandler, mountAccount } = await import('./kit/http.js');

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
  mountLinkApi(app, { token, books: store.readingNow, search: store.searchBooks, setPage: store.setReadingPage });
  mountAccount(app, { auth: createAuth({ users: store.users, cookie: 'regal_session' }), users: store.users, protect: ['/api', '/covers'] });
  app.get('/api/books', (req, res) => res.json(store.listBooks()));
  app.use(errorHandler());
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (path, headers = {}) => fetch(base + path, { headers });
  call.post = async (path, body, authorization = `Bearer ${TOKEN}`) => {
    const res = await fetch(base + path, { method: 'POST', headers: { authorization, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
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
    for (const b of books) assert.deepEqual(Object.keys(b).sort(), ['authors', 'cover', 'id', 'page', 'pages', 'path', 'progress', 'title']);
    // The Lesehilfe knows the chapter: 450 of 1000 words is in the second of four
    assert.deepEqual(books[0], {
      id: lesehilfe, title: 'Buch 10', authors: ['Ada Autorin'], cover: null, path: `/book/${lesehilfe}`,
      progress: { percent: 45, chapter: 2, chapters: 4 }, page: 50, pages: 200,
    });
    // A cover Regal serves; no page count, no progress
    assert.deepEqual(books[1], {
      id: reading[8], title: 'Buch 9', authors: ['Ada Autorin'], cover: '/covers/9-abc.jpg', path: `/book/${reading[8]}`, progress: null, page: 50, pages: null,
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

// --- Start setting the page ---

test('page: Start sets the page of a book being read, and gets it back as /today has it', () =>
  withApp({}, async (call) => {
    const id = reading[2];
    const { status, body } = await call.post('/api/link/page', { id, page: 120 });
    assert.equal(status, 200);
    assert.equal(body.book.id, id);
    assert.equal(body.book.page, 120);
    // The whole card comes back too, the changed book first
    assert.equal(body.books[0].id, id);
    assert.deepEqual(body.book.progress, { percent: 60, chapter: null, chapters: null });
    assert.equal(store.getBook(id).current_page, 120);
    // It is your change: the book moves to the front of /today
    assert.equal(store.readingNow()[0].id, id);
    assert.equal((await call.post('/api/link/page', { id, page: 200 })).status, 200, 'the last page is fine');
    store.updateBook(id, { current_page: 50 });
  }));

test('page: past the end, not a whole number or no such book being read is refused; the token is the key', () =>
  withApp({}, async (call) => {
    const id = reading[3];
    assert.deepEqual(await call.post('/api/link/page', { id, page: 201 }), { status: 400, body: { error: 'bad_page' } });
    for (const page of [-1, 1.5, '12', null]) assert.deepEqual((await call.post('/api/link/page', { id, page })).body, { error: 'bad_page' }, `page: ${page}`);
    assert.deepEqual((await call.post('/api/link/page', { id: 'x', page: 3 })).body, { error: 'bad_id' });
    const done = store.insertBook({ title: 'Fertig', status: 'read' });
    assert.deepEqual(await call.post('/api/link/page', { id: done, page: 3 }), { status: 404, body: { error: 'not_found' } });
    assert.equal((await call.post('/api/link/page', { id: 999_999, page: 3 })).status, 404);
    assert.equal((await call.post('/api/link/page', { id, page: 3 }, `Bearer ${'b'.repeat(64)}`)).status, 401);
    assert.equal(store.getBook(id).current_page, 50, 'nothing changed');
  }));

// --- Start's search ---

const search = async (call, q, authorization = `Bearer ${TOKEN}`) => {
  const res = await call(`/api/link/search${q === undefined ? '' : `?q=${encodeURIComponent(q)}`}`, { authorization });
  return { status: res.status, body: await res.json() };
};

test('search: the title starting with it first, then a word in it, then anywhere in it, then author or series', async () => {
  const inside = store.insertBook({ title: 'Die Entzauberung', authors: ['Max Weber'], status: 'read' });
  const word = store.insertBook({ title: 'Der Zauberlehrling', authors: ['Johann Wolfgang Goethe'], status: 'want' });
  const start = store.insertBook({ title: 'Zauberberg', authors: ['Thomas Mann'], status: 'read', cover_file: 'z-1.jpg' });
  const series = store.insertBook({ title: 'Gevatter Tod', authors: ['Terry Pratchett'], series: 'Zauberer', series_index: 4, status: 'unread' });
  store.insertBook({ title: 'Ganz was anderes', status: 'want' });
  await withApp({}, async (call) => {
    const { status, body } = await search(call, '  ZAUBER ');
    assert.equal(status, 200);
    assert.deepEqual(body.hits.map((h) => h.id), [start, word, inside, series]);
    assert.equal(body.more, 0);
    assert.deepEqual(body.hits[0], { id: start, title: 'Zauberberg', detail: 'Thomas Mann', path: `/book/${start}`, image: '/covers/z-1.jpg' });
    assert.deepEqual(body.hits[3], { id: series, title: 'Gevatter Tod', detail: 'Terry Pratchett · Zauberer 4', path: `/book/${series}` });
  });
});

test('search: case, accents and umlauts don\'t matter, on either side', async () => {
  const book = store.insertBook({ title: 'Straßenkarten im Café', authors: ['Jörg Müller'], status: 'want' });
  await withApp({}, async (call) => {
    for (const q of ['muller', 'MÜLLER', 'strassenkarten', 'Straßenk', 'cafe', 'CAFÉ']) {
      assert.deepEqual((await search(call, q)).body.hits.map((h) => h.id), [book], q);
    }
  });
});

test('search: at most 6, and how many more there are', async () => {
  for (let i = 1; i <= 9; i++) store.insertBook({ title: `Quoppelband ${i}`, status: 'want' });
  await withApp({}, async (call) => {
    const { body } = await search(call, 'quoppel');
    assert.deepEqual(body.hits.map((h) => h.title), [1, 2, 3, 4, 5, 6].map((i) => `Quoppelband ${i}`));
    assert.equal(body.more, 3);
    assert.deepEqual((await search(call, 'nichtsdergleichen')).body, { hits: [], more: 0 });
  });
});

test('search: no, too short or too long a query is a 400; the token is still the key', () =>
  withApp({}, async (call) => {
    for (const q of [undefined, '', 'a', '  b  ', 'x'.repeat(101)]) {
      assert.deepEqual(await search(call, q), { status: 400, body: { error: 'bad_query' } }, `q: ${q}`);
    }
    assert.equal((await search(call, 'x'.repeat(100))).status, 200);
    assert.equal((await search(call, 'zauber', `Bearer ${'b'.repeat(64)}`)).status, 401);
  }));
