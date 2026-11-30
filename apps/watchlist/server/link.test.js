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
const { createApp, mountAccount } = await import('./kit/http.js');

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
  for (const e of items) assert.deepEqual(Object.keys(e), ['show_id', 'show', 'season', 'episode', 'title', 'air_date', 'aired', 'poster', 'path']);
  assert.deepEqual(items[1], {
    show_id: fresh, show: 'Fresh', season: 1, episode: 2, title: 'Fresh 1x2', air_date: '2026-11-28', aired: true, poster: '/posters/s1.jpg', path: `/serien/${fresh}`,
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
async function start({ token = TOKEN } = {}) {
  const app = createApp();
  mountLinkApi(app, { token, episodes: () => store.linkToday(TODAY, { limit: 3 }) });
  mountAccount(app, { auth: createAuth({ users: store.users, cookie: 'watchlist_session' }), users: store.users });
  app.get('/api/series', (req, res) => res.json([]));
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
