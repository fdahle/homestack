import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createUserStore } from './kit/users.js';

// Termine keeps the account (the kit's users and settings tables), your calendars (their ICS
// links and the last copy fetched of each) and which homestack apps show in which mode.
// The events themselves are read from those copies when asked for (ics.js).
export const DATA_DIR = process.env.DATA_DIR || './data';

export const KINDS = ['private', 'work'];
// The homestack apps in the calendar, each in a mode, in both, or off
export const SOURCE_KINDS = ['private', 'work', 'both', 'off'];
export const SOURCES = ['todo', 'stammtisch', 'stammbaum', 'fernweh'];
const DEFAULT_SOURCES = { todo: 'both', stammtisch: 'private', stammbaum: 'private', fernweh: 'private' };
export const COLORS = ['blue', 'teal', 'green', 'yellow', 'orange', 'red', 'pink', 'purple', 'gray'];

export function openDatabase(path = join(DATA_DIR, 'termine.db')) {
  if (path !== ':memory:') mkdirSync(DATA_DIR, { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  const users = createUserStore(db);

  db.exec(`
    -- One calendar you subscribe to. url: its ICS address (secret: never sent to the page in
    -- full). kind: private or work. ics: the last copy fetched; etag / last_modified: to ask
    -- the server whether it changed. error: why the last fetch failed (the copy stays).
    CREATE TABLE IF NOT EXISTS feeds (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      url TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'private',
      color TEXT NOT NULL DEFAULT 'blue',
      position INTEGER NOT NULL DEFAULT 0,
      ics TEXT,
      etag TEXT,
      last_modified TEXT,
      fetched_at TEXT,
      checked_at TEXT,
      error TEXT,
      created_at TEXT NOT NULL
    );
  `);

  db.exec(`
    -- A note in Notizbuch about one meeting. event: the occurrence (uid#start, as ics.js makes
    -- it); series: the uid alone, so a repeating meeting finds last time's note; start: when it is.
    CREATE TABLE IF NOT EXISTS event_notes (
      event TEXT PRIMARY KEY,
      series TEXT NOT NULL,
      start TEXT NOT NULL,
      note_id TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS event_notes_series ON event_notes (series, start);
  `);

  const now = () => new Date().toISOString();
  const COLS = 'id, name, url, kind, color, position, fetched_at, checked_at, error, created_at';

  const feeds = {
    list: () => db.prepare(`SELECT ${COLS} FROM feeds ORDER BY position, id`).all(),
    get: (id) => db.prepare(`SELECT ${COLS}, etag, last_modified FROM feeds WHERE id = ?`).get(id),
    // id → { ics, fetched_at } of the ones fetched at least once
    copies: () => db.prepare('SELECT id, ics, fetched_at FROM feeds WHERE ics IS NOT NULL').all(),
    add({ name, url, kind, color, ics, etag = null, lastModified = null }) {
      const position = (db.prepare('SELECT MAX(position) AS p FROM feeds').get().p ?? 0) + 1;
      const at = now();
      return Number(db.prepare(`INSERT INTO feeds (name, url, kind, color, position, ics, etag, last_modified, fetched_at, checked_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(name, url, kind, color, position, ics, etag, lastModified, at, at, at).lastInsertRowid);
    },
    update(id, fields) {
      const keys = Object.keys(fields).filter((k) => ['name', 'url', 'kind', 'color'].includes(k));
      if (keys.length) db.prepare(`UPDATE feeds SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => fields[k]), id);
    },
    remove: (id) => db.prepare('DELETE FROM feeds WHERE id = ?').run(id),
    saveCopy: (id, { ics, etag, lastModified }) => db.prepare('UPDATE feeds SET ics = ?, etag = ?, last_modified = ?, fetched_at = ?, checked_at = ?, error = NULL WHERE id = ?')
      .run(ics, etag ?? null, lastModified ?? null, now(), now(), id),
    unchanged: (id) => db.prepare('UPDATE feeds SET checked_at = ?, error = NULL WHERE id = ?').run(now(), id),
    failed: (id, error) => db.prepare('UPDATE feeds SET checked_at = ?, error = ? WHERE id = ?').run(now(), error, id),
  };

  const sources = {
    get() {
      let saved = {};
      try {
        saved = JSON.parse(users.getSetting('sources') || '{}');
      } catch {
        // starts over
      }
      return Object.fromEntries(SOURCES.map((s) => [s, SOURCE_KINDS.includes(saved[s]) ? saved[s] : DEFAULT_SOURCES[s]]));
    },
    set(next) {
      users.setSetting('sources', JSON.stringify({ ...sources.get(), ...next }));
      return sources.get();
    },
    // To-do's area for work mode (its own "Arbeit": only those tasks show at work); '' for all
    workArea: () => users.getSetting('todo_work_area') ?? 'Arbeit',
    setWorkArea: (name) => users.setSetting('todo_work_area', String(name).trim().slice(0, 40)),
  };

  const notes = {
    // event uid → note id, for the events given
    forEvents(uids) {
      if (!uids.length) return new Map();
      const rows = db.prepare(`SELECT event, note_id FROM event_notes WHERE event IN (${uids.map(() => '?').join(',')})`).all(...uids);
      return new Map(rows.map((r) => [r.event, r.note_id]));
    },
    of: (uid) => db.prepare('SELECT * FROM event_notes WHERE event = ?').get(uid) ?? null,
    // The note of the same series before `start` (last time's meeting)
    before: (series, start) => db.prepare('SELECT * FROM event_notes WHERE series = ? AND start < ? ORDER BY start DESC LIMIT 1').get(series, start) ?? null,
    save: ({ event, series, start, noteId }) => db.prepare('INSERT INTO event_notes (event, series, start, note_id, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (event) DO UPDATE SET note_id = excluded.note_id')
      .run(event, series, start, noteId, now()),
    forget: (uid) => db.prepare('DELETE FROM event_notes WHERE event = ?').run(uid),
  };

  return { db, users, feeds, sources, notes };
}
