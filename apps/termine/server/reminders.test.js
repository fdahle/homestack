import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from './db.js';
import { createFeeds } from './feeds.js';
import { createOwn, ownFields } from './own.js';
import { createReminders, dueReminders, isValidPushEndpoint } from './reminders.js';

process.env.TZ = 'Europe/Berlin';

const meeting = (start, extra = {}) => ({ uid: `m#${start}`, title: 'Weekly', start, end: start, all_day: false, location: 'Raum 2', meeting: null, source: { type: 'feed', id: 1 }, ...extra });

test('a reminder for what starts within the minutes, with the join link; not all-day, not the apps, not once begun', () => {
  const now = new Date('2026-12-03T09:52:00');
  const events = [
    meeting('2026-12-03T10:00', { meeting: 'https://teams.microsoft.com/l/meetup-join/abc' }),
    meeting('2026-12-03T10:30'),
    meeting('2026-12-03T09:45'),
    { ...meeting('2026-12-03'), all_day: true },
    { ...meeting('2026-12-03T09:55'), source: { type: 'app', id: 'todo' } },
  ];
  const due = dueReminders(events, { now, minutes: 10, lang: 'de' });
  assert.equal(due.length, 1);
  assert.equal(due[0].key, 'meeting:m#2026-12-03T10:00');
  assert.deepEqual(due[0].message, {
    title: 'Weekly',
    body: 'in 8 Min. · um 10:00 · Raum 2',
    url: '/?day=2026-12-03&event=m%232026-12-03T10%3A00',
    tag: 'meeting:m#2026-12-03T10:00',
    join: 'https://teams.microsoft.com/l/meetup-join/abc',
    joinLabel: 'Teilnehmen',
  });
});

test('own appointments are reminded of once, only with a device and the reminders on; a failed push tries again', async () => {
  const store = openDatabase(':memory:');
  const own = createOwn(store.own);
  store.own.add(ownFields({ title: 'Zahnarzt', start: '2026-12-03T10:00', end: '2026-12-03T11:00' }));
  own.changed();
  let fail = true;
  const pushed = [];
  const reminders = createReminders({ store, feeds: createFeeds(store.feeds), own, sendPush: async (sub, payload) => {
    if (fail) throw new Error('503');
    pushed.push(JSON.parse(payload));
  }, log: { warn() {}, error() {} } });
  const now = new Date('2026-12-03T09:55:00');
  assert.equal(await reminders.check(now), 0); // no device
  store.push.save({ endpoint: 'https://fcm.googleapis.com/a', p256dh: 'p', auth: 'a' });
  store.push.setMinutes(null);
  assert.equal(await reminders.check(now), 0); // off
  store.push.setMinutes(10);
  assert.equal(await reminders.check(now), 0); // the push failed
  fail = false;
  assert.equal(await reminders.check(now), 1);
  assert.equal(await reminders.check(now), 0);
  assert.equal(pushed[0].title, 'Zahnarzt');
  assert.equal(store.push.minutes(), 10);
});

test('only the browsers\' push services are taken as endpoints', () => {
  assert.equal(isValidPushEndpoint('https://fcm.googleapis.com/fcm/send/x'), true);
  assert.equal(isValidPushEndpoint('https://evil.example.org/x'), false);
});
