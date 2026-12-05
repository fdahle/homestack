import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from './db.js';
import { createFeeds } from './feeds.js';
import { eventsBetween } from './events.js';
import { createOwn, occurrenceOf, ownFields, ownId } from './own.js';

process.env.TZ = 'Europe/Berlin';

test('what is saved: a title, real days and times in order, a side, a known repeat', () => {
  const f = ownFields({ title: '  Friseur ', start: '2026-12-03T10:00', end: '2026-12-03T10:45', location: 'Salon', kind: 'private' });
  assert.deepEqual(f, { title: 'Friseur', all_day: false, start: '2026-12-03T10:00', end: '2026-12-03T10:45', location: 'Salon', notes: '', kind: 'private', repeat: '', repeat_until: null });
  // An all-day one without an end is that day; a repeat's end only with a repeat
  assert.equal(ownFields({ title: 'Urlaub', all_day: true, start: '2026-12-20' }).end, '2026-12-20');
  assert.equal(ownFields({ title: 'x', start: '2026-12-03T10:00', end: '2026-12-03T11:00', repeat_until: '2027-01-01' }).repeat_until, null);
  const bad = [
    [{ title: '', start: '2026-12-03T10:00' }, /bad_title/],
    [{ title: 'x', start: '2026-02-30T10:00' }, /bad_time/],
    [{ title: 'x', start: '2026-12-03T10:00', end: '2026-12-03T09:00' }, /bad_time/],
    [{ title: 'x', start: '2026-12-03T24:00' }, /bad_time/],
    [{ title: 'x', all_day: true, start: '2026-12-03T10:00' }, /bad_time/],
    [{ title: 'x', all_day: true, start: '2026-01-01', end: '2026-06-01' }, /bad_time/],
    [{ title: 'x', start: '2026-12-03T10:00', kind: 'both' }, /bad_kind/],
    [{ title: 'x', start: '2026-12-03T10:00', repeat: 'hourly' }, /bad_repeat/],
    [{ title: 'x', start: '2026-12-03T10:00', repeat: 'weekly', repeat_until: '2026-12-01' }, /bad_repeat/],
  ];
  for (const [body, code] of bad) assert.throws(() => ownFields(body), code, JSON.stringify(body));
  assert.equal(ownId('own-12#2026-12-03T10:00'), 12);
  assert.equal(ownId('standup#2026-12-03T10:00'), null);
});

test('own appointments show in their mode, repeat until their last day, and keep the wall clock over summer time', async () => {
  const store = openDatabase(':memory:');
  const feeds = createFeeds(store.feeds);
  const own = createOwn(store.own);
  const yoga = store.own.add(ownFields({ title: 'Yoga', start: '2026-03-23T18:00', end: '2026-03-23T19:00', repeat: 'weekly', repeat_until: '2026-04-06' }));
  store.own.add(ownFields({ title: 'Workshop', all_day: true, start: '2026-03-25', end: '2026-03-26', kind: 'work', location: 'Raum 1, Etage 2' }));
  own.changed();

  const all = await eventsBetween({ store, feeds, own, targets: {}, from: '2026-03-23', to: '2026-04-30', mode: 'all' });
  const yogas = all.events.filter((e) => e.title === 'Yoga');
  // Three Mondays, the last on the repeat's end; 18:00 before and after the clocks change (29 March)
  assert.deepEqual(yogas.map((e) => e.start), ['2026-03-23T18:00', '2026-03-30T18:00', '2026-04-06T18:00']);
  assert.deepEqual(yogas[0].source, { type: 'own', id: yoga });
  assert.equal(yogas[0].uid, `own-${yoga}#2026-03-23T18:00`);
  assert.equal(yogas[0].repeat, 'weekly');
  const workshop = all.events.find((e) => e.title === 'Workshop');
  assert.deepEqual([workshop.start, workshop.end, workshop.all_day, workshop.location], ['2026-03-25', '2026-03-26', true, 'Raum 1, Etage 2']);
  assert.ok(all.sources.some((s) => s.type === 'own' && s.color === 'purple'));

  const priv = await eventsBetween({ store, feeds, own, targets: {}, from: '2026-03-23', to: '2026-04-30', mode: 'private' });
  assert.ok(!priv.events.some((e) => e.title === 'Workshop'));

  // A change shows once own.changed() was called
  store.own.update(yoga, ownFields({ title: 'Yoga', start: '2026-03-23T19:00', end: '2026-03-23T20:00' }));
  own.changed();
  const after = await eventsBetween({ store, feeds, own, targets: {}, from: '2026-03-23', to: '2026-04-30', mode: 'all' });
  assert.deepEqual(after.events.filter((e) => e.title === 'Yoga').map((e) => e.start), ['2026-03-23T19:00']);
});

test('one occurrence of a repeating one is left out (EXDATE); the uid tells which, and must fit', async () => {
  const store = openDatabase(':memory:');
  const feeds = createFeeds(store.feeds);
  const own = createOwn(store.own);
  const id = store.own.add(ownFields({ title: 'Yoga', start: '2026-12-01T18:00', end: '2026-12-01T19:00', repeat: 'weekly' }));
  const row = store.own.get(id);
  assert.equal(occurrenceOf(row, `own-${id}#2026-12-08T18:00`), '2026-12-08T18:00');
  assert.throws(() => occurrenceOf(row, `own-${id}#2026-12-08`), /bad_occurrence/);
  assert.throws(() => occurrenceOf(row, `own-${id + 1}#2026-12-08T18:00`), /bad_occurrence/);
  store.own.skip(id, '2026-12-08T18:00');
  store.own.skip(id, '2026-12-08T18:00');
  assert.deepEqual(store.own.get(id).skips, ['2026-12-08T18:00']);
  own.changed();
  const { events } = await eventsBetween({ store, feeds, own, targets: {}, from: '2026-12-01', to: '2026-12-21', mode: 'all' });
  assert.deepEqual(events.map((e) => e.start), ['2026-12-01T18:00', '2026-12-15T18:00']);

  const day = store.own.add(ownFields({ title: 'Markt', all_day: true, start: '2026-12-05', repeat: 'weekly' }));
  store.own.skip(day, occurrenceOf(store.own.get(day), `own-${day}#2026-12-12`));
  own.changed();
  const days = await eventsBetween({ store, feeds, own, targets: {}, from: '2026-12-05', to: '2026-12-19', mode: 'all' });
  assert.deepEqual(days.events.filter((e) => e.title === 'Markt').map((e) => e.start), ['2026-12-05', '2026-12-19']);
  assert.throws(() => occurrenceOf(store.own.get(day), `own-${day}#2026-12-12T10:00`), /bad_occurrence/);
});
