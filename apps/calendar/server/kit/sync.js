// Copied from kit/server/sync.js by kit/sync.mjs. Change it there, not here.
// Keeping devices in step, for apps that work offline (Notizbuch, To-do). The device keeps
// everything and writes there first; its changes wait in an outbox until POST /api/sync:
//
//   { database, since, changes: [{ kind, id, base_seq, patch }] }
//   → { database, seq, items: { <kind>: [rows changed after `since`] }, rejected: [{ kind, id, error }], conflicts: [...],
//       current: { <kind>: [what was rejected, as the server has it] } }
//
// Every write gets the next number of one counter (`seq`), so "since" is just a number.
// `database` names this database (made on its first start). When the device's copy can't come
// from this database's history, the server answers only { database, seq, start_over: true }
// and leaves the changes alone:
//   - the device names another database (a fresh one, another server's), or
//   - its `since` is past this counter: the database went back in time (a backup put back).
// The device then fetches everything and sends back what the server lost (web/startover.js).
// Ids come from the device (UUIDs), so an item exists before the server has heard of it.
// A rejected change comes back in `current` as the server has that item (or purged: it has
// nothing of this user's under that id), so the device can go back to it.
// Changes are patches; by default the latest change to a field wins. An app can take a kind's
// changes itself (Notizbuch: two devices changing the same note's text keep both).
//
// createSync(db, { kinds }) — each kind: {
//   table,                     its table: id TEXT PRIMARY KEY, seq, purged, …
//   clean(patch) → patch,      checks what the device sent; throws BadRequest
//   json: [...], bool: [...],  columns stored as JSON / as 0 and 1
//   out(row) → item,           what devices get (a purged row: { id, seq, purged: true })
//   apply(ctx) → {} | { conflict }   optional: take the change yourself (ctx below)
// }

import { randomUUID } from 'node:crypto';
import { BadRequest } from './errors.js';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_CHANGES = 500;

export function createSync(db, { kinds }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS counters (name TEXT PRIMARY KEY, value INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS sync_info (name TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);
  db.prepare("INSERT OR IGNORE INTO sync_info (name, value) VALUES ('database', ?)").run(randomUUID());
  const database = db.prepare("SELECT value FROM sync_info WHERE name = 'database'").get().value;

  const nextSeq = () =>
    db.prepare("INSERT INTO counters (name, value) VALUES ('seq', 1) ON CONFLICT (name) DO UPDATE SET value = value + 1 RETURNING value").get().value;
  const currentSeq = () => db.prepare("SELECT value FROM counters WHERE name = 'seq'").get()?.value ?? 0;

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

  // The patch as column values
  function toColumns(kind, patch) {
    const values = {};
    for (const [key, value] of Object.entries(patch)) {
      if (kind.json?.includes(key)) values[key] = value === null ? null : JSON.stringify(value);
      else if (kind.bool?.includes(key)) values[key] = value ? 1 : 0;
      else values[key] = value;
    }
    return values;
  }

  // Latest change wins: insert the item or update the fields in the patch
  function write(kind, id, row, values, seq = nextSeq()) {
    const keys = Object.keys(values);
    if (!row) {
      const now = new Date().toISOString();
      values.created_at ??= now;
      values.updated_at ??= now;
      const cols = Object.keys(values);
      db.prepare(`INSERT INTO ${kind.table} (id, seq, ${cols.join(', ')}) VALUES (?, ?, ${cols.map(() => '?').join(', ')})`)
        .run(id, seq, ...cols.map((k) => values[k]));
    } else {
      db.prepare(`UPDATE ${kind.table} SET ${[...keys.map((k) => `${k} = ?`), 'seq = ?'].join(', ')} WHERE id = ?`)
        .run(...keys.map((k) => values[k]), seq, id);
    }
  }

  function applyChange(change, removed) {
    const kind = Object.hasOwn(kinds, change?.kind) ? kinds[change.kind] : null;
    if (!kind) throw new BadRequest('bad_kind');
    const id = String(change.id ?? '');
    if (!UUID.test(id)) throw new BadRequest('bad_id');
    const patch = kind.clean(change.patch);
    const row = db.prepare(`SELECT * FROM ${kind.table} WHERE id = ?`).get(id);
    if (row?.purged) return {}; // gone for good: nothing left to change
    const baseSeq = Number.isInteger(change.base_seq) ? change.base_seq : 0;
    if (kind.apply) {
      return kind.apply({ id, row, patch, baseSeq, removed, nextSeq, write: (values, seq) => write(kind, id, row, toColumns(kind, values), seq), toColumns: (p) => toColumns(kind, p) }) || {};
    }
    write(kind, id, row, toColumns(kind, patch));
    return {};
  }

  function changesSince(since) {
    const items = {};
    for (const [name, kind] of Object.entries(kinds)) {
      items[name] = db.prepare(`SELECT * FROM ${kind.table} WHERE seq > ? ORDER BY seq`).all(since).map(kind.out);
    }
    return { database, seq: currentSeq(), items };
  }

  // The server's version of each rejected item, for the device to go back to
  function currentOf(rejected) {
    const current = {};
    for (const { kind: name, id } of rejected) {
      if (!Object.hasOwn(kinds, name)) continue;
      const kind = kinds[name];
      const row = UUID.test(id) ? db.prepare(`SELECT * FROM ${kind.table} WHERE id = ?`).get(id) : null;
      (current[name] ??= []).push(row ? kind.out(row) : { id, seq: 0, purged: true });
    }
    return current;
  }

  // → { answer, removed }: `removed` collects what the app has to clean up afterwards (Notizbuch: files on the disk)
  function sync({ database: theirs, since, changes = [] } = {}) {
    if (!Array.isArray(changes) || changes.length > MAX_CHANGES) throw new BadRequest('bad_sync');
    const after = Number.isInteger(since) && since > 0 ? since : 0;
    // Not this database's history (see the top): the device starts over, its changes wait
    if ((typeof theirs === 'string' && theirs && theirs !== database) || after > currentSeq()) {
      return { answer: { database, seq: currentSeq(), start_over: true }, removed: [] };
    }
    const rejected = [];
    const conflicts = [];
    const removed = [];
    transaction(() => {
      for (const change of changes) {
        try {
          const { conflict } = applyChange(change, removed);
          if (conflict) conflicts.push({ kind: change.kind, id: change.id, copy: conflict });
        } catch (err) {
          // A change the server can't take would block the device's outbox for good: say so, and go on
          if (!(err instanceof BadRequest)) throw err;
          rejected.push({ kind: String(change?.kind ?? ''), id: String(change?.id ?? ''), error: err.code });
        }
      }
    });
    return { answer: { ...changesSince(after), rejected, conflicts, current: currentOf(rejected) }, removed };
  }

  // Putting a backup back (POST /api/restore): `items` per kind name, as GET /api/export.json
  // had them (what devices get, without the trash). Each item is checked like a change from a
  // device (kind.clean) and written as it was in the backup, out of the trash if it was there;
  // what is here but not in the backup goes into the trash. Everything gets a new seq, so every
  // device picks it all up with its next sync, and the trash can still bring back what the
  // backup didn't have. All or nothing: also() runs in the same transaction (the app's settings
  // from the backup). Kinds without a list in `items` are left alone.
  // kind.restore, optional: { clean (instead of kind.clean, for a kind devices can't write),
  //   id (checks an id that isn't a UUID), keep: true (what isn't in the backup stays) }
  // → { restored: { <kind>: n }, trashed: { <kind>: n } }
  function restore(items, { also = () => {} } = {}) {
    const plan = [];
    for (const [name, list] of Object.entries(items)) {
      const kind = Object.hasOwn(kinds, name) ? kinds[name] : null;
      if (!kind || !Array.isArray(list)) throw new BadRequest('bad_backup', `${name}: not a list`);
      const seen = new Set();
      const rows = list.map((item, i) => {
        const where = `${name} ${i + 1}`;
        if (!item || typeof item !== 'object' || Array.isArray(item)) throw new BadRequest('bad_backup', `${where}: not an object`);
        const id = String(item.id ?? '');
        if (!(kind.restore?.id ?? ((v) => UUID.test(v)))(id)) throw new BadRequest('bad_backup', `${where}: id`);
        if (seen.has(id)) throw new BadRequest('bad_backup', `${where}: id twice`);
        seen.add(id);
        const { id: _, seq, purged, deleted_at, ...rest } = item;
        let patch;
        try {
          patch = (kind.restore?.clean ?? kind.clean)(rest);
        } catch (err) {
          if (err instanceof BadRequest) throw new BadRequest('bad_backup', `${where}: ${err.code}`);
          throw err;
        }
        return { id, patch };
      });
      plan.push({ name, kind, rows, ids: seen });
    }
    return transaction(() => {
      const restored = {};
      const trashed = {};
      const now = new Date().toISOString();
      for (const { name, kind, rows, ids } of plan) {
        const live = kind.restore?.keep ? [] : db.prepare(`SELECT id FROM ${kind.table} WHERE deleted_at IS NULL AND purged = 0`).all().filter((r) => !ids.has(r.id));
        for (const { id } of live) {
          db.prepare(`UPDATE ${kind.table} SET deleted_at = ?, updated_at = ?, seq = ? WHERE id = ?`).run(now, now, nextSeq(), id);
        }
        for (const { id, patch } of rows) {
          const row = db.prepare(`SELECT id FROM ${kind.table} WHERE id = ?`).get(id);
          const values = toColumns(kind, { ...patch, deleted_at: null });
          if (row) values.purged = 0;
          write(kind, id, row, values);
        }
        restored[name] = rows.length;
        trashed[name] = live.length;
      }
      also();
      return { restored, trashed };
    });
  }

  return { sync, nextSeq, currentSeq, transaction, database, restore };
}

// Migrates a table from when the app had per-account rows (`user_id` column) to a single library.
// Runs once on existing databases and keeps every row; fresh databases never have `user_id`.
export function dropUserIdColumn(db, { table, create, columns, indexes = [] }) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes('user_id')) return;
  const fk = db.prepare('PRAGMA foreign_keys').get().foreign_keys;
  if (fk) db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN');
    db.exec(`ALTER TABLE ${table} RENAME TO ${table}_old`);
    db.exec(create);
    const list = columns.join(', ');
    db.exec(`INSERT INTO ${table} (${list}) SELECT ${list} FROM ${table}_old`);
    db.exec(`DROP TABLE ${table}_old`);
    for (const sql of indexes) db.exec(sql);
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* not in a transaction */ }
    throw err;
  } finally {
    if (fk) db.exec('PRAGMA foreign_keys = ON');
  }
}

// --- checking what devices send ---

export const isIso = (v) => typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v));

export function isoOrNull(v, key) {
  if (v === null) return null;
  if (!isIso(v)) throw new BadRequest(`bad_${key}`);
  return new Date(v).toISOString();
}

export function text(v, key, max) {
  if (typeof v !== 'string') throw new BadRequest(`bad_${key}`);
  return v.slice(0, max);
}

// created_at / updated_at written on the device, maybe offline: a clock running ahead doesn't
// get to write the future. deleted_at: when it went into the trash (or null).
export function cleanStamps(patch, out) {
  const now = Date.now();
  for (const key of ['created_at', 'updated_at']) {
    if (!(key in patch)) continue;
    if (!isIso(patch[key])) throw new BadRequest(`bad_${key}`);
    out[key] = new Date(Math.min(Date.parse(patch[key]), now)).toISOString();
  }
  if ('deleted_at' in patch) out.deleted_at = isoOrNull(patch.deleted_at, 'deleted_at');
  return out;
}
