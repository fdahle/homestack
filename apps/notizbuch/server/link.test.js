import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openDatabase } from './db.js';
import { checks, mountLinkApi, snippet } from './link.js';
import { createAuth } from './kit/auth.js';
import { createApp, errorHandler, mountAccount } from './kit/http.js';

const TOKEN = 'b'.repeat(64);
const at = '2026-11-21T10:00:00.000Z';
const auth = { authorization: `Bearer ${TOKEN}` };

const { notes, users } = openDatabase(':memory:');
const note = (fields) => ({ kind: 'note', id: randomUUID(), base_seq: 0, patch: { title: '', body: '', labels: [], created_at: at, updated_at: at, ...fields } });
notes.sync({
  changes: [
    note({ title: 'Einkauf', body: '- [x] Milch\n- [ ] Brot', pinned: true, labels: ['Zuhause'] }),
    note({ title: 'Sprint', body: '# Ziele\n**Release** am Freitag, [Board](https://example.org)', pinned: true, labels: ['projekt'], updated_at: '2026-11-22T10:00:00.000Z' }),
    note({ title: 'Nicht angeheftet', body: 'x' }),
    note({ title: 'Archiviert', body: 'x', pinned: true, archived_at: at }),
    { kind: 'area', id: randomUUID(), base_seq: 0, patch: { name: 'Arbeit', members: ['Projekt', 'Meetings'], created_at: at, updated_at: at } },
  ],
});

async function withApp({ token = TOKEN } = {}, fn) {
  const app = createApp();
  mountLinkApi(app, { notes, token });
  mountAccount(app, { auth: createAuth({ users, cookie: 'notizbuch_session' }), users, protect: ['/api'] });
  app.get('/api/settings', (req, res) => res.json({}));
  app.use(errorHandler());
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (path, headers = auth) => fetch(base + path, { headers });
  call.post = async (path, body) => {
    const res = await fetch(base + path, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  try {
    await fn(call);
  } finally {
    server.close();
  }
}

test('without a token the link routes are not there; a wrong one gets a 401', async () => {
  await withApp({ token: '' }, async (call) => assert.equal((await call('/api/link/today')).status, 404));
  await withApp({}, async (call) => {
    assert.equal((await call('/api/link/today', { authorization: 'Bearer nope' })).status, 401);
    assert.equal((await call('/api/settings')).status, 401);
  });
});

test('Start gets the pinned notes, the last changed first, without archived or unpinned ones', () =>
  withApp({}, async (call) => {
    const body = await (await call('/api/link/today?user=anyone')).json();
    assert.deepEqual(body.notes.map((n) => n.title), ['Sprint', 'Einkauf']);
    assert.equal(body.pinned, 2);
    assert.deepEqual(body.areas, ['Arbeit']);
    assert.equal(body.area, null);
    const [sprint, shopping] = body.notes;
    assert.equal(sprint.snippet, 'Ziele Release am Freitag, Board');
    assert.equal(sprint.checks, null);
    assert.deepEqual(shopping.checks, { done: 1, total: 2 });
    assert.equal(shopping.path, `/note/${shopping.id}`);
  }));

test('with ?area= only the notes with one of its labels (any case); an unknown area is named', () =>
  withApp({}, async (call) => {
    const work = await (await call('/api/link/today?area=arbeit')).json();
    assert.deepEqual(work.notes.map((n) => n.title), ['Sprint']);
    assert.equal(work.area, 'Arbeit');
    const other = await (await call('/api/link/today?area=Garten')).json();
    assert.equal(other.area_missing, 'Garten');
    assert.equal(other.notes.length, 2);
  }));

test('Start adds a note, with the area\'s first label', () =>
  withApp({}, async (call) => {
    const a = await call.post('/api/link/note', { text: 'Idee für die Retro', area: 'Arbeit' });
    assert.equal(a.status, 200);
    assert.equal(a.body.added.label, 'Projekt');
    assert.equal(a.body.added.path, `/note/${a.body.added.id}`);
    const b = await call.post('/api/link/note', { text: 'Ohne Bereich' });
    assert.equal(b.body.added.label, null);
    const all = notes.notesForExport();
    assert.deepEqual(all.find((n) => n.body === 'Idee für die Retro').labels, ['Projekt']);
    for (const text of ['', '  ', 7]) assert.equal((await call.post('/api/link/note', { text })).body.error, 'bad_text');
  }));

test('snippet and checks', () => {
  assert.equal(snippet('> zitat\n1. eins\n- [ ] zwei\n![bild](x.png)'), 'zitat eins zwei');
  assert.equal(snippet('a'.repeat(200)).length, 140);
  assert.equal(snippet('Netz: Gast\\\nPasswort: x'), 'Netz: Gast Passwort: x');
  assert.equal(checks('kein\ntext'), null);
  assert.deepEqual(checks('* [X] a\n  - [ ] b'), { done: 1, total: 2 });
});

test('Calendar: a note with a title, then found by its id; gone or trashed ones are left out', () =>
  withApp({}, async (call) => {
    const made = await call.post('/api/link/note', { text: '## Agenda\n- [ ] Punkt', title: 'Team-Meeting · 3. Dez.', area: 'Arbeit' });
    const id = made.body.added.id;
    const found = await (await call(`/api/link/notes?ids=${id},nope`)).json();
    assert.deepEqual(found.notes.map((n) => [n.title, n.snippet, n.checks.total, n.path]), [['Team-Meeting · 3. Dez.', 'Agenda Punkt', 1, `/note/${id}`]]);
    notes.sync({ changes: [{ kind: 'note', id, base_seq: 0, patch: { deleted_at: new Date().toISOString() } }] });
    assert.deepEqual((await (await call(`/api/link/notes?ids=${id}`)).json()).notes, []);
    assert.equal((await call(`/api/link/notes?ids=${Array.from({ length: 51 }, (_, i) => i).join(',')}`)).status, 400);
  }));

test("Start's search: title starts before a word, before inside, before text and labels; archived last, trash never", () =>
  withApp({}, async (call) => {
    const later = (n) => `2026-11-${20 + n}T10:00:00.000Z`;
    notes.sync({
      changes: [
        note({ title: 'Rezepte Kuchen', body: 'Mehl, Zucker und **ganz geheime** Zutaten', updated_at: later(1) }),
        note({ title: 'Kuchenblech', body: '', updated_at: later(2), archived_at: at }),
        note({ title: 'Omas Kuchen', body: '', updated_at: later(3) }),
        note({ title: 'Einkauf Samstag', body: 'Butter für den Kuchen', updated_at: later(4) }),
        note({ title: 'Backen', body: 'x', labels: ['Kuchen'], updated_at: later(5) }),
        note({ title: 'Kuchen im Müll', body: '', updated_at: later(6), deleted_at: at }),
        note({ title: '', body: '# Kuchenteig\nlange ruhen lassen', updated_at: later(7) }),
      ],
    });
    const res = await call('/api/link/search?q=kuchen');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const body = await res.json();
    assert.deepEqual(body.hits.map((n) => n.title), ['Kuchenteig lange ruhen lassen', 'Omas Kuchen', 'Rezepte Kuchen', 'Backen', 'Einkauf Samstag', 'Kuchenblech']);
    assert.equal(body.more, 0);
    for (const n of body.hits) {
      assert.deepEqual(Object.keys(n).sort(), ['detail', 'id', 'path', 'title']);
      assert.equal(n.path, `/note/${n.id}`);
    }
    assert.equal(body.hits[0].detail, '');
    assert.equal(body.hits[2].detail, 'Mehl, Zucker und ganz geheime Zutaten');
  }));

test("Start's search ignores case, accents and umlauts, shows 6 and counts the rest, and needs 2 to 100 characters", () =>
  withApp({}, async (call) => {
    notes.sync({ changes: [note({ title: 'Straßenbahn', body: 'Linie 3 nach Müllheim' }), note({ title: 'Café', body: '' })] });
    const titles = async (q) => (await (await call(`/api/link/search?q=${encodeURIComponent(q)}`)).json()).hits.map((n) => n.title);
    assert.deepEqual(await titles('STRASSE'), ['Straßenbahn']);
    assert.deepEqual(await titles('mullheim'), ['Straßenbahn']);
    assert.deepEqual(await titles('cafe'), ['Café']);
    notes.sync({ changes: Array.from({ length: 9 }, (_, i) => note({ title: `Liste ${i}` })) });
    const body = await (await call('/api/link/search?q=liste')).json();
    assert.equal(body.hits.length, 6);
    assert.equal(body.more, 3);
    for (const q of ['', '?q=', '?q=k', '?q=%20k%20', `?q=${'x'.repeat(101)}`]) {
      const res = await call(`/api/link/search${q}`);
      assert.equal(res.status, 400, q);
      assert.deepEqual(await res.json(), { error: 'bad_query' });
    }
    assert.equal((await call('/api/link/search?q=liste', { authorization: 'Bearer nope' })).status, 401);
  }));

test("Start's search in work mode: with ?area= only the notes with one of its labels", () =>
  withApp({}, async (call) => {
    const titles = async (q) => (await (await call(`/api/link/search?q=${q}`)).json()).hits.map((n) => n.title).sort();
    assert.deepEqual(await titles('brot'), ['Einkauf']);
    assert.deepEqual(await titles('brot&area=Arbeit'), []);
    assert.deepEqual(await titles('sprint&area=arbeit'), ['Sprint']);
    assert.deepEqual(await titles('brot&area=Garten'), ['Einkauf']);
  }));
