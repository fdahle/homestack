import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// A database of its own in a temporary folder (db.js opens DATA_DIR when it's imported)
const dataDir = mkdtempSync(join(tmpdir(), 'watchlist-link-'));
process.env.DATA_DIR = dataDir;
const store = await import('./db.js');
const { mountLinkApi } = await import('./link.js');
const { createAuth } = await import('./kit/auth.js');
const { createApp, errorHandler, mountAccount } = await import('./kit/http.js');
const { autoStatus } = await import('./progress.js');

after(() => {
  store.db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const TOKEN = 'a'.repeat(64);
const TODAY = '2026-11-30';

// A show from TMDB with its episodes: [season, number, air_date, watched]
let tmdbId = 1000;
function show(title, status, episodes, { tmdb_status = 'Returning Series', poster_file = null, manual = false } = {}) {
  const id = store.insertSeries({ title, status, tmdb_status, poster_file, tmdb_id: manual ? null : tmdbId++ });
  store.saveEpisodes(id, episodes.map(([season, number, air_date]) => ({ season, number, air_date, name: `${title} ${season}x${number}` })));
  const seen = new Set(episodes.filter((e) => e[3]).map(([s, n]) => `${s}x${n}`));
  store.setWatched(id, store.episodesOf(id).filter((e) => seen.has(`${e.season}x${e.number}`)).map((e) => e.id), true, '2026-11-01');
  return id;
}

// New: the next one to watch aired 2 days ago; the one after it airs today, but one per show
const fresh = show('Fresh', 'watching', [[1, 1, '2026-11-21', true], [1, 2, '2026-11-28'], [1, 3, '2026-11-30']], { poster_file: 's1.jpg' });
// New and airing today: counts as aired, and the most recent
const tonight = show('Tonight', 'watching', [[1, 1, '2026-11-23', true], [1, 2, '2026-11-30']]);
// Behind (the next one aired long ago), but a new one comes in 3 days: that one, upcoming
const behind = show('Behind', 'watching', [[1, 1, '2026-01-01', true], [1, 2, '2026-01-08'], [2, 1, '2026-12-03'], [2, 2, '2026-12-10']]);
// Finished but still running: the new season started 6 days ago
const back = show('Back', 'finished', [[1, 1, '2025-05-01', true], [2, 1, '2026-11-24'], [2, 2, '2026-12-01']]);
// Paused and running: only the coming episode, tomorrow
const paused = show('Paused', 'paused', [[1, 1, '2026-02-01'], [1, 2, '2026-12-01']]);
// Left out: on the watchlist, dropped, finished and ended, beyond a week, aired more than a
// week ago, already seen before its date, specials, entered by hand (no dates)
show('Planned', 'watchlist', [[1, 1, '2026-11-29']]);
show('Dropped', 'dropped', [[1, 1, '2026-11-29']]);
show('Over', 'finished', [[1, 1, '2026-11-01', true], [1, 2, '2026-11-29']], { tmdb_status: 'Ended' });
show('Later', 'watching', [[1, 1, '2026-11-01', true], [1, 2, '2026-12-08']]);
show('Stale', 'watching', [[1, 1, '2026-11-01', true], [1, 2, '2026-11-22']]);
show('Ahead', 'watching', [[1, 1, '2026-11-20', true], [1, 2, '2026-12-02', true]]);
show('Special', 'watching', [[1, 1, '2026-11-01', true], [0, 1, '2026-11-29']]);
show('By hand', 'watching', [[1, 1, null, true], [1, 2, null]], { manual: true });

test('one episode per show you follow: new ones first (latest first), then what is coming', () => {
  const items = store.linkToday(TODAY);
  assert.deepEqual(items.map((e) => [e.show, e.season, e.episode, e.air_date, e.aired]), [
    ['Tonight', 1, 2, '2026-11-30', true],
    ['Fresh', 1, 2, '2026-11-28', true],
    ['Back', 2, 1, '2026-11-24', true],
    ['Paused', 1, 2, '2026-12-01', false],
    ['Behind', 2, 1, '2026-12-03', false],
  ]);
  for (const e of items) assert.deepEqual(Object.keys(e), ['id', 'show_id', 'show', 'season', 'episode', 'title', 'air_date', 'aired', 'poster', 'path']);
  assert.deepEqual(items[1], {
    id: store.episodesOf(fresh)[1].id, show_id: fresh, show: 'Fresh', season: 1, episode: 2, title: 'Fresh 1x2', air_date: '2026-11-28', aired: true, poster: '/posters/s1.jpg', path: `/serien/${fresh}`,
  });
  assert.equal(items[0].show_id, tonight);
  assert.equal(items[0].poster, null);
  assert.deepEqual([items[2].show_id, items[3].show_id, items[4].show_id], [back, paused, behind]);
});

test('at most 8 (or the limit)', () => {
  for (let i = 0; i < 10; i++) show(`More ${i}`, 'watching', [[1, 1, '2026-11-01', true], [1, 2, '2026-12-05']]);
  assert.equal(store.linkToday(TODAY).length, 8);
  assert.equal(store.linkToday(TODAY, { limit: 2 }).length, 2);
});

// The app as server.js puts it together: the link API first, then the login for the rest
// watch and setStatus as server.js has them, on TODAY
function watch(episodeId, watched) {
  const episode = store.episodeById(episodeId);
  if (!episode || episode.watched === watched || (watched && !(episode.air_date && episode.air_date <= TODAY))) return null;
  const series = store.getSeries(episode.series_id, TODAY);
  if (!store.setWatched(series.id, [episode.id], watched, TODAY)) return null;
  const status = autoStatus(series, store.episodesOf(series.id), TODAY);
  if (status) store.updateSeries(series.id, { status });
  return { from: series.status };
}
const setStatus = (episodeId, status) => store.updateSeries(store.episodeById(episodeId).series_id, { status });

async function start({ token = TOKEN } = {}) {
  const app = createApp();
  mountLinkApi(app, { token, episodes: () => store.linkToday(TODAY, { limit: 3 }), calendar: store.linkCalendar, search: store.searchTitles, watch, setStatus });
  mountAccount(app, { auth: createAuth({ users: store.users, cookie: 'watchlist_session' }), users: store.users });
  app.get('/api/series', (req, res) => res.json([]));
  app.use(errorHandler());
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (path, headers = {}, body) => fetch(base + path, body === undefined ? { headers }
    : { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) });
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

test('the right token gets the episodes, whoever the user is; it opens nothing else', () =>
  withApp({ token: `${'c'.repeat(64)} ${TOKEN}` }, async (call) => {
    for (const path of ['/api/link/today', '/api/link/today?user=felix', '/api/link/today?user=nobody']) {
      const res = await call(path, { authorization: `Bearer ${TOKEN}` });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      const { episodes, ...rest } = await res.json();
      assert.deepEqual(rest, {});
      assert.deepEqual(episodes.map((e) => e.show), ['Tonight', 'Fresh', 'Back']);
    }
    assert.equal((await call('/api/series', { authorization: `Bearer ${TOKEN}` })).status, 401);
  }));

// --- Start's search ---

const search = async (call, q, authorization = `Bearer ${TOKEN}`) => {
  const res = await call(`/api/link/search${q === undefined ? '' : `?q=${encodeURIComponent(q)}`}`, { authorization });
  return { status: res.status, body: await res.json() };
};

test('search: films and series together, the title starting with it first, then a word, then anywhere, then the original title', async () => {
  const inside = store.insertFilm({ title: 'Die Nachtwache', release_date: '1990-05-01' });
  const word = store.insertSeries({ title: 'Die Wache am Rhein', first_air_date: '2019-01-10', poster_file: 'w.jpg' });
  const start = store.insertFilm({ title: 'Wachet auf', release_date: '2001-03-03', poster_file: 'f.jpg' });
  const original = store.insertFilm({ title: 'Die Uhr', original_title: 'Wachturm' });
  await withApp({}, async (call) => {
    const { status, body } = await search(call, 'wach');
    assert.equal(status, 200);
    assert.equal(body.more, 0);
    assert.deepEqual(body.hits.map((h) => h.id), [`film-${start}`, `series-${word}`, `film-${inside}`, `film-${original}`]);
    assert.deepEqual(body.hits[0], { id: `film-${start}`, title: 'Wachet auf', detail: '2001 · Film', path: `/filme/${start}`, image: '/posters/f.jpg' });
    assert.deepEqual(body.hits[1], { id: `series-${word}`, title: 'Die Wache am Rhein', detail: '2019 · Serie', path: `/serien/${word}`, image: '/posters/w.jpg' });
    assert.deepEqual(body.hits[3], { id: `film-${original}`, title: 'Die Uhr', detail: 'Film', path: `/filme/${original}` });
  });
});

test('search: case, accents and umlauts don\'t matter, on either side', async () => {
  const film = store.insertFilm({ title: 'Der Müllmann aus Café Straße' });
  await withApp({}, async (call) => {
    for (const q of ['mullmann', 'MÜLL', 'strasse', 'Straße', 'cafe', 'CAFÉ']) {
      assert.deepEqual((await search(call, q)).body.hits.map((h) => h.id), [`film-${film}`], q);
    }
  });
});

test('search: at most 6, and how many more there are', async () => {
  for (let i = 1; i <= 5; i++) store.insertFilm({ title: `Quoppel ${i}` });
  for (let i = 6; i <= 8; i++) store.insertSeries({ title: `Quoppel ${i}` });
  await withApp({}, async (call) => {
    const { body } = await search(call, 'quoppel');
    assert.deepEqual(body.hits.map((h) => h.title), [1, 2, 3, 4, 5, 6].map((i) => `Quoppel ${i}`));
    assert.equal(body.more, 2);
    assert.deepEqual((await search(call, 'nichtsdergleichen')).body, { hits: [], more: 0 });
  });
});

test('search: no, too short or too long a query is a 400; the token is still the key', () =>
  withApp({}, async (call) => {
    for (const q of [undefined, '', 'a', '  b  ', 'x'.repeat(101)]) {
      assert.deepEqual(await search(call, q), { status: 400, body: { error: 'bad_query' } }, `q: ${q}`);
    }
    assert.equal((await search(call, 'x'.repeat(100))).status, 200);
    assert.equal((await search(call, 'wach', `Bearer ${'b'.repeat(64)}`)).status, 401);
  }));

// --- ticking an episode seen from Start ---

const post = async (call, path, body, authorization = `Bearer ${TOKEN}`) => {
  const res = await call(path, { authorization }, body);
  return { status: res.status, body: await res.json() };
};

test('done ticks an aired episode seen today, undo takes it back', () =>
  withApp({}, async (call) => {
    const s = show('Tickbar', 'watching', [[1, 1, '2026-11-20', true], [1, 2, '2026-11-29'], [1, 3, '2026-12-20']]);
    const [, second, third] = store.episodesOf(s);
    const done = await post(call, '/api/link/done', { id: second.id });
    assert.equal(done.status, 200);
    assert.deepEqual(done.body.undo, { id: second.id, status: 'watching' });
    assert.ok(Array.isArray(done.body.episodes));
    assert.deepEqual([store.episodeById(second.id).watched, store.episodeById(second.id).watched_on], [true, TODAY]);
    // Already seen, not aired yet, not there, no id: no
    for (const id of [second.id, third.id, 999999, '1', undefined]) {
      assert.deepEqual(await post(call, '/api/link/done', { id }), { status: 400, body: { error: 'bad_episode' } }, `id: ${id}`);
    }
    const undone = await post(call, '/api/link/undo', { undo: done.body.undo });
    assert.equal(undone.status, 200);
    assert.equal(undone.body.undo, undefined);
    assert.equal(store.episodeById(second.id).watched, false);
    assert.equal(store.getSeries(s, TODAY).status, 'watching');
    assert.equal((await post(call, '/api/link/done', { id: second.id }, `Bearer ${'b'.repeat(64)}`)).status, 401);
  }));

test('the last episode of an ended show finishes it; undo puts the status back', () =>
  withApp({}, async (call) => {
    const s = show('Endet', 'watching', [[1, 1, '2026-11-20', true], [1, 2, '2026-11-28']], { tmdb_status: 'Ended' });
    const last = store.episodesOf(s)[1];
    const done = await post(call, '/api/link/done', { id: last.id });
    assert.equal(store.getSeries(s, TODAY).status, 'finished');
    await post(call, '/api/link/undo', { undo: done.body.undo });
    assert.equal(store.getSeries(s, TODAY).status, 'watching');
  }));

test('undo on a finished show that still runs keeps it finished', () =>
  withApp({}, async (call) => {
    const s = show('Läuft weiter', 'finished', [[1, 1, '2025-05-01', true], [2, 1, '2026-11-25'], [2, 2, '2026-12-09']]);
    const ep = store.episodesOf(s)[1];
    const done = await post(call, '/api/link/done', { id: ep.id });
    assert.equal(store.getSeries(s, TODAY).status, 'finished');
    await post(call, '/api/link/undo', { undo: done.body.undo });
    assert.deepEqual([store.episodeById(ep.id).watched, store.getSeries(s, TODAY).status], [false, 'finished']);
  }));

// --- Termine's calendar ---

const calendar = async (call, query, authorization = `Bearer ${TOKEN}`) => {
  const res = await call(`/api/link/calendar${query}`, { authorization });
  return { status: res.status, body: await res.json() };
};

test('calendar: unseen episodes of the shows you follow and watchlist films coming out, by day', async () => {
  const show1 = show('Kalender', 'watching', [[1, 1, '2027-03-01', true], [1, 2, '2027-03-08'], [0, 1, '2027-03-09'], [1, 3, '2027-04-30']]);
  show('Kalender gemerkt', 'watchlist', [[1, 1, '2027-03-05']]);
  show('Kalender vorbei', 'finished', [[1, 1, '2027-03-06']], { tmdb_status: 'Ended' });
  const film = store.insertFilm({ title: 'Kinostart', release_date: '2027-03-04', director: 'Greta Gerwig', status: 'watchlist' });
  store.insertFilm({ title: 'Schon gesehen', release_date: '2027-03-04', status: 'watched' });
  store.insertFilm({ title: 'Nur ein Jahr', release_date: '2027', status: 'watchlist' });
  const ep = store.episodesOf(show1).find((e) => e.season === 1 && e.number === 2);
  await withApp({}, async (call) => {
    const { status, body } = await calendar(call, '?from=2027-03-01&to=2027-03-31');
    assert.equal(status, 200);
    assert.deepEqual(body.events, [
      { id: `film-${film}`, title: 'Kinostart', date: '2027-03-04', time: null, detail: 'Film · Greta Gerwig', kind: 'film', path: `/filme/${film}` },
      { id: `ep-${ep.id}`, title: 'Kalender', date: '2027-03-08', time: null, detail: 'S1 E2 · Kalender 1x2', kind: 'episode', path: `/serien/${show1}` },
    ]);
    assert.deepEqual((await calendar(call, '?from=2027-03-02&to=2027-03-03')).body, { events: [] });
  });
});

test('calendar: a bad or too long range is a 400; the token is still the key', () =>
  withApp({}, async (call) => {
    for (const q of ['', '?from=2027-03-01', '?from=2027-03-10&to=2027-03-01', '?from=2027-02-30&to=2027-03-01', '?from=2027-01-01&to=2027-06-01', '?from=heute&to=morgen']) {
      assert.deepEqual(await calendar(call, q), { status: 400, body: { error: 'bad_range' } }, q);
    }
    assert.equal((await calendar(call, '?from=2027-01-01&to=2027-05-01')).status, 200);
    assert.equal((await calendar(call, '?from=2027-01-01&to=2027-01-02', `Bearer ${'b'.repeat(64)}`)).status, 401);
  }));
