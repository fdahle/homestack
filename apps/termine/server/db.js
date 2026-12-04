import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createUserStore } from './kit/users.js';
import { sameSecret } from './kit/links.js';

// Termine keeps the account (the kit's users and settings tables), your calendars (their ICS
// links and the last copy fetched of each), your own appointments, which homestack apps show in
// which mode, and the secret addresses of the feed it gives out.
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

  db.exec(`
    -- One appointment of your own (own.js). start / end_at: 'YYYY-MM-DD' (all day, end the last
    -- day) or 'YYYY-MM-DDTHH:MM' (the server's time zone). repeat: '' or daily, weekly, biweekly,
    -- monthly, yearly; repeat_until: the last day it repeats on, or NULL for open-ended.
    CREATE TABLE IF NOT EXISTS own_events (
      id INTEGER PRIMARY KEY,
      title TEXT NOT NULL,
      all_day INTEGER NOT NULL DEFAULT 0,
      start_at TEXT NOT NULL,
      end_at TEXT NOT NULL,
      location TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL DEFAULT 'private',
      repeat TEXT NOT NULL DEFAULT '',
      repeat_until TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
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

  const OWN_COLS = 'id, title, all_day, start_at AS start, end_at AS "end", location, notes, kind, repeat, repeat_until, created_at, updated_at';
  const ownRow = (r) => r && { ...r, all_day: Boolean(r.all_day) };
  const own = {
    list: () => db.prepare(`SELECT ${OWN_COLS} FROM own_events ORDER BY start_at, id`).all().map(ownRow),
    get: (id) => ownRow(db.prepare(`SELECT ${OWN_COLS} FROM own_events WHERE id = ?`).get(id)) ?? null,
    // f: own.js's ownFields()
    add(f) {
      const at = now();
      return Number(db.prepare(`INSERT INTO own_events (title, all_day, start_at, end_at, location, notes, kind, repeat, repeat_until, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(f.title, f.all_day ? 1 : 0, f.start, f.end, f.location, f.notes, f.kind, f.repeat, f.repeat_until, at, at).lastInsertRowid);
    },
    update: (id, f) => db.prepare(`UPDATE own_events SET title = ?, all_day = ?, start_at = ?, end_at = ?, location = ?, notes = ?, kind = ?, repeat = ?, repeat_until = ?, updated_at = ?
      WHERE id = ?`).run(f.title, f.all_day ? 1 : 0, f.start, f.end, f.location, f.notes, f.kind, f.repeat, f.repeat_until, now(), id),
    remove: (id) => db.prepare('DELETE FROM own_events WHERE id = ?').run(id),
    // The colour they show in (the settings)
    color: () => {
      const c = users.getSetting('own_color');
      return COLORS.includes(c) ? c : 'purple';
    },
    setColor: (c) => users.setSetting('own_color', c),
  };

  // The feed Termine gives out (subscribe.js): one secret address per mode, none until you make
  // one; a new one replaces the old, which stops working
  const FEED_MODES = ['all', 'private', 'work'];
  const subscriptions = {
    get: () => Object.fromEntries(FEED_MODES.map((m) => [m, users.getSetting(`feed_${m}`) || null])),
    renew(m) {
      const token = randomBytes(24).toString('base64url');
      users.setSetting(`feed_${m}`, token);
      return token;
    },
    remove: (m) => db.prepare('DELETE FROM settings WHERE key = ?').run(`feed_${m}`),
    // The mode whose address this is, or null
    modeOf(token) {
      if (typeof token !== 'string' || token.length < 16 || token.length > 100) return null;
      const saved = subscriptions.get();
      return FEED_MODES.find((m) => saved[m] && sameSecret(saved[m], token)) ?? null;
    },
  };

  return { db, users, feeds, sources, notes, own, subscriptions };
}
