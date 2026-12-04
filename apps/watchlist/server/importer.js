// Brings Watcharr entries into Watchlist (see watcharr.js for how they map), and the titles of
// a Letterboxd or IMDb export (csv.js). Each title is fetched from TMDB. Running it again doesn't
// add anything twice: titles already in Watchlist only get the watches and episodes they don't
// have yet, and a rating or notes where you have none. Statuses you set in Watchlist stay, except
// that a film on your watchlist that gets a watch counts as watched (as when you add one here).

import * as store from './db.js';
import { addFilm, addSeries } from './catalog.js';
import { findByImdb, findFilm } from './tmdb.js';
import { isAired } from './progress.js';
import { episodesToTick, fromWatcharr } from './watcharr.js';

const emptyCounts = () => ({ added: 0, updated: 0, unchanged: 0 });

function fillIn(item, m) {
  const out = {};
  if (item.rating == null && m.rating) out.rating = m.rating;
  if (!item.notes && m.notes) out.notes = m.notes;
  return out;
}

async function importFilm(m) {
  let id = store.filmByTmdbId(m.tmdbId);
  if (!id) {
    id = await addFilm(m.tmdbId, { status: m.status, rating: m.rating, notes: m.notes }, { createdAt: m.createdAt });
    for (const day of m.watches) store.addWatch(id, day);
    return 'added';
  }
  const film = store.getFilm(id);
  const known = new Set(film.watches.map((w) => w.watched_on));
  let changed = false;
  for (const day of m.watches) {
    // An undated watch only for a film without any
    if (day ? known.has(day) : film.watches.length) continue;
    store.addWatch(id, day);
    changed = true;
  }
  const fill = fillIn(film, m);
  if (changed && film.status === 'watchlist') fill.status = 'watched';
  if (Object.keys(fill).length) {
    store.updateFilm(id, fill);
    changed = true;
  }
  return changed ? 'updated' : 'unchanged';
}

async function importSeries(m) {
  let id = store.seriesByTmdbId(m.tmdbId);
  let result = 'unchanged';
  if (!id) {
    id = await addSeries(m.tmdbId, { status: m.status, rating: m.rating, notes: m.notes }, { createdAt: m.createdAt });
    result = 'added';
  } else {
    const fill = fillIn(store.getSeries(id, store.localDate()), m);
    if (Object.keys(fill).length) {
      store.updateSeries(id, fill);
      result = 'updated';
    }
  }
  const ticks = episodesToTick(m, store.episodesOf(id), store.localDate());
  if (ticks.length) {
    store.tickEpisodes(id, ticks);
    if (result === 'unchanged') result = 'updated';
  }
  return result;
}

// entries: Watcharr's export (an array). onProgress({ done, total, current }) after each title.
// → { films: { added, updated, unchanged }, series: {…}, games, skipped: [{ title, reason }], failed: [{ title, error }] }
export async function importWatcharr(entries, { onProgress = () => {} } = {}) {
  if (!Array.isArray(entries)) throw Object.assign(new Error('not a Watcharr export'), { code: 'not_watcharr' });
  const report = { films: emptyCounts(), series: emptyCounts(), games: 0, skipped: [], failed: [] };
  const mapped = entries.map(fromWatcharr);
  const total = mapped.length;
  for (const [i, m] of mapped.entries()) {
    onProgress({ done: i, total, current: m.title || null });
    if (m.skip) {
      if (m.skip === 'game') report.games++;
      else if (m.skip !== 'deleted') report.skipped.push({ title: m.title || null, reason: m.skip });
      continue;
    }
    try {
      const result = m.mode === 'films' ? await importFilm(m) : await importSeries(m);
      report[m.mode][result]++;
    } catch (err) {
      // Without a working TMDB connection nothing else will work either
      if (['tmdb_not_configured', 'tmdb_login_failed'].includes(err.code)) throw err;
      report.failed.push({ title: m.title, error: err.code || err.message });
    }
  }
  onProgress({ done: total, total, current: null });
  return report;
}


// --- Letterboxd and IMDb (csv.js) ---

// A series from IMDb: rated means seen, so it's added as finished with every aired episode
// ticked (when is not known), as when you add a series as finished here
async function importImdbSeries(m) {
  let id = store.seriesByTmdbId(m.tmdbId);
  if (id) {
    const fill = fillIn(store.getSeries(id, store.localDate()), m);
    if (!Object.keys(fill).length) return 'unchanged';
    store.updateSeries(id, fill);
    return 'updated';
  }
  const status = m.status === 'watched' ? 'finished' : 'watchlist';
  id = await addSeries(m.tmdbId, { status, rating: m.rating });
  if (status === 'finished') {
    const today = store.localDate();
    store.setWatched(id, store.episodesOf(id).filter((e) => e.season > 0 && isAired(e, today)).map((e) => e.id), true, null);
  }
  return 'added';
}

// parsed: what fromCsv (csv.js) made of the file. find: TMDB's lookups (tests pass their own).
// → the same report as importWatcharr
export async function importList(parsed, { onProgress = () => {}, find = { findByImdb, findFilm } } = {}) {
  const report = { films: emptyCounts(), series: emptyCounts(), games: 0, skipped: [...(parsed.skipped || [])], failed: [] };
  const total = parsed.entries.length;
  for (const [i, e] of parsed.entries.entries()) {
    onProgress({ done: i, total, current: e.title || null });
    try {
      const hit = e.imdbId ? await find.findByImdb(e.imdbId) : { mode: 'films', tmdbId: await find.findFilm(e.title, e.year) };
      if (!hit?.tmdbId) {
        report.skipped.push({ title: e.year ? `${e.title} (${e.year})` : e.title, reason: 'not_on_tmdb' });
        continue;
      }
      const m = { ...e, tmdbId: hit.tmdbId };
      if (hit.mode === 'series') report.series[await importImdbSeries(m)]++;
      else {
        // Seen without a day: one watch without a date, as when you add a film as seen
        const watches = m.status === 'watched' && !m.watches.length ? [null] : m.watches;
        report.films[await importFilm({ ...m, watches })]++;
      }
    } catch (err) {
      if (['tmdb_not_configured', 'tmdb_login_failed'].includes(err.code)) throw err;
      report.failed.push({ title: e.title, error: err.code || err.message });
    }
  }
  onProgress({ done: total, total, current: null });
  return report;
}
