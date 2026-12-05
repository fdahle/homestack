import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { broken, checkBackup, cleanRow, columnsOf, insertRow, listOf, restoring } from './kit/backup.js';
import { createUserStore } from './kit/users.js';
import { BadRequest, datesInOrder, FORMATS, isPartialDate } from './books.js';
import { chapterAt, readLimit } from './passages.js';

export const DATA_DIR = process.env.DATA_DIR || './data';
export const COVER_DIR = join(DATA_DIR, 'covers');
mkdirSync(COVER_DIR, { recursive: true });

export const db = new DatabaseSync(join(DATA_DIR, 'regal.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  -- One row per book: what the catalogs or Calibre know about it, and what you did with it.
  -- source: where it came from: 'openlibrary', 'google', 'calibre' or 'manual'.
  -- authors, isbns (ISBN-13), tags (Calibre's), formats (Calibre's: EPUB, PDF, …): JSON arrays.
  -- language: 'de', 'en', … (three letters where there is no two-letter code).
  -- cover_url: the catalog's cover, downloaded into cover_file.
  -- cover_source: 'catalog' (downloaded), 'calibre' (copied from the library) or 'photo' (your own, never replaced).
  -- calibre_*: the Calibre book it is linked to; in_calibre = 0 once it is gone from the library.
  -- calibre_cover: size and time of the cover.jpg last copied, to notice a new one.
  -- status: want (don't have it yet), unread (have it), reading, read, dropped. rating: 1–10, shown as half stars.
  -- started_on / finished_on: 'YYYY', 'YYYY-MM' or 'YYYY-MM-DD', as precise as you remember it.
  -- current_page: where you are while reading.
  -- updated_at: your last change (a Calibre sync doesn't count; that is synced_at).
  CREATE TABLE IF NOT EXISTS books (
    id INTEGER PRIMARY KEY,
    source TEXT NOT NULL DEFAULT 'manual',
    title TEXT NOT NULL,
    subtitle TEXT,
    authors TEXT NOT NULL DEFAULT '[]',
    series TEXT,
    series_index REAL,
    year INTEGER,
    publisher TEXT,
    pages INTEGER,
    isbns TEXT NOT NULL DEFAULT '[]',
    language TEXT,
    description TEXT,
    tags TEXT NOT NULL DEFAULT '[]',
    ol_work TEXT,
    ol_edition TEXT,
    google_id TEXT,
    cover_url TEXT,
    cover_file TEXT,
    cover_source TEXT,
    calibre_id INTEGER,
    calibre_uuid TEXT UNIQUE,
    in_calibre INTEGER NOT NULL DEFAULT 0,
    formats TEXT NOT NULL DEFAULT '[]',
    calibre_cover TEXT,
    status TEXT NOT NULL DEFAULT 'want',
    format TEXT,
    lent_to TEXT NOT NULL DEFAULT '[]',
    recommended_by TEXT NOT NULL DEFAULT '[]',
    rating INTEGER,
    started_on TEXT,
    finished_on TEXT,
    current_page INTEGER,
    notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    synced_at TEXT
  );
  CREATE INDEX IF NOT EXISTS books_status ON books (status);

  -- Past readings of a book (when you read it again, the previous run is archived here).
  CREATE TABLE IF NOT EXISTS book_reads (
    id INTEGER PRIMARY KEY,
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    started_on TEXT,
    finished_on TEXT,
    rating INTEGER,
    notes TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS book_reads_book ON book_reads (book_id, id);

  -- The Lesehilfe of a book you set it up for (reader.js). Deleting the book deletes all of it.
  -- state: how far the setup is: 'reading' (the EPUB), 'embedding' (search vectors), 'chapters'
  --   (Gemini's pass through the chapters), 'ready'. error: why the last step failed, else null.
  -- step / steps: progress within the state. words: the book's length; positions are counted in words.
  -- position: where you said you are in the Lesehilfe, in words; null = the page on the book counts.
  -- lang: the language summaries and answers are written in. tokens_*: what went to and came from Gemini,
  -- cost: what that cost in US dollars (at the prices of the day it was used).
  -- batch: the chapter pass as one Gemini batch (half the price): JSON { name, chapters } while it waits
  --   at Google, 'off' after a batch failed (the rest then goes as single requests), else null.
  CREATE TABLE IF NOT EXISTS reader_books (
    book_id INTEGER PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
    state TEXT NOT NULL,
    error TEXT,
    step INTEGER NOT NULL DEFAULT 0,
    steps INTEGER NOT NULL DEFAULT 0,
    words INTEGER NOT NULL DEFAULT 0,
    position INTEGER,
    lang TEXT NOT NULL DEFAULT 'de',
    model TEXT,
    embed_model TEXT,
    tokens_in INTEGER NOT NULL DEFAULT 0,
    tokens_out INTEGER NOT NULL DEFAULT 0,
    cost REAL NOT NULL DEFAULT 0,
    batch TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  -- start / words: where the chapter begins in the book and how long it is, in words.
  -- summary, notes: from Gemini's pass; notes is JSON { characters: [{ name, otherNames, note,
  --   relations: [{ to, relation }] }], terms: [{ name, kind, note }] }, what this chapter tells.
  CREATE TABLE IF NOT EXISTS reader_chapters (
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    idx INTEGER NOT NULL,
    title TEXT,
    start INTEGER NOT NULL,
    words INTEGER NOT NULL,
    summary TEXT,
    notes TEXT,
    PRIMARY KEY (book_id, idx)
  );
  -- About 300 words of the book each, never across a chapter. vector: the search vector (float32s).
  CREATE TABLE IF NOT EXISTS reader_passages (
    id INTEGER PRIMARY KEY,
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    chapter INTEGER NOT NULL,
    start INTEGER NOT NULL,
    words INTEGER NOT NULL,
    text TEXT NOT NULL,
    vector BLOB
  );
  CREATE INDEX IF NOT EXISTS reader_passages_book ON reader_passages (book_id, start);
  -- Full-text search over the passages, kept in step by the triggers
  CREATE VIRTUAL TABLE IF NOT EXISTS reader_fts USING fts5(text, content='reader_passages', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
  CREATE TRIGGER IF NOT EXISTS reader_passages_ai AFTER INSERT ON reader_passages BEGIN
    INSERT INTO reader_fts (rowid, text) VALUES (new.id, new.text);
  END;
  CREATE TRIGGER IF NOT EXISTS reader_passages_ad AFTER DELETE ON reader_passages BEGIN
    INSERT INTO reader_fts (reader_fts, rowid, text) VALUES ('delete', old.id, old.text);
  END;
  -- Your questions and Gemini's answers. answer: JSON { sentences: [{ text, sources, check }],
  --   sources: [{ n, kind, bookId, bookTitle, chapter, chapterTitle, text }], answerable, books }.
  -- position: how far it was allowed to look, in words.
  CREATE TABLE IF NOT EXISTS reader_questions (
    id INTEGER PRIMARY KEY,
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    question TEXT NOT NULL,
    answer TEXT NOT NULL,
    position INTEGER,
    detailed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS reader_questions_book ON reader_questions (book_id, id);
`);

export const now = () => new Date().toISOString();

// 'YYYY-MM-DD' in the server's time zone (TZ), not UTC
export function localDate(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Accounts and settings (users, settings tables)
export const users = createUserStore(db);

// Once per database, counted in user_version:
// 1: "unread" came next to "want". A book from Calibre is one you have, so those still on
//    "want" become "unread", and so does the status new Calibre books get, if it was "want".
// 2: the Lesehilfe counts what it cost and can send the chapters as a batch
// 3: how you have the book (format: 'physical' | 'ebook' | 'audiobook'), and people from Contacts:
//    who you lent it to, who recommended it (lent_to, recommended_by: [{ id, name }])
const MIGRATIONS = [
  () => {
    db.exec("UPDATE books SET status = 'unread' WHERE status = 'want' AND calibre_id IS NOT NULL");
    if (users.getSetting('calibre_default_status') === 'want') users.setSetting('calibre_default_status', 'unread');
  },
  () => {
    const columns = db.prepare('PRAGMA table_info(reader_books)').all().map((c) => c.name);
    if (!columns.includes('cost')) db.exec('ALTER TABLE reader_books ADD COLUMN cost REAL NOT NULL DEFAULT 0');
    if (!columns.includes('batch')) db.exec('ALTER TABLE reader_books ADD COLUMN batch TEXT');
  },
  () => {
    const columns = db.prepare('PRAGMA table_info(books)').all().map((c) => c.name);
    if (!columns.includes('format')) db.exec('ALTER TABLE books ADD COLUMN format TEXT');
    if (!columns.includes('lent_to')) db.exec("ALTER TABLE books ADD COLUMN lent_to TEXT NOT NULL DEFAULT '[]'");
    if (!columns.includes('recommended_by')) db.exec("ALTER TABLE books ADD COLUMN recommended_by TEXT NOT NULL DEFAULT '[]'");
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

// --- books ---

// Columns that may be written through insertBook/updateBook
const BOOK_COLUMNS = [
  'source', 'title', 'subtitle', 'authors', 'series', 'series_index', 'year', 'publisher', 'pages', 'isbns', 'language',
  'description', 'tags', 'ol_work', 'ol_edition', 'google_id', 'cover_url', 'cover_file', 'cover_source',
  'calibre_id', 'calibre_uuid', 'in_calibre', 'formats', 'calibre_cover',
  'status', 'format', 'lent_to', 'recommended_by', 'rating', 'started_on', 'finished_on', 'current_page', 'notes',
];
// Lists of text
const TEXT_LISTS = ['authors', 'isbns', 'tags', 'formats'];
// Contacts from Contacts: [{ id, name }]
const PEOPLE_COLUMNS = ['lent_to', 'recommended_by'];
const JSON_COLUMNS = [...TEXT_LISTS, ...PEOPLE_COLUMNS];

function toRow(fields) {
  const row = {};
  for (const [k, v] of Object.entries(fields)) {
    if (!BOOK_COLUMNS.includes(k) || v === undefined) continue;
    row[k] = JSON_COLUMNS.includes(k) ? JSON.stringify(v ?? []) : v;
  }
  return row;
}

function fromRow(row) {
  if (!row) return row;
  const book = { ...row };
  for (const k of JSON_COLUMNS) if (k in row) book[k] = JSON.parse(row[k] || '[]');
  return book;
}

// The list leaves out the long publisher descriptions
const LIST_COLUMNS = `id, source, title, subtitle, authors, series, series_index, year, publisher, pages, isbns, language,
  tags, cover_file, in_calibre, calibre_id, formats, status, format, lent_to, recommended_by, rating, started_on, finished_on, current_page, notes, created_at, updated_at`;

export const listBooks = () => db.prepare(`SELECT ${LIST_COLUMNS} FROM books ORDER BY title COLLATE NOCASE`).all().map(fromRow);
// All distinct tags across the library, most used first
export function allTags() {
  const counts = new Map();
  for (const row of db.prepare("SELECT tags FROM books WHERE tags != '[]'").all()) {
    for (const tag of JSON.parse(row.tags || '[]')) {
      if (tag) counts.set(tag, (counts.get(tag) || 0) + 1);
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => t);
}
// The books of a series in their order (for the book page)
export const seriesBooks = (series) => (series
  ? db.prepare(`SELECT id, title, series_index, status, cover_file, in_calibre, formats FROM books WHERE series = ? COLLATE NOCASE
      ORDER BY series_index IS NULL, series_index, title COLLATE NOCASE`).all(series).map(fromRow)
  : []);
// Your own books without a cover (after a restore or an import): the catalog's may be fetched for them
export const booksWithoutCover = () => db.prepare(`SELECT id, cover_url, isbns FROM books
  WHERE cover_file IS NULL AND in_calibre = 0 AND (cover_source IS NULL OR cover_source = 'catalog') ORDER BY id`).all()
  .map((b) => ({ ...b, isbns: JSON.parse(b.isbns || '[]') }));
export const getBook = (id) => fromRow(db.prepare('SELECT * FROM books WHERE id = ?').get(id));
export const allBooks = () => db.prepare('SELECT * FROM books').all().map(fromRow);

// The ways a catalog book may already be in Regal: its work, edition, Google volume or an ISBN.
// Returns a function hit/book → id or null.
export function libraryIndex() {
  const rows = db.prepare('SELECT id, isbns, ol_work, google_id FROM books').all();
  const keys = new Map();
  for (const r of rows) {
    for (const isbn of JSON.parse(r.isbns || '[]')) keys.set(`isbn:${isbn}`, r.id);
    if (r.ol_work) keys.set(`ol:${r.ol_work}`, r.id);
    if (r.google_id) keys.set(`gb:${r.google_id}`, r.id);
  }
  return (b) => {
    const candidates = [b.work && `ol:${b.work}`, b.ol_work && `ol:${b.ol_work}`, b.volume && `gb:${b.volume}`, b.google_id && `gb:${b.google_id}`,
      b.isbn && `isbn:${b.isbn}`, ...(b.isbns || []).map((i) => `isbn:${i}`)];
    for (const k of candidates) if (k && keys.has(k)) return keys.get(k);
    return null;
  };
}

export function insertBook(fields, { at = now() } = {}) {
  const row = toRow(fields);
  const keys = Object.keys(row);
  const { lastInsertRowid } = db.prepare(`INSERT INTO books (${keys.join(', ')}, created_at, updated_at) VALUES (${keys.map(() => '?').join(', ')}, ?, ?)`)
    .run(...Object.values(row), at, at);
  return Number(lastInsertRowid);
}

// touch: false for changes that aren't yours (the Calibre sync), so "recently changed" stays yours
export function updateBook(id, fields, { touch = true } = {}) {
  const row = toRow(fields);
  const keys = Object.keys(row);
  if (!keys.length) return;
  const stamp = touch ? 'updated_at' : 'synced_at';
  db.prepare(`UPDATE books SET ${keys.map((k) => `${k} = ?`).join(', ')}, ${stamp} = ? WHERE id = ?`).run(...Object.values(row), now(), id);
}

export const deleteBook = (id) => db.prepare('DELETE FROM books WHERE id = ?').run(id).changes > 0;

// --- re-read history ---

export const listReads = (bookId) => db.prepare(
  'SELECT * FROM book_reads WHERE book_id = ? ORDER BY COALESCE(finished_on, started_on, created_at) DESC, id DESC',
).all(bookId);

export function insertRead(bookId, { started_on = null, finished_on = null, rating = null, notes = null } = {}, { at = now() } = {}) {
  const { lastInsertRowid } = db.prepare(
    'INSERT INTO book_reads (book_id, started_on, finished_on, rating, notes, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(bookId, started_on ?? null, finished_on ?? null, rating ?? null, notes ?? null, at);
  return Number(lastInsertRowid);
}

// All earlier reads, for the stats (each finished one counts in its year)
export const allReads = () => db.prepare('SELECT id, book_id, started_on, finished_on, rating FROM book_reads ORDER BY book_id, id').all();

export const deleteRead = (bookId, readId) => db.prepare('DELETE FROM book_reads WHERE id = ? AND book_id = ?').run(readId, bookId).changes > 0;

// Archives the current finished run into book_reads and starts a fresh reading run today
export function startReread(bookId, today = localDate()) {
  return transaction(() => {
    const book = getBook(bookId);
    if (!book) return null;
    insertRead(bookId, {
      started_on: book.started_on ?? null,
      finished_on: book.finished_on ?? null,
      rating: book.rating ?? null,
      notes: null,
    });
    updateBook(bookId, { status: 'reading', started_on: today, finished_on: null, current_page: null });
    return { book: getBook(bookId), reads: listReads(bookId) };
  });
}

// Several writes as one: all or nothing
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

// --- for Start (GET /api/link/today) ---

// The books you're reading, the last one you touched first (updated_at only moves with your own
// changes: starting it, the page). progress: { percent, chapter, chapters } as far as Regal knows:
// the percent from the page (or the Lesehilfe's position), the chapter only with a Lesehilfe set up.
// page, pages: the page you're on and how many it has (null when not known), for Start's "Seite …".
export function readingNow(limit = 8) {
  const rows = db.prepare(`SELECT b.id, b.title, b.authors, b.cover_file, b.status, b.pages, b.current_page, r.position, r.words
    FROM books b LEFT JOIN reader_books r ON r.book_id = b.id
    WHERE b.status = 'reading' ORDER BY b.updated_at DESC, b.id DESC LIMIT ?`).all(limit);
  const chaptersOf = db.prepare('SELECT idx, start, words FROM reader_chapters WHERE book_id = ? ORDER BY idx');
  return rows.map((b) => {
    const chapters = b.words > 0 ? chaptersOf.all(b.id) : [];
    let progress = null;
    if (chapters.length) {
      const at = readLimit(b, b.position, b.words);
      progress = { percent: Math.round((100 * at) / b.words), chapter: chapterAt(chapters, at).idx + 1, chapters: chapters.length };
    } else if (b.pages > 0 && b.current_page != null) {
      progress = { percent: Math.max(0, Math.min(100, Math.round((100 * b.current_page) / b.pages))), chapter: null, chapters: null };
    }
    return {
      id: b.id,
      title: b.title,
      authors: JSON.parse(b.authors || '[]'),
      cover: b.cover_file ? `/covers/${b.cover_file}` : null,
      path: `/book/${b.id}`,
      progress,
      page: b.current_page ?? null,
      pages: b.pages ?? null,
    };
  });
}

// Start setting the page of a book you're reading (POST /api/link/page). → the book as
// readingNow gives it, or null when there is no such book being read. A page past the end is a 400.
export function setReadingPage(id, page) {
  const book = getBook(id);
  if (!book || book.status !== 'reading') return null;
  if (book.pages && page > book.pages) throw new BadRequest('bad_page');
  updateBook(id, { current_page: page });
  return readingNow(1_000).find((b) => b.id === id) ?? null;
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

// Books by title, author and series, in the library's order (by title)
export function searchBooks(query, limit = 6) {
  const rows = db.prepare('SELECT id, title, authors, series, series_index, cover_file FROM books ORDER BY title COLLATE NOCASE, id').all()
    .map((b) => ({ ...b, authors: JSON.parse(b.authors || '[]') }));
  return rankHits(rows, query, {
    title: (b) => b.title,
    also: (b) => [...b.authors, b.series],
    hit: (b) => ({
      id: b.id,
      title: b.title,
      detail: [b.authors.join(', '), b.series && (b.series_index != null ? `${b.series} ${b.series_index}` : b.series)].filter(Boolean).join(' · '),
      path: `/book/${b.id}`,
      ...(b.cover_file ? { image: `/covers/${b.cover_file}` } : {}),
    }),
  }, limit);
}

// --- settings ---

export const getJsonSetting = (key, fallback = null) => {
  const value = users.getSetting(key);
  try {
    return value == null ? fallback : JSON.parse(value);
  } catch {
    return fallback;
  }
};
export const setJsonSetting = (key, value) => users.setSetting(key, JSON.stringify(value));

// The catalog's cover address stays in: after a restore, the covers of your own books are fetched
// from there again (server.js, fetchMissingCovers)
export const exportAll = () => ({
  books: db.prepare('SELECT * FROM books ORDER BY title COLLATE NOCASE').all().map(fromRow)
    .map(({ cover_file, cover_source, calibre_cover, synced_at, ...b }) => b),
  reads: db.prepare('SELECT * FROM book_reads ORDER BY book_id, id').all(),
});

// What a book from Calibre has of yours: the rest is Calibre's, brought by the sync
const OWN_COLUMNS = ['status', 'format', 'lent_to', 'recommended_by', 'rating', 'started_on', 'finished_on', 'current_page', 'notes', 'updated_at'];

// POST /api/restore: a file from exportAll put back. Regal's own part comes back as it was:
//   - a book from Calibre (calibre_uuid) that is here gets your status, format, rating, dates,
//     page and notes from the file; Calibre's part (title, authors, formats, cover) stays as the
//     last sync brought it. One that isn't here comes back whole and is linked by the next sync.
//   - books you added yourself are exactly the file's afterwards: the same one (same id and
//     title) is updated and keeps its cover, the others come back without a cover (fetched again
//     from the catalog afterwards, server.js), and your own books not in the file are deleted.
//   - Calibre books that aren't in the file stay as they are: Calibre decides about those.
//   - past reads (`reads`), when present in the backup, replace those of the restored books
//     (older backups without `reads` restore cleanly without touching existing reads of kept books).
// Ids stay as in the file where they are free (Start links to them).
// statuses: the allowed ones (books.js). → { books, reads, removedCovers }
export function restoreBooks(data, statuses, formats = FORMATS) {
  checkBackup(data, 'regal');
  const columns = columnsOf(db, 'books');
  const rows = listOf(data, 'books').map((book, i) => {
    const { cover_file, cover_source, calibre_cover, synced_at, ...rest } = book;
    const row = cleanRow(columns, 'books', rest, i, { json: JSON_COLUMNS });
    const bad = (column) => broken(`books ${i + 1}: ${column}`);
    if (!Number.isSafeInteger(row.id) || row.id < 1) throw bad('id');
    if (row.status !== undefined && !statuses.includes(row.status)) throw bad('status');
    if (row.format != null && !formats.includes(row.format)) throw bad('format');
    if (row.rating != null && !(row.rating >= 1 && row.rating <= 10)) throw bad('rating');
    if (row.cover_url != null && !/^https?:\/\//.test(row.cover_url)) throw bad('cover_url');
    for (const k of JSON_COLUMNS) {
      if (row[k] == null) continue;
      const list = JSON.parse(row[k]);
      const ok = TEXT_LISTS.includes(k)
        ? (v) => typeof v === 'string'
        : (v) => v && typeof v === 'object' && Number.isSafeInteger(v.id) && v.id > 0 && typeof v.name === 'string';
      if (!Array.isArray(list) || !list.every(ok)) throw bad(k);
    }
    return row;
  });
  const ids = new Set();
  const uuids = new Set();
  for (const [i, row] of rows.entries()) {
    if (ids.has(row.id)) throw broken(`books ${i + 1}: id ${row.id} twice`);
    if (row.calibre_uuid && uuids.has(row.calibre_uuid)) throw broken(`books ${i + 1}: calibre_uuid twice`);
    ids.add(row.id);
    if (row.calibre_uuid) uuids.add(row.calibre_uuid);
  }
  const hasReads = 'reads' in data && data.reads !== undefined;
  const readColumns = columnsOf(db, 'book_reads');
  const readIds = new Set();
  const readRows = hasReads ? listOf(data, 'reads').map((read, i) => {
    const row = cleanRow(readColumns, 'reads', read, i);
    const bad = (column) => broken(`reads ${i + 1}: ${column}`);
    if (!Number.isSafeInteger(row.id) || row.id < 1) throw bad('id');
    if (readIds.has(row.id)) throw broken(`reads ${i + 1}: id ${row.id} twice`);
    readIds.add(row.id);
    if (!Number.isSafeInteger(row.book_id) || !ids.has(row.book_id)) throw bad('book_id');
    if (row.started_on != null && !isPartialDate(row.started_on)) throw bad('started_on');
    if (row.finished_on != null && !isPartialDate(row.finished_on)) throw bad('finished_on');
    if (!datesInOrder(row.started_on, row.finished_on)) throw bad('finished_on');
    if (row.rating != null && !(row.rating >= 1 && row.rating <= 10)) throw bad('rating');
    if (!row.created_at) row.created_at = now();
    return row;
  }) : [];

  const removedCovers = [];
  restoring(db, () => {
    const here = db.prepare('SELECT id, title, calibre_uuid, cover_file FROM books').all();
    const byUuid = new Map(here.filter((b) => b.calibre_uuid).map((b) => [b.calibre_uuid, b]));
    const ownById = new Map(here.filter((b) => !b.calibre_uuid).map((b) => [b.id, b]));
    const update = (id, values) => {
      const keys = Object.keys(values);
      if (keys.length) db.prepare(`UPDATE books SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => values[k]), id);
    };
    const kept = new Set();
    const toInsert = [];
    const bookIdMap = new Map();
    for (const row of rows) {
      const calibre = row.calibre_uuid ? byUuid.get(row.calibre_uuid) : null;
      const own = !row.calibre_uuid ? ownById.get(row.id) : null;
      if (calibre) {
        kept.add(calibre.id);
        bookIdMap.set(row.id, calibre.id);
        update(calibre.id, Object.fromEntries(OWN_COLUMNS.filter((k) => k in row).map((k) => [k, row[k]])));
      } else if (own && own.title === row.title) {
        kept.add(own.id);
        bookIdMap.set(row.id, own.id);
        const { id, ...values } = row;
        update(own.id, values);
      } else {
        toInsert.push(row);
      }
    }
    // Your own books that aren't in the file, before the new ones take their ids
    for (const book of ownById.values()) {
      if (kept.has(book.id)) continue;
      db.prepare('DELETE FROM books WHERE id = ?').run(book.id);
      if (book.cover_file) removedCovers.push(book.cover_file);
    }
    const taken = (id) => Boolean(db.prepare('SELECT 1 FROM books WHERE id = ?').get(id));
    for (const row of toInsert) {
      const { id, ...values } = row;
      const newId = insertRow(db, 'books', taken(id) ? values : row);
      bookIdMap.set(row.id, newId);
    }
    if (hasReads) {
      const delReads = db.prepare('DELETE FROM book_reads WHERE book_id = ?');
      for (const actualBookId of new Set(bookIdMap.values())) delReads.run(actualBookId);
      const readTaken = (id) => Boolean(db.prepare('SELECT 1 FROM book_reads WHERE id = ?').get(id));
      for (const row of readRows) {
        const mapped = { ...row, book_id: bookIdMap.get(row.book_id) };
        const { id, ...values } = mapped;
        insertRow(db, 'book_reads', readTaken(id) ? values : mapped);
      }
    }
  });
  return { books: rows.length, reads: readRows.length, removedCovers };
}
