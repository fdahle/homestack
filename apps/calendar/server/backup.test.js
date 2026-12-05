import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from './db.js';

test('exportAll and restoreAll round-trip own events, feeds, notes, sources and preferences', () => {
  const src = openDatabase(':memory:');
  src.own.add({
    title: 'Zahnarzt',
    all_day: false,
    start: '2026-12-10T09:00',
    end: '2026-12-10T10:00',
    location: 'Praxis',
    notes: 'Versichertenkarte mitbringen',
    kind: 'private',
    repeat: '',
    repeat_until: null,
  });
  const feedId = src.feeds.add({
    name: 'Arbeit',
    url: 'https://example.org/work.ics',
    kind: 'work',
    color: 'teal',
    ics: 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR',
  });
  src.notes.save({ event: 'uid-1#2026-12-10T09:00', series: 'uid-1', start: '2026-12-10T09:00', noteId: 'n-42' });
  src.sources.set({ todo: 'work', fernweh: 'off' });
  src.sources.setWorkArea('Office');
  src.own.setColor('orange');

  const backup = { app: 'calendar', exportedAt: new Date().toISOString(), ...src.exportAll() };
  assert.equal(backup.own_events.length, 1);
  assert.equal(backup.feeds.length, 1);
  assert.equal(backup.feeds[0].ics, undefined);
  assert.equal(backup.event_notes.length, 1);
  assert.equal(backup.sources.todo, 'work');
  assert.equal(backup.sources.fernweh, 'off');
  assert.deepEqual(backup.preferences, { todo_work_area: 'Office', own_color: 'orange' });

  const dst = openDatabase(':memory:');
  // Pre-existing feed with same id + url should preserve its cached copy during restore
  dst.feeds.add({
    name: 'Old Name',
    url: 'https://example.org/work.ics',
    kind: 'private',
    color: 'blue',
    ics: 'CACHED',
  });
  assert.equal(feedId, 1);

  const res = dst.restoreAll(backup);
  assert.deepEqual(res.counts, { own_events: 1, feeds: 1, event_notes: 1 });
  assert.equal(dst.own.list()[0].title, 'Zahnarzt');
  assert.equal(dst.feeds.list()[0].name, 'Arbeit');
  assert.equal(dst.feeds.copies()[0].ics, 'CACHED');
  assert.equal(dst.notes.of('uid-1#2026-12-10T09:00').note_id, 'n-42');
  assert.equal(dst.sources.get().todo, 'work');
  assert.equal(dst.sources.get().fernweh, 'off');
  assert.equal(dst.sources.workArea(), 'Office');
  assert.equal(dst.own.color(), 'orange');

  // A backup from when the app was Termine, with People (Contacts' name then) among the sources
  const old = openDatabase(':memory:');
  old.restoreAll({ ...backup, app: 'termine', sources: { ...backup.sources, contacts: undefined, people: 'off' } });
  assert.equal(old.own.list()[0].title, 'Zahnarzt');
  assert.equal(old.sources.get().contacts, 'off');
});

test('restoreAll rejects wrong app or malformed backup without mutating database', () => {
  const store = openDatabase(':memory:');
  store.own.add({
    title: 'Bleibt',
    all_day: true,
    start: '2026-12-12',
    end: '2026-12-12',
    location: '',
    notes: '',
    kind: 'private',
    repeat: '',
    repeat_until: null,
  });
  assert.throws(() => store.restoreAll({ app: 'todo' }), /not_a_backup/);
  assert.throws(() => store.restoreAll({ app: 'calendar', feeds: [{ id: 1, name: 'Bad', url: 'javascript:alert(1)', kind: 'work', color: 'blue' }] }), /bad_backup/);
  assert.equal(store.own.list().length, 1);
  assert.equal(store.own.list()[0].title, 'Bleibt');
});

test('the settings\' arrows put the calendars in a new order', () => {
  const store = openDatabase(':memory:');
  const a = store.feeds.add({ name: 'A', url: 'https://example.org/a.ics', kind: 'work', color: 'blue', ics: null });
  const b = store.feeds.add({ name: 'B', url: 'https://example.org/b.ics', kind: 'work', color: 'blue', ics: null });
  store.feeds.reorder([b, a]);
  assert.deepEqual(store.feeds.list().map((f) => f.name), ['B', 'A']);
});
