import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { broken, checkBackup, insertRow, listOf, restoring } from './kit/backup.js';
import { createUserStore } from './kit/users.js';

export const DATA_DIR = process.env.DATA_DIR || './data';
export const COVER_DIR = join(DATA_DIR, 'covers');
mkdirSync(COVER_DIR, { recursive: true });

export const db = new DatabaseSync(join(DATA_DIR, 'stapel.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS publishers (
    gcd_id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    fetched_at TEXT NOT NULL
  );

  -- One library. gcd_id is NULL for series entered by hand.
  -- collected_at is set while the series is in your collection.
  CREATE TABLE IF NOT EXISTS series (
    id INTEGER PRIMARY KEY,
    gcd_id INTEGER UNIQUE,
    name TEXT NOT NULL,
    year_began INTEGER,
    year_ended INTEGER,
    publisher_gcd_id INTEGER,
    publisher_name TEXT,
    language TEXT,
    country TEXT,
    format TEXT,
    notes TEXT,
    synced_at TEXT,
    collected_at TEXT,
    paused INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  -- One row per issue/volume in GCD order (position). A number that appears again
  -- (reprint, variant cover, 2nd printing) is stored with is_variant = 1.
  -- owned_at / read_at / wanted_at double as flags (NULL = no).
  CREATE TABLE IF NOT EXISTS issues (
    id INTEGER PRIMARY KEY,
    series_id INTEGER NOT NULL REFERENCES series(id) ON DELETE CASCADE,
    gcd_id INTEGER UNIQUE,
    position INTEGER NOT NULL,
    number TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    variant TEXT NOT NULL DEFAULT '',
    is_variant INTEGER NOT NULL DEFAULT 0,
    key_date TEXT,
    price TEXT,
    page_count INTEGER,
    isbn TEXT,
    barcode TEXT,
    credits TEXT,
    cover_url TEXT,
    cover_file TEXT,
    details_at TEXT,
    details_failed INTEGER NOT NULL DEFAULT 0,
    user_fields TEXT NOT NULL DEFAULT '', -- fields set in the app, e.g. "barcode,price,cover"; GCD doesn't overwrite them
    owned_at TEXT,
    read_at TEXT,
    wanted_at TEXT,
    rating INTEGER,
    notes TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS issues_series ON issues (series_id, position);
  CREATE INDEX IF NOT EXISTS issues_isbn ON issues (isbn);
  CREATE INDEX IF NOT EXISTS issues_barcode ON issues (barcode);

  -- GCD API responses, so repeated searches and page views cost no requests
  CREATE TABLE IF NOT EXISTS gcd_cache (
    path TEXT PRIMARY KEY,
    body TEXT NOT NULL,
    fetched_at INTEGER NOT NULL
  );

  -- Timestamps of GCD API requests, for staying under its rate limits across restarts
  CREATE TABLE IF NOT EXISTS gcd_requests (at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS gcd_requests_at ON gcd_requests (at);
`);

export const users = createUserStore(db);

// Columns added after the first version, for existing databases
function addColumn(table, column, definition) {
  if (!db.prepare(`SELECT 1 FROM pragma_table_info('${table}') WHERE name = ?`).get(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}
addColumn('users', 'session_version', 'INTEGER NOT NULL DEFAULT 0');
addColumn('issues', 'user_fields', "TEXT NOT NULL DEFAULT ''");
// Covers from Comic Vine: a series is linked to a Comic Vine volume (cv_state: 'auto'
// when matched automatically, 'manual' when picked, 'none' when there is none,
// NULL when not looked for yet). Its issues get the cover URL to download.
addColumn('series', 'cv_volume_id', 'INTEGER');
addColumn('series', 'cv_volume_name', 'TEXT');
addColumn('series', 'cv_state', 'TEXT');
addColumn('series', 'cv_synced_at', 'TEXT');
addColumn('series', 'collected_at', 'TEXT');
addColumn('series', 'paused', 'INTEGER NOT NULL DEFAULT 0');
addColumn('issues', 'cv_cover_url', 'TEXT');
addColumn('issues', 'cover_source', 'TEXT'); // 'cv', 'library', 'photo'
addColumn('issues', 'owned_at', 'TEXT');
addColumn('issues', 'read_at', 'TEXT');
addColumn('issues', 'wanted_at', 'TEXT');
addColumn('issues', 'rating', 'INTEGER');
addColumn('issues', 'notes', 'TEXT');

export const now = () => new Date().toISOString();

export function transaction(fn) {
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

// One-time migration from when Stapel kept per-account marks (user_series / user_issues).
// Moves the owner's marks (ADMIN_USER, else the admin, else the first account) onto series/issues
// and drops the old tables so switching accounts (e.g. local password → Authelia) keeps everything.
const hasTable = (name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
if (hasTable('user_series') || hasTable('user_issues')) {
  transaction(() => {
    const adminName = String(process.env.ADMIN_USER || '').trim().toLowerCase();
    const hasIsAdmin = db.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name = 'is_admin'").get();
    const owner = (adminName && db.prepare('SELECT id FROM users WHERE LOWER(username) = ?').get(adminName))
      || (hasIsAdmin && db.prepare('SELECT id FROM users WHERE is_admin = 1 ORDER BY id LIMIT 1').get())
      || db.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get();
    if (hasTable('user_series')) {
      const rows = owner
        ? db.prepare('SELECT series_id, added_at FROM user_series WHERE user_id = ?').all(owner.id)
        : db.prepare('SELECT series_id, MAX(added_at) AS added_at FROM user_series GROUP BY series_id').all();
      const set = db.prepare('UPDATE series SET collected_at = COALESCE(collected_at, ?) WHERE id = ?');
      for (const r of rows) set.run(r.added_at, r.series_id);
      db.exec('DROP TABLE user_series');
    }
    if (hasTable('user_issues')) {
      const rows = owner
        ? db.prepare('SELECT issue_id, owned_at, read_at, wanted_at, rating, notes FROM user_issues WHERE user_id = ?').all(owner.id)
        : db.prepare('SELECT issue_id, MAX(owned_at) AS owned_at, MAX(read_at) AS read_at, MAX(wanted_at) AS wanted_at, MAX(rating) AS rating, MAX(notes) AS notes FROM user_issues GROUP BY issue_id').all();
      const set = db.prepare('UPDATE issues SET owned_at = ?, read_at = ?, wanted_at = ?, rating = ?, notes = ? WHERE id = ?');
      for (const r of rows) set.run(r.owned_at, r.read_at, r.wanted_at, r.rating, r.notes, r.issue_id);
      db.exec('DROP TABLE user_issues');
    }
  });
}

// --- publishers ---

export const publisherName = (gcdId) => db.prepare('SELECT name FROM publishers WHERE gcd_id = ?').get(gcdId)?.name ?? null;

export function savePublisher(gcdId, name) {
  db.prepare('INSERT INTO publishers (gcd_id, name, fetched_at) VALUES (?, ?, ?) ON CONFLICT (gcd_id) DO UPDATE SET name = excluded.name')
    .run(gcdId, name, now());
  db.prepare('UPDATE series SET publisher_name = ? WHERE publisher_gcd_id = ?').run(name, gcdId);
}

// --- series ---

export const getSeries = (id) => db.prepare('SELECT * FROM series WHERE id = ?').get(id);
export const seriesByGcd = (gcdId) => db.prepare('SELECT * FROM series WHERE gcd_id = ?').get(gcdId);

export function localSeriesForGcd(gcdIds) {
  if (!gcdIds.length) return new Map();
  const rows = db.prepare(`
    SELECT gcd_id, id, collected_at IS NOT NULL AS collected
    FROM series
    WHERE gcd_id IN (${gcdIds.map(() => '?').join(',')})`).all(...gcdIds);
  return new Map(rows.map((r) => [r.gcd_id, r]));
}

export function upsertSeries(s) {
  const existing = s.gcd_id != null ? seriesByGcd(s.gcd_id) : null;
  if (existing) {
    db.prepare(`UPDATE series SET name = ?, year_began = ?, year_ended = ?, publisher_gcd_id = ?, publisher_name = COALESCE(?, publisher_name),
      language = ?, country = ?, format = ?, notes = ?, synced_at = ? WHERE id = ?`)
      .run(s.name, s.year_began, s.year_ended, s.publisher_gcd_id, s.publisher_name, s.language, s.country, s.format, s.notes, s.synced_at, existing.id);
    return existing.id;
  }
  const { lastInsertRowid } = db.prepare(`INSERT INTO series (gcd_id, name, year_began, year_ended, publisher_gcd_id, publisher_name, language, country, format, notes, synced_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(s.gcd_id ?? null, s.name, s.year_began ?? null, s.year_ended ?? null, s.publisher_gcd_id ?? null, s.publisher_name ?? null,
      s.language ?? null, s.country ?? null, s.format ?? null, s.notes ?? null, s.synced_at ?? null, now());
  return Number(lastInsertRowid);
}

export function updateSeriesInfo(id, { name, publisher_name, year_began, language }) {
  db.prepare('UPDATE series SET name = ?, publisher_name = ?, year_began = ?, language = ? WHERE id = ?')
    .run(name, publisher_name || null, year_began || null, language || null, id);
}

export const deleteSeries = (id) => db.prepare('DELETE FROM series WHERE id = ?').run(id);

export const countIssuesOfSeries = (id) => db.prepare('SELECT COUNT(*) AS n FROM issues WHERE series_id = ?').get(id).n;

export const coverFilesOfSeries = (id) =>
  db.prepare('SELECT cover_file FROM issues WHERE series_id = ? AND cover_file IS NOT NULL').all(id).map((r) => r.cover_file);

export function setCollected(seriesId, collected) {
  db.prepare(`UPDATE series SET collected_at = ${collected ? 'COALESCE(collected_at, ?)' : 'NULL'} WHERE id = ?`)
    .run(...(collected ? [now()] : []), seriesId);
}

export const isCollected = (seriesId) =>
  Boolean(db.prepare('SELECT collected_at FROM series WHERE id = ?').get(seriesId)?.collected_at);

export function setPaused(seriesId, paused) {
  db.prepare('UPDATE series SET paused = ? WHERE id = ?').run(paused ? 1 : 0, seriesId);
}

// Per-series counts. Owned/read are counted per number, so owning
// any printing of #5 counts as owning #5.
const SERIES_STATS = `
  WITH per_number AS (
    SELECT i.series_id, i.number,
      MAX(i.owned_at IS NOT NULL) AS owned,
      MAX(i.read_at IS NOT NULL) AS read,
      -- owned in some printing and read in none (not: one printing owned and another unread)
      MAX(i.owned_at IS NOT NULL) AND NOT MAX(i.read_at IS NOT NULL) AS unread_owned
    FROM issues i
    JOIN series s ON s.id = i.series_id
    WHERE s.collected_at IS NOT NULL
    GROUP BY i.series_id, i.number
  ),
  stats AS (
    SELECT series_id, COUNT(*) AS total, SUM(owned) AS owned, SUM(read) AS read, SUM(unread_owned) AS unread_owned
    FROM per_number GROUP BY series_id
  ),
  first_cover AS (
    SELECT series_id, cover_file, cover_url FROM (
      SELECT i.series_id, i.cover_file, i.cover_url,
        ROW_NUMBER() OVER (PARTITION BY i.series_id ORDER BY i.owned_at IS NULL, i.position) AS rn
      FROM issues i
      JOIN series s ON s.id = i.series_id
      WHERE (i.cover_file IS NOT NULL OR i.cover_url IS NOT NULL) AND s.collected_at IS NOT NULL
    ) WHERE rn = 1
  )
  SELECT s.*, s.collected_at AS added_at, COALESCE(st.total, 0) AS total, COALESCE(st.owned, 0) AS owned,
    COALESCE(st.read, 0) AS read, COALESCE(st.unread_owned, 0) AS unread_owned, fc.cover_file, fc.cover_url
  FROM series s
  LEFT JOIN stats st ON st.series_id = s.id
  LEFT JOIN first_cover fc ON fc.series_id = s.id
  WHERE s.collected_at IS NOT NULL`;

export const listCollection = () =>
  db.prepare(`${SERIES_STATS} ORDER BY s.name COLLATE NOCASE, s.year_began`).all();

// --- issues ---

export const issuesOfSeries = (seriesId) =>
  db.prepare('SELECT * FROM issues WHERE series_id = ? ORDER BY position, id').all(seriesId);

export const getIssue = (id) => db.prepare('SELECT * FROM issues WHERE id = ?').get(id);

export function getIssueWithSeries(id) {
  return db.prepare(`
    SELECT i.*, s.name AS series_name, s.year_began, s.publisher_name, s.gcd_id AS series_gcd_id, s.language
    FROM issues i JOIN series s ON s.id = i.series_id
    WHERE i.id = ?`).get(id);
}

export const variantsOf = (issue) =>
  db.prepare('SELECT id, number, variant, title, cover_file, is_variant FROM issues WHERE series_id = ? AND number = ? AND id != ? ORDER BY position')
    .all(issue.series_id, issue.number, issue.id);

// Previous and next issue numbers within the same series (first printing per number, in series order)
export function adjacentIssues(issue) {
  const rows = db.prepare('SELECT id, number, title FROM issues WHERE series_id = ? ORDER BY position, id').all(issue.series_id);
  const groups = [];
  const seen = new Map();
  for (const r of rows) {
    if (!seen.has(r.number)) {
      seen.set(r.number, groups.length);
      groups.push(r);
    }
  }
  const idx = seen.get(issue.number);
  if (idx === undefined) return { prev: null, next: null };
  const pick = (r) => (r ? { id: r.id, number: r.number, title: r.title } : null);
  return { prev: pick(groups[idx - 1]), next: pick(groups[idx + 1]) };
}

// Inserts or updates the issue list of a GCD series. Issues that disappeared from
// GCD are removed unless they have marks or notes. Returns the removed cover files.
export function syncIssues(seriesId, list) {
  return transaction(() => {
    const seen = new Set();
    const findByGcd = db.prepare('SELECT id FROM issues WHERE gcd_id = ?');
    const update = db.prepare('UPDATE issues SET series_id = ?, position = ?, number = ?, title = ?, variant = ?, is_variant = ? WHERE id = ?');
    const insert = db.prepare(`INSERT INTO issues (series_id, gcd_id, position, number, title, variant, is_variant, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const it of list) {
      const existing = findByGcd.get(it.gcd_id);
      if (existing) {
        update.run(seriesId, it.position, it.number, it.title, it.variant, it.is_variant ? 1 : 0, existing.id);
        seen.add(existing.id);
      } else {
        seen.add(Number(insert.run(seriesId, it.gcd_id, it.position, it.number, it.title, it.variant, it.is_variant ? 1 : 0, now()).lastInsertRowid));
      }
    }
    const stale = db.prepare('SELECT id, cover_file, owned_at, read_at, wanted_at, rating, notes FROM issues WHERE series_id = ? AND gcd_id IS NOT NULL')
      .all(seriesId).filter((r) => !seen.has(r.id));
    const removedCovers = [];
    for (const r of stale) {
      if (r.owned_at || r.read_at || r.wanted_at || r.rating != null || r.notes) continue;
      db.prepare('DELETE FROM issues WHERE id = ?').run(r.id);
      if (r.cover_file) removedCovers.push(r.cover_file);
    }
    return removedCovers;
  });
}

export function addCustomIssues(seriesId, items) {
  return transaction(() => {
    let position = db.prepare('SELECT COALESCE(MAX(position), 0) AS p FROM issues WHERE series_id = ?').get(seriesId).p;
    const numbers = new Set(db.prepare('SELECT number FROM issues WHERE series_id = ?').all(seriesId).map((r) => r.number));
    const insert = db.prepare('INSERT INTO issues (series_id, position, number, title, variant, is_variant, isbn, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    const ids = [];
    for (const it of items) {
      const isVariant = numbers.has(it.number);
      numbers.add(it.number);
      ids.push(Number(insert.run(seriesId, ++position, it.number, it.title || '', it.variant || '', isVariant ? 1 : 0, it.isbn || null, now()).lastInsertRowid));
    }
    return ids;
  });
}

export function updateIssueInfo(id, fields) {
  const allowed = ['number', 'title', 'variant', 'isbn', 'barcode', 'key_date', 'price', 'page_count', 'credits', 'cover_url', 'cover_file', 'cover_source', 'cv_cover_url', 'details_at', 'details_failed', 'user_fields'];
  const keys = Object.keys(fields).filter((k) => allowed.includes(k));
  if (!keys.length) return;
  db.prepare(`UPDATE issues SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => fields[k] ?? null), id);
}

// Fields of an issue that were set in the app (edited, scanned, own cover photo)
export const userFields = (issue) => new Set(String(issue?.user_fields || '').split(',').filter(Boolean));

export function markUserFields(id, names) {
  const fields = userFields(getIssue(id));
  for (const name of names) fields.add(name);
  db.prepare('UPDATE issues SET user_fields = ? WHERE id = ?').run([...fields].join(','), id);
}

// The ids among issueIds that exist
export const existingIssueIds = (issueIds) =>
  db.prepare('SELECT id FROM issues WHERE id IN (SELECT value FROM json_each(?))').all(JSON.stringify(issueIds)).map((r) => r.id);

export const deleteIssue = (id) => db.prepare('DELETE FROM issues WHERE id = ?').run(id);

// Issues matching a scanned code. GCD stores barcodes with their 2/5-digit add-on
// (e.g. EAN-13 + issue number), so a scanned EAN/UPC matches by prefix.
export function findByCode(code, isbn13, isbn10) {
  const conditions = ['i.barcode = :code', 'i.barcode LIKE :prefix'];
  if (isbn13) conditions.push('i.isbn = :isbn13');
  if (isbn10) conditions.push('i.isbn = :isbn10');
  return db.prepare(`
    SELECT i.*, s.name AS series_name, s.year_began, s.publisher_name
    FROM issues i JOIN series s ON s.id = i.series_id
    WHERE ${conditions.join(' OR ')}
    ORDER BY i.is_variant, i.position LIMIT 30`)
    .all({ code, prefix: `${code}%`, isbn13: isbn13 ?? '', isbn10: isbn10 ?? '' });
}

// --- status & notes ---

const STATUS_COLUMNS = { owned: 'owned_at', read: 'read_at', wanted: 'wanted_at' };

// flags: { owned?: bool, read?: bool, wanted?: bool }. Owning something takes it off the wishlist.
export function setStatus(issueIds, flags) {
  const stamp = now();
  transaction(() => {
    for (const id of issueIds) {
      for (const [flag, column] of Object.entries(STATUS_COLUMNS)) {
        if (flags[flag] === undefined) continue;
        db.prepare(`UPDATE issues SET ${column} = ${flags[flag] ? `COALESCE(${column}, ?)` : 'NULL'} WHERE id = ?`)
          .run(...(flags[flag] ? [stamp] : []), id);
      }
      if (flags.owned) db.prepare('UPDATE issues SET wanted_at = NULL WHERE id = ?').run(id);
    }
  });
}

export function setPersonal(issueId, { rating, notes }) {
  if (rating !== undefined) db.prepare('UPDATE issues SET rating = ? WHERE id = ?').run(rating || null, issueId);
  if (notes !== undefined) db.prepare('UPDATE issues SET notes = ? WHERE id = ?').run(notes || null, issueId);
}

// --- overview pages ---

export function homeStats() {
  return db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM series WHERE collected_at IS NOT NULL) AS series,
      (SELECT COUNT(*) FROM issues WHERE owned_at IS NOT NULL) AS owned,
      (SELECT COUNT(*) FROM issues WHERE read_at IS NOT NULL) AS read,
      (SELECT COUNT(*) FROM issues WHERE owned_at IS NOT NULL AND read_at IS NULL) AS unread_owned,
      (SELECT COUNT(*) FROM issues WHERE wanted_at IS NOT NULL) AS wanted`).get();
}

// How much you read: this month, this year, and per month for the last 12 (oldest first, months
// without reading as 0). Counted per number like everywhere else, so reading #5 in two printings
// counts once, in the month of the first. Months as in the stamps (UTC).
export function readingStats(today = new Date()) {
  const rows = db.prepare(`
    SELECT substr(first_read, 1, 7) AS month, COUNT(*) AS n FROM (
      SELECT MIN(read_at) AS first_read FROM issues WHERE read_at IS NOT NULL GROUP BY series_id, number
    ) GROUP BY month`).all();
  const byMonth = new Map(rows.map((r) => [r.month, r.n]));
  const months = [];
  for (let back = 11; back >= 0; back--) {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - back, 1));
    const month = d.toISOString().slice(0, 7);
    months.push({ month, n: byMonth.get(month) || 0 });
  }
  const year = String(today.getUTCFullYear());
  return {
    thisMonth: months.at(-1).n,
    thisYear: rows.filter((r) => r.month.startsWith(`${year}-`)).reduce((sum, r) => sum + r.n, 0),
    months,
  };
}

// The first owned-but-unread issue in each collected series that has been started
// (or, failing that, any series with unread owned issues), most recently active first.
export function continueReading(limit = 12) {
  return db.prepare(`
    WITH candidates AS (
      SELECT i.*, s.name AS series_name,
        ROW_NUMBER() OVER (PARTITION BY i.series_id ORDER BY i.position) AS rn
      FROM issues i
      JOIN series s ON s.id = i.series_id
      WHERE s.collected_at IS NOT NULL AND i.owned_at IS NOT NULL AND i.read_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM issues j
                        WHERE j.series_id = i.series_id AND j.number = i.number AND j.read_at IS NOT NULL)
    ),
    activity AS (
      SELECT series_id, MAX(read_at) AS last_read
      FROM issues GROUP BY series_id
    )
    SELECT c.* FROM candidates c LEFT JOIN activity a ON a.series_id = c.series_id
    WHERE c.rn = 1
    ORDER BY a.last_read IS NULL, a.last_read DESC, c.series_name COLLATE NOCASE
    LIMIT :limit`).all({ limit });
}

export function recentlyAdded(limit = 12) {
  return db.prepare(`
    SELECT i.*, s.name AS series_name
    FROM issues i JOIN series s ON s.id = i.series_id
    WHERE i.owned_at IS NOT NULL
    ORDER BY i.owned_at DESC, i.position DESC LIMIT ?`).all(limit);
}

export function wantedIssues() {
  return db.prepare(`
    SELECT i.*, s.name AS series_name, s.year_began
    FROM issues i JOIN series s ON s.id = i.series_id
    WHERE i.wanted_at IS NOT NULL AND i.owned_at IS NULL
    ORDER BY s.name COLLATE NOCASE, i.position`).all();
}

// Numbers not owned in active collected series, but only for series where at least one issue
// is owned (a series you just started tracking isn't "missing" 300 issues).
export function missingIssues() {
  return db.prepare(`
    WITH per_number AS (
      SELECT i.series_id, i.number, MIN(i.position) AS position, MAX(i.owned_at IS NOT NULL) AS owned
      FROM issues i JOIN series s ON s.id = i.series_id
      WHERE s.collected_at IS NOT NULL AND s.paused = 0
      GROUP BY i.series_id, i.number
    )
    SELECT p.series_id, s.name AS series_name, s.year_began, p.number, p.position
    FROM per_number p JOIN series s ON s.id = p.series_id
    WHERE p.owned = 0 AND p.series_id IN (SELECT series_id FROM per_number WHERE owned = 1)
    ORDER BY s.name COLLATE NOCASE, s.id, p.position`).all();
}

// --- search (Start's GET /api/link/search and in-app GET /api/collection/search) ---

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

function creatorNames(creditsJson) {
  if (!creditsJson) return [];
  try {
    const parsed = JSON.parse(creditsJson);
    return [...new Set([...(parsed?.script || []), ...(parsed?.art || [])])];
  } catch {
    return [];
  }
}

function bestOf(candidates, q, offset = 0) {
  let best = null;
  for (const text of candidates) {
    if (!text) continue;
    const r = matchRank(text, q);
    if (r !== null && (best === null || r < best.rank)) best = { rank: r + offset, text };
  }
  return best;
}

function snippet(text, q) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= 80) return clean;
  const idx = fold(clean).indexOf(q);
  if (idx < 0) return `${clean.slice(0, 79)}…`;
  const start = Math.max(0, idx - 24);
  const end = Math.min(clean.length, start + 80);
  return `${start > 0 ? '…' : ''}${clean.slice(start, end)}${end < clean.length ? '…' : ''}`;
}

// The first `limit` rows (in the app's own order) that match `query`, best first: the name
// starts with it, a word in it does, it's somewhere in it. name(row), hit(row) → what Start
// gets. → { hits, more }
function rankHits(rows, query, { name, hit }, limit = 6) {
  const q = fold(query).trim();
  if (!q) return { hits: [], more: 0 };
  const found = [];
  for (const row of rows) {
    const rank = matchRank(name(row), q);
    if (rank !== null) found.push({ rank, row });
  }
  found.sort((a, b) => a.rank - b.rank); // stable: ties keep the app's order
  return { hits: found.slice(0, limit).map((f) => hit(f.row)), more: Math.max(0, found.length - limit) };
}

// The series in your collection by name, then issues by title (not by number): those of
// collected series and the ones you own or want, without the variants you don't own. Each in
// the collection's order; for the same rank a series comes before an issue.
// id: 'series-<id>' or 'issue-<id>' (the two are numbered apart).
// With { full: true } (in-app search): also matches publisher, series/issue notes, creators,
// and series + number combinations.
export function searchCollection(query, limit = 6, { full = false } = {}) {
  const years = (s) => (s.year_began ? `${s.year_began}${s.year_ended && s.year_ended !== s.year_began ? `–${s.year_ended}` : ''}` : '');
  if (!full) {
    const series = db.prepare(`SELECT 'series' AS kind, id, name, publisher_name, year_began, year_ended FROM series
      WHERE collected_at IS NOT NULL ORDER BY name COLLATE NOCASE, year_began, id`).all();
    const issues = db.prepare(`SELECT 'issue' AS kind, i.id, i.title AS name, i.number, i.cover_file, s.name AS series_name
      FROM issues i JOIN series s ON s.id = i.series_id
      WHERE i.title != '' AND (s.collected_at IS NOT NULL OR i.owned_at IS NOT NULL OR i.wanted_at IS NOT NULL)
        AND (i.is_variant = 0 OR i.owned_at IS NOT NULL)
      ORDER BY s.name COLLATE NOCASE, s.year_began, s.id, i.position, i.id`).all();
    return rankHits([...series, ...issues], query, {
      name: (r) => r.name,
      hit: (r) => (r.kind === 'series'
        ? { id: `series-${r.id}`, title: r.name, detail: [r.publisher_name, years(r)].filter(Boolean).join(' · '), path: `/series/${r.id}` }
        : {
          id: `issue-${r.id}`,
          title: r.name,
          detail: r.number ? `${r.series_name} #${r.number}` : r.series_name,
          path: `/issue/${r.id}`,
          ...(r.cover_file ? { image: `/covers/${r.cover_file}` } : {}),
        }),
    }, limit);
  }

  const q = fold(query).trim();
  if (!q) return { hits: [], more: 0 };

  const series = db.prepare(`
    WITH first_cover AS (
      SELECT series_id, cover_file FROM (
        SELECT i.series_id, i.cover_file,
          ROW_NUMBER() OVER (PARTITION BY i.series_id ORDER BY i.owned_at IS NULL, i.position) AS rn
        FROM issues i JOIN series s ON s.id = i.series_id
        WHERE i.cover_file IS NOT NULL AND s.collected_at IS NOT NULL
      ) WHERE rn = 1
    )
    SELECT s.id, s.name, s.publisher_name, s.year_began, s.year_ended, s.notes, s.paused, fc.cover_file
    FROM series s LEFT JOIN first_cover fc ON fc.series_id = s.id
    WHERE s.collected_at IS NOT NULL
    ORDER BY s.name COLLATE NOCASE, s.year_began, s.id`).all();

  const issues = db.prepare(`
    SELECT i.id, i.series_id, i.title, i.number, i.variant, i.cover_file, i.credits, i.notes,
      i.owned_at, i.read_at, i.wanted_at, s.name AS series_name
    FROM issues i JOIN series s ON s.id = i.series_id
    WHERE (s.collected_at IS NOT NULL OR i.owned_at IS NOT NULL OR i.wanted_at IS NOT NULL)
      AND (i.is_variant = 0 OR i.owned_at IS NOT NULL)
    ORDER BY s.name COLLATE NOCASE, s.year_began, s.id, i.position, i.id`).all();

  const found = [];
  for (const s of series) {
    const m = bestOf([s.name], q, 0) || bestOf([s.publisher_name], q, 3) || bestOf([s.notes], q, 6);
    if (!m) continue;
    found.push({
      rank: m.rank,
      hit: {
        id: `series-${s.id}`,
        kind: 'series',
        title: s.name,
        detail: [s.publisher_name, years(s)].filter(Boolean).join(' · '),
        path: `/series/${s.id}`,
        paused: Boolean(s.paused),
        ...(m.rank >= 6 ? { match: snippet(s.notes, q) } : {}),
        ...(s.cover_file ? { image: `/covers/${s.cover_file}` } : {}),
      },
    });
  }

  const hasNumberPart = /\d/.test(q);
  for (const i of issues) {
    const label = i.number ? `${i.series_name} #${i.number}` : i.series_name;
    let m = i.title ? bestOf([i.title], q, 0) : null;
    let match = null;
    if (!m && hasNumberPart && i.number) {
      m = bestOf([`${i.series_name} #${i.number}`, `${i.series_name} ${i.number}`, `#${i.number}`], q, 1);
    }
    if (!m && i.credits) {
      const c = bestOf(creatorNames(i.credits), q, 3);
      if (c) {
        m = c;
        match = c.text;
      }
    }
    if (!m && i.notes) {
      const n = bestOf([i.notes], q, 6);
      if (n) {
        m = n;
        match = snippet(i.notes, q);
      }
    }
    if (!m) continue;
    found.push({
      rank: m.rank,
      hit: {
        id: `issue-${i.id}`,
        kind: 'issue',
        title: i.title || label,
        detail: i.title ? label : (i.variant || ''),
        path: `/issue/${i.id}`,
        owned: Boolean(i.owned_at),
        read: Boolean(i.read_at),
        wanted: Boolean(i.wanted_at) && !i.owned_at,
        ...(match ? { match } : {}),
        ...(i.cover_file ? { image: `/covers/${i.cover_file}` } : {}),
      },
    });
  }

  found.sort((a, b) => a.rank - b.rank);
  return { hits: found.slice(0, limit).map((f) => f.hit), more: Math.max(0, found.length - limit) };
}

// --- background work ---

// The waiting list of issues that still need details/cover from GCD, most useful
// first: series asked for with "Cover laden", then owned issues, then wanted ones,
// then the rest of collected series; reprints and variants last.
// :requested is a JSON array of series ids.
const DETAILS_QUEUE = `
  WITH req AS (SELECT value AS series_id FROM json_each(:requested)),
  queue AS (
    SELECT i.*, ROW_NUMBER() OVER (
      ORDER BY i.series_id IN (SELECT series_id FROM req) DESC,
        ((i.owned_at IS NOT NULL) * 2 + (i.wanted_at IS NOT NULL)) DESC,
        i.is_variant, i.series_id, i.position
    ) AS rn
    FROM issues i JOIN series s ON s.id = i.series_id
    WHERE i.gcd_id IS NOT NULL AND i.details_at IS NULL AND i.details_failed = 0
      AND (i.owned_at IS NOT NULL OR i.wanted_at IS NOT NULL OR s.collected_at IS NOT NULL OR i.series_id IN (SELECT series_id FROM req))
  )`;

export const nextIssueNeedingDetails = (requested = []) =>
  db.prepare(`${DETAILS_QUEUE} SELECT * FROM queue ORDER BY rn LIMIT 1`).get({ requested: JSON.stringify(requested) });

export const countIssuesNeedingDetails = (requested = []) =>
  db.prepare(`${DETAILS_QUEUE} SELECT COUNT(*) AS n FROM queue`).get({ requested: JSON.stringify(requested) }).n;

// Where a series stands in the waiting list: how many of its issues wait, and the
// place in the list of its last one (for "done in about …").
export const seriesQueue = (seriesId, requested = []) =>
  db.prepare(`${DETAILS_QUEUE}
    SELECT COUNT(*) AS waiting, COALESCE(SUM(is_variant = 0), 0) AS waitingMain,
      MIN(rn) AS first, MAX(CASE WHEN is_variant = 0 THEN rn END) AS lastMain, MAX(rn) AS last
    FROM queue WHERE series_id = :series`).get({ requested: JSON.stringify(requested), series: seriesId });

export const seriesHasWaitingDetails = (seriesId) =>
  Boolean(db.prepare('SELECT 1 FROM issues WHERE series_id = ? AND gcd_id IS NOT NULL AND details_at IS NULL AND details_failed = 0 LIMIT 1').get(seriesId));

export const coverCount = () => db.prepare('SELECT COUNT(*) AS n FROM issues WHERE cover_file IS NOT NULL').get().n;

export const seriesNeedingSync = (olderThanIso) =>
  db.prepare(`SELECT * FROM series WHERE gcd_id IS NOT NULL AND collected_at IS NOT NULL
    AND (synced_at IS NULL OR synced_at < ?) ORDER BY synced_at LIMIT 1`).get(olderThanIso);

export const seriesMissingPublisher = (skip = []) =>
  db.prepare(`SELECT DISTINCT publisher_gcd_id AS id FROM series WHERE publisher_gcd_id IS NOT NULL AND publisher_name IS NULL
    AND publisher_gcd_id NOT IN (SELECT value FROM json_each(?)) LIMIT 1`).get(JSON.stringify(skip))?.id;

// --- Comic Vine covers ---

// A collected series that hasn't been looked up on Comic Vine yet
export const seriesNeedingCvMatch = () =>
  db.prepare(`SELECT s.*, (SELECT COUNT(DISTINCT number) FROM issues WHERE series_id = s.id) AS issue_count
    FROM series s WHERE s.cv_state IS NULL AND s.collected_at IS NOT NULL ORDER BY s.id LIMIT 1`).get();

// A linked series whose Comic Vine issue list is missing or older than olderThanIso
export const seriesNeedingCvSync = (olderThanIso) =>
  db.prepare(`SELECT * FROM series WHERE cv_volume_id IS NOT NULL AND cv_state IN ('auto', 'manual')
    AND (cv_synced_at IS NULL OR cv_synced_at < ?) ORDER BY cv_synced_at IS NOT NULL, cv_synced_at LIMIT 1`).get(olderThanIso);

export function setCvVolume(seriesId, { volumeId = null, name = null, state }) {
  db.prepare('UPDATE series SET cv_volume_id = ?, cv_volume_name = ?, cv_state = ?, cv_synced_at = NULL WHERE id = ?').run(volumeId, name, state, seriesId);
}

// Covers that came from Comic Vine for a series (to remove when the link changes)
export function clearCvCovers(seriesId) {
  return transaction(() => {
    const files = db.prepare("SELECT cover_file FROM issues WHERE series_id = ? AND cover_source = 'cv' AND cover_file IS NOT NULL").all(seriesId).map((r) => r.cover_file);
    db.prepare("UPDATE issues SET cover_file = NULL, cover_source = NULL WHERE series_id = ? AND cover_source = 'cv'").run(seriesId);
    db.prepare('UPDATE issues SET cv_cover_url = NULL WHERE series_id = ?').run(seriesId);
    return files;
  });
}

// Gives each issue of the series the Comic Vine cover of its number. The first
// printing of a number gets the cover; reprints and variants keep their own.
export function assignCvCovers(seriesId, cvIssues) {
  const norm = (n) => String(n || '').trim().replace(/^#/, '').replace(/^0+(?=\d)/, '').toLowerCase();
  const byNumber = new Map();
  for (const i of cvIssues) if (i.coverUrl && !byNumber.has(norm(i.number))) byNumber.set(norm(i.number), i.coverUrl);
  transaction(() => {
    const update = db.prepare('UPDATE issues SET cv_cover_url = ? WHERE id = ?');
    for (const issue of db.prepare('SELECT id, number, is_variant FROM issues WHERE series_id = ?').all(seriesId)) {
      update.run(issue.is_variant ? null : byNumber.get(norm(issue.number)) ?? null, issue.id);
    }
    db.prepare('UPDATE series SET cv_synced_at = ? WHERE id = ?').run(now(), seriesId);
  });
}

// Next cover to download: issues without a cover that have a Comic Vine URL;
// requested series first, then owned issues, then wanted, then the rest.
const CV_COVER_QUEUE = `
  WITH req AS (SELECT value AS series_id FROM json_each(:requested)),
  queue AS (
    SELECT i.*, ROW_NUMBER() OVER (
      ORDER BY i.series_id IN (SELECT series_id FROM req) DESC,
        ((i.owned_at IS NOT NULL) * 2 + (i.wanted_at IS NOT NULL)) DESC,
        i.series_id, i.position
    ) AS rn
    FROM issues i
    WHERE i.cv_cover_url IS NOT NULL AND i.cover_file IS NULL
  )`;

export const nextCvCover = (requested = []) =>
  db.prepare(`${CV_COVER_QUEUE} SELECT * FROM queue ORDER BY rn LIMIT 1`).get({ requested: JSON.stringify(requested) });

export const seriesCvQueue = (seriesId, requested = []) =>
  db.prepare(`${CV_COVER_QUEUE} SELECT COUNT(*) AS waiting, MAX(rn) AS last FROM queue WHERE series_id = :series`)
    .get({ requested: JSON.stringify(requested), series: seriesId });

// Per series of the collection: covers and GCD details done and still to come
export const collectionProgress = () =>
  db.prepare(`
    SELECT s.id, s.name, s.cv_state, s.cv_volume_name, s.cv_synced_at,
      COALESCE(SUM(i.cover_file IS NOT NULL), 0) AS covers_done,
      COALESCE(SUM(i.cv_cover_url IS NOT NULL AND i.cover_file IS NULL), 0) AS covers_waiting,
      COALESCE(SUM(i.gcd_id IS NOT NULL AND (i.details_at IS NOT NULL OR i.details_failed = 1)), 0) AS details_done,
      COALESCE(SUM(i.gcd_id IS NOT NULL AND i.details_at IS NULL AND i.details_failed = 0), 0) AS details_waiting
    FROM series s LEFT JOIN issues i ON i.series_id = s.id
    WHERE s.collected_at IS NOT NULL
    GROUP BY s.id ORDER BY s.name COLLATE NOCASE`).all();

export const countCvCoversWaiting = () =>
  db.prepare('SELECT COUNT(*) AS n FROM issues WHERE cv_cover_url IS NOT NULL AND cover_file IS NULL').get().n;

// --- export ---

export function exportRows() {
  return db.prepare(`
    SELECT s.name AS series, s.year_began AS series_year, s.publisher_name AS publisher, s.language,
      i.number, i.variant, i.title, i.isbn, i.barcode, i.key_date,
      i.owned_at, i.read_at, i.wanted_at, i.rating, i.notes,
      s.gcd_id AS gcd_series_id, i.gcd_id AS gcd_issue_id
    FROM issues i JOIN series s ON s.id = i.series_id
    WHERE i.owned_at IS NOT NULL OR i.read_at IS NOT NULL OR i.wanted_at IS NOT NULL OR i.rating IS NOT NULL OR (i.notes IS NOT NULL AND i.notes != '')
    ORDER BY s.name COLLATE NOCASE, s.year_began, i.position`).all();
}

// The series in the collection, with what only you set on them (paused, the Comic Vine link,
// notes), so a restore brings back series without a single marked issue too
export function exportSeries() {
  return db.prepare(`
    SELECT gcd_id AS gcd_series_id, name, year_began, year_ended, publisher_gcd_id, publisher_name,
      language, country, format, notes, collected_at, paused, cv_volume_id, cv_volume_name, cv_state
    FROM series
    WHERE collected_at IS NOT NULL
    ORDER BY name COLLATE NOCASE, year_began, id`).all()
    .map((s) => ({ ...s, paused: Boolean(s.paused) }));
}

// POST /api/restore: a file from export.json put back. Your marks (owned, read, wanted, rating,
// notes) are then exactly the file's: every issue loses its marks, then each line of the file
// finds its issue (by GCD id, else series, number and variant) and gets them back. Series metadata
// (paused, Comic Vine link, unmarked collected series) and scanned barcodes are restored too.
// A series or issue that isn't here is made: a GCD series without its other issues, which the
// background sync fetches like any series due for a refresh; by hand like "Selbst anlegen".
// Every series with a line in the file is in the collection afterwards; series and covers already here stay.
// → { items, series: n made, issues: n made }
const TEXT = (v) => v === null || typeof v === 'string';
const STAMP = (v) => v === null || (typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v)));
const GCD_ID = (v) => v === null || (Number.isSafeInteger(v) && v > 0);
const INT = (v) => v === null || Number.isSafeInteger(v);
const BOOL = (v) => v === null || typeof v === 'boolean' || v === 0 || v === 1;
const CV_STATES = new Set(['auto', 'manual', 'none', 'unmatched']);
const SERIES_CHECKS = {
  gcd_series_id: GCD_ID,
  name: (v) => typeof v === 'string' && v.trim() !== '',
  year_began: INT,
  year_ended: INT,
  publisher_gcd_id: GCD_ID,
  publisher_name: TEXT,
  language: TEXT,
  country: TEXT,
  format: TEXT,
  notes: TEXT,
  collected_at: STAMP,
  paused: BOOL,
  cv_volume_id: GCD_ID,
  cv_volume_name: TEXT,
  cv_state: (v) => v === null || (typeof v === 'string' && CV_STATES.has(v)),
};
const ITEM_CHECKS = {
  series: (v) => typeof v === 'string' && v.trim() !== '',
  series_year: INT,
  publisher: TEXT, language: TEXT, number: TEXT, variant: TEXT, title: TEXT, isbn: TEXT, barcode: TEXT, key_date: TEXT, notes: TEXT,
  owned_at: STAMP, read_at: STAMP, wanted_at: STAMP,
  rating: (v) => v === null || (Number.isSafeInteger(v) && v >= 0 && v <= 5),
  gcd_series_id: GCD_ID, gcd_issue_id: GCD_ID,
};
export function restoreMarks(data) {
  checkBackup(data, 'stapel');
  const seriesList = data.series === undefined ? null : listOf(data, 'series').map((entry, i) => {
    const out = {};
    for (const [key, ok] of Object.entries(SERIES_CHECKS)) {
      const value = entry[key] === undefined && key !== 'name' ? null : entry[key];
      if (!ok(value)) throw broken(`series ${i + 1}: ${key}`);
      out[key] = value;
    }
    out.name = out.name.trim();
    out.paused = out.paused ? 1 : 0;
    return out;
  });
  const items = listOf(data, 'items').map((item, i) => {
    const out = {};
    for (const [key, ok] of Object.entries(ITEM_CHECKS)) {
      const value = item[key] === undefined && key !== 'series' ? null : item[key];
      if (!ok(value)) throw broken(`items ${i + 1}: ${key}`);
      out[key] = value;
    }
    out.series = out.series.trim();
    out.number ??= '';
    out.variant ??= '';
    return out;
  });
  const made = { series: 0, issues: 0 };
  restoring(db, () => {
    db.prepare('UPDATE issues SET owned_at = NULL, read_at = NULL, wanted_at = NULL, rating = NULL, notes = NULL').run();
    const byGcdIssue = db.prepare('SELECT * FROM issues WHERE gcd_id = ?');
    const byName = db.prepare('SELECT * FROM series WHERE gcd_id IS NULL AND name = ? COLLATE NOCASE AND year_began IS ? ORDER BY id LIMIT 1');
    const byNumber = db.prepare('SELECT * FROM issues WHERE series_id = ? AND number = ? AND variant = ? ORDER BY position, id LIMIT 1');
    const mark = db.prepare('UPDATE issues SET owned_at = ?, read_at = ?, wanted_at = ?, rating = ?, notes = ? WHERE id = ?');
    const setBarcode = db.prepare('UPDATE issues SET barcode = ? WHERE id = ?');
    const setIsbn = db.prepare('UPDATE issues SET isbn = COALESCE(isbn, ?) WHERE id = ?');
    if (seriesList) {
      db.prepare('UPDATE series SET paused = 0').run();
      const updateSeriesMeta = db.prepare(`
        UPDATE series SET
          year_ended = COALESCE(?, year_ended),
          publisher_gcd_id = COALESCE(?, publisher_gcd_id),
          publisher_name = COALESCE(?, publisher_name),
          language = COALESCE(?, language),
          country = COALESCE(?, country),
          format = COALESCE(?, format),
          notes = COALESCE(?, notes),
          collected_at = COALESCE(?, collected_at),
          paused = ?,
          cv_volume_id = ?,
          cv_volume_name = ?,
          cv_state = ?,
          cv_synced_at = CASE WHEN cv_volume_id IS ? THEN cv_synced_at ELSE NULL END
        WHERE id = ?`);
      for (const s of seriesList) {
        const found = s.gcd_series_id ? seriesByGcd(s.gcd_series_id) : byName.get(s.name, s.year_began);
        if (found) {
          updateSeriesMeta.run(
            s.year_ended, s.publisher_gcd_id, s.publisher_name, s.language, s.country, s.format, s.notes,
            s.collected_at, s.paused, s.cv_volume_id, s.cv_volume_name, s.cv_state, s.cv_volume_id, found.id,
          );
        } else {
          made.series++;
          insertRow(db, 'series', {
            gcd_id: s.gcd_series_id, name: s.name, year_began: s.year_began, year_ended: s.year_ended,
            publisher_gcd_id: s.publisher_gcd_id, publisher_name: s.publisher_name, language: s.language,
            country: s.country, format: s.format, notes: s.notes, collected_at: s.collected_at, paused: s.paused,
            cv_volume_id: s.cv_volume_id, cv_volume_name: s.cv_volume_name, cv_state: s.cv_state, created_at: now(),
          });
        }
      }
    }
    const seriesFor = (it) => {
      // A GCD series by its id, one made by hand by its name and year
      const found = it.gcd_series_id ? seriesByGcd(it.gcd_series_id) : byName.get(it.series, it.series_year);
      if (found) return found.id;
      made.series++;
      return insertRow(db, 'series', { gcd_id: it.gcd_series_id, name: it.series, year_began: it.series_year, publisher_name: it.publisher, language: it.language, created_at: now() });
    };
    const issueFor = (it) => {
      const known = it.gcd_issue_id && byGcdIssue.get(it.gcd_issue_id);
      if (known) return known.id;
      const seriesId = seriesFor(it);
      const same = byNumber.get(seriesId, it.number, it.variant);
      if (same) return same.id;
      made.issues++;
      const { p } = db.prepare('SELECT COALESCE(MAX(position), 0) + 1 AS p FROM issues WHERE series_id = ?').get(seriesId);
      const variant = Boolean(db.prepare('SELECT 1 FROM issues WHERE series_id = ? AND number = ?').get(seriesId, it.number));
      return insertRow(db, 'issues', { series_id: seriesId, gcd_id: it.gcd_issue_id, position: p, number: it.number, title: it.title ?? '', variant: it.variant,
        is_variant: variant ? 1 : 0, isbn: it.isbn, barcode: it.barcode, key_date: it.key_date, created_at: now() });
    };
    for (const it of items) {
      const issueId = issueFor(it);
      mark.run(it.owned_at, it.read_at, it.wanted_at, it.rating || null, it.notes || null, issueId);
      if (it.barcode) setBarcode.run(it.barcode, issueId);
      if (it.isbn) setIsbn.run(it.isbn, issueId);
      db.prepare('UPDATE series SET collected_at = COALESCE(collected_at, ?) WHERE id = (SELECT series_id FROM issues WHERE id = ?)').run(now(), issueId);
    }
  });
  return { items: items.length, ...made };
}
