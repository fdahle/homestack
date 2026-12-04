// Copied from kit/server/sync.test.js by kit/sync.mjs. Change it there, not here.
// Runs in each app as server/kit/sync.test.js (npm test). How the server tells a device to
// start over (sync.js, at the top).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { BadRequest } from './errors.js';
import { createSync, dropUserIdColumn } from './sync.js';

function start(db = new DatabaseSync(':memory:')) {
  db.exec(`CREATE TABLE IF NOT EXISTS things (
    id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, purged INTEGER NOT NULL DEFAULT 0, seq INTEGER NOT NULL)`);
  const clean = (patch) => ('name' in patch ? { name: String(patch.name) } : {});
  const out = (row) => ({ id: row.id, name: row.name, seq: row.seq });
  return createSync(db, { kinds: { thing: { table: 'things', clean, out } } });
}

const add = (name) => ({ kind: 'thing', id: randomUUID(), patch: { name } });

test('sync: the database keeps its name, and every answer carries it', () => {
  const db = new DatabaseSync(':memory:');
  const engine = start(db);
  const { answer } = engine.sync({ changes: [add('a')] });
  assert.equal(answer.database, engine.database);
  assert.equal(start(db).database, engine.database, 'the same database after a restart');
  assert.notEqual(start().database, engine.database, 'another database has another name');
});

test('sync: another database: start over, the changes are left alone', () => {
  const engine = start();
  const { answer } = engine.sync({ database: randomUUID(), since: 0, changes: [add('a')] });
  assert.equal(answer.start_over, true);
  assert.equal(answer.database, engine.database);
  assert.equal(engine.sync({ since: 0 }).answer.items.thing.length, 0, 'nothing written');
});

test('sync: a device past the counter (a backup put back): start over', () => {
  const engine = start();
  const { answer } = engine.sync({ changes: [add('a'), add('b')] });
  const restored = engine.sync({ database: engine.database, since: answer.seq + 5, changes: [add('c')] }).answer;
  assert.equal(restored.start_over, true);
  assert.equal(restored.seq, answer.seq);
  const all = engine.sync({ database: engine.database, since: 0 }).answer;
  assert.equal(all.start_over, undefined);
  assert.deepEqual(all.items.thing.map((t) => t.name), ['a', 'b']);
});

test('sync: a device that never named a database (first sync, older copy) goes on', () => {
  const engine = start();
  engine.sync({ changes: [add('a')] });
  const { answer } = engine.sync({ since: 1, changes: [add('b')] });
  assert.equal(answer.start_over, undefined);
  assert.deepEqual(answer.items.thing.map((t) => t.name), ['b']);
});

test('sync: a rejected change comes back as the server has the item, so the device can go back to it', () => {
  const db = new DatabaseSync(':memory:');
  start(db);
  const clean = (patch) => {
    if ('name' in patch && typeof patch.name !== 'string') throw new BadRequest('bad_name');
    return 'name' in patch ? { name: patch.name } : {};
  };
  const out = (row) => (row.purged ? { id: row.id, seq: row.seq, purged: true } : { id: row.id, name: row.name, seq: row.seq });
  const engine = createSync(db, { kinds: { thing: { table: 'things', clean, out } } });
  const kept = add('a');
  const { answer: first } = engine.sync({ changes: [kept] });
  const fresh = randomUUID();
  const { answer } = engine.sync({
    since: first.seq,
    changes: [
      { kind: 'thing', id: kept.id, patch: { name: 5 } },
      { kind: 'thing', id: fresh, patch: { name: 5 } },
      { kind: 'constructor', id: fresh, patch: {} },
    ],
  });
  assert.deepEqual(answer.rejected.map((r) => r.error), ['bad_name', 'bad_name', 'bad_kind']);
  assert.deepEqual(answer.current, {
    thing: [
      { id: kept.id, name: 'a', seq: first.items.thing[0].seq },
      { id: fresh, seq: 0, purged: true }, // the server has nothing under it
    ],
  });
  assert.deepEqual(engine.sync({ changes: [add('c')] }).answer.current, {}, 'nothing rejected');
});

test('dropUserIdColumn migrates an old table with user_id without losing rows', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('CREATE TABLE users (id INTEGER PRIMARY KEY)');
  db.exec('INSERT INTO users (id) VALUES (1)');
  db.exec(`CREATE TABLE things (
    id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, purged INTEGER NOT NULL DEFAULT 0, seq INTEGER NOT NULL)`);
  db.exec('CREATE INDEX things_user_seq ON things (user_id, seq)');
  const id = randomUUID();
  db.prepare("INSERT INTO things (id, user_id, name, created_at, updated_at, seq) VALUES (?, 1, 'Alt', '2026-01-01', '2026-01-01', 1)").run(id);
  const create = `CREATE TABLE things (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, purged INTEGER NOT NULL DEFAULT 0, seq INTEGER NOT NULL)`;
  dropUserIdColumn(db, { table: 'things', create, columns: ['id', 'name', 'created_at', 'updated_at', 'purged', 'seq'], indexes: ['CREATE INDEX things_seq ON things (seq)'] });
  dropUserIdColumn(db, { table: 'things', create, columns: ['id', 'name', 'created_at', 'updated_at', 'purged', 'seq'] });
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  assert.equal(db.prepare('PRAGMA table_info(things)').all().some((c) => c.name === 'user_id'), false);
  const engine = start(db);
  const all = engine.sync({ since: 0 }).answer.items.thing;
  assert.deepEqual(all, [{ id, name: 'Alt', seq: 1 }]);
});

// A table with a trash, like the apps' (deleted_at), for restoring a backup
function startWithTrash() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE things (
    id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    deleted_at TEXT, purged INTEGER NOT NULL DEFAULT 0, seq INTEGER NOT NULL)`);
  const clean = (patch) => {
    if ('name' in patch && typeof patch.name !== 'string') throw new BadRequest('bad_name');
    const out = 'name' in patch ? { name: patch.name } : {};
    for (const key of ['created_at', 'updated_at', 'deleted_at']) if (key in patch) out[key] = patch[key];
    return out;
  };
  const out = (row) => (row.purged ? { id: row.id, seq: row.seq, purged: true } : { id: row.id, name: row.name, deleted_at: row.deleted_at, seq: row.seq });
  return createSync(db, { kinds: { thing: { table: 'things', clean, out } } });
}

test('restore: the backup comes back, the rest goes into the trash, and devices get both', () => {
  const engine = startWithTrash();
  const [kept, binned, other] = [add('kept'), add('binned'), add('other')];
  engine.sync({ changes: [kept, binned, other, { kind: 'thing', id: binned.id, patch: { deleted_at: new Date().toISOString() } }] });
  const device = engine.sync({ since: 0 }).answer.seq;
  const newcomer = randomUUID();
  const result = engine.restore({ thing: [
    { id: kept.id, name: 'kept, as it was', seq: 99, deleted_at: null },
    { id: binned.id, name: 'binned' },
    { id: newcomer, name: 'new' },
  ] });
  assert.deepEqual(result, { restored: { thing: 3 }, trashed: { thing: 1 } });
  const { items } = engine.sync({ database: engine.database, since: device }).answer;
  const byId = Object.fromEntries(items.thing.map((t) => [t.id, t]));
  assert.equal(items.thing.length, 4, 'every change after the device’s last sync');
  assert.equal(byId[kept.id].name, 'kept, as it was');
  assert.equal(byId[binned.id].deleted_at, null, 'out of the trash');
  assert.equal(byId[newcomer].name, 'new');
  assert.ok(byId[other.id].deleted_at, 'not in the backup: in the trash');
});

test('restore: a broken item stops the whole restore', () => {
  const engine = startWithTrash();
  engine.sync({ changes: [add('a')] });
  assert.throws(() => engine.restore({ thing: [{ id: randomUUID(), name: 'fine' }, { id: randomUUID(), name: 5 }] }), { code: 'bad_backup', detail: 'thing 2: bad_name' });
  assert.throws(() => engine.restore({ thing: [{ id: 'not-a-uuid' }] }), { code: 'bad_backup', detail: 'thing 1: id' });
  assert.throws(() => engine.restore({ nothing: [] }), { code: 'bad_backup' });
  const { items } = engine.sync({ since: 0 }).answer;
  assert.deepEqual(items.thing.map((t) => [t.name, t.deleted_at]), [['a', null]]);
});
