// Copied from kit/server/backup.test.js by kit/sync.mjs. Change it there, not here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { checkBackup, cleanRow, columnsOf, listOf, replaceRows, restoring } from './backup.js';

function fresh() {
  const db = new DatabaseSync(':memory:');
  db.exec(`PRAGMA foreign_keys = ON;
    CREATE TABLE things (id INTEGER PRIMARY KEY, name TEXT NOT NULL, size REAL, tags TEXT NOT NULL DEFAULT '[]', cover TEXT);
    CREATE TABLE parts (id INTEGER PRIMARY KEY, thing_id INTEGER NOT NULL REFERENCES things(id) ON DELETE CASCADE)`);
  return db;
}

test('a backup of another app, or no backup at all, is turned away', () => {
  assert.throws(() => checkBackup({ app: 'regal' }, 'checkpoint'), { code: 'not_a_backup' });
  assert.throws(() => checkBackup([], 'checkpoint'), { code: 'not_a_backup' });
  assert.throws(() => checkBackup(null, 'checkpoint'), { code: 'not_a_backup' });
  assert.deepEqual(listOf({}, 'games'), []);
  assert.throws(() => listOf({ games: {} }, 'games'), { code: 'bad_backup' });
  assert.throws(() => listOf({ games: [1] }, 'games'), { code: 'bad_backup', detail: 'games 1: not an object' });
});

test('rows keep the table’s columns, each the kind it holds', () => {
  const columns = columnsOf(fresh(), 'things');
  assert.deepEqual(cleanRow(columns, 'things', { id: 1, name: 'A', size: 2.5, tags: ['x'], extra: 'left out' }, 0, { json: ['tags'] }),
    { id: 1, name: 'A', size: 2.5, tags: '["x"]' });
  assert.throws(() => cleanRow(columns, 'things', { id: '1' }, 0), { code: 'bad_backup', detail: 'things 1: id' });
  assert.throws(() => cleanRow(columns, 'things', { id: 1, name: 5 }, 2), { detail: 'things 3: name' });
  assert.throws(() => cleanRow(columns, 'things', { id: 1, size: 'big' }, 0), { code: 'bad_backup' });
  assert.throws(() => cleanRow(columns, 'things', { id: 1, name: { x: 1 } }, 0), { code: 'bad_backup' });
});

test('a table ends up holding exactly the backup, keeping what the backup leaves out', () => {
  const db = fresh();
  db.exec("INSERT INTO things (id, name, cover) VALUES (1, 'Kept', 'k.jpg'), (2, 'Other game', 'o.jpg'), (3, 'Gone', NULL)");
  db.exec('INSERT INTO parts (id, thing_id) VALUES (1, 3)');
  const { removed, kept, added } = restoring(db, () => replaceRows(db, 'things', [
    { id: 1, name: 'Kept, renamed' },
    { id: 2, name: 'Different' },
    { id: 7, name: 'New' },
  ], { same: (old, row) => old.id !== 2 || row.name === old.name }));
  assert.deepEqual(removed.map((r) => r.id), [2, 3]);
  assert.deepEqual([...kept], [1]);
  assert.deepEqual([...added], [2, 7]);
  assert.deepEqual(db.prepare('SELECT id, name, cover FROM things ORDER BY id').all().map((r) => ({ ...r })), [
    { id: 1, name: 'Kept, renamed', cover: 'k.jpg' },
    { id: 2, name: 'Different', cover: null },
    { id: 7, name: 'New', cover: null },
  ]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM parts').get().n, 0);
});

test('a backup that breaks halfway leaves everything as it was', () => {
  const db = fresh();
  db.exec("INSERT INTO things (id, name) VALUES (1, 'Before')");
  assert.throws(() => restoring(db, () => replaceRows(db, 'things', [{ id: 2, name: 'Fine' }, { id: 3 }])), { code: 'bad_backup' });
  assert.throws(() => restoring(db, () => replaceRows(db, 'things', [{ id: 2, name: 'A' }, { id: 2, name: 'B' }])), { detail: 'things 2: id 2 twice' });
  assert.deepEqual(db.prepare('SELECT id, name FROM things').all().map((r) => ({ ...r })), [{ id: 1, name: 'Before' }]);
});
