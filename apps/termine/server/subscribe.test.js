import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from './db.js';
import { readCalendar } from './ics.js';
import { buildFeed, feedRange } from './subscribe.js';

process.env.TZ = 'Europe/Berlin';

const events = [
  { uid: 'standup#2026-12-03T09:30', title: 'Stand-up', start: '2026-12-03T09:30', end: '2026-12-03T09:45', all_day: false, location: 'Teams', description: 'Join: https://teams.microsoft.com/l/meetup-join/abc', meeting: 'https://teams.microsoft.com/l/meetup-join/abc', url: null, source: { type: 'feed', id: 1 } },
  { uid: 'own-4#2026-12-05', title: 'Urlaub; Lissabon, Portugal', start: '2026-12-05', end: '2026-12-07', all_day: true, location: '', description: '', meeting: null, url: null, source: { type: 'own', id: 4 } },
  { uid: 'stammtisch:b7', title: 'Anna', start: '2026-12-04', end: '2026-12-04', all_day: true, location: '', description: '', meeting: null, url: null, kind: 'birthday', detail: '', path: '/people/7', source: { type: 'app', id: 'stammtisch' } },
];

test('the feed: times in UTC, all-day ones as days (to the day after), links into the apps, readable again', () => {
  const text = buildFeed({ events, mode: 'work', lang: 'de', appUrl: (id) => (id === 'stammtisch' ? 'https://friends.example' : null), termineUrl: 'https://cal.example' });
  assert.match(text, /X-WR-CALNAME:Termine · Arbeit\r\n/);
  // 09:30 in Berlin in winter is 08:30 UTC
  assert.match(text, /DTSTART:20261203T083000Z\r\nDTEND:20261203T084500Z/);
  assert.match(text, /DTSTART;VALUE=DATE:20261205\r\nDTEND;VALUE=DATE:20261208/);
  assert.match(text, /SUMMARY:Urlaub\\; Lissabon\\, Portugal/);
  assert.match(text, /URL:https:\/\/cal\.example\/\?day=2026-12-05&event=own-4%232026-12-05/);
  assert.match(text, /URL:https:\/\/friends\.example\/people\/7\r\nTRANSP:TRANSPARENT/);
  assert.match(text, /DESCRIPTION:Geburtstag/);
  // The meeting link is in the text already: not twice
  assert.equal(text.match(/meetup-join/g).length, 1);
  for (const line of text.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, line);

  const back = readCalendar(text).between(new Date('2026-12-01T00:00:00'), new Date('2026-12-10T00:00:00'));
  assert.deepEqual(back.map((e) => [e.title, e.start, e.end]), [
    ['Stand-up', '2026-12-03T09:30', '2026-12-03T09:45'],
    ['Anna', '2026-12-04', '2026-12-04'],
    ['Urlaub; Lissabon, Portugal', '2026-12-05', '2026-12-07'],
  ]);
});

test('a secret address per mode: none until made, a new one replaces the old', () => {
  const store = openDatabase(':memory:');
  assert.deepEqual(store.subscriptions.get(), { all: null, private: null, work: null });
  assert.equal(store.subscriptions.modeOf('x'.repeat(32)), null);
  const first = store.subscriptions.renew('work');
  assert.equal(store.subscriptions.modeOf(first), 'work');
  const second = store.subscriptions.renew('work');
  assert.equal(store.subscriptions.modeOf(first), null);
  assert.equal(store.subscriptions.modeOf(second), 'work');
  store.subscriptions.remove('work');
  assert.equal(store.subscriptions.modeOf(second), null);
  assert.equal(store.subscriptions.modeOf(undefined), null);
});

test('the range: a month back, a year ahead; the apps within their 120 days', () => {
  const r = feedRange(new Date('2026-12-03T12:00:00'));
  assert.deepEqual(r, { from: '2026-11-03', to: '2027-12-03', appFrom: '2026-11-26', appTo: '2027-03-25' });
});
