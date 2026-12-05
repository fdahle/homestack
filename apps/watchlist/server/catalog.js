// Adding and refreshing titles from TMDB, posters included. Used by the routes,
// the daily refresh and the Watcharr import.

import { unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import * as store from './db.js';
import { refreshedStatus } from './progress.js';
import { countries, fetchImage, movieCollection, movieDetails, seasonEpisodes, tvDetails, watchProviders } from './tmdb.js';

// --- posters ---

// The file's ending decides the type /posters sends, so it follows the picture's real
// type (as told by its bytes); only JPEG, PNG and WebP are ever stored.
const EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

export async function savePoster(prefix, buffer, type = 'image/jpeg') {
  const ext = EXTENSIONS[type];
  if (!ext) throw new Error(`Not a poster type: ${type}`);
  const file = `${prefix}-${randomBytes(6).toString('hex')}.${ext}`;
  await writeFile(join(store.POSTER_DIR, file), buffer);
  return file;
}

export async function removePoster(file) {
  if (file) await unlink(join(store.POSTER_DIR, file)).catch(() => {});
}

const KINDS = {
  films: { get: (id) => store.getFilm(id), update: store.updateFilm, prefix: 'f' },
  series: { get: (id) => store.getSeries(id, store.localDate()), update: store.updateSeries, prefix: 's' },
};

// Downloads TMDB's poster of a title, unless it has your own photo
export async function fetchTmdbPoster(mode, id) {
  const kind = KINDS[mode];
  const item = kind.get(id);
  if (!item?.tmdb_poster || item.poster_source === 'photo') return;
  let file;
  try {
    const { type, data } = await fetchImage(item.tmdb_poster, 'w500');
    file = await savePoster(`${kind.prefix}${id}`, data, type);
  } catch (err) {
    console.warn(`Poster for ${mode} ${id}: ${err.message}`);
    return;
  }
  // Asked again after the download: a photo taken, the title deleted or a newer poster meanwhile wins
  const current = kind.get(id);
  if (!current || current.poster_source === 'photo' || current.tmdb_poster !== item.tmdb_poster) return removePoster(file);
  kind.update(id, { poster_file: file, poster_source: 'tmdb' }, { touch: false });
  await removePoster(current.poster_file);
}

// --- films ---

// fields: your entries (status, rating, notes); createdAt: keep an imported date
export async function addFilm(tmdbId, fields = {}, { createdAt = null } = {}) {
  const details = await movieDetails(tmdbId);
  const id = store.insertFilm({ ...details, providers_at: store.now(), ...fields }, createdAt);
  await fetchTmdbPoster('films', id);
  return id;
}

// Fetches the film's TMDB data again. Your own entries stay.
export async function refreshFilm(film) {
  const details = await movieDetails(film.tmdb_id);
  store.updateFilm(film.id, { ...details, providers_at: store.now() }, { touch: false });
  if (details.tmdb_poster !== film.tmdb_poster || !film.poster_file) await fetchTmdbPoster('films', film.id);
}

// --- series ---

export async function addSeries(tmdbId, fields = {}, { createdAt = null } = {}) {
  const { series, episodes } = await tvDetails(tmdbId);
  const t = store.now();
  const id = store.insertSeries({ ...series, providers_at: t, refreshed_at: t, overviews_at: t, ...fields }, createdAt);
  store.saveEpisodes(id, episodes);
  await fetchTmdbPoster('series', id);
  return id;
}

// The specials (season 0) come along when the series says so (series.specials)
export async function refreshSeries(s) {
  const { series, episodes } = await tvDetails(s.tmdb_id, { specials: Boolean(s.specials) });
  if (!KINDS.series.get(s.id)) return; // deleted while TMDB answered
  const t = store.now();
  store.updateSeries(s.id, { ...series, providers_at: t, refreshed_at: t, overviews_at: t }, { touch: false });
  store.saveEpisodes(s.id, episodes);
  // New episodes (or the show's end) may move it on, as ticking does
  const today = store.localDate();
  const current = store.getSeries(s.id, today);
  const status = refreshedStatus(current, current.episodes, today);
  if (status) store.updateSeries(s.id, { status }, { touch: false });
  if (series.tmdb_poster !== s.tmdb_poster || !s.poster_file) await fetchTmdbPoster('series', s.id);
}

// The episodes' descriptions, for a show added before Watchlist kept them: fetched once,
// when you first open one of its seasons. Two seasons opened at once share the request.
const fetchingOverviews = new Map(); // series id → promise
export function fetchOverviews(s) {
  if (!fetchingOverviews.has(s.id)) {
    const run = seasonEpisodes(s.tmdb_id, s.seasons.map((x) => x.number))
      .then((episodes) => store.saveOverviews(s.id, episodes))
      .finally(() => fetchingOverviews.delete(s.id));
    fetchingOverviews.set(s.id, run);
  }
  return fetchingOverviews.get(s.id);
}

// Just the streaming offers
export async function refreshProviders(mode, item) {
  const providers = await watchProviders(mode, item.tmdb_id);
  KINDS[mode].update(item.id, { providers, providers_at: store.now() }, { touch: false });
}

// --- countries for titles added before Watchlist kept them (once, in the background) ---

export async function fillMissingCountries() {
  const due = store.titlesWithoutCountries();
  let filled = 0;
  for (const item of due) {
    try {
      KINDS[item.mode].update(item.id, { countries: await countries(item.mode, item.tmdb_id) }, { touch: false });
      filled++;
    } catch (err) {
      // Gone from TMDB: no countries. Anything else (no network, wrong token): the next start tries again.
      if (err.code === 'not_found') KINDS[item.mode].update(item.id, { countries: [] }, { touch: false });
      else {
        console.warn(`Countries of "${item.title}": ${err.message}`);
        break;
      }
    }
  }
  if (filled) console.log(`Looked up the countries of ${filled} titles on TMDB`);
}

// --- collections of films added before Watchlist kept them (once, in the background) ---

export async function fillMissingCollections() {
  let filled = 0;
  for (const film of store.filmsWithoutCollection()) {
    try {
      store.updateFilm(film.id, await movieCollection(film.tmdb_id), { touch: false });
      filled++;
    } catch (err) {
      // As for the countries: gone from TMDB means none; anything else stops until the next start
      if (err.code === 'not_found') store.updateFilm(film.id, { collection_id: 0 }, { touch: false });
      else {
        console.warn(`Collection of "${film.title}": ${err.message}`);
        break;
      }
    }
  }
  if (filled) console.log(`Looked up the collections of ${filled} films on TMDB`);
}

// --- the daily refresh of shows that may still get episodes ---

const DAY = 86_400_000;
let refreshing = false;

export async function refreshRunningSeries() {
  if (refreshing) return;
  refreshing = true;
  try {
    // A little less than a day, so the hourly check doesn't drift past a whole day
    const due = store.seriesToRefresh(new Date(Date.now() - DAY + 3_600_000).toISOString());
    for (const s of due) {
      const current = store.getSeries(s.id, store.localDate());
      if (!current) continue; // deleted since the list was made
      try {
        await refreshSeries(current);
      } catch (err) {
        console.warn(`Refreshing "${s.title}": ${err.message}`);
        // Gone from TMDB: try again tomorrow. Anything else (no network, wrong token): stop, next hour tries again.
        if (err.code === 'not_found') store.updateSeries(s.id, { refreshed_at: store.now() }, { touch: false });
        else break;
      }
    }
    if (due.length) console.log(`Refreshed ${due.length} running series from TMDB`);
  } finally {
    refreshing = false;
  }
}
