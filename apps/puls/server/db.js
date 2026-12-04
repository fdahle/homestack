import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequest } from './kit/errors.js';
import { checkBackup } from './kit/backup.js';
import { createUserStore } from './kit/users.js';
import { createPulsStore } from './puls.js';

export const DATA_DIR = process.env.DATA_DIR || './data';
export const MAX_DEVICES = 20;

// The food target: what you burn in a day (base, until Garmin says better), plus or minus the
// goal's offset, and protein per kg of body weight.
export const GOALS = ['hold', 'lose', 'gain'];
const DEFAULTS = { goal: 'hold', offsetKcal: 0, baseKcal: 2200, proteinPerKg: 1.6, streakSessionsPerWeek: 2 };
const LIMITS = { offsetKcal: [-1500, 1500], baseKcal: [1000, 6000], proteinPerKg: [0.5, 3], streakSessionsPerWeek: [1, 14] };

// Optional Web Push nudges (each null = off; at most 2 per day)
const NUDGE_DEFAULTS = { noTrainingDays: 4, dinnerHour: null, weighInDay: null, habitsHour: null };
const NUDGE_LIMITS = { noTrainingDays: [2, 14], dinnerHour: [17, 23], weighInDay: [0, 6], habitsHour: [17, 23] };

// The database with everything in it: account (kit) and Puls's data.
// `path` ':memory:' gives an empty one for the tests.
export function openDatabase(path = join(DATA_DIR, 'puls.db')) {
  if (path !== ':memory:') mkdirSync(DATA_DIR, { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  const users = createUserStore(db);
  const puls = createPulsStore(db);

  db.exec(`
    CREATE TABLE IF NOT EXISTS summaries (
      week TEXT PRIMARY KEY,
      text TEXT NOT NULL,
      one_line TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      endpoint TEXT PRIMARY KEY,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sent_nudges (
      key TEXT PRIMARY KEY,
      day TEXT NOT NULL,
      sent_at TEXT NOT NULL
    );
  `);

  const nowIso = () => new Date().toISOString();
  const push = {
    list: () => db.prepare('SELECT endpoint, p256dh, auth FROM push_subscriptions').all(),
    count: () => db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get().n,
    save: ({ endpoint, p256dh, auth }) => {
      db.prepare(`INSERT INTO push_subscriptions (endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?)
        ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, created_at = excluded.created_at`)
        .run(endpoint, p256dh, auth, nowIso());
      db.prepare(`DELETE FROM push_subscriptions WHERE endpoint NOT IN
        (SELECT endpoint FROM push_subscriptions ORDER BY created_at DESC, rowid DESC LIMIT ?)`).run(MAX_DEVICES);
    },
    remove: (endpoint) => db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint),
    wasSent: (key) => Boolean(db.prepare('SELECT 1 FROM sent_nudges WHERE key = ?').get(key)),
    sentOn: (day) => db.prepare('SELECT COUNT(*) AS n FROM sent_nudges WHERE day = ?').get(day).n,
    markSent: (key, day) => db.prepare('INSERT OR IGNORE INTO sent_nudges (key, day, sent_at) VALUES (?, ?, ?)').run(key, day, nowIso()),
    pruneSent: (beforeIso) => db.prepare('DELETE FROM sent_nudges WHERE sent_at < ?').run(beforeIso),
  };

  function nudges() {
    let saved = {};
    try {
      saved = JSON.parse(users.getSetting('nudges') || '{}');
    } catch {
      saved = {};
    }
    return Object.fromEntries(Object.keys(NUDGE_DEFAULTS).map((k) => [k, Object.hasOwn(saved, k) ? saved[k] : NUDGE_DEFAULTS[k]]));
  }

  function setNudges(changes) {
    if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw new BadRequest('bad_nudges');
    const next = nudges();
    for (const [key, value] of Object.entries(changes)) {
      if (!Object.hasOwn(NUDGE_LIMITS, key)) throw new BadRequest('bad_nudges');
      if (value === null) {
        next[key] = null;
      } else {
        const [min, max] = NUDGE_LIMITS[key];
        if (!Number.isInteger(value) || value < min || value > max) throw new BadRequest(`bad_${key}`);
        next[key] = value;
      }
    }
    users.setSetting('nudges', JSON.stringify(next));
    return next;
  }

  const summaries = {
    get: (week) => db.prepare('SELECT week, text, one_line, created_at FROM summaries WHERE week = ?').get(week) ?? null,
    save: (week, { text, one_line = '' }) => {
      const created_at = new Date().toISOString();
      db.prepare(`INSERT INTO summaries (week, text, one_line, created_at) VALUES (?, ?, ?, ?)
        ON CONFLICT (week) DO UPDATE SET text = excluded.text, one_line = excluded.one_line, created_at = excluded.created_at`)
        .run(week, text, one_line, created_at);
      return { week, text, one_line, created_at };
    },
    latest: () => db.prepare('SELECT week, text, one_line, created_at FROM summaries ORDER BY week DESC LIMIT 1').get() ?? null,
  };

  // Language for background jobs (weekly summary, push nudges): the latest account's language, else German
  const ownerLang = () => db.prepare('SELECT lang FROM users ORDER BY id DESC LIMIT 1').get()?.lang || 'de';

  // --- the target (single-owner settings, kit's settings table) ---

  function target() {
    const read = (key) => {
      const value = users.getSetting(`target.${key}`);
      if (value === null) return DEFAULTS[key];
      return key === 'goal' ? value : Number(value);
    };
    return Object.fromEntries(Object.keys(DEFAULTS).map((k) => [k, read(k)]));
  }

  function setTarget(changes) {
    if (!changes || typeof changes !== 'object') throw new BadRequest('bad_target');
    for (const [key, value] of Object.entries(changes)) {
      if (key === 'goal') {
        if (!GOALS.includes(value)) throw new BadRequest('bad_goal');
      } else if (Object.hasOwn(LIMITS, key)) {
        const [min, max] = LIMITS[key];
        if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new BadRequest(`bad_${key}`);
      } else {
        throw new BadRequest('bad_target');
      }
      users.setSetting(`target.${key}`, value);
    }
    return target();
  }

  // POST /api/restore: a file from GET /api/export.json put back, the target with it
  function restore(backup) {
    checkBackup(backup, 'puls');
    const { target: saved } = backup;
    if (saved !== undefined && (!saved || typeof saved !== 'object' || Array.isArray(saved))) throw new BadRequest('bad_backup', 'target');
    return puls.restore(backup, () => {
      try {
        if (saved) setTarget(Object.fromEntries(Object.entries(saved).filter(([k]) => Object.hasOwn(DEFAULTS, k))));
      } catch (err) {
        throw err instanceof BadRequest ? new BadRequest('bad_backup', `target: ${err.code}`) : err;
      }
    });
  }

  return { db, users, puls, summaries, push, nudges, setNudges, ownerLang, target, setTarget, restore };
}

// 'YYYY-MM-DD' in the server's time zone (TZ)
const pad = (n) => String(n).padStart(2, '0');
export const localDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
