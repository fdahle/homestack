// Restoring a backup (POST /api/restore, db.js restoreAll): what GET /api/export.json gave comes back
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'watchlist-restore-'));
const store = await import('./db.js');
const { FILM_STATUSES, SERIES_STATUSES, isPartialDate } = await import('./titles.js');

const exported = () => JSON.parse(JSON.stringify({ app: 'watchlist', exportedAt: store.now(), ...store.exportAll() }));
const restore = (data) => store.restoreAll(data, { statuses: { films: FILM_STATUSES, series: SERIES_STATUSES }, isPartialDate });

test('a backup comes back as it was exported: titles, watches, seen episodes; the same titles keep their posters', () => {
  const film = store.insertFilm({ tmdb_id: 10, title: 'Arrival', genres: ['Sci-Fi'], cast_names: ['Amy Adams'], countries: ['US'], poster_file: 'arrival.jpg',
    status: 'watched', rating: 9, notes: 'zweimal' });
  store.addWatch(film, '2017');
  store.addWatch(film, '2026-11-20');
  store.insertFilm({ title: 'Heimvideo', status: 'watchlist' });
  const show = store.insertSeries({ tmdb_id: 20, title: 'Dark', seasons: [{ number: 1, episode_count: 3 }], poster_file: 'dark.jpg', status: 'watching', shuffle: 0 });
  store.saveEpisodes(show, [1, 2, 3].map((number) => ({ season: 1, number, name: `Folge ${number}`, air_date: '2017-12-01' })));
  const [e1, e2] = store.episodesOf(show);
  store.setWatched(show, [e1.id], true, '2026-11-01');
  store.setWatched(show, [e2.id], true, null);
  const backup = exported();

  const emptied = restore({ app: 'watchlist' });
  assert.deepEqual(emptied.removedPosters.sort(), ['arrival.jpg', 'dark.jpg']);
  const { films, series, fetch } = restore(backup);
  assert.deepEqual([films, series], [2, 1]);
  assert.deepEqual(exported().films, backup.films);
  assert.deepEqual(exported().series, backup.series);
  assert.deepEqual(fetch.map((f) => f.mode).sort(), ['films', 'series'], 'from TMDB and new here: poster and episodes again');
  assert.deepEqual(store.episodesOf(show).map((e) => [e.number, e.watched]), [[1, true], [2, true]], 'the seen episodes, until TMDB adds the rest');

  // Once more, over itself: the same titles, so posters and episode lists stay
  store.updateFilm(film, { poster_file: 'arrival2.jpg' }, { touch: false });
  store.saveEpisodes(show, [1, 2, 3].map((number) => ({ season: 1, number, name: `Folge ${number}` })));
  const again = restore(backup);
  assert.deepEqual(again.removedPosters, []);
  assert.deepEqual(again.fetch, []);
  assert.equal(store.getFilm(film).poster_file, 'arrival2.jpg');
  assert.deepEqual(store.episodesOf(show).map((e) => [e.number, e.watched]), [[1, true], [2, true], [3, false]]);
  assert.deepEqual(exported().series, backup.series);
});

test('a broken backup changes nothing', () => {
  const before = exported();
  const [film] = before.films;
  const [show] = before.series;
  const base = { app: 'watchlist', films: before.films, series: before.series };
  assert.throws(() => restore({ ...base, app: 'regal' }), { code: 'not_a_backup' });
  assert.throws(() => restore({ ...base, films: [{ ...film, status: 'watching' }] }), { code: 'bad_backup', detail: 'films 1: status' });
  assert.throws(() => restore({ ...base, films: [{ ...film, watches: ['gestern'] }] }), { detail: 'films 1: watches' });
  assert.throws(() => restore({ ...base, series: [{ ...show, watched: [{ season: 1 }] }] }), { detail: 'series 1: watched' });
  assert.throws(() => restore({ ...base, series: [{ ...show, title: null }] }), { code: 'bad_backup' });
  assert.deepEqual(exported().films, before.films);
  assert.deepEqual(exported().series, before.series);
});
