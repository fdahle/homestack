import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { broken, checkBackup, cleanRow, columnsOf, listOf, replaceRows, restoring } from './kit/backup.js';
import { createUserStore } from './kit/users.js';
import { byEpisode, isEnded, nextEpisode, shuffleSeed, summary } from './progress.js';

export const DATA_DIR = process.env.DATA_DIR || './data';
export const POSTER_DIR = join(DATA_DIR, 'posters');
mkdirSync(POSTER_DIR, { recursive: true });

export const db = new DatabaseSync(join(DATA_DIR, 'watchlist.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  -- Films and series are kept apart on purpose: two tables, two libraries.
  -- tmdb_id NULL = entered by hand. genres, cast_names, networks: JSON arrays of names.
  -- countries: where it comes from, JSON array of ISO codes ('US', 'DE'); NULL = not looked up yet.
  -- tmdb_poster: TMDB's poster path; poster_file: the copy in posters/;
  -- poster_source: 'tmdb' (downloaded) or 'photo' (your own, never replaced).
  -- providers: where to stream it in the chosen country (JSON, from TMDB/JustWatch), as of providers_at.
  -- rating: 1–10, shown as half stars.
  -- recommended_by, watched_with: JSON [{ id, name }], people from People; the name is kept so
  -- it still shows without People.

  -- status: watchlist, watched, dropped. runtime in minutes.
  -- collection_id, collection_name: the series of films it belongs to on TMDB ("Harry Potter");
  -- 0 = none, NULL = not looked up yet (films added before Watchlist kept it, see catalog.js).
  CREATE TABLE IF NOT EXISTS films (
    id INTEGER PRIMARY KEY,
    tmdb_id INTEGER UNIQUE,
    title TEXT NOT NULL,
    original_title TEXT,
    tagline TEXT,
    overview TEXT,
    release_date TEXT,
    runtime INTEGER,
    genres TEXT NOT NULL DEFAULT '[]',
    director TEXT,
    cast_names TEXT NOT NULL DEFAULT '[]',
    countries TEXT,
    tmdb_poster TEXT,
    poster_file TEXT,
    poster_source TEXT,
    providers TEXT,
    providers_at TEXT,
    status TEXT NOT NULL DEFAULT 'watchlist',
    rating INTEGER,
    notes TEXT,
    collection_id INTEGER,
    collection_name TEXT,
    recommended_by TEXT NOT NULL DEFAULT '[]',
    watched_with TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS films_status ON films (status);

  -- Each time you watched a film. watched_on: 'YYYY', 'YYYY-MM' or 'YYYY-MM-DD', NULL = don't know when.
  CREATE TABLE IF NOT EXISTS film_watches (
    id INTEGER PRIMARY KEY,
    film_id INTEGER NOT NULL REFERENCES films (id) ON DELETE CASCADE,
    watched_on TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS film_watches_film ON film_watches (film_id);

  -- status: watchlist, watching, paused, finished, dropped.
  -- tmdb_status: TMDB's 'Returning Series', 'Ended', 'Canceled', 'In Production', …
  -- seasons: JSON [{ number, name, air_date, episode_count }] without specials.
  -- episode_runtime: minutes, for episodes TMDB has no runtime for.
  -- refreshed_at: when TMDB's data was last fetched (shows still running are fetched daily).
  -- overviews_at: when the episodes' descriptions were last fetched (NULL: never, for shows
  -- added before Watchlist kept them; opening a season fetches them, see catalog.js).
  -- shuffle: 0 = you watch it in order; from 1 on in random order, and the number is the draw
  -- (it counts up when you ask for another episode, see progress.js).
  -- spoilers: 1 = blur the descriptions of episodes you haven't seen, 0 = show them,
  -- NULL = as the general setting says (hide_spoilers in settings).
  -- specials: 1 = TMDB's specials (season 0) are fetched too; they never count towards progress.
  -- rewatch: 0 the first time through; from 1 on, which time you watch it again (see startRewatch).
  CREATE TABLE IF NOT EXISTS series (
    id INTEGER PRIMARY KEY,
    tmdb_id INTEGER UNIQUE,
    title TEXT NOT NULL,
    original_title TEXT,
    tagline TEXT,
    overview TEXT,
    first_air_date TEXT,
    last_air_date TEXT,
    tmdb_status TEXT,
    genres TEXT NOT NULL DEFAULT '[]',
    creators TEXT,
    networks TEXT NOT NULL DEFAULT '[]',
    cast_names TEXT NOT NULL DEFAULT '[]',
    countries TEXT,
    episode_runtime INTEGER,
    seasons TEXT NOT NULL DEFAULT '[]',
    next_air_date TEXT,
    tmdb_poster TEXT,
    poster_file TEXT,
    poster_source TEXT,
    providers TEXT,
    providers_at TEXT,
    status TEXT NOT NULL DEFAULT 'watchlist',
    rating INTEGER,
    notes TEXT,
    refreshed_at TEXT,
    overviews_at TEXT,
    shuffle INTEGER NOT NULL DEFAULT 0,
    spoilers INTEGER,
    specials INTEGER NOT NULL DEFAULT 0,
    rewatch INTEGER NOT NULL DEFAULT 0,
    recommended_by TEXT NOT NULL DEFAULT '[]',
    watched_with TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS series_status ON series (status);

  -- The episodes of a series (from TMDB, or numbered by hand) and whether you saw them.
  -- watched_on: 'YYYY-MM-DD' when you ticked it, NULL when that isn't known (imports).
  -- overview: TMDB's description; sent only for an opened season, not with the series.
  CREATE TABLE IF NOT EXISTS episodes (
    id INTEGER PRIMARY KEY,
    series_id INTEGER NOT NULL REFERENCES series (id) ON DELETE CASCADE,
    season INTEGER NOT NULL,
    number INTEGER NOT NULL,
    name TEXT,
    air_date TEXT,
    runtime INTEGER,
    overview TEXT,
    watched INTEGER NOT NULL DEFAULT 0,
    watched_on TEXT,
    UNIQUE (series_id, season, number)
  );

  -- Episodes seen on an earlier time through a series (run 0 the first time, 1 the first rewatch, …),
  -- kept when you start watching it again so the stats still count them. watched_on as in episodes.
  CREATE TABLE IF NOT EXISTS past_watches (
    id INTEGER PRIMARY KEY,
    series_id INTEGER NOT NULL REFERENCES series (id) ON DELETE CASCADE,
    run INTEGER NOT NULL,
    season INTEGER NOT NULL,
    number INTEGER NOT NULL,
    watched_on TEXT
  );
  CREATE INDEX IF NOT EXISTS past_watches_series ON past_watches (series_id);
`);

// Columns added after the first version
for (const name of ['films', 'series']) {
  const columns = db.prepare(`PRAGMA table_info(${name})`).all().map((c) => c.name);
  if (!columns.includes('countries')) db.exec(`ALTER TABLE ${name} ADD COLUMN countries TEXT`);
  if (name === 'series' && !columns.includes('shuffle')) db.exec('ALTER TABLE series ADD COLUMN shuffle INTEGER NOT NULL DEFAULT 0');
  if (name === 'series' && !columns.includes('overviews_at')) db.exec('ALTER TABLE series ADD COLUMN overviews_at TEXT');
  if (name === 'series' && !columns.includes('spoilers')) db.exec('ALTER TABLE series ADD COLUMN spoilers INTEGER');
  if (name === 'series' && !columns.includes('specials')) db.exec('ALTER TABLE series ADD COLUMN specials INTEGER NOT NULL DEFAULT 0');
  if (name === 'series' && !columns.includes('rewatch')) db.exec('ALTER TABLE series ADD COLUMN rewatch INTEGER NOT NULL DEFAULT 0');
  if (name === 'films' && !columns.includes('collection_id')) db.exec('ALTER TABLE films ADD COLUMN collection_id INTEGER; ALTER TABLE films ADD COLUMN collection_name TEXT');
  for (const column of ['recommended_by', 'watched_with']) {
    if (!columns.includes(column)) db.exec(`ALTER TABLE ${name} ADD COLUMN ${column} TEXT NOT NULL DEFAULT '[]'`);
  }
}
if (!db.prepare('PRAGMA table_info(episodes)').all().some((c) => c.name === 'overview')) db.exec('ALTER TABLE episodes ADD COLUMN overview TEXT');

export const now = () => new Date().toISOString();

// SQLITE_CONSTRAINT_UNIQUE: a row that is already there (two requests adding the same at once)
export const isUniqueError = (err) => err?.errcode === 2067;

// 'YYYY-MM-DD' in the server's time zone (TZ), not UTC
export function localDate(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Accounts and settings (users, settings tables)
export const users = createUserStore(db);

// --- shared by films and series ---

function table(name, columns, jsonColumns) {
  const toRow = (fields) => {
    const row = {};
    for (const [k, v] of Object.entries(fields)) {
      if (!columns.includes(k) || v === undefined) continue;
      row[k] = jsonColumns.includes(k) ? (v == null && k === 'providers' ? null : JSON.stringify(v ?? [])) : v;
    }
    return row;
  };
  const fromRow = (row) => {
    if (!row) return row;
    const item = { ...row };
    for (const k of jsonColumns) item[k] = row[k] == null ? (k === 'providers' ? null : []) : JSON.parse(row[k]);
    return item;
  };
  return {
    fromRow,
    insert(fields, createdAt = null) {
      const row = toRow(fields);
      const keys = Object.keys(row);
      const t = now();
      const { lastInsertRowid } = db.prepare(`INSERT INTO ${name} (${keys.join(', ')}, created_at, updated_at) VALUES (${keys.map(() => '?').join(', ')}, ?, ?)`)
        .run(...Object.values(row), createdAt || t, t);
      return Number(lastInsertRowid);
    },
    update(id, fields, { touch = true } = {}) {
      const row = toRow(fields);
      const keys = Object.keys(row);
      if (!keys.length) return;
      // touch: false for TMDB's updates, so "recently changed" means changed by you
      const sets = keys.map((k) => `${k} = ?`);
      const values = Object.values(row);
      if (touch) {
        sets.push('updated_at = ?');
        values.push(now());
      }
      db.prepare(`UPDATE ${name} SET ${sets.join(', ')} WHERE id = ?`).run(...values, id);
    },
    remove: (id) => db.prepare(`DELETE FROM ${name} WHERE id = ?`).run(id).changes > 0,
    byTmdbId: (tmdbId) => db.prepare(`SELECT id FROM ${name} WHERE tmdb_id = ?`).get(tmdbId)?.id ?? null,
    // TMDB id → our id, for marking search results that are already in the library
    idsByTmdbId(tmdbIds) {
      if (!tmdbIds.length) return new Map();
      const rows = db.prepare(`SELECT id, tmdb_id FROM ${name} WHERE tmdb_id IN (${tmdbIds.map(() => '?').join(',')})`).all(...tmdbIds);
      return new Map(rows.map((r) => [r.tmdb_id, r.id]));
    },
  };
}

// --- films ---

const FILM_JSON = ['genres', 'cast_names', 'countries', 'providers', 'recommended_by', 'watched_with'];
const films = table('films', [
  'tmdb_id', 'title', 'original_title', 'tagline', 'overview', 'release_date', 'runtime', 'genres', 'director', 'cast_names',
  'countries', 'tmdb_poster', 'poster_file', 'poster_source', 'providers', 'providers_at', 'status', 'rating', 'notes',
  'collection_id', 'collection_name', 'recommended_by', 'watched_with',
], FILM_JSON);

export const insertFilm = films.insert;
export const updateFilm = films.update;
export const deleteFilm = films.remove;
export const filmByTmdbId = films.byTmdbId;
export const filmIdsByTmdbId = films.idsByTmdbId;

// The streaming services a title is on with a subscription or for free (their names), from the
// offers kept with it: for "my streaming services" (settings) in the library and the picker
const STREAM_KINDS = ['flatrate', 'free'];
export function streamProviders(providers) {
  if (!providers) return [];
  const parsed = typeof providers === 'string' ? JSON.parse(providers) : providers;
  const names = new Set();
  for (const kind of STREAM_KINDS) {
    for (const p of parsed?.[kind] || []) if (p?.name) names.add(p.name);
  }
  return [...names];
}

// Every streaming service any title is on (subscription or free), the most common first:
// what "my streaming services" in the settings offers. → [{ name, logo, count }]
export function listProviders() {
  const byName = new Map();
  const rows = [
    ...db.prepare('SELECT providers FROM films WHERE providers IS NOT NULL').all(),
    ...db.prepare('SELECT providers FROM series WHERE providers IS NOT NULL').all(),
  ];
  for (const r of rows) {
    const parsed = JSON.parse(r.providers);
    const seen = new Set();
    for (const kind of STREAM_KINDS) {
      for (const p of parsed?.[kind] || []) {
        if (!p?.name || seen.has(p.name)) continue;
        seen.add(p.name);
        const known = byName.get(p.name);
        if (known) {
          known.count += 1;
          known.logo ||= p.logo || null;
        } else byName.set(p.name, { name: p.name, logo: p.logo || null, count: 1 });
      }
    }
  }
  return [...byName.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

// The list leaves out the long texts; watch_dates are for the stats
export const listFilms = () => db.prepare(`
  SELECT f.id, f.tmdb_id, f.title, f.original_title, f.release_date, f.runtime, f.genres, f.director, f.cast_names,
    f.countries, f.poster_file, f.providers, f.status, f.rating, f.collection_id, f.collection_name, f.recommended_by, f.watched_with,
    f.created_at, f.updated_at,
    (SELECT COUNT(*) FROM film_watches w WHERE w.film_id = f.id) AS watch_count,
    (SELECT MAX(watched_on) FROM film_watches w WHERE w.film_id = f.id) AS last_watched,
    (SELECT json_group_array(watched_on) FROM film_watches w WHERE w.film_id = f.id AND watched_on IS NOT NULL) AS watch_dates
  FROM films f ORDER BY f.title COLLATE NOCASE`).all()
  .map((r) => ({ ...films.fromRow({ ...r, providers: null }), stream_providers: streamProviders(r.providers), watch_dates: JSON.parse(r.watch_dates || '[]') }));

// Undated watches first (they are the oldest, as a rule), then by date
export const watchesOf = (filmId) => db.prepare(`SELECT id, watched_on, created_at FROM film_watches WHERE film_id = ?
  ORDER BY watched_on IS NOT NULL, watched_on, id`).all(filmId);

export function getFilm(id) {
  const film = films.fromRow(db.prepare('SELECT * FROM films WHERE id = ?').get(id));
  if (!film) return film;
  const watches = watchesOf(id);
  // The other films of its TMDB collection that are in the library, in the order they came out
  const collection = film.collection_id ? db.prepare(`SELECT id, title, release_date, poster_file, status FROM films
    WHERE collection_id = ? AND id != ? ORDER BY release_date IS NULL, release_date, title COLLATE NOCASE`).all(film.collection_id, id) : [];
  return {
    ...film,
    collection_films: collection,
    stream_providers: streamProviders(film.providers),
    watches,
    watch_count: watches.length,
    last_watched: watches.map((w) => w.watched_on).filter(Boolean).sort().pop() || null,
  };
}

export function addWatch(filmId, watchedOn) {
  const { lastInsertRowid } = db.prepare('INSERT INTO film_watches (film_id, watched_on, created_at) VALUES (?, ?, ?)').run(filmId, watchedOn ?? null, now());
  return Number(lastInsertRowid);
}
export const updateWatch = (filmId, watchId, watchedOn) =>
  db.prepare('UPDATE film_watches SET watched_on = ? WHERE id = ? AND film_id = ?').run(watchedOn ?? null, watchId, filmId).changes > 0;
// Deleting the last watch of a watched film moves it back to the watchlist so it isn't counted as an undated watch
export function deleteWatch(filmId, watchId) {
  const deleted = db.prepare('DELETE FROM film_watches WHERE id = ? AND film_id = ?').run(watchId, filmId).changes > 0;
  if (!deleted) return false;
  const remaining = db.prepare('SELECT COUNT(*) AS n FROM film_watches WHERE film_id = ?').get(filmId).n;
  if (remaining === 0) {
    db.prepare("UPDATE films SET status = 'watchlist', updated_at = ? WHERE id = ? AND status = 'watched'").run(now(), filmId);
  }
  touchFilm(filmId);
  return true;
}
export const touchFilm = (id) => db.prepare('UPDATE films SET updated_at = ? WHERE id = ?').run(now(), id);

// --- series ---

const SERIES_JSON = ['genres', 'networks', 'cast_names', 'countries', 'seasons', 'providers', 'recommended_by', 'watched_with'];
const seriesTable = table('series', [
  'tmdb_id', 'title', 'original_title', 'tagline', 'overview', 'first_air_date', 'last_air_date', 'tmdb_status', 'genres', 'creators',
  'networks', 'cast_names', 'countries', 'episode_runtime', 'seasons', 'next_air_date', 'tmdb_poster', 'poster_file', 'poster_source',
  'providers', 'providers_at', 'status', 'rating', 'notes', 'refreshed_at', 'overviews_at', 'shuffle', 'spoilers', 'specials', 'rewatch',
  'recommended_by', 'watched_with',
], SERIES_JSON);

export const insertSeries = seriesTable.insert;
export const updateSeries = seriesTable.update;
export const deleteSeries = seriesTable.remove;
export const seriesByTmdbId = seriesTable.byTmdbId;
export const seriesIdsByTmdbId = seriesTable.idsByTmdbId;
export const touchSeries = (id) => db.prepare('UPDATE series SET updated_at = ? WHERE id = ?').run(now(), id);
// Another random episode up next, for a show you watch in random order (false for one in order)
export const drawAgain = (id) => db.prepare('UPDATE series SET shuffle = shuffle + 1 WHERE id = ? AND shuffle > 0').run(id).changes > 0;

const EPISODE_COLUMNS = 'id, series_id, season, number, name, air_date, runtime, watched, watched_on';
const episodeFromRow = (r) => ({ ...r, watched: Boolean(r.watched) });
export const episodeById = (id) => {
  const row = db.prepare(`SELECT ${EPISODE_COLUMNS} FROM episodes WHERE id = ?`).get(id);
  return row ? episodeFromRow(row) : null;
};
export const episodesOf = (seriesId) => db.prepare(`SELECT ${EPISODE_COLUMNS} FROM episodes WHERE series_id = ? ORDER BY season, number`).all(seriesId).map(episodeFromRow);

function allEpisodesBySeries() {
  const bySeries = new Map();
  for (const r of db.prepare(`SELECT ${EPISODE_COLUMNS} FROM episodes ORDER BY series_id, season, number`).all()) {
    if (!bySeries.has(r.series_id)) bySeries.set(r.series_id, []);
    bySeries.get(r.series_id).push(episodeFromRow(r));
  }
  return bySeries;
}

const LIST_SERIES = `SELECT id, tmdb_id, title, original_title, first_air_date, last_air_date, tmdb_status, genres, creators, networks,
  cast_names, countries, episode_runtime, next_air_date, poster_file, providers, status, rating, shuffle, rewatch, recommended_by, watched_with,
  created_at, updated_at FROM series ORDER BY title COLLATE NOCASE`;

const withSummary = (s, episodes, today) => ({ ...s, ...summary(episodes, today, { manual: !s.tmdb_id, runtime: s.episode_runtime, random: shuffleSeed(s) }) });

// What earlier times through a series add to the stats: { series id → { episodes, minutes, years } },
// the runtime of each episode as it is now (or the series' typical one)
function pastBySeries() {
  const out = new Map();
  const rows = db.prepare(`SELECT p.series_id, p.watched_on, COALESCE(e.runtime, s.episode_runtime, 0) AS runtime FROM past_watches p
    JOIN series s ON s.id = p.series_id
    LEFT JOIN episodes e ON e.series_id = p.series_id AND e.season = p.season AND e.number = p.number`).all();
  for (const r of rows) {
    if (!out.has(r.series_id)) out.set(r.series_id, { episodes: 0, minutes: 0, years: {} });
    const past = out.get(r.series_id);
    past.episodes++;
    past.minutes += r.runtime;
    if (r.watched_on) past.years[r.watched_on.slice(0, 4)] = (past.years[r.watched_on.slice(0, 4)] || 0) + 1;
  }
  return out;
}
const noPast = { episodes: 0, minutes: 0, years: {} };

// The library: each series with its progress (no episode lists); past: what earlier times
// through it add to the stats
export function listSeries(today) {
  const episodes = allEpisodesBySeries();
  const past = pastBySeries();
  return db.prepare(LIST_SERIES).all().map((r) => ({
    ...withSummary(seriesTable.fromRow({ ...r, seasons: null, providers: null }), episodes.get(r.id) || [], today),
    stream_providers: streamProviders(r.providers),
    past: past.get(r.id) || noPast,
  }));
}

// For the up next page: each series with its episodes
export function seriesWithEpisodes(today) {
  const episodes = allEpisodesBySeries();
  return db.prepare(LIST_SERIES).all().map((r) => {
    const eps = episodes.get(r.id) || [];
    return {
      ...withSummary(seriesTable.fromRow({ ...r, seasons: null, providers: null }), eps, today),
      stream_providers: streamProviders(r.providers),
      episodes: eps,
    };
  });
}

export function getSeries(id, today) {
  const s = seriesTable.fromRow(db.prepare('SELECT * FROM series WHERE id = ?').get(id));
  if (!s) return s;
  const episodes = episodesOf(id);
  const past = db.prepare('SELECT COUNT(*) AS n FROM past_watches WHERE series_id = ?').get(id).n;
  return { ...withSummary(s, episodes, today), stream_providers: streamProviders(s.providers), past_episodes: past, episodes };
}

// Watching a series again: the episodes seen so far are kept for the stats (past_watches, as
// this time through), every episode is unseen again and the series is one you are watching.
// Specials stay as they are. → how many episodes were put aside (0: none seen, nothing changed)
export function startRewatch(seriesId) {
  const show = db.prepare('SELECT rewatch FROM series WHERE id = ?').get(seriesId);
  if (!show) return 0;
  db.exec('BEGIN');
  try {
    const { changes } = db.prepare(`INSERT INTO past_watches (series_id, run, season, number, watched_on)
      SELECT series_id, ?, season, number, watched_on FROM episodes WHERE series_id = ? AND season > 0 AND watched = 1`).run(show.rewatch, seriesId);
    if (changes) {
      db.prepare('UPDATE episodes SET watched = 0, watched_on = NULL WHERE series_id = ? AND season > 0').run(seriesId);
      db.prepare("UPDATE series SET rewatch = rewatch + 1, status = 'watching', updated_at = ? WHERE id = ?").run(now(), seriesId);
    }
    db.exec('COMMIT');
    return Number(changes);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// Takes TMDB's episode list: new episodes are added, known ones get their new names and
// dates, and episodes TMDB no longer has go away unless you have seen them. A description
// stays when TMDB's answer has none (its English one may just not have come through).
export function saveEpisodes(seriesId, episodes) {
  const upsert = db.prepare(`INSERT INTO episodes (series_id, season, number, name, air_date, runtime, overview) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (series_id, season, number) DO UPDATE SET name = excluded.name, air_date = excluded.air_date, runtime = excluded.runtime,
      overview = COALESCE(excluded.overview, episodes.overview)`);
  const keep = new Set(episodes.map((e) => `${e.season}x${e.number}`));
  db.exec('BEGIN');
  try {
    for (const e of episodes) upsert.run(seriesId, e.season, e.number, e.name ?? null, e.air_date ?? null, e.runtime ?? null, e.overview ?? null);
    const del = db.prepare('DELETE FROM episodes WHERE id = ?');
    for (const e of episodesOf(seriesId)) if (!e.watched && !keep.has(`${e.season}x${e.number}`)) del.run(e.id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// The descriptions of one season's episodes: { episode id: text }, only those that have one
export const seasonOverviews = (seriesId, season) => Object.fromEntries(db.prepare(`SELECT id, overview FROM episodes
  WHERE series_id = ? AND season = ? AND overview IS NOT NULL`).all(seriesId, season).map((r) => [r.id, r.overview]));

// Descriptions fetched later for episodes already there (by season and number); the show
// counts as done even where TMDB has none, so they aren't asked for every time.
export function saveOverviews(seriesId, episodes) {
  const update = db.prepare('UPDATE episodes SET overview = COALESCE(?, overview) WHERE series_id = ? AND season = ? AND number = ?');
  db.exec('BEGIN');
  try {
    for (const e of episodes) update.run(e.overview ?? null, seriesId, e.season, e.number);
    db.prepare('UPDATE series SET overviews_at = ? WHERE id = ?').run(now(), seriesId);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// Ticks or unticks episodes. watchedOn: the date to note (NULL = not known); an episode
// that is already ticked keeps its date.
export function setWatched(seriesId, episodeIds, watched, watchedOn = null) {
  if (!episodeIds.length) return 0;
  const marks = episodeIds.map(() => '?').join(',');
  const sql = watched
    ? `UPDATE episodes SET watched = 1, watched_on = ? WHERE series_id = ? AND watched = 0 AND id IN (${marks})`
    : `UPDATE episodes SET watched = 0, watched_on = NULL WHERE series_id = ? AND watched = 1 AND id IN (${marks})`;
  const args = watched ? [watchedOn, seriesId, ...episodeIds] : [seriesId, ...episodeIds];
  return Number(db.prepare(sql).run(...args).changes);
}

// Changes or clears the watch date of an episode already marked as watched
export const updateEpisodeDate = (seriesId, episodeId, watchedOn) =>
  db.prepare('UPDATE episodes SET watched_on = ? WHERE id = ? AND series_id = ? AND watched = 1').run(watchedOn ?? null, episodeId, seriesId).changes > 0;

// Ticks episodes with a date each (imports): [{ id, on }]
export function tickEpisodes(seriesId, ticks) {
  const update = db.prepare('UPDATE episodes SET watched = 1, watched_on = ? WHERE id = ? AND series_id = ? AND watched = 0');
  db.exec('BEGIN');
  try {
    for (const { id, on } of ticks) update.run(on ?? null, id, seriesId);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// A season of numbered episodes, for series entered by hand
export function addSeason(seriesId, count) {
  const season = (db.prepare('SELECT MAX(season) AS n FROM episodes WHERE series_id = ?').get(seriesId).n || 0) + 1;
  const insert = db.prepare('INSERT INTO episodes (series_id, season, number) VALUES (?, ?, ?)');
  for (let n = 1; n <= count; n++) insert.run(seriesId, season, n);
  return season;
}

// Removes the last season of a series entered by hand
export function removeLastSeason(seriesId) {
  const season = db.prepare('SELECT MAX(season) AS n FROM episodes WHERE series_id = ?').get(seriesId).n;
  if (season) db.prepare('DELETE FROM episodes WHERE series_id = ? AND season = ?').run(seriesId, season);
}

// --- Start's "Heute" (link.js) ---

// 'YYYY-MM-DD' n days on (or back); at noon UTC, so a change to summer time can't skip a day
function addDays(date, n) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// For each show you follow (as on the up next page: watching, or paused or finished while it's
// still running), at most one episode: the next one to watch if it aired in the last `days`
// (new), else the first unseen one airing from today on, within `days`. Today's count as aired.
// New ones first, latest first; then what's coming, soonest first. Shows entered by hand have
// no dates, so they never show up here.
export function linkToday(today, { days = 7, limit = 8 } = {}) {
  const from = addDays(today, -days);
  const until = addDays(today, days);
  const items = [];
  const shows = db.prepare(`SELECT id, title, status, tmdb_status, poster_file FROM series
    WHERE status IN ('watching', 'paused', 'finished')`).all();
  for (const s of shows) {
    if (s.status !== 'watching' && isEnded(s.tmdb_status)) continue;
    const episodes = episodesOf(s.id);
    const next = nextEpisode(episodes, today);
    const ep = next?.air_date >= from ? next : episodes
      .filter((e) => e.season > 0 && !e.watched && e.air_date && e.air_date >= today && e.air_date <= until)
      .sort((a, b) => a.air_date.localeCompare(b.air_date) || byEpisode(a, b))[0];
    if (!ep) continue;
    items.push({
      id: ep.id, show_id: s.id, show: s.title, season: ep.season, episode: ep.number, title: ep.name ?? null,
      air_date: ep.air_date, aired: ep.air_date <= today,
      // App-relative, as the frontend has them: the poster behind the login, the show's page
      poster: s.poster_file ? `/posters/${s.poster_file}` : null,
      path: `/serien/${s.id}`,
    });
  }
  items.sort((a, b) => (b.aired - a.aired)
    || (a.aired ? b.air_date.localeCompare(a.air_date) : a.air_date.localeCompare(b.air_date))
    || a.show.localeCompare(b.show));
  return items.slice(0, limit);
}

// --- Termine's calendar (GET /api/link/calendar) ---

// Between `from` and `to` (days, both included): the unseen episodes of the shows you follow (as
// for Start: watching, or paused or finished while still running) on the day they air, and the
// films on your watchlist on the day they come out, where TMDB knows the day.
// → { events: [{ id: 'ep-<episode id>' | 'film-<film id>', title, date, time: null, detail, kind, path }] }
export function linkCalendar(from, to) {
  const rows = db.prepare(`
    SELECT e.id, e.series_id, e.season, e.number, e.name, e.air_date, s.title AS show_title, s.status, s.tmdb_status
    FROM episodes e
    JOIN series s ON s.id = e.series_id
    WHERE e.season > 0 AND e.watched = 0 AND e.air_date >= ? AND e.air_date <= ?
      AND s.status IN ('watching', 'paused', 'finished')
    ORDER BY e.air_date, s.title COLLATE NOCASE, e.season, e.number
    LIMIT 500
  `).all(from, to);
  const events = [];
  for (const r of rows) {
    if (r.status !== 'watching' && isEnded(r.tmdb_status)) continue;
    const code = `S${r.season} E${r.number}`;
    events.push({
      id: `ep-${r.id}`,
      title: r.show_title,
      date: r.air_date,
      time: null,
      detail: r.name ? `${code} · ${r.name}` : code,
      kind: 'episode',
      path: `/serien/${r.series_id}`,
    });
  }
  const films = db.prepare(`SELECT id, title, release_date, director FROM films
    WHERE status = 'watchlist' AND length(release_date) = 10 AND release_date >= ? AND release_date <= ?
    ORDER BY release_date, title COLLATE NOCASE LIMIT 200`).all(from, to);
  for (const f of films) {
    events.push({
      id: `film-${f.id}`,
      title: f.title,
      date: f.release_date,
      time: null,
      detail: f.director ? `Film · ${f.director}` : 'Film',
      kind: 'film',
      path: `/filme/${f.id}`,
    });
  }
  events.sort((a, b) => a.date.localeCompare(b.date));
  return { events };
}

// --- for Start's search (GET /api/link/search) ---

// Lower case, without accents and umlauts (Müller → muller, ß → ss), for matching
export const fold = (s) => String(s ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/ß/g, 'ss');

// How well `text` matches the folded query q: 0 it starts with it, 1 a word in it does,
// 2 it's somewhere in it, null not at all
function matchRank(text, q) {
  const t = fold(text);
  const first = t.indexOf(q);
  if (first < 0) return null;
  if (first === 0) return 0;
  for (let at = first; at >= 0; at = t.indexOf(q, at + 1)) if (!/[\p{L}\p{N}]/u.test(t[at - 1])) return 1;
  return 2;
}

// The first `limit` rows (in the app's own order) that match `query`, best first: the title
// starts with it, a word in it does, it's in the title, only another field has it.
// title(row), also(row) → the other texts, hit(row) → what Start gets. → { hits, more }
function rankHits(rows, query, { title, also, hit }, limit = 6) {
  const q = fold(query).trim();
  if (!q) return { hits: [], more: 0 };
  const found = [];
  for (const row of rows) {
    const rank = matchRank(title(row), q) ?? (also(row).some((s) => fold(s).includes(q)) ? 3 : null);
    if (rank !== null) found.push({ rank, row });
  }
  found.sort((a, b) => a.rank - b.rank); // stable: ties keep the app's order
  return { hits: found.slice(0, limit).map((f) => hit(f.row)), more: Math.max(0, found.length - limit) };
}

// Films and series by title and original title, together in the order of their titles.
// id: 'film-<id>' or 'series-<id>' (the two are numbered apart); detail: the year and which it is.
export function searchTitles(query, limit = 6) {
  const rows = db.prepare(`SELECT 'film' AS kind, id, title, original_title, release_date AS date, poster_file FROM films
    UNION ALL SELECT 'series' AS kind, id, title, original_title, first_air_date AS date, poster_file FROM series
    ORDER BY title COLLATE NOCASE, kind, id`).all();
  return rankHits(rows, query, {
    title: (r) => r.title,
    also: (r) => [r.original_title],
    hit: (r) => ({
      id: `${r.kind}-${r.id}`,
      title: r.title,
      detail: [r.date?.slice(0, 4), r.kind === 'film' ? 'Film' : 'Serie'].filter(Boolean).join(' · '),
      path: r.kind === 'film' ? `/filme/${r.id}` : `/serien/${r.id}`,
      // App-relative, as in linkToday: the poster behind the login
      ...(r.poster_file ? { image: `/posters/${r.poster_file}` } : {}),
    }),
  }, limit);
}

// Shows that may still get episodes and whose TMDB data is older than `before`
export const seriesToRefresh = (before) => db.prepare(`SELECT id, tmdb_id, title FROM series
  WHERE tmdb_id IS NOT NULL AND (tmdb_status IS NULL OR tmdb_status NOT IN ('Ended', 'Canceled'))
  AND (refreshed_at IS NULL OR refreshed_at < ?) ORDER BY refreshed_at`).all(before);

// Titles from TMDB whose countries haven't been looked up yet (added before Watchlist kept them)
export const titlesWithoutCountries = () => [
  ...db.prepare('SELECT id, tmdb_id, title FROM films WHERE tmdb_id IS NOT NULL AND countries IS NULL').all().map((r) => ({ ...r, mode: 'films' })),
  ...db.prepare('SELECT id, tmdb_id, title FROM series WHERE tmdb_id IS NOT NULL AND countries IS NULL').all().map((r) => ({ ...r, mode: 'series' })),
];

// Films from TMDB whose collection hasn't been looked up yet (added before Watchlist kept it)
export const filmsWithoutCollection = () => db.prepare('SELECT id, tmdb_id, title FROM films WHERE tmdb_id IS NOT NULL AND collection_id IS NULL').all();

// The streaming country changed: every title's offers are for the old one. Without a date
// they count as stale, so a title's page fetches new ones when it's opened.
export function forgetProviders() {
  db.exec('UPDATE films SET providers = NULL, providers_at = NULL');
  db.exec('UPDATE series SET providers = NULL, providers_at = NULL');
}

// --- export ---

const withoutFiles = ({ poster_file, poster_source, tmdb_poster, ...item }) => item;

export const exportAll = () => ({
  films: db.prepare('SELECT * FROM films ORDER BY title COLLATE NOCASE').all().map(films.fromRow)
    .map((f) => ({ ...withoutFiles(f), watches: watchesOf(f.id).map((w) => w.watched_on) })),
  series: db.prepare('SELECT * FROM series ORDER BY title COLLATE NOCASE').all().map(seriesTable.fromRow)
    .map((s) => ({
      ...withoutFiles(s),
      watched: episodesOf(s.id).filter((e) => e.watched).sort(byEpisode).map((e) => ({ season: e.season, episode: e.number, on: e.watched_on })),
      // Episodes seen on earlier times through it (see startRewatch)
      past: db.prepare('SELECT run, season, number, watched_on FROM past_watches WHERE series_id = ? ORDER BY run, season, number').all(s.id)
        .map((p) => ({ run: p.run, season: p.season, episode: p.number, on: p.watched_on })),
    })),
});

// POST /api/restore: a file from exportAll put back. Afterwards the films and series are exactly
// the file's, with its ids (Start links to them), how often you watched each film and which
// episodes you saw. A title that is still the same one here (the same TMDB title, or by hand
// with the same name) keeps its poster and its episode list; the others come back without, for
// the server to fetch from TMDB. statuses: { films, series } (titles.js), partialDate: its check.
// → { films, series, removedPosters, fetch: [{ mode, id }] (from TMDB, without a poster or episodes) }
export function restoreAll(data, { statuses, isPartialDate }) {
  checkBackup(data, 'watchlist');
  const same = (old, row) => (old.tmdb_id ?? null) === (row.tmdb_id ?? null) && (old.tmdb_id != null || old.title === row.title);
  const date = (v) => v === null || (typeof v === 'string' && isPartialDate(v));
  const rowsOf = (key, jsonColumns, allowed) => {
    const columns = columnsOf(db, key);
    return listOf(data, key).map((item, i) => {
      const { poster_file, poster_source, tmdb_poster, ...rest } = item;
      const row = cleanRow(columns, key, rest, i, { json: jsonColumns });
      const bad = (what) => broken(`${key} ${i + 1}: ${what}`);
      if (row.status !== undefined && !allowed.includes(row.status)) throw bad('status');
      if (row.rating != null && !(row.rating >= 1 && row.rating <= 10)) throw bad('rating');
      return row;
    });
  };
  const films = rowsOf('films', FILM_JSON, statuses.films);
  const series = rowsOf('series', SERIES_JSON, statuses.series);
  // How often each film was watched, and which episodes were seen
  const watches = listOf(data, 'films').map((f, i) => {
    const list = f.watches ?? [];
    if (!Array.isArray(list) || !list.every(date)) throw broken(`films ${i + 1}: watches`);
    return list;
  });
  const seen = listOf(data, 'series').map((s, i) => {
    const list = s.watched ?? [];
    const episode = (e) => e && Number.isSafeInteger(e.season) && e.season >= 0 && Number.isSafeInteger(e.episode) && e.episode >= 0 && (e.on == null || date(e.on));
    if (!Array.isArray(list) || !list.every(episode)) throw broken(`series ${i + 1}: watched`);
    const past = s.past ?? [];
    if (!Array.isArray(past) || !past.every((e) => episode(e) && Number.isSafeInteger(e.run) && e.run >= 0)) throw broken(`series ${i + 1}: past`);
    return { list, past };
  });
  const result = restoring(db, () => {
    const f = replaceRows(db, 'films', films, { same });
    const s = replaceRows(db, 'series', series, { same });
    const addWatch = db.prepare('INSERT INTO film_watches (film_id, watched_on, created_at) VALUES (?, ?, ?)');
    films.forEach((film, i) => {
      db.prepare('DELETE FROM film_watches WHERE film_id = ?').run(film.id);
      for (const on of watches[i]) addWatch.run(film.id, on, now());
    });
    const tick = db.prepare(`INSERT INTO episodes (series_id, season, number, watched, watched_on) VALUES (?, ?, ?, 1, ?)
      ON CONFLICT (series_id, season, number) DO UPDATE SET watched = 1, watched_on = excluded.watched_on`);
    const addPast = db.prepare('INSERT INTO past_watches (series_id, run, season, number, watched_on) VALUES (?, ?, ?, ?, ?)');
    series.forEach((show, i) => {
      db.prepare('UPDATE episodes SET watched = 0, watched_on = NULL WHERE series_id = ?').run(show.id);
      for (const e of seen[i].list) tick.run(show.id, e.season, e.episode, e.on ?? null);
      db.prepare('DELETE FROM past_watches WHERE series_id = ?').run(show.id);
      for (const e of seen[i].past) addPast.run(show.id, e.run, e.season, e.episode, e.on ?? null);
    });
    db.exec('DELETE FROM past_watches WHERE series_id NOT IN (SELECT id FROM series)');
    return { f, s };
  });
  const fromTmdb = (mode, rows, added) => rows.filter((r) => r.tmdb_id != null && added.has(r.id)).map((r) => ({ mode, id: r.id }));
  return {
    films: films.length,
    series: series.length,
    removedPosters: [...result.f.removed, ...result.s.removed].map((r) => r.poster_file).filter(Boolean),
    fetch: [...fromTmdb('films', films, result.f.added), ...fromTmdb('series', series, result.s.added)],
  };
}
