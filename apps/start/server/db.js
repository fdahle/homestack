import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createUserStore } from './kit/users.js';

// Start keeps little of its own: the accounts (the kit's users and settings tables), so the
// login works like in every other app, your layouts, areas and schedule (prefs.js, in the
// settings table), and the devices for the morning summary (push, morning.js). What it shows
// comes from the other apps.
export const DATA_DIR = process.env.DATA_DIR || './data';
mkdirSync(DATA_DIR, { recursive: true });

export const db = new DatabaseSync(join(DATA_DIR, 'start.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

export const users = createUserStore(db);

db.exec(`
  -- Devices signed up for the morning summary (web push), and what went out (once a day)
  CREATE TABLE IF NOT EXISTS push_subscriptions (
    endpoint TEXT PRIMARY KEY,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS push_sent (key TEXT PRIMARY KEY, sent_at TEXT NOT NULL);
`);

const MAX_DEVICES = 20;
export const push = {
  list: () => db.prepare('SELECT endpoint, p256dh, auth FROM push_subscriptions').all(),
  count: () => db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get().n,
  save({ endpoint, p256dh, auth }) {
    db.prepare(`INSERT INTO push_subscriptions (endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?)
      ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth`).run(endpoint, p256dh, auth, new Date().toISOString());
    db.prepare(`DELETE FROM push_subscriptions WHERE endpoint NOT IN
      (SELECT endpoint FROM push_subscriptions ORDER BY created_at DESC LIMIT ?)`).run(MAX_DEVICES);
  },
  remove: (endpoint) => db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint),
  wasSent: (key) => Boolean(db.prepare('SELECT 1 FROM push_sent WHERE key = ?').get(key)),
  markSent: (key) => db.prepare('INSERT OR IGNORE INTO push_sent (key, sent_at) VALUES (?, ?)').run(key, new Date().toISOString()),
};

// The language of the summary: the account's (there is one: you)
export const ownerLang = () => db.prepare('SELECT lang FROM users ORDER BY id LIMIT 1').get()?.lang || 'de';
