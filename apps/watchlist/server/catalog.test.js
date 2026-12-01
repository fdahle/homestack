// Refreshing series and downloading posters against a fresh database in a temp folder,
// with TMDB's answers made up (no network)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir = mkdtempSync(join(tmpdir(), 'watchlist-catalog-'));
Object.assign(process.env, { DATA_DIR: dataDir, TMDB_TOKEN: 'test-token', TMDB_API_KEY: '' });

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200)]);
// Per test: what happens while TMDB answers about a show (by its TMDB id), or sends a picture
let onShow = () => {};
let onImage = () => {};
const shows = new Map(); // tmdb id → episodes [{ number, air_date, overview, en }] (en: the English description)
const languages = []; // the language of each request about a show
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = new URL(url);
  if (u.hostname === 'image.tmdb.org') {
    await onImage(u);
    return new Response(JPEG);
  }
  if (u.hostname !== 'api.themoviedb.org') throw new Error(`unexpected request to ${u.hostname}`);
  const tmdbId = Number(u.pathname.split('/')[3]);
  await onShow(tmdbId);
  const english = u.searchParams.get('language') === 'en-US';
  languages.push(u.searchParams.get('language'));
  const episodes = shows.get(tmdbId) || [];
  const body = {
    id: tmdbId, name: `Show ${tmdbId}`, status: 'Returning Series', poster_path: `/p${tmdbId}.jpg`,
    seasons: [{ season_number: 1, episode_count: episodes.length }],
    'season/1': { episodes: episodes.map((e) => ({ season_number: 1, episode_number: e.number, air_date: e.air_date, overview: (english ? e.en : e.overview) || '' })) },
  };
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
};

const store = await import('./db.js');
const { fetchOverviews, fetchTmdbPoster, refreshRunningSeries } = await import('./catalog.js');

test.after(() => {
  globalThis.fetch = realFetch;
  store.db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const today = store.localDate();
const addShow = (tmdbId, status, episodes) => {
  shows.set(tmdbId, episodes);
  const id = store.insertSeries({ tmdb_id: tmdbId, title: `Show ${tmdbId}`, status, tmdb_status: 'Returning Series' });
  store.saveEpisodes(id, episodes.map((e) => ({ season: 1, number: e.number, air_date: e.air_date })));
  return id;
};

test('the daily refresh: a show deleted meanwhile is skipped, the rest still come; a finished show with a new episode is watched again', async () => {
  const a = addShow(101, 'watching', [{ number: 1, air_date: '2020-01-01' }]);
  const b = addShow(102, 'watching', [{ number: 1, air_date: '2020-01-01' }]);
  const c = addShow(103, 'finished', [{ number: 1, air_date: '2020-01-01' }]);
  store.setWatched(c, store.episodesOf(c).map((e) => e.id), true, today);
  // A new episode of C aired today
  shows.get(103).push({ number: 2, air_date: today });
  onShow = (tmdbId) => {
    if (tmdbId === 101) store.deleteSeries(b);
  };
  await refreshRunningSeries();
  onShow = () => {};
  assert.ok(store.getSeries(a, today).refreshed_at);
  assert.equal(store.getSeries(b, today), undefined);
  const shown = store.getSeries(c, today);
  assert.ok(shown.refreshed_at, 'the one after the deleted show was refreshed too');
  assert.equal(shown.episodes.length, 2);
  assert.equal(shown.status, 'watching');
});

test('a photo taken while TMDB\'s poster downloads stays; the download is thrown away', async () => {
  const id = addShow(201, 'watching', []);
  store.updateSeries(id, { tmdb_poster: '/p201.jpg' });
  onImage = () => store.updateSeries(id, { poster_file: 'mine.jpg', poster_source: 'photo' });
  const before = readdirSync(store.POSTER_DIR).length;
  await fetchTmdbPoster('series', id);
  onImage = () => {};
  const s = store.getSeries(id, today);
  assert.deepEqual([s.poster_file, s.poster_source], ['mine.jpg', 'photo']);
  assert.equal(readdirSync(store.POSTER_DIR).length, before);
});

test('a title deleted while its poster downloads leaves no file behind', async () => {
  const id = addShow(202, 'watching', []);
  store.updateSeries(id, { tmdb_poster: '/p202.jpg' });
  onImage = () => store.deleteSeries(id);
  const before = readdirSync(store.POSTER_DIR).length;
  await fetchTmdbPoster('series', id);
  onImage = () => {};
  assert.equal(readdirSync(store.POSTER_DIR).length, before);
});

test('episode descriptions of an older show: fetched once, German first, English where there is none', async () => {
  const id = addShow(301, 'watching', [
    { number: 1, air_date: '2020-01-01', overview: 'Auf Deutsch', en: 'In English' },
    { number: 2, air_date: '2020-01-08', en: 'Only English' },
    { number: 3, air_date: '2020-01-15' },
  ]);
  store.updateSeries(id, { seasons: [{ number: 1, episode_count: 3 }] });
  const s = store.getSeries(id, today);
  assert.equal(s.overviews_at, null);
  assert.ok(!('overview' in s.episodes[0]), 'the series is sent without the descriptions');
  languages.length = 0;
  await Promise.all([fetchOverviews(s), fetchOverviews(s)]);
  assert.deepEqual(languages, ['de-DE', 'en-US'], 'two seasons opened at once share the requests');
  const [e1, e2] = store.episodesOf(id);
  assert.deepEqual(store.seasonOverviews(id, 1), { [e1.id]: 'Auf Deutsch', [e2.id]: 'Only English' });
  assert.ok(store.getSeries(id, today).overviews_at);
  // A refresh whose English answer doesn't come keeps the English descriptions it had
  shows.get(301)[1].en = '';
  store.saveEpisodes(id, shows.get(301).map((e) => ({ season: 1, number: e.number, air_date: e.air_date, overview: e.overview ?? null })));
  assert.equal(store.seasonOverviews(id, 1)[e2.id], 'Only English');
});
