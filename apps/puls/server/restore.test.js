// Restoring a backup (POST /api/restore, db.js): what GET /api/export.json gave comes back
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openDatabase } from './db.js';

const at = '2026-11-30T10:00:00.000Z';
const change = (kind, id, fields = {}) => ({ kind, id, patch: { created_at: at, updated_at: at, ...fields } });

// As server.js builds GET /api/export.json, through JSON like the file
const exported = (store) => JSON.parse(JSON.stringify({
  app: 'puls', exportedAt: at, target: store.target(),
  ...Object.fromEntries(store.puls.kinds.map((kind) => [`${kind}s`, store.puls.live(kind)])),
}));
// To compare: without seq and the export's time, each kind sorted by id
const comparable = (backup) => Object.fromEntries(Object.entries(backup).filter(([k]) => k !== 'exportedAt').map(([k, v]) => [k,
  Array.isArray(v) ? v.map(({ seq, ...item }) => item).sort((a, b) => a.id.localeCompare(b.id)) : v]));

function filled() {
  const store = openDatabase(':memory:');
  const [sport, habit] = [randomUUID(), randomUUID()];
  store.puls.sync({ changes: [
    change('meal', randomUUID(), { date: '2026-11-30', time: '08:15', slot: 'breakfast', text: '2 Brötchen', kcal: 280, protein: 10, quality: 'ok',
      quality_note: 'Weißmehl', items: [{ name: 'Brötchen', kcal: 140, protein: 5 }], estimate: 'done', fat: 4.5 }),
    change('food', randomUUID(), { name: 'Gouda', brand: 'Milram', kcal: 360, protein: 25, basis: '100', unit: 'g' }),
    change('sport', sport, { name: 'Gym', icon: '🏋️', position: 1 }),
    change('session', randomUUID(), { date: '2026-11-30', sport_id: sport, minutes: 60, effort: 4, sets: [{ exercise: 'Kniebeuge', reps: 5, weight: 80 }] }),
    change('measurement', randomUUID(), { date: '2026-11-30', kind: 'waist', value: 82 }),
    change('habit', habit, { name: 'Dehnen', position: 1 }),
    change('tick', randomUUID(), { habit_id: habit, date: '2026-11-30' }),
    change('meal', randomUUID(), { date: '2026-11-29', text: 'im Papierkorb', deleted_at: at }),
  ] });
  store.puls.putDay('2026-11-30', { steps: 9000, sleep_min: 430, hrv: 52, hrv_status: 'BALANCED', rhr: 51, as_of: at });
  store.setTarget({ goal: 'lose', offsetKcal: -400, proteinPerKg: 2 });
  return store;
}

test('a backup comes back as it was exported, Garmin’s days and the target too', () => {
  const store = filled();
  const backup = exported(store);
  assert.equal(backup.meals.length, 1, 'the trash stays out of the backup');
  const other = openDatabase(':memory:');
  const { restored, trashed } = other.restore(backup);
  assert.deepEqual(restored, { meal: 1, food: 1, sport: 1, session: 1, measurement: 1, habit: 1, tick: 1, day: 1 });
  assert.ok(Object.values(trashed).every((n) => n === 0));
  assert.deepEqual(comparable(exported(other)), comparable(backup));
});

test('what isn’t in the backup goes into the trash, except Garmin’s days; devices get it all', () => {
  const store = filled();
  const backup = exported(store);
  const before = store.puls.sync({ since: 0 });
  const extra = randomUUID();
  store.puls.sync({ changes: [change('meal', extra, { date: '2026-12-01', text: 'später' })] });
  store.puls.putDay('2026-12-01', { steps: 100 });
  store.restore(backup);
  const after = store.puls.sync({ database: before.database, since: before.seq });
  assert.equal(after.start_over, undefined);
  assert.ok(after.items.meal.find((m) => m.id === extra).deleted_at, 'the later meal is in the trash');
  assert.equal(store.puls.dayOn('2026-12-01').deleted_at, null, 'a later Garmin day stays');
});

test('a broken backup changes nothing', () => {
  const store = filled();
  const backup = exported(store);
  const before = comparable(exported(store));
  assert.throws(() => store.restore({ ...backup, app: 'todo' }), { code: 'not_a_backup' });
  assert.throws(() => store.restore({ ...backup, meals: [...backup.meals, { id: randomUUID(), slot: 'brunch' }] }), { code: 'bad_backup', detail: 'meal 2: bad_slot' });
  assert.throws(() => store.restore({ ...backup, days: [{ id: '2026-02-31', steps: 1 }] }), { code: 'bad_backup', detail: 'day 1: id' });
  assert.throws(() => store.restore({ ...backup, meals: [], target: { goal: 'fly' } }), { code: 'bad_backup', detail: 'target: bad_goal' });
  assert.deepEqual(comparable(exported(store)), before);
});
