// Restoring a backup (POST /api/restore, tasks.js): what GET /api/export.json gave comes back
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openDatabase } from './db.js';

const setup = () => openDatabase(':memory:');
const at = '2026-11-21T10:00:00.000Z';
const task = (id, fields = {}) => ({ kind: 'task', id, patch: { title: 'Task', created_at: at, updated_at: at, ...fields } });
const exported = (store) => JSON.parse(JSON.stringify({ app: 'todo', exportedAt: at, ...store.tasks.exportAll() }));
const withoutSeq = (data) => Object.fromEntries(Object.entries(data).map(([k, items]) => [k, items.map(({ seq, ...item }) => item)]));

test('a backup comes back as it was exported', () => {
  const store = setup();
  const [list, area, a, b, binned] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  store.tasks.sync({ changes: [
    { kind: 'list', id: list, patch: { name: 'Haushalt', color: 'green', position: 2, created_at: at, updated_at: at } },
    { kind: 'area', id: area, patch: { name: 'Zuhause', members: [list], created_at: at, updated_at: at } },
    task(a, { title: 'Fenster', list_id: list, due_date: '2026-12-01', due_time: '09:30', repeat: { unit: 'week', every: 2, weekdays: [1, 4] }, priority: 2,
      subtasks: [{ id: 's1', title: 'innen', done: true }], people: [{ id: 3, name: 'Anna' }], remind: false }),
    task(b, { title: 'Erledigt', done_at: at, created_at: '2026-11-22T10:00:00.000Z' }),
    task(binned, { title: 'Weg', deleted_at: at }),
  ] });
  const backup = exported(store);
  assert.equal(backup.tasks.length, 2, 'the trash stays out of the backup');

  const other = setup();
  other.tasks.sync({ changes: [task(randomUUID(), { title: 'Neuer' })] });
  assert.deepEqual(other.tasks.restore(backup), { restored: { list: 1, task: 2, area: 1 }, trashed: { list: 0, task: 1, area: 0 } });
  assert.deepEqual(withoutSeq(other.tasks.exportAll()), withoutSeq(store.tasks.exportAll()));
});

test('a device that synced before the restore gets all of it with its next sync', () => {
  const store = setup();
  const [kept, gone] = [randomUUID(), randomUUID()];
  const before = store.tasks.sync({ changes: [task(kept, { title: 'Bleibt' }), task(gone, { title: 'Später dazu' })] });
  const backup = { app: 'todo', lists: [], areas: [], tasks: [{ ...before.items.task.find((x) => x.id === kept), title: 'Wie damals' }] };
  store.tasks.restore(backup);
  const after = store.tasks.sync({ database: before.database, since: before.seq });
  assert.equal(after.start_over, undefined);
  const byId = Object.fromEntries(after.items.task.map((x) => [x.id, x]));
  assert.equal(byId[kept].title, 'Wie damals');
  assert.ok(byId[gone].deleted_at, 'in the trash, not lost');
});

test('a broken backup changes nothing', () => {
  const store = setup();
  const id = randomUUID();
  store.tasks.sync({ changes: [task(id, { title: 'Bleibt' })] });
  assert.throws(() => store.tasks.restore({ app: 'notizbuch', tasks: [] }), { code: 'not_a_backup' });
  assert.throws(() => store.tasks.restore({ app: 'todo', tasks: [{ id: randomUUID(), title: 'OK' }, { id: randomUUID(), priority: 7 }] }), { code: 'bad_backup', detail: 'task 2: bad_priority' });
  assert.throws(() => store.tasks.restore({ app: 'todo', tasks: {} }), { code: 'bad_backup' });
  assert.deepEqual(store.tasks.exportAll().tasks.map((x) => [x.id, x.title]), [[id, 'Bleibt']]);
});
