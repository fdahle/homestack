// The database's own rules: watches and episode dates, rewatching a series, collections,
// streaming services, and an import into titles already there (no TMDB needed for those)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir = mkdtempSync(join(tmpdir(), 'watchlist-db-'));
process.env.DATA_DIR = dataDir;
const store = await import('./db.js');
const { importList } = await import('./importer.js');

after(() => {
  store.db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const TODAY = '2026-12-04';

test("deleting a film's last watch puts it back on the watchlist, so it isn't counted as seen without a date", () => {
  const film = store.insertFilm({ title: 'Einmal', status: 'watched' });
  const watch = store.addWatch(film, '2026-11-01');
  assert.ok(store.deleteWatch(film, watch));
  assert.deepEqual([store.getFilm(film).status, store.getFilm(film).watch_count], ['watchlist', 0]);
  // With another watch left, or dropped, it stays
  const twice = store.insertFilm({ title: 'Zweimal', status: 'watched' });
  store.addWatch(twice, '2020');
  store.deleteWatch(twice, store.addWatch(twice, '2026-11-01'));
  assert.equal(store.getFilm(twice).status, 'watched');
  assert.equal(store.deleteWatch(twice, 999999), false);
});

test("an episode's watch date can be changed or cleared, only once it's ticked", () => {
  const show = store.insertSeries({ title: 'Nachholen', status: 'watching', tmdb_id: 501 });
  store.saveEpisodes(show, [1, 2].map((number) => ({ season: 1, number, air_date: '2010-01-01' })));
  const [e1, e2] = store.episodesOf(show);
  store.setWatched(show, [e1.id], true, null); // caught up: no date, so no year in the stats
  assert.deepEqual(store.getSeries(show, TODAY).years, {});
  assert.ok(store.updateEpisodeDate(show, e1.id, '2015'));
  assert.deepEqual(store.getSeries(show, TODAY).years, { 2015: 1 });
  assert.ok(store.updateEpisodeDate(show, e1.id, null));
  assert.equal(store.episodeById(e1.id).watched_on, null);
  assert.equal(store.updateEpisodeDate(show, e2.id, '2015'), false);
});

test('watching a series again keeps the episodes seen so far for the stats', async () => {
  const show = store.insertSeries({ title: 'Nochmal', status: 'finished', tmdb_id: 502, episode_runtime: 30 });
  store.saveEpisodes(show, [[1, 1, 45], [1, 2, null], [0, 1, null]].map(([season, number, runtime]) => ({ season, number, runtime, air_date: '2019-01-01' })));
  const episodes = store.episodesOf(show);
  store.setWatched(show, episodes.map((e) => e.id), true, '2024-05-01');
  assert.equal(store.startRewatch(show), 2);
  const s = store.getSeries(show, TODAY);
  assert.deepEqual([s.status, s.rewatch, s.watched, s.past_episodes], ['watching', 1, 0, 2]);
  assert.equal(store.episodesOf(show).find((e) => e.season === 0).watched, true); // specials stay
  const listed = store.listSeries(TODAY).find((x) => x.id === show);
  assert.deepEqual(listed.past, { episodes: 2, minutes: 75, years: { 2024: 2 } });
  // Nothing seen this time: nothing to put aside
  assert.equal(store.startRewatch(show), 0);
  assert.equal(store.getSeries(show, TODAY).rewatch, 1);
  // The export has them, and a restore brings them back
  const backup = JSON.parse(JSON.stringify({ app: 'watchlist', ...store.exportAll() }));
  assert.deepEqual(backup.series.find((x) => x.id === show).past.map((p) => [p.run, p.season, p.episode, p.on]), [[0, 1, 1, '2024-05-01'], [0, 1, 2, '2024-05-01']]);
  const { FILM_STATUSES, SERIES_STATUSES, isPartialDate } = await import('./titles.js');
  const restore = (data) => store.restoreAll(data, { statuses: { films: FILM_STATUSES, series: SERIES_STATUSES }, isPartialDate });
  store.db.exec('DELETE FROM past_watches');
  restore(backup);
  assert.deepEqual(store.listSeries(TODAY).find((x) => x.id === show).past, { episodes: 2, minutes: 75, years: { 2024: 2 } });
  assert.throws(() => restore({ ...backup, series: [{ ...backup.series[0], past: [{ season: 1, episode: 1 }] }] }), /past/);
  restore({ app: 'watchlist' });
  assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM past_watches').get().n, 0);
});

test('the other films of a collection in the library, in the order they came out', () => {
  const a = store.insertFilm({ title: 'Teil 2', release_date: '2003-05-15', collection_id: 2344, collection_name: 'Matrix' });
  const b = store.insertFilm({ title: 'Teil 1', release_date: '1999-03-31', collection_id: 2344, collection_name: 'Matrix' });
  const c = store.insertFilm({ title: 'Teil 3', release_date: '2003-11-05', collection_id: 2344, collection_name: 'Matrix' });
  store.insertFilm({ title: 'Allein', collection_id: 0 });
  assert.deepEqual(store.getFilm(a).collection_films.map((f) => f.id), [b, c]);
  assert.deepEqual(store.getFilm(store.insertFilm({ title: 'Ohne' })).collection_films, []);
});

test('streaming services: subscription and free, by name, the most common first', () => {
  const offer = (flatrate, free = []) => ({ link: null, flatrate: flatrate.map((name, i) => ({ id: i + 1, name, logo: `/${name}.png` })), free, rent: [{ id: 9, name: 'Leihladen' }], buy: [] });
  store.insertFilm({ title: 'Stream 1', providers: offer(['Netflix', 'Disney Plus']) });
  store.insertFilm({ title: 'Stream 2', providers: offer(['Netflix']) });
  store.insertSeries({ title: 'Stream 3', providers: offer([], [{ id: 5, name: 'ARD Mediathek' }]) });
  assert.deepEqual(store.listProviders().map((p) => [p.name, p.count]), [['Netflix', 2], ['ARD Mediathek', 1], ['Disney Plus', 1]]);
  assert.deepEqual(store.listFilms().find((f) => f.title === 'Stream 1').stream_providers, ['Netflix', 'Disney Plus']);
  assert.deepEqual(store.streamProviders(null), []);
});

test('an import into films already there adds only new watches and fills in the rating; a watched one leaves the watchlist', async () => {
  const known = store.insertFilm({ tmdb_id: 603, title: 'Matrix', status: 'watchlist' });
  const seen = store.insertFilm({ tmdb_id: 604, title: 'Reloaded', status: 'watched', rating: 6 });
  store.addWatch(seen, '2020-01-01');
  const find = { findFilm: async (title) => ({ Matrix: 603, Reloaded: 604 })[title] ?? null, findByImdb: async () => null };
  const parsed = {
    source: 'letterboxd',
    skipped: [],
    entries: [
      { title: 'Matrix', year: 1999, status: 'watched', rating: 9, watches: ['2024-01-02'], notes: null },
      { title: 'Reloaded', year: 2003, status: 'watched', rating: 4, watches: [], notes: null },
      { title: 'Unbekannt', year: 2001, status: 'watched', rating: null, watches: [], notes: null },
    ],
  };
  const report = await importList(parsed, { find });
  assert.deepEqual(report.films, { added: 0, updated: 1, unchanged: 1 });
  assert.deepEqual(report.skipped, [{ title: 'Unbekannt (2001)', reason: 'not_on_tmdb' }]);
  const matrix = store.getFilm(known);
  assert.deepEqual([matrix.status, matrix.rating, matrix.watches.map((w) => w.watched_on)], ['watched', 9, ['2024-01-02']]);
  // Its rating stays; seen without a day adds nothing to a film that has watches
  assert.deepEqual([store.getFilm(seen).rating, store.getFilm(seen).watch_count], [6, 1]);
  // Again: nothing twice
  assert.deepEqual((await importList(parsed, { find })).films, { added: 0, updated: 0, unchanged: 2 });
});
