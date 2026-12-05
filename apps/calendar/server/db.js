import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { createUserStore } from './kit/users.js';
import { sameSecret } from './kit/links.js';
import { broken, checkBackup, cleanRow, columnsOf, insertRow, listOf, replaceRows, restoring } from './kit/backup.js';

// Calendar keeps the account (the kit's users and settings tables), your calendars (their ICS
// links and the last copy fetched of each), your own appointments, which homestack apps show in
// which mode, and the secret addresses of the feed it gives out.
// The events themselves are read from those copies when asked for (ics.js).
export const DATA_DIR = process.env.DATA_DIR || './data';

export const KINDS = ['private', 'work'];
// The homestack apps in the calendar, each in a mode, in both, or off
export const SOURCE_KINDS = ['private', 'work', 'both', 'off'];
export const SOURCES = ['todo', 'contacts', 'stammbaum', 'fernweh', 'watchlist', 'checkpoint'];
const DEFAULT_SOURCES = { todo: 'both', contacts: 'both', stammbaum: 'private', fernweh: 'private', watchlist: 'private', checkpoint: 'private' };
// Meeting reminders: how many minutes before
export const REMIND_MINUTES = [5, 10, 15, 30];
export const DEFAULT_REMIND_MINUTES = 10;
export const COLORS = ['blue', 'teal', 'green', 'yellow', 'orange', 'red', 'pink', 'purple', 'gray'];

const DB_FILE = join(DATA_DIR, 'calendar.db');

// The database file from when the app was called Termine moves over on the first start
function carryOver(path) {
  const legacy = join(DATA_DIR, 'termine.db');
  if (path !== DB_FILE || existsSync(path) || !existsSync(legacy)) return;
  for (const suffix of ['', '-wal', '-shm']) {
    if (existsSync(legacy + suffix)) renameSync(legacy + suffix, path + suffix);
  }
}

export function openDatabase(path = DB_FILE) {
  if (path !== ':memory:') mkdirSync(DATA_DIR, { recursive: true });
  carryOver(path);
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
  // skips: the occurrences of a repeating one left out (their starts, separated by spaces).
  // Added later: older databases get the column here.
  if (!db.prepare('PRAGMA table_info(own_events)').all().some((c) => c.name === 'skips')) {
    db.exec("ALTER TABLE own_events ADD COLUMN skips TEXT NOT NULL DEFAULT ''");
  }

  db.exec(`
    -- Devices signed up for meeting reminders (web push, reminders.js), and what went out (once)
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      endpoint TEXT PRIMARY KEY,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS push_sent (key TEXT PRIMARY KEY, sent_at TEXT NOT NULL);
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
    // ids: all feeds' ids in the new order (the settings' arrows); unknown ones are left out
    reorder(ids) {
      const set = db.prepare('UPDATE feeds SET position = ? WHERE id = ?');
      ids.forEach((id, i) => set.run(i + 1, id));
    },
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
      saved.contacts ??= saved.people ?? saved.stammtisch; // its names before: People, Stammtisch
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

  const OWN_COLS = 'id, title, all_day, start_at AS start, end_at AS "end", location, notes, kind, repeat, repeat_until, skips, created_at, updated_at';
  const ownRow = (r) => r && { ...r, all_day: Boolean(r.all_day), skips: r.skips ? r.skips.split(' ') : [] };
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
    // Leaves out one occurrence of a repeating one (start: as the occurrence's uid has it)
    skip(id, start) {
      const row = own.get(id);
      if (!row || row.skips.includes(start)) return;
      db.prepare('UPDATE own_events SET skips = ?, updated_at = ? WHERE id = ?').run([...row.skips, start].sort().join(' '), now(), id);
    },
    // The colour they show in (the settings)
    color: () => {
      const c = users.getSetting('own_color');
      return COLORS.includes(c) ? c : 'purple';
    },
    setColor: (c) => users.setSetting('own_color', c),
  };

  // The feed Calendar gives out (subscribe.js): one secret address per mode, none until you make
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

  const VALID_REPEATS = ['', 'daily', 'weekly', 'biweekly', 'monthly', 'yearly'];

  function exportAll() {
    return {
      own_events: db.prepare('SELECT id, title, all_day, start_at, end_at, location, notes, kind, repeat, repeat_until, skips, created_at, updated_at FROM own_events ORDER BY id')
        .all()
        .map((r) => ({ ...r, all_day: Boolean(r.all_day) })),
      feeds: db.prepare('SELECT id, name, url, kind, color, position, created_at FROM feeds ORDER BY position, id').all(),
      event_notes: db.prepare('SELECT event, series, start, note_id, created_at FROM event_notes ORDER BY start, event').all(),
      sources: sources.get(),
      preferences: {
        todo_work_area: sources.workArea(),
        own_color: own.color(),
      },
    };
  }

  function restoreAll(data) {
    // A backup from when the app was called Termine is taken too
    checkBackup(data?.app === 'termine' ? { ...data, app: 'calendar' } : data, 'calendar');
    const at = now();

    const ownCols = columnsOf(db, 'own_events');
    const ownRows = listOf(data, 'own_events').map((item, i) => {
      const normalized = {
        ...item,
        ...(item.start_at === undefined && typeof item.start === 'string' && { start_at: item.start }),
        ...(item.end_at === undefined && typeof item.end === 'string' && { end_at: item.end }),
      };
      const row = cleanRow(ownCols, 'own_events', normalized, i);
      const bad = (col) => broken(`own_events ${i + 1}: ${col}`);
      if (!row.title || !row.title.trim()) throw bad('title');
      if (!row.start_at || !row.end_at || row.end_at < row.start_at) throw bad('start_at');
      if (row.kind !== undefined && !KINDS.includes(row.kind)) throw bad('kind');
      if (row.repeat !== undefined && !VALID_REPEATS.includes(row.repeat)) throw bad('repeat');
      if (row.skips !== undefined && (typeof row.skips !== 'string' || !/^[0-9T: -]*$/.test(row.skips))) throw bad('skips');
      if (!row.created_at) row.created_at = at;
      if (!row.updated_at) row.updated_at = at;
      return row;
    });

    const feedCols = columnsOf(db, 'feeds');
    const feedRows = listOf(data, 'feeds').map((item, i) => {
      const { ics, etag, last_modified, fetched_at, checked_at, error, ...rest } = item;
      const row = cleanRow(feedCols, 'feeds', rest, i);
      const bad = (col) => broken(`feeds ${i + 1}: ${col}`);
      if (!row.name || !row.name.trim()) throw bad('name');
      if (!row.url || !/^https?:\/\//i.test(row.url)) throw bad('url');
      if (row.kind !== undefined && !KINDS.includes(row.kind)) throw bad('kind');
      if (row.color !== undefined && !COLORS.includes(row.color)) throw bad('color');
      if (!row.created_at) row.created_at = at;
      return row;
    });

    const noteCols = columnsOf(db, 'event_notes');
    const seenNotes = new Set();
    const noteRows = listOf(data, 'event_notes').map((item, i) => {
      const row = cleanRow(noteCols, 'event_notes', item, i);
      const bad = (col) => broken(`event_notes ${i + 1}: ${col}`);
      if (!row.event || !row.series || !row.start || !row.note_id) throw bad('event');
      if (seenNotes.has(row.event)) throw bad('event');
      seenNotes.add(row.event);
      if (!row.created_at) row.created_at = at;
      return row;
    });

    let nextSources = null;
    if (data.sources !== undefined) {
      if (!data.sources || typeof data.sources !== 'object' || Array.isArray(data.sources)) throw broken('sources');
      nextSources = {};
      // A backup from when Contacts was called People or Stammtisch
      data.sources.contacts ??= data.sources.people ?? data.sources.stammtisch;
      for (const id of SOURCES) {
        if (!(id in data.sources)) continue;
        if (!SOURCE_KINDS.includes(data.sources[id])) throw broken(`sources: ${id}`);
        nextSources[id] = data.sources[id];
      }
    }

    let nextPrefs = null;
    if (data.preferences !== undefined) {
      if (!data.preferences || typeof data.preferences !== 'object' || Array.isArray(data.preferences)) throw broken('preferences');
      nextPrefs = {};
      if ('todo_work_area' in data.preferences) {
        if (typeof data.preferences.todo_work_area !== 'string' || data.preferences.todo_work_area.trim().length > 40) throw broken('preferences: todo_work_area');
        nextPrefs.todo_work_area = data.preferences.todo_work_area;
      }
      if ('own_color' in data.preferences) {
        if (!COLORS.includes(data.preferences.own_color)) throw broken('preferences: own_color');
        nextPrefs.own_color = data.preferences.own_color;
      }
    }

    restoring(db, () => {
      replaceRows(db, 'own_events', ownRows);
      replaceRows(db, 'feeds', feedRows, { same: (old, row) => old.url === row.url });
      db.prepare('DELETE FROM event_notes').run();
      for (const row of noteRows) insertRow(db, 'event_notes', row);
      if (nextSources) sources.set(nextSources);
      if (nextPrefs?.todo_work_area !== undefined) sources.setWorkArea(nextPrefs.todo_work_area);
      if (nextPrefs?.own_color !== undefined) own.setColor(nextPrefs.own_color);
    });

    return {
      counts: {
        own_events: ownRows.length,
        feeds: feedRows.length,
        event_notes: noteRows.length,
      },
    };
  }

  // The devices for meeting reminders; at most a few, the newest kept
  const MAX_DEVICES = 10;
  const push = {
    list: () => db.prepare('SELECT endpoint, p256dh, auth FROM push_subscriptions').all(),
    count: () => db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get().n,
    save({ endpoint, p256dh, auth }) {
      db.prepare(`INSERT INTO push_subscriptions (endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?)
        ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth`).run(endpoint, p256dh, auth, now());
      db.prepare(`DELETE FROM push_subscriptions WHERE endpoint NOT IN
        (SELECT endpoint FROM push_subscriptions ORDER BY created_at DESC LIMIT ?)`).run(MAX_DEVICES);
    },
    remove: (endpoint) => db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint),
    wasSent: (key) => Boolean(db.prepare('SELECT 1 FROM push_sent WHERE key = ?').get(key)),
    markSent: (key) => db.prepare('INSERT OR IGNORE INTO push_sent (key, sent_at) VALUES (?, ?)').run(key, now()),
    pruneSent: (before) => db.prepare('DELETE FROM push_sent WHERE sent_at < ?').run(before),
    // How many minutes before a meeting the reminder comes; 'off' for none
    minutes: () => {
      const v = users.getSetting('remind_minutes');
      if (v === 'off') return null;
      return REMIND_MINUTES.includes(Number(v)) ? Number(v) : DEFAULT_REMIND_MINUTES;
    },
    setMinutes: (m) => users.setSetting('remind_minutes', m === null ? 'off' : String(m)),
  };

  return { db, users, feeds, sources, notes, own, subscriptions, push, exportAll, restoreAll };
}
