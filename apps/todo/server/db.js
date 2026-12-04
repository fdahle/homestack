import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';
import { dropUserIdColumn } from './kit/sync.js';
import { createUserStore } from './kit/users.js';
import { createTaskStore } from './tasks.js';

export const DATA_DIR = process.env.DATA_DIR || './data';
// Devices that get reminders; plenty for phones, laptops and old browsers
export const MAX_DEVICES = 20;

const PUSH_SCHEMA = `
  -- The devices that get reminders
  CREATE TABLE IF NOT EXISTS push_subscriptions (
    endpoint TEXT PRIMARY KEY,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
`;

const sameToken = (a, b) => timingSafeEqual(createHash('sha256').update(String(a)).digest(), createHash('sha256').update(String(b)).digest());

// The database with everything in it: account (kit), tasks and lists, push subscriptions.
// `path` ':memory:' gives an empty one for the tests.
export function openDatabase(path = join(DATA_DIR, 'todo.db')) {
  if (path !== ':memory:') mkdirSync(DATA_DIR, { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  const users = createUserStore(db);
  const tasks = createTaskStore(db);

  db.exec(`
    ${PUSH_SCHEMA}
    -- Reminders that went out, so each goes once
    CREATE TABLE IF NOT EXISTS sent_reminders (
      key TEXT PRIMARY KEY,
      sent_at TEXT NOT NULL
    );
  `);
  dropUserIdColumn(db, {
    table: 'push_subscriptions',
    create: PUSH_SCHEMA,
    columns: ['endpoint', 'p256dh', 'auth', 'created_at'],
  });

  // One-time migration from per-account settings ('ics:<id>', 'digest:<id>') to single-owner keys
  // so an existing calendar subscription URL keeps working.
  for (const name of ['ics', 'digest']) {
    if (users.getSetting(name) !== null) continue;
    const legacy = db.prepare('SELECT value FROM settings WHERE key LIKE ? ORDER BY key LIMIT 1').get(`${name}:%`);
    if (legacy) users.setSetting(name, legacy.value);
  }

  const now = () => new Date().toISOString();

  const push = {
    list: () => db.prepare('SELECT endpoint, p256dh, auth FROM push_subscriptions').all(),
    count: () => db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get().n,
    // Keeps the MAX_DEVICES most recently signed-up devices; older ones go.
    save: ({ endpoint, p256dh, auth }) => {
      db.prepare(`INSERT INTO push_subscriptions (endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?)
        ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, created_at = excluded.created_at`)
        .run(endpoint, p256dh, auth, now());
      db.prepare(`DELETE FROM push_subscriptions WHERE endpoint NOT IN
        (SELECT endpoint FROM push_subscriptions ORDER BY created_at DESC, rowid DESC LIMIT ?)`).run(MAX_DEVICES);
    },
    remove: (endpoint) => db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint),
    wasSent: (key) => Boolean(db.prepare('SELECT 1 FROM sent_reminders WHERE key = ?').get(key)),
    markSent: (key) => db.prepare('INSERT OR IGNORE INTO sent_reminders (key, sent_at) VALUES (?, ?)').run(key, now()),
    pruneSent: (beforeIso) => db.prepare('DELETE FROM sent_reminders WHERE sent_at < ?').run(beforeIso),
  };

  // The secret address of the calendar feed. 'off': switched off in the settings (no address
  // works); a new address switches it on again.
  const newToken = () => randomBytes(24).toString('base64url');
  const icsToken = () => {
    const token = users.getSetting('ics', newToken);
    return token === 'off' ? null : token;
  };
  const resetIcsToken = () => users.setSetting('ics', newToken());
  const icsOff = () => users.setSetting('ics', 'off');
  const isIcsToken = (token) => {
    const stored = icsToken();
    return Boolean(stored && token && sameToken(stored, token));
  };
  // Which area's tasks the feed has (an area id), or null for all
  const icsArea = () => users.getSetting('ics_area') || null;
  const setIcsArea = (id) => users.setSetting('ics_area', id || '');

  // Language for background push notifications: the latest account's language, else German
  const ownerLang = () => db.prepare('SELECT lang FROM users ORDER BY id DESC LIMIT 1').get()?.lang || 'de';

  return { db, users, tasks, push, icsToken, resetIcsToken, icsOff, isIcsToken, icsArea, setIcsArea, ownerLang };
}

// 'YYYY-MM-DD' and 'HH:MM' in the server's time zone (TZ)
const pad = (n) => String(n).padStart(2, '0');
export const localDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const localTime = (d = new Date()) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
