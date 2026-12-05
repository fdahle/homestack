import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createUserStore } from './kit/users.js';
import { createPrefs } from './prefs.js';
import { createMorning, isMorning, isValidPushEndpoint, modeOfDay, morningMessage } from './morning.js';

const today = '2026-12-03';
const sections = [
  { app: 'calendar', data: { events: [
    { title: 'Konferenz', start: '2026-12-02', end: '2026-12-04', all_day: true },
    { title: 'Stand-up', start: '2026-12-03T09:30', end: '2026-12-03T09:45', all_day: false },
    { title: 'Morgen', start: '2026-12-04T10:00', end: '2026-12-04T11:00', all_day: false },
  ] } },
  { app: 'todo', data: { today: 3, overdue: 2 } },
  { app: 'contacts', data: { birthdays: [{ name: 'Anna Schmidt', date: today, age: 34 }, { name: 'Ben', date: '2026-12-09' }], events: [{ title: 'Spieleabend', date: today, time: '19:00' }] } },
];

test('the message: appointments with the first timed one, tasks, today\'s birthdays and plans', () => {
  const msg = morningMessage(sections, { today, dateText: 'Donnerstag, 3. Dezember' });
  assert.equal(msg.title, 'Guten Morgen · Donnerstag, 3. Dezember');
  assert.deepEqual(msg.lines, [
    '2 Termine, der erste 09:30 Stand-up',
    '5 Aufgaben fällig, 2 überfällig',
    'Geburtstag: Anna Schmidt (wird 34)',
    'Heute: Spieleabend um 19:00',
  ]);
  assert.equal(morningMessage([{ app: 'todo', data: { today: 0, overdue: 0 } }], { today }), null);
  assert.equal(morningMessage(sections, { today, lang: 'en' }).lines[1], '5 tasks due, 2 overdue');
});

test('the family from Stammbaum too: someone in both apps is named once (as Stammbaum has them), anniversaries follow', () => {
  const family = { app: 'stammbaum', data: {
    birthdays: [{ name: 'Anna Schmídt', date: today, age: 34 }, { name: 'Oma Else', date: today, age: 90 }],
    anniversaries: [{ names: 'Klaus & Maria', date: today, years: 40, kind: 'married' }, { names: 'X & Y', date: '2026-12-05', years: 2, kind: 'together' }],
  } };
  assert.deepEqual(morningMessage([...sections, family], { today }).lines.slice(2), [
    'Geburtstag: Anna Schmídt (wird 34)',
    'Geburtstag: Oma Else (wird 90)',
    'Hochzeitstag: Klaus & Maria (40 Jahre)',
    'Heute: Spieleabend um 19:00',
  ]);
});

test('the time: on the days chosen, from the time on for a few hours', () => {
  const m = { on: true, time: '07:30', days: [1, 2, 3, 4, 5] };
  const at = (iso) => new Date(`${iso}:00`);
  assert.equal(isMorning(m, at('2026-12-03T07:29')), false);
  assert.equal(isMorning(m, at('2026-12-03T07:30')), true);
  assert.equal(isMorning(m, at('2026-12-03T10:29')), true);
  assert.equal(isMorning(m, at('2026-12-03T10:30')), false);
  assert.equal(isMorning(m, at('2026-12-05T08:00')), false); // Saturday
  assert.equal(isMorning({ ...m, on: false }, at('2026-12-03T08:00')), false);
});

test('work on the days of the work hours, else private', () => {
  const p = { schedule: { on: true, days: [1, 2, 3, 4, 5] } };
  assert.equal(modeOfDay(p, new Date('2026-12-03T08:00')), 'work');
  assert.equal(modeOfDay(p, new Date('2026-12-05T08:00')), 'private');
  assert.equal(modeOfDay({ schedule: { on: false, days: [4] } }, new Date('2026-12-03T08:00')), 'private');
});

test('once a day, to every device; an expired one goes; nothing without a device', async () => {
  const users = createUserStore(new DatabaseSync(':memory:'));
  const prefs = createPrefs(users);
  prefs.save({ morning: { on: true, time: '07:30' }, schedule: { on: true }, areas: { work: 'Arbeit' } });
  const subs = [{ endpoint: 'https://fcm.googleapis.com/a', p256dh: 'p', auth: 'a' }, { endpoint: 'https://fcm.googleapis.com/gone', p256dh: 'p', auth: 'a' }];
  const sent = new Set();
  const push = { list: () => subs, count: () => subs.length, remove: (e) => subs.splice(subs.findIndex((s) => s.endpoint === e), 1), wasSent: (k) => sent.has(k), markSent: (k) => sent.add(k) };
  const pushed = [];
  const asked = [];
  const morning = createMorning({
    store: { users, push, ownerLang: () => 'de' },
    prefs,
    ask: async (mode, area) => (asked.push([mode, area]), sections),
    sendPush: async (sub, payload) => {
      if (sub.endpoint.endsWith('gone')) throw Object.assign(new Error('gone'), { statusCode: 410 });
      pushed.push(JSON.parse(payload));
    },
    log: { warn() {}, error() {} },
  });
  const thursday = new Date('2026-12-03T07:45:00');
  assert.equal(await morning.check(thursday), true);
  assert.deepEqual(asked, [['work', 'Arbeit']]);
  assert.equal(pushed.length, 1);
  assert.match(pushed[0].body, /Stand-up/);
  assert.equal(subs.length, 1);
  assert.equal(await morning.check(new Date('2026-12-03T08:15:00')), false);
  subs.length = 0;
  assert.equal(await morning.check(new Date('2026-12-04T07:45:00')), false);
});

test('only the browsers\' push services are taken as endpoints', () => {
  assert.equal(isValidPushEndpoint('https://web.push.apple.com/abc'), true);
  assert.equal(isValidPushEndpoint('https://evil.example.org/x'), false);
  assert.equal(isValidPushEndpoint('http://fcm.googleapis.com/x'), false);
});

test('a failed compose or push does not mark the day sent, so a retry delivers it', async () => {
  const users = createUserStore(new DatabaseSync(':memory:'));
  const prefs = createPrefs(users);
  prefs.save({ morning: { on: true, time: '07:30' } });
  const subs = [{ endpoint: 'https://fcm.googleapis.com/a', p256dh: 'p', auth: 'a' }];
  const sent = new Set();
  const push = { list: () => subs, count: () => subs.length, remove: () => {}, wasSent: (k) => sent.has(k), markSent: (k) => sent.add(k) };
  let failAsk = true;
  let failPush = true;
  const pushed = [];
  const morning = createMorning({
    store: { users, push, ownerLang: () => 'de' },
    prefs,
    ask: async () => {
      if (failAsk) throw new Error('compose boom');
      return sections;
    },
    sendPush: async (sub, payload) => {
      if (failPush) throw new Error('push 503');
      pushed.push(JSON.parse(payload));
    },
    log: { warn() {}, error() {} },
  });
  const thursday = new Date('2026-12-03T07:45:00');
  await assert.rejects(() => morning.check(thursday), /compose boom/);
  assert.equal(sent.size, 0);

  failAsk = false;
  assert.equal(await morning.check(thursday), false);
  assert.equal(sent.size, 0);

  failPush = false;
  assert.equal(await morning.check(thursday), true);
  assert.equal(sent.size, 1);
  assert.equal(pushed.length, 1);
  assert.equal(await morning.check(thursday), false);
});

test('concurrent check calls while a slow push is running do not send twice', async () => {
  const users = createUserStore(new DatabaseSync(':memory:'));
  const prefs = createPrefs(users);
  prefs.save({ morning: { on: true, time: '07:30' } });
  const subs = [{ endpoint: 'https://fcm.googleapis.com/a', p256dh: 'p', auth: 'a' }];
  const sent = new Set();
  const push = { list: () => subs, count: () => subs.length, remove: () => {}, wasSent: (k) => sent.has(k), markSent: (k) => sent.add(k) };
  let release;
  let count = 0;
  const morning = createMorning({
    store: { users, push, ownerLang: () => 'de' },
    prefs,
    ask: async () => sections,
    sendPush: () => new Promise((resolve) => {
      count += 1;
      release = resolve;
    }),
    log: { warn() {}, error() {} },
  });
  const thursday = new Date('2026-12-03T07:45:00');
  const first = morning.check(thursday);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(sent.size, 0);
  assert.equal(await morning.check(thursday), false);
  release();
  assert.equal(await first, true);
  assert.equal(count, 1);
  assert.equal(sent.size, 1);
});
