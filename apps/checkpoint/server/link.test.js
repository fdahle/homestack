import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// A database of its own in a temporary folder (db.js opens DATA_DIR when it's imported)
const dataDir = mkdtempSync(join(tmpdir(), 'checkpoint-link-'));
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
// Noon UTC, so the day is the same in any time zone the tests run in
const changed = (id, day) => store.db.prepare('UPDATE games SET updated_at = ? WHERE id = ?').run(`${day}T12:00:00.000Z`, id);
const add = (name, day, fields = {}) => {
  const id = store.insertGame({ name, status: 'playing', played_on: [], ...fields });
  changed(id, day);
  return id;
};

// Steam's day counts over the entry's: Hades was changed long ago but played on Steam yesterday
const hades = add('Hades', '2026-01-10', { steam_appid: 1145360, steam_last_played: '2026-11-29', cover_file: '1-abc.jpg' });
const zelda = add('Zelda', '2026-11-28');
// Linked to Steam but never played there: the entry's day
const celeste = add('Celeste', '2026-11-27', { steam_appid: 504230 });
// The same day as Zelda's change, but changed earlier that day
const doom = add('Doom', '2026-11-20');
store.db.prepare('UPDATE games SET updated_at = ? WHERE id = ?').run('2026-11-28T08:00:00.000Z', doom);
const older = [];
for (let i = 1; i <= 6; i++) older.push(add(`Alt ${i}`, `2026-10-${String(10 + i).padStart(2, '0')}`));
// Not being played: never in the answer, however recent
for (const status of ['wishlist', 'backlog', 'finished', 'completed', 'dropped']) add(status, '2026-11-30', { status, steam_last_played: '2026-11-30' });

// The app as server.js puts it together: the link API first, then the login for the rest
async function start({ token = TOKEN } = {}) {
  const app = createApp();
  mountLinkApi(app, { token, games: store.playingNow, search: store.searchGames, calendar: store.wishlistReleases });
  mountAccount(app, { auth: createAuth({ users: store.users, cookie: 'checkpoint_session' }), users: store.users, protect: ['/api', '/covers'] });
  app.get('/api/games', (req, res) => res.json(store.listGames()));
  app.use(errorHandler());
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

test('server.js compiles', () => {
  execFileSync(process.execPath, ['--check', fileURLToPath(new URL('./server.js', import.meta.url))]);
});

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

test('the games being played, the last played first, at most 8, with only these fields', () =>
  withApp({ token: `other-token ${TOKEN}` }, async (call) => {
    const res = await call('/api/link/today?user=felix', { authorization: `Bearer ${TOKEN}` });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const { games, ...rest } = await res.json();
    assert.deepEqual(rest, {});
    assert.deepEqual(games.map((g) => g.id), [hades, zelda, doom, celeste, ...older.slice(2).reverse()]);
    for (const g of games) assert.deepEqual(Object.keys(g).sort(), ['cover', 'id', 'last_played', 'name', 'path']);
    assert.deepEqual(games[0], { id: hades, name: 'Hades', cover: '/covers/1-abc.jpg', path: `/game/${hades}`, last_played: '2026-11-29' });
    assert.deepEqual(games[1], { id: zelda, name: 'Zelda', cover: null, path: `/game/${zelda}`, last_played: '2026-11-28' });
    assert.equal(games[3].last_played, '2026-11-27');
    assert.equal(games[4].last_played, '2026-10-16');
  }));

test('the limit, and the Steam sync changing a game doesn\'t move it up', () => {
  assert.equal(store.playingNow(2).length, 2);
  store.updateGame(older[0], { steam_minutes: 600 }, { touch: false });
  assert.equal(store.playingNow().at(-1).id, older[2]);
});

test('the link API sits before the login, and the token opens nothing else', () =>
  withApp({}, async (call) => {
    assert.equal((await call('/api/games', { authorization: `Bearer ${TOKEN}` })).status, 401);
    assert.equal((await call('/covers/1-abc.jpg', { authorization: `Bearer ${TOKEN}` })).status, 401);
  }));

// --- Start's search ---

const search = async (call, q, authorization = `Bearer ${TOKEN}`) => {
  const res = await call(`/api/link/search${q === undefined ? '' : `?q=${encodeURIComponent(q)}`}`, { authorization });
  return { status: res.status, body: await res.json() };
};

test('search: the name starting with it first, then a word in it, then anywhere in it', async () => {
  const inside = store.insertGame({ name: 'Hyperknight', status: 'backlog' });
  const word = store.insertGame({ name: 'Hollow Knight', status: 'completed', played_on: ['PC', 'Switch'], cover_file: 'hk.jpg' });
  const start = store.insertGame({ name: 'Knights of the Old Republic', status: 'wishlist' });
  await withApp({}, async (call) => {
    const { status, body } = await search(call, 'KNIGHT');
    assert.equal(status, 200);
    assert.deepEqual(body.hits.map((h) => h.id), [start, word, inside]);
    assert.equal(body.more, 0);
    assert.deepEqual(body.hits[0], { id: start, title: 'Knights of the Old Republic', detail: 'Wunschliste', path: `/game/${start}` });
    assert.deepEqual(body.hits[1], { id: word, title: 'Hollow Knight', detail: '100 % · PC, Switch', path: `/game/${word}`, image: '/covers/hk.jpg' });
  });
});

test('search: case, accents and umlauts don\'t matter, on either side', async () => {
  const game = store.insertGame({ name: 'Pokémon: Die Straße der Müller', status: 'backlog' });
  await withApp({}, async (call) => {
    for (const q of ['pokemon', 'POKÉMON', 'muller', 'Müll', 'strasse', 'Straße']) {
      assert.deepEqual((await search(call, q)).body.hits.map((h) => h.id), [game], q);
    }
  });
});

test('search: at most 6, and how many more there are', async () => {
  for (let i = 1; i <= 10; i++) store.insertGame({ name: `Quoppel ${String(i).padStart(2, '0')}`, status: 'backlog' });
  await withApp({}, async (call) => {
    const { body } = await search(call, 'quoppel');
    assert.deepEqual(body.hits.map((h) => h.title), ['01', '02', '03', '04', '05', '06'].map((i) => `Quoppel ${i}`));
    assert.equal(body.more, 4);
    assert.deepEqual((await search(call, 'nichtsdergleichen')).body, { hits: [], more: 0 });
  });
});

test('search: no, too short or too long a query is a 400; the token is still the key', () =>
  withApp({}, async (call) => {
    for (const q of [undefined, '', 'a', '  b  ', 'x'.repeat(101)]) {
      assert.deepEqual(await search(call, q), { status: 400, body: { error: 'bad_query' } }, `q: ${q}`);
    }
    assert.equal((await search(call, 'x'.repeat(100))).status, 200);
    assert.equal((await search(call, 'knight', `Bearer ${'b'.repeat(64)}`)).status, 401);
  }));

test('search: developer and franchise find a game too, after the names', async () => {
  const byName = store.insertGame({ name: 'Remedy Story', status: 'backlog' });
  const byDev = store.insertGame({ name: 'Control', developer: 'Remedy Entertainment', status: 'finished' });
  const bySeries = store.insertGame({ name: 'Breath of the Wild', franchise: 'The Legend of Zelda', status: 'completed' });
  await withApp({}, async (call) => {
    assert.deepEqual((await search(call, 'remedy')).body.hits.map((h) => h.id), [byName, byDev]);
    assert.ok((await search(call, 'legend of zelda')).body.hits.some((h) => h.id === bySeries));
  });
});

// --- Termine's calendar ---

const calendar = async (call, query, authorization = `Bearer ${TOKEN}`) => {
  const res = await call(`/api/link/calendar${query}`, { authorization });
  return { status: res.status, body: await res.json() };
};

test('calendar: the wishlist games that come out in the range, soonest first', async () => {
  const later = store.insertGame({ name: 'Hollow Knight: Silksong', status: 'wishlist', release_date: '2027-02-10', platforms: ['PC', 'Switch'] });
  const soon = store.insertGame({ name: 'Metroid Prime 4', status: 'wishlist', release_date: '2027-01-15', platforms: ['Switch', 'Switch 2'], owned_on: ['Switch 2'] });
  store.insertGame({ name: 'Out of range', status: 'wishlist', release_date: '2027-06-01' });
  store.insertGame({ name: 'Only a year', status: 'wishlist', release_date: '2027' });
  store.insertGame({ name: 'Bought already', status: 'backlog', release_date: '2027-01-20' });
  await withApp({}, async (call) => {
    const { status, body } = await calendar(call, '?from=2027-01-01&to=2027-03-31');
    assert.equal(status, 200);
    assert.deepEqual(body, { events: [
      { id: `release-${soon}`, title: 'Metroid Prime 4', date: '2027-01-15', time: null, detail: 'Erscheint · Switch 2', path: `/game/${soon}` },
      { id: `release-${later}`, title: 'Hollow Knight: Silksong', date: '2027-02-10', time: null, detail: 'Erscheint · PC, Switch', path: `/game/${later}` },
    ] });
    // Both ends count
    assert.equal((await calendar(call, '?from=2027-01-15&to=2027-01-15')).body.events.length, 1);
  });
});

test('calendar: a bad or too long range is a 400; the token is the key', () =>
  withApp({}, async (call) => {
    for (const q of ['', '?from=2027-01-01', '?from=2027-01-01&to=2026-12-31', '?from=2027-02-30&to=2027-03-01', '?from=2027-1-1&to=2027-02-01',
      '?from=2027-01-01&to=2027-05-02']) {
      assert.deepEqual(await calendar(call, q), { status: 400, body: { error: 'bad_range' } }, q);
    }
    assert.equal((await calendar(call, '?from=2027-01-01&to=2027-05-01')).status, 200, '120 days is fine');
    assert.equal((await calendar(call, '?from=2027-01-01&to=2027-01-31', `Bearer ${'b'.repeat(64)}`)).status, 401);
  }));
