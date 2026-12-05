import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { broken, checkBackup, cleanRow, columnsOf, insertRow, listOf, replaceRows, restoring } from './kit/backup.js';
import { createUserStore } from './kit/users.js';
import { datesInOrder, isPartialDate } from './games.js';

export const DATA_DIR = process.env.DATA_DIR || './data';
export const COVER_DIR = join(DATA_DIR, 'covers');
mkdirSync(COVER_DIR, { recursive: true });

export const db = new DatabaseSync(join(DATA_DIR, 'checkpoint.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  -- One row per game: what IGDB knows about it, and what you did with it.
  -- igdb_id NULL = entered by hand.
  -- platforms, genres: JSON arrays of names (where it came out, not what you played it on).
  -- hours_main / hours_complete: IGDB's "time to beat" (main story, 100 %).
  -- cover_source: 'igdb' (downloaded) or 'photo' (your own, never replaced).
  -- status: wishlist, backlog, playing, finished, completed (100 %), dropped.
  -- rating: 1–10, shown as half stars. played_on: JSON array of the platforms you played it on.
  -- started_on / finished_on: 'YYYY', 'YYYY-MM' or 'YYYY-MM-DD', as precise as you remember it.
  -- owned_on: JSON array of the platforms you have it on (or want it on), for a game you
  -- haven't played yet: a Switch game in the backlog isn't one for the PS5.
  -- manual_minutes: your own play time in minutes, overriding Steam's when set.
  -- hours_main_own: 1 when you set hours_main yourself; reloading from IGDB leaves it then.
  -- game_type / parent_igdb_id: IGDB's kind of game ('DLC', 'Expansion', …; NULL for a main
  -- game) and the IGDB game it belongs to, so a DLC sits with its game.
  -- played_with / recommended_by: JSON arrays of people from Contacts ([{ id, name }]); the
  -- name is kept so it still shows without Contacts.
  -- steam_*: the Steam game it is linked to, your play time there in minutes (all, and on a
  -- Steam Deck) and the day you last played it; filled by the Steam sync (steam.js).
  CREATE TABLE IF NOT EXISTS games (
    id INTEGER PRIMARY KEY,
    igdb_id INTEGER UNIQUE,
    name TEXT NOT NULL,
    slug TEXT,
    igdb_url TEXT,
    summary TEXT,
    release_date TEXT,
    platforms TEXT NOT NULL DEFAULT '[]',
    genres TEXT NOT NULL DEFAULT '[]',
    developer TEXT,
    franchise TEXT,
    hours_main REAL,
    hours_complete REAL,
    igdb_cover_id TEXT,
    cover_file TEXT,
    cover_source TEXT,
    status TEXT NOT NULL DEFAULT 'backlog',
    rating INTEGER,
    played_on TEXT,
    owned_on TEXT,
    started_on TEXT,
    finished_on TEXT,
    notes TEXT,
    manual_minutes INTEGER,
    hours_main_own INTEGER NOT NULL DEFAULT 0,
    game_type TEXT,
    parent_igdb_id INTEGER,
    played_with TEXT,
    recommended_by TEXT,
    steam_appid INTEGER UNIQUE,
    steam_minutes INTEGER,
    steam_deck_minutes INTEGER,
    steam_last_played TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS games_status ON games (status);

  -- Earlier playthroughs of a game: when you play it again, the run before is kept here, with
  -- how it ended (status: finished, completed or dropped), its days, where you played it
  -- (platform: the names, separated by commas) and the rating you had given then.
  CREATE TABLE IF NOT EXISTS playthroughs (
    id INTEGER PRIMARY KEY,
    game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    status TEXT,
    started_on TEXT,
    finished_on TEXT,
    platform TEXT,
    rating INTEGER,
    notes TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS playthroughs_game ON playthroughs (game_id, id);

  -- Your Steam library as the last sync saw it. A game in Checkpoint points here with
  -- games.steam_appid; the rest wait on the Steam page until you bring them in or hide them.
  -- igdb_id: the IGDB game for it (NULL: IGDB doesn't know it), looked up on igdb_checked.
  CREATE TABLE IF NOT EXISTS steam_games (
    appid INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    minutes INTEGER NOT NULL DEFAULT 0,
    deck_minutes INTEGER NOT NULL DEFAULT 0,
    last_played TEXT,
    igdb_id INTEGER,
    igdb_checked TEXT,
    hidden INTEGER NOT NULL DEFAULT 0,
    seen_at TEXT NOT NULL
  );
`);

export const now = () => new Date().toISOString();

// SQLITE_CONSTRAINT_UNIQUE: a row that is already there (two requests adding the same at once)
export const isUniqueError = (err) => err?.errcode === 2067;

// 'YYYY-MM-DD' in the server's time zone (TZ), not UTC
export function localDate(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Accounts and settings (users, settings tables)
export const users = createUserStore(db);

// Once per database, counted in user_version:
// 1: played_on was one platform as text; now it's a list, so a game can be played on several
const MIGRATIONS = [
  () => db.exec(`UPDATE games SET played_on = CASE WHEN played_on IS NULL OR trim(played_on) = '' THEN '[]'
    ELSE json_array(trim(played_on)) END`),
  // 2: the Steam columns, for a database from before them (a new one has them already)
  () => {
    const has = new Set(db.prepare('PRAGMA table_info(games)').all().map((c) => c.name));
    for (const [col, type] of [['steam_appid', 'INTEGER'], ['steam_minutes', 'INTEGER'], ['steam_deck_minutes', 'INTEGER'], ['steam_last_played', 'TEXT']]) {
      if (!has.has(col)) db.exec(`ALTER TABLE games ADD COLUMN ${col} ${type}`);
    }
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS games_steam_appid ON games (steam_appid)');
  },
  // 3: your own play time and time to beat, "owned on", DLC with their game, people from Contacts
  () => {
    const has = new Set(db.prepare('PRAGMA table_info(games)').all().map((c) => c.name));
    for (const [col, type] of [['owned_on', 'TEXT'], ['manual_minutes', 'INTEGER'], ['hours_main_own', 'INTEGER NOT NULL DEFAULT 0'],
      ['game_type', 'TEXT'], ['parent_igdb_id', 'INTEGER'], ['played_with', 'TEXT'], ['recommended_by', 'TEXT']]) {
      if (!has.has(col)) db.exec(`ALTER TABLE games ADD COLUMN ${col} ${type}`);
    }
  },
];
for (let v = db.prepare('PRAGMA user_version').get().user_version; v < MIGRATIONS.length; v++) {
  db.exec('BEGIN');
  try {
    MIGRATIONS[v]();
    db.exec(`PRAGMA user_version = ${v + 1}`);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// --- games ---

// Columns that may be written through insertGame/updateGame
const GAME_COLUMNS = [
  'igdb_id', 'name', 'slug', 'igdb_url', 'summary', 'release_date', 'platforms', 'genres', 'developer', 'franchise',
  'hours_main', 'hours_complete', 'igdb_cover_id', 'cover_file', 'cover_source',
  'status', 'rating', 'played_on', 'owned_on', 'started_on', 'finished_on', 'notes', 'manual_minutes', 'hours_main_own',
  'game_type', 'parent_igdb_id', 'played_with', 'recommended_by', 'steam_appid', 'steam_minutes', 'steam_deck_minutes', 'steam_last_played',
];
const JSON_COLUMNS = ['platforms', 'genres', 'played_on', 'owned_on', 'played_with', 'recommended_by'];
// The JSON columns that hold people ([{ id, name }]) rather than names
const PEOPLE_COLUMNS = ['played_with', 'recommended_by'];

function toRow(fields) {
  const row = {};
  for (const [k, v] of Object.entries(fields)) {
    if (!GAME_COLUMNS.includes(k) || v === undefined) continue;
    row[k] = JSON_COLUMNS.includes(k) ? JSON.stringify(v ?? []) : v;
  }
  return row;
}

function fromRow(row) {
  if (!row) return row;
  const game = { ...row };
  for (const k of JSON_COLUMNS) game[k] = JSON.parse(row[k] || '[]');
  return game;
}

// The list leaves out the long catalog summaries
const LIST_COLUMNS = `id, igdb_id, name, release_date, platforms, genres, developer, franchise, hours_main, hours_complete,
  cover_file, status, rating, played_on, owned_on, started_on, finished_on, notes, manual_minutes, game_type, parent_igdb_id,
  played_with, recommended_by, steam_appid, steam_minutes, steam_last_played, created_at, updated_at`;

export const listGames = () => db.prepare(`SELECT ${LIST_COLUMNS} FROM games ORDER BY name COLLATE NOCASE`).all().map(fromRow);
export const allGames = () => db.prepare('SELECT * FROM games').all().map(fromRow);
export const getGame = (id) => fromRow(db.prepare('SELECT * FROM games WHERE id = ?').get(id));
export const gameByIgdbId = (igdbId) => db.prepare('SELECT id FROM games WHERE igdb_id = ?').get(igdbId)?.id ?? null;

// IGDB id → our game id, for marking search results that are already in the library
export function idsByIgdbId(igdbIds) {
  if (!igdbIds.length) return new Map();
  const rows = db.prepare(`SELECT id, igdb_id FROM games WHERE igdb_id IN (${igdbIds.map(() => '?').join(',')})`).all(...igdbIds);
  return new Map(rows.map((r) => [r.igdb_id, r.id]));
}

export function insertGame(fields) {
  const row = toRow(fields);
  const keys = Object.keys(row);
  const t = now();
  const { lastInsertRowid } = db.prepare(`INSERT INTO games (${keys.join(', ')}, created_at, updated_at) VALUES (${keys.map(() => '?').join(', ')}, ?, ?)`)
    .run(...Object.values(row), t, t);
  return Number(lastInsertRowid);
}

// touch: false for changes that aren't yours (the Steam sync, IGDB refresh, background covers), so "recently changed" stays yours
export function updateGame(id, fields, { touch = true } = {}) {
  const row = toRow(fields);
  const keys = Object.keys(row);
  if (!keys.length) return;
  const sets = [...keys.map((k) => `${k} = ?`), ...(touch ? ['updated_at = ?'] : [])];
  db.prepare(`UPDATE games SET ${sets.join(', ')} WHERE id = ?`).run(...Object.values(row), ...(touch ? [now()] : []), id);
}

export const deleteGame = (id) => db.prepare('DELETE FROM games WHERE id = ?').run(id).changes > 0;

function transaction(fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// --- what goes with a game: its series, its DLC, the game a DLC is for ---

// Short rows, for the lists on the game's page
const SHORT_COLUMNS = 'id, igdb_id, name, release_date, status, rating, cover_file, game_type';

// → { series: other games of its franchise, dlc: games that belong to it, parent: the game it belongs to }
export function relatedGames(game) {
  const series = game.franchise
    ? db.prepare(`SELECT ${SHORT_COLUMNS} FROM games WHERE franchise = ? COLLATE NOCASE AND id != ? AND parent_igdb_id IS NOT ?
      ORDER BY release_date IS NULL, release_date, name COLLATE NOCASE`).all(game.franchise, game.id, game.igdb_id ?? -1)
    : [];
  const dlc = game.igdb_id
    ? db.prepare(`SELECT ${SHORT_COLUMNS} FROM games WHERE parent_igdb_id = ? ORDER BY release_date IS NULL, release_date, name COLLATE NOCASE`).all(game.igdb_id)
    : [];
  const parent = game.parent_igdb_id ? db.prepare(`SELECT ${SHORT_COLUMNS} FROM games WHERE igdb_id = ?`).get(game.parent_igdb_id) ?? null : null;
  return { series, dlc, parent };
}

// --- earlier playthroughs ---

export const listPlaythroughs = (gameId) => db.prepare(
  'SELECT * FROM playthroughs WHERE game_id = ? ORDER BY COALESCE(finished_on, started_on, created_at) DESC, id DESC',
).all(gameId);

// The runs that ended, of all games (for the stats: a game played through twice counts twice)
export const endedPlaythroughs = () => db.prepare('SELECT game_id, status, finished_on FROM playthroughs WHERE status IS NOT NULL').all();

export function insertPlaythrough(gameId, { status = null, started_on = null, finished_on = null, platform = null, rating = null, notes = null } = {}, { at = now() } = {}) {
  const { lastInsertRowid } = db.prepare(
    'INSERT INTO playthroughs (game_id, status, started_on, finished_on, platform, rating, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(gameId, status, started_on, finished_on, platform, rating, notes, at);
  return Number(lastInsertRowid);
}

export const deletePlaythrough = (gameId, playthroughId) => db.prepare('DELETE FROM playthroughs WHERE id = ? AND game_id = ?').run(playthroughId, gameId).changes > 0;

// Playing a game you're done with again: the run so far is kept as an earlier playthrough, and
// a new one starts today. → { game, playthroughs }, or null for a game that isn't there
export function startReplay(gameId, today = localDate()) {
  return transaction(() => {
    const game = getGame(gameId);
    if (!game) return null;
    insertPlaythrough(gameId, {
      status: game.status,
      started_on: game.started_on ?? null,
      finished_on: game.finished_on ?? null,
      platform: (game.played_on || []).join(', ') || null,
      rating: game.rating ?? null,
    });
    updateGame(gameId, { status: 'playing', started_on: today, finished_on: null });
    return { game: getGame(gameId), playthroughs: listPlaythroughs(gameId) };
  });
}

// --- release radar: wishlist games and their release days ---

// Wishlist games from IGDB whose day may still change: not out yet, out in the last month, or
// without a day. For the daily look at IGDB (server.js).
export const wishlistToRecheck = (today = localDate()) => db.prepare(`SELECT id, igdb_id, release_date FROM games
  WHERE status = 'wishlist' AND igdb_id IS NOT NULL AND (release_date IS NULL OR release_date >= date(?, '-30 days'))`).all(today);

// For Calendar (GET /api/link/calendar): wishlist games that come out between from and to (days)
export function wishlistReleases(from, to) {
  return db.prepare(`SELECT id, name, release_date, platforms, owned_on FROM games
    WHERE status = 'wishlist' AND length(release_date) = 10 AND release_date BETWEEN ? AND ?
    ORDER BY release_date, name COLLATE NOCASE`).all(from, to).map(fromRow).map((g) => ({
    id: `release-${g.id}`,
    title: g.name,
    date: g.release_date,
    time: null,
    detail: ['Erscheint', (g.owned_on.length ? g.owned_on : g.platforms).join(', ')].filter(Boolean).join(' · '),
    path: `/game/${g.id}`,
  }));
}

// --- for Start (GET /api/link/today) ---

// The games you're playing, the last played first: Steam's day if Steam knows it, else the day of
// your last change to the entry (the Steam sync doesn't count as one, see updateGame). Ties go to
// the entry changed last.
export function playingNow(limit = 8) {
  const rows = db.prepare("SELECT id, name, cover_file, steam_last_played, updated_at FROM games WHERE status = 'playing'").all();
  const changed = (g) => {
    const d = new Date(g.updated_at);
    return Number.isNaN(d.getTime()) ? null : localDate(d);
  };
  return rows
    .map((g) => ({ ...g, last_played: g.steam_last_played || changed(g) }))
    .sort((a, b) => (b.last_played || '').localeCompare(a.last_played || '') || b.updated_at.localeCompare(a.updated_at) || b.id - a.id)
    .slice(0, limit)
    .map((g) => ({
      id: g.id,
      name: g.name,
      cover: g.cover_file ? `/covers/${g.cover_file}` : null,
      path: `/game/${g.id}`,
      last_played: g.last_played,
    }));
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

// The first `limit` rows (in the app's own order) that match `query`, best first: the name
// starts with it, a word in it does, it's somewhere in it, or another field (also) has it.
// name(row), also(row), hit(row) → what Start gets. → { hits, more }
function rankHits(rows, query, { name, also = () => [], hit }, limit = 6) {
  const q = fold(query).trim();
  if (!q) return { hits: [], more: 0 };
  const found = [];
  for (const row of rows) {
    const rank = matchRank(name(row), q) ?? (also(row).some((s) => fold(s).includes(q)) ? 3 : null);
    if (rank !== null) found.push({ rank, row });
  }
  found.sort((a, b) => a.rank - b.rank); // stable: ties keep the app's order
  return { hits: found.slice(0, limit).map((f) => hit(f.row)), more: Math.max(0, found.length - limit) };
}

// The statuses as the app names them (web/src/i18n.js, German)
const STATUS_NAMES = { wishlist: 'Wunschliste', backlog: 'Backlog', playing: 'Spiele ich', finished: 'Durchgespielt', completed: '100 %', dropped: 'Abgebrochen' };

// Games by name, developer and franchise, in the library's order (by name). detail: the status and what you played it on.
export function searchGames(query, limit = 6) {
  const rows = db.prepare('SELECT id, name, developer, franchise, status, played_on, cover_file FROM games ORDER BY name COLLATE NOCASE, id').all();
  return rankHits(rows, query, {
    name: (g) => g.name,
    also: (g) => [g.developer, g.franchise],
    hit: (g) => ({
      id: g.id,
      title: g.name,
      detail: [STATUS_NAMES[g.status] || g.status, JSON.parse(g.played_on || '[]').join(', ')].filter(Boolean).join(' · '),
      path: `/game/${g.id}`,
      ...(g.cover_file ? { image: `/covers/${g.cover_file}` } : {}),
    }),
  }, limit);
}

// Platforms you have played on, most used first (suggestions for "played on")
export const usedPlatforms = () => db.prepare(`SELECT p.value AS name, COUNT(*) AS n FROM games, json_each(games.played_on) p
  WHERE json_valid(games.played_on) GROUP BY p.value COLLATE NOCASE ORDER BY n DESC, name`).all().map((r) => r.name);

// --- Steam ---

// The library as Steam sent it: new games added, the rest brought up to date
export function saveSteamLibrary(owned, at = now()) {
  const upsert = db.prepare(`INSERT INTO steam_games (appid, name, minutes, deck_minutes, last_played, seen_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (appid) DO UPDATE SET name = excluded.name, minutes = excluded.minutes, deck_minutes = excluded.deck_minutes,
      last_played = excluded.last_played, seen_at = excluded.seen_at`);
  db.exec('BEGIN');
  try {
    for (const g of owned) upsert.run(g.appid, g.name, g.minutes, g.deck_minutes, g.last_played, at);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// Steam games whose IGDB game hasn't been looked up, or wasn't found and was last tried before `before`
export const steamGamesToMatch = (before) => db.prepare(`SELECT appid FROM steam_games
  WHERE igdb_checked IS NULL OR (igdb_id IS NULL AND igdb_checked < ?)`).all(before).map((r) => r.appid);

export function setSteamIgdb(appids, igdbByAppid, at = now()) {
  const set = db.prepare('UPDATE steam_games SET igdb_id = ?, igdb_checked = ? WHERE appid = ?');
  for (const appid of appids) set.run(igdbByAppid.get(appid) ?? null, at, appid);
}

export function steamGames(appids = null) {
  if (appids && !appids.length) return [];
  const where = appids ? `WHERE appid IN (${appids.map(() => '?').join(',')})` : '';
  return db.prepare(`SELECT * FROM steam_games ${where}`).all(...(appids || []));
}

// Steam games not in Checkpoint (yet), most played first
export const steamWaiting = () => db.prepare(`SELECT appid, name, minutes, last_played, igdb_id, hidden FROM steam_games s
  WHERE NOT EXISTS (SELECT 1 FROM games g WHERE g.steam_appid = s.appid)
  ORDER BY minutes DESC, name COLLATE NOCASE`).all();
export const steamWaitingCount = () => db.prepare(`SELECT COUNT(*) AS n FROM steam_games s
  WHERE hidden = 0 AND NOT EXISTS (SELECT 1 FROM games g WHERE g.steam_appid = s.appid)`).get().n;
export const setSteamHidden = (appid, hidden) => db.prepare('UPDATE steam_games SET hidden = ? WHERE appid = ?').run(hidden ? 1 : 0, appid).changes > 0;

export function getJsonSetting(key, fallback = null) {
  try {
    return JSON.parse(users.getSetting(key)) ?? fallback;
  } catch {
    return fallback;
  }
}
export const setJsonSetting = (key, value) => users.setSetting(key, JSON.stringify(value));

export const exportAll = () => ({
  games: db.prepare('SELECT * FROM games ORDER BY name COLLATE NOCASE').all().map(fromRow)
    .map(({ cover_file, cover_source, igdb_cover_id, ...g }) => g),
  playthroughs: db.prepare('SELECT * FROM playthroughs ORDER BY game_id, id').all(),
});

// POST /api/restore: a file from exportAll put back. Afterwards the games are exactly the
// file's, with its ids (Start links to them). A game that is still the same one here (the same
// IGDB game, or by hand with the same name) keeps its cover; the others come back without one,
// and covers no game has any more are for the server to delete. Past playthroughs, when present
// in the backup, replace those of the games (older backups without `playthroughs` restore cleanly).
// Your Steam library stays.
// statuses: the allowed ones (games.js). → { games, playthroughs, removedCovers, withoutCover: [ids from IGDB] }
const NEWER_COLUMNS = { owned_on: null, manual_minutes: null, hours_main_own: 0, game_type: null, parent_igdb_id: null, played_with: null, recommended_by: null };

export function restoreGames(data, statuses) {
  checkBackup(data, 'checkpoint');
  const columns = columnsOf(db, 'games');
  const rows = listOf(data, 'games').map((game, i) => {
    const { cover_file, cover_source, igdb_cover_id, ...rest } = game;
    // A backup from before these columns: none of them set
    const row = cleanRow(columns, 'games', { ...NEWER_COLUMNS, ...rest }, i, { json: JSON_COLUMNS });
    const bad = (column) => broken(`games ${i + 1}: ${column}`);
    if (row.status !== undefined && !statuses.includes(row.status)) throw bad('status');
    if (row.rating != null && !(row.rating >= 1 && row.rating <= 10)) throw bad('rating');
    if (row.manual_minutes != null && row.manual_minutes < 0) throw bad('manual_minutes');
    for (const k of JSON_COLUMNS) {
      if (row[k] === undefined || row[k] === null) continue;
      const list = JSON.parse(row[k]);
      const ok = PEOPLE_COLUMNS.includes(k)
        ? (v) => v && typeof v === 'object' && Number.isSafeInteger(v.id) && typeof v.name === 'string'
        : (v) => typeof v === 'string';
      if (!Array.isArray(list) || !list.every(ok)) throw bad(k);
    }
    return row;
  });
  const gameIds = new Set(rows.map((r) => r.id));
  const hasPlaythroughs = 'playthroughs' in data && data.playthroughs !== undefined;
  const ptColumns = columnsOf(db, 'playthroughs');
  const ptIds = new Set();
  const playthroughRows = hasPlaythroughs ? listOf(data, 'playthroughs').map((pt, i) => {
    const row = cleanRow(ptColumns, 'playthroughs', pt, i);
    const bad = (column) => broken(`playthroughs ${i + 1}: ${column}`);
    if (!Number.isSafeInteger(row.id) || row.id < 1) throw bad('id');
    if (ptIds.has(row.id)) throw broken(`playthroughs ${i + 1}: id ${row.id} twice`);
    ptIds.add(row.id);
    if (!Number.isSafeInteger(row.game_id) || !gameIds.has(row.game_id)) throw bad('game_id');
    if (row.started_on != null && !isPartialDate(row.started_on)) throw bad('started_on');
    if (row.finished_on != null && !isPartialDate(row.finished_on)) throw bad('finished_on');
    if (!datesInOrder(row.started_on, row.finished_on)) throw bad('finished_on');
    if (row.rating != null && !(row.rating >= 1 && row.rating <= 10)) throw bad('rating');
    if (row.status != null && !statuses.includes(row.status)) throw bad('status');
    if (!row.created_at) row.created_at = now();
    return row;
  }) : [];
  const same = (old, row) => (old.igdb_id ?? null) === (row.igdb_id ?? null) && (old.igdb_id != null || old.name === row.name);
  const { removed } = restoring(db, () => {
    const res = replaceRows(db, 'games', rows, { same });
    if (hasPlaythroughs) {
      db.exec('DELETE FROM playthroughs');
      for (const row of playthroughRows) insertRow(db, 'playthroughs', row);
    }
    return res;
  });
  return {
    games: rows.length,
    playthroughs: playthroughRows.length,
    removedCovers: removed.map((g) => g.cover_file).filter(Boolean),
    withoutCover: db.prepare('SELECT id FROM games WHERE cover_file IS NULL AND igdb_id IS NOT NULL').all().map((g) => g.id),
  };
}
