import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequest } from './kit/errors.js';
import { checkBackup } from './kit/backup.js';
import { createUserStore } from './kit/users.js';
import { createPulsStore } from './puls.js';

export const DATA_DIR = process.env.DATA_DIR || './data';

// The food target: what you burn in a day (base, until Garmin says better), plus or minus the
// goal's offset, and protein per kg of body weight.
export const GOALS = ['hold', 'lose', 'gain'];
const DEFAULTS = { goal: 'hold', offsetKcal: 0, baseKcal: 2200, proteinPerKg: 1.6 };
const LIMITS = { offsetKcal: [-1500, 1500], baseKcal: [1000, 6000], proteinPerKg: [0.5, 3] };

// The database with everything in it: account (kit) and Puls's data.
// `path` ':memory:' gives an empty one for the tests.
export function openDatabase(path = join(DATA_DIR, 'puls.db')) {
  if (path !== ':memory:') mkdirSync(DATA_DIR, { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  const users = createUserStore(db);
  const puls = createPulsStore(db);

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

  return { db, users, puls, target, setTarget, restore };
}

// 'YYYY-MM-DD' in the server's time zone (TZ)
const pad = (n) => String(n).padStart(2, '0');
export const localDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
