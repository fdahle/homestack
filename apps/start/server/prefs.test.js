import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createUserStore } from './kit/users.js';
import { cleanPrefs, createPrefs, DEFAULT_PREFS } from './prefs.js';

test('nothing saved: the defaults, with films and games hidden at work', () => {
  const prefs = createPrefs(createUserStore(new DatabaseSync(':memory:')));
  const p = prefs.load();
  assert.deepEqual(p, DEFAULT_PREFS);
  assert.ok(p.layouts.work.cards.hidden.includes('watchlist'));
  assert.equal(p.areas.work, 'Arbeit');
});

test('a part sent changes only that part, and is kept', () => {
  const prefs = createPrefs(createUserStore(new DatabaseSync(':memory:')));
  prefs.save({ layouts: { work: { cards: { order: ['puls', 'todo', 'todo'], hidden: [] } } } });
  prefs.save({ areas: { private: ' Zuhause ' }, schedule: { on: true, from: '09:00' } });
  const p = prefs.load();
  assert.deepEqual(p.layouts.work.cards, { order: ['puls', 'todo'], hidden: [] });
  assert.deepEqual(p.layouts.work.apps, DEFAULT_PREFS.layouts.work.apps);
  assert.deepEqual(p.layouts.private, DEFAULT_PREFS.layouts.private);
  assert.deepEqual(p.areas, { private: 'Zuhause', work: 'Arbeit' });
  assert.deepEqual(p.schedule, { on: true, days: [1, 2, 3, 4, 5], from: '09:00', to: '17:00' });
});

test('what the page may not send is refused', () => {
  for (const bad of [
    null, [], { layouts: [] }, { layouts: { work: { apps: { order: ['nope'] } } } }, { layouts: { work: { cards: { hidden: 'todo' } } } },
    { areas: { work: 7 } }, { areas: { work: 'x'.repeat(41) } }, { schedule: { days: [0] } }, { schedule: { from: '25:00' } },
    { schedule: { from: '18:00', to: '08:00' } },
  ]) assert.throws(() => cleanPrefs(bad), /bad_/, JSON.stringify(bad));
});

test('a saved layout naming an app that is gone keeps the rest', () => {
  const users = createUserStore(new DatabaseSync(':memory:'));
  users.setSetting('start_prefs', JSON.stringify({ layouts: { private: { apps: { order: ['gone', 'todo'], hidden: [] } } } }));
  assert.deepEqual(createPrefs(users).load().layouts.private.apps.order, ['todo']);
  users.setSetting('start_prefs', '{not json');
  assert.deepEqual(createPrefs(users).load(), DEFAULT_PREFS);
});

test('export and restore round-trip settings, layouts, areas, schedule and morning', () => {
  const src = createPrefs(createUserStore(new DatabaseSync(':memory:')));
  src.save({
    layouts: { work: { apps: { order: ['todo', 'calendar'], hidden: ['watchlist'] }, cards: { order: ['todo'], hidden: ['regal'] } } },
    areas: { private: 'Zuhause', work: 'Büro' },
    schedule: { on: true, days: [1, 2, 3, 4], from: '09:00', to: '18:00' },
    morning: { on: true, time: '07:15', days: [1, 2, 3, 4, 5] },
  });
  const backup = src.export();
  assert.equal(backup.app, 'start');
  assert.ok(Date.parse(backup.exportedAt));
  assert.deepEqual(backup.prefs, src.load());

  const dst = createPrefs(createUserStore(new DatabaseSync(':memory:')));
  dst.save({ areas: { work: 'Other' } });
  const restored = dst.restore(backup);
  assert.deepEqual(restored.prefs, src.load());
  assert.deepEqual(dst.load(), src.load());
});

test('restore rejects wrong app or broken backup payloads and stays lenient for removed app ids', () => {
  const prefs = createPrefs(createUserStore(new DatabaseSync(':memory:')));
  assert.throws(() => prefs.restore({ app: 'todo', prefs: {} }), (e) => e.code === 'not_a_backup');
  assert.throws(() => prefs.restore(null), (e) => e.code === 'not_a_backup');
  assert.throws(() => prefs.restore({ app: 'start', prefs: 'nope' }), (e) => e.code === 'bad_backup');
  assert.throws(() => prefs.restore({ app: 'start', prefs: { schedule: { from: '18:00', to: '08:00' } } }), (e) => e.code === 'bad_backup');

  const res = prefs.restore({
    app: 'start',
    exportedAt: '2026-12-03T10:00:00Z',
    prefs: { layouts: { private: { apps: { order: ['stammtisch', 'gone', 'todo'], hidden: [] } }, work: { apps: { order: ['termine', 'people'], hidden: [] } } } },
  });
  // Renamed apps come under their new ids: Stammtisch and People → Contacts, Termine → Calendar
  assert.deepEqual(res.prefs.layouts.private.apps.order, ['contacts', 'todo']);
  assert.deepEqual(res.prefs.layouts.work.apps.order, ['calendar', 'contacts']);
});
