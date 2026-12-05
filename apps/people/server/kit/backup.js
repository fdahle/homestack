// Copied from kit/server/backup.js by kit/sync.mjs. Change it there, not here.
// Putting a backup back: POST /api/restore with what GET /api/export.json gave. What a backup
// holds is each app's own (its restore lives with its store); these are the parts they share:
// checking the file, checking its rows against the tables, and writing a table so it holds
// exactly the backup's rows. Everything is checked before the app commits, and a restore runs
// as one transaction: a file that breaks halfway leaves the database as it was.
//
//   app.post('/api/restore', bigJson('50mb'), (req, res) => res.json(store.restore(req.body)));
//   (with '/api/restore' in createApp's bigBodies, so only a logged-in owner can send megabytes)
//
// A broken file is a 400 { error: 'not_a_backup' | 'bad_backup', detail } (detail: which table,
// row and column, in English, for the settings page to show as it is).

import { BadRequest } from './errors.js';

// The file is a backup of this app (its export names the app), else 400 not_a_backup
export function checkBackup(data, app) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || data.app !== app) throw new BadRequest('not_a_backup');
  return data;
}

export const broken = (detail) => new BadRequest('bad_backup', detail);

// data[key]: a list of objects (missing: an empty list)
export function listOf(data, key, max = 200_000) {
  const list = data[key] ?? [];
  if (!Array.isArray(list) || list.length > max) throw broken(`${key}: not a list`);
  list.forEach((row, i) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw broken(`${key} ${i + 1}: not an object`);
  });
  return list;
}

// fn() inside BEGIN … COMMIT; a constraint the backup breaks (a missing name, an id twice) is a
// broken backup rather than a server error
export function restoring(db, fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    if (err?.code === 'ERR_SQLITE_ERROR') throw broken(err.message);
    throw err;
  }
}

// name → { type: 'INTEGER' | 'REAL' | 'TEXT' | 'BLOB' | '', notnull, pk } of a table
export function columnsOf(db, table) {
  return new Map(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => [c.name, { type: String(c.type).toUpperCase(), notnull: Boolean(c.notnull), pk: c.pk > 0 }]));
}

// A row of the backup as column values: only the table's own columns (other keys are the app's
// to read), each the kind its column holds: INTEGER a whole number (true/false as 1/0), REAL a
// number, TEXT text; `json` columns any JSON, stored as text. null stays null (NOT NULL is the
// database's to say). Anything else is a broken backup.
export function cleanRow(columns, table, row, i, { json = [] } = {}) {
  const out = {};
  for (const [name, value] of Object.entries(row)) {
    const column = columns.get(name);
    if (!column || value === undefined) continue;
    const bad = () => broken(`${table} ${i + 1}: ${name}`);
    if (json.includes(name)) {
      out[name] = value === null ? null : JSON.stringify(value);
    } else if (value === null) {
      out[name] = null;
    } else if (column.type.includes('INT')) {
      if (typeof value === 'boolean') out[name] = value ? 1 : 0;
      else if (Number.isSafeInteger(value)) out[name] = value;
      else throw bad();
    } else if (column.type === 'REAL') {
      if (typeof value !== 'number' || !Number.isFinite(value)) throw bad();
      out[name] = value;
    } else if (column.type === 'TEXT') {
      if (typeof value !== 'string') throw bad();
      out[name] = value;
    } else {
      // Columns of no type, or BLOB: never in an export
      throw bad();
    }
  }
  return out;
}

export function insertRow(db, table, values) {
  const keys = Object.keys(values);
  if (!keys.length) return null;
  const { lastInsertRowid } = db.prepare(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...keys.map((k) => values[k]));
  return Number(lastInsertRowid);
}

// Writes `rows` (cleaned by cleanRow, each with an id) into `table` so that it holds exactly
// them: a row whose id is here and same(old, row) is updated, in the columns the backup has
// (the rest, like a cover file the export leaves out, stays); every other row is inserted with
// its id; what is here but not in the backup is deleted first (its children with it, ON DELETE
// CASCADE). → { removed: [old rows], kept: Set of ids updated, added: Set of ids inserted }
export function replaceRows(db, table, rows, { same = () => true } = {}) {
  const ids = new Set();
  for (const [i, row] of rows.entries()) {
    if (!Number.isSafeInteger(row.id) || row.id < 1) throw broken(`${table} ${i + 1}: id`);
    if (ids.has(row.id)) throw broken(`${table} ${i + 1}: id ${row.id} twice`);
    ids.add(row.id);
  }
  const old = new Map(db.prepare(`SELECT * FROM ${table}`).all().map((r) => [r.id, r]));
  const kept = new Set(rows.filter((r) => old.has(r.id) && same(old.get(r.id), r)).map((r) => r.id));
  const removed = [...old.values()].filter((r) => !kept.has(r.id));
  const remove = db.prepare(`DELETE FROM ${table} WHERE id = ?`);
  for (const r of removed) remove.run(r.id);
  const added = new Set();
  for (const row of rows) {
    if (kept.has(row.id)) {
      const { id, ...values } = row;
      const keys = Object.keys(values);
      if (keys.length) db.prepare(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => values[k]), id);
    } else {
      insertRow(db, table, row);
      added.add(row.id);
    }
  }
  return { removed, kept, added };
}
