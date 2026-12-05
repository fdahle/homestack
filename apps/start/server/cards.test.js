import { test } from 'node:test';
import assert from 'node:assert/strict';
// The page's side of "Heute" (web/src/today.js), tested here so npm test runs it
import { cardFor } from '../web/src/today.js';

test('a Regal book with chapters but no chapter yet shows the percent, not a raw placeholder', () => {
  const books = [
    { id: 1, title: 'A', authors: ['X'], progress: { percent: 40, chapters: 12 } },
    { id: 2, title: 'B', authors: ['Y'], progress: { percent: 50, chapter: 6, chapters: 12 } },
  ];
  const card = cardFor({ app: 'regal', data: { books } }, 'https://read.example.org', '2026-11-30');
  assert.equal(card.rows[0].detail, 'X · 40 %');
  assert.equal(card.rows[1].detail, 'Y · Kapitel 6 von 12');
  assert.ok(card.rows.every((r) => !r.detail.includes('{')));
});

test('without the app\'s address the rows have no links', () => {
  const card = cardFor({ app: 'regal', data: { books: [{ id: 1, title: 'A', path: '/books/1', cover: '/covers/1.jpg' }] } }, null, '2026-11-30');
  assert.equal(card.rows[0].href, null);
  assert.equal(card.rows[0].image, null);
});

test('an unreachable app has no card rows', () => {
  assert.deepEqual(cardFor({ app: 'todo', error: 'unreachable' }, null, '2026-11-30'), { rows: [] });
});

test('Notizbuch: pinned notes, the snippet as title when there is none, how many more', () => {
  const notes = [
    { id: 'a', title: 'Einkauf', snippet: 'Milch Brot', checks: { done: 1, total: 2 }, path: '/note/a' },
    { id: 'b', title: '', snippet: 'Nur Text', checks: null, path: '/note/b' },
  ];
  const card = cardFor({ app: 'notizbuch', data: { notes, pinned: 5 } }, 'https://notes.example.org', '2026-11-30');
  assert.deepEqual(card.rows.map((r) => [r.title, r.detail, r.when, r.href]), [
    ['Einkauf', 'Milch Brot', '1/2', 'https://notes.example.org/note/a'],
    ['Nur Text', '', '', 'https://notes.example.org/note/b'],
  ]);
  assert.equal(card.more, 3);
  assert.equal(card.note, '');
});

test('To-do rows can be ticked off; an area the app lacks is named on the card', () => {
  const data = { user: true, overdue: 0, today: 1, tasks: [{ id: 't1', title: 'X', due_date: '2026-11-30' }], area_missing: 'Arbeit' };
  const card = cardFor({ app: 'todo', data }, null, '2026-11-30');
  assert.equal(card.rows[0].tick, 't1');
  assert.match(card.note, /Arbeit/);
});

test('Fernweh: a trip on now says until when, one coming says when; places planned', () => {
  const data = {
    trips: [{ id: 1, name: 'Läuft', start_date: '2026-11-28', end_date: '2026-12-05', places: 3, path: '/?collection=1' }, { id: 2, name: 'Lissabon', start_date: '2026-12-20', end_date: '2026-12-27', places: 0, path: '/?collection=2' }],
    planned: [{ id: 7, label: '', address: 'Hauptstr. 1', planned_at: '2026-12-04', path: '/?marker=7' }],
  };
  const card = cardFor({ app: 'fernweh', data }, 'https://places.example.org', '2026-12-03');
  assert.deepEqual(card.rows.map((r) => [r.title, r.detail]), [['Läuft', '3 Orte'], ['Lissabon', ''], ['Hauptstr. 1', '']]);
  assert.match(card.rows[0].when, /^bis 5\. Dez/);
  assert.equal(card.rows[2].href, 'https://places.example.org/?marker=7');
});

test('Stapel and Backlog rows can be ticked; Backlog links to the post, never to javascript:', () => {
  const stapel = cardFor({ app: 'stapel', data: { next: [{ id: 4, series: 'Asterix', number: '2', title: 'Band 2', cover: '/covers/a.jpg', path: '/issue/4' }], unread_owned: 9 } }, 'https://comics.example.org', '2026-12-03');
  assert.deepEqual([stapel.rows[0].detail, stapel.rows[0].tick, stapel.rows[0].image, stapel.count], ['#2 · Band 2', 4, 'https://comics.example.org/covers/a.jpg', '9 ungelesen']);
  const data = {
    next: { id: 1, title: 'Weiter', blog: 'Alpha', url: 'https://a.example.com/1' },
    fresh: [{ id: 2, title: 'Neu', blog: 'Beta', published: '2026-12-02T08:00:00Z', url: 'javascript:alert(1)' }],
    fresh_count: 4,
    starred: [],
    starred_count: 0,
  };
  const backlog = cardFor({ app: 'backlog', data }, 'https://backlog.example.org', '2026-12-03');
  assert.deepEqual(backlog.rows.map((r) => [r.title, r.detail, r.tick]), [['Weiter', 'Weiterlesen · Alpha', 1], ['Neu', 'Beta', 2]]);
  assert.equal(backlog.rows[0].href, 'https://a.example.com/1');
  assert.equal(backlog.rows[1].href, null);
  assert.equal(backlog.more, 3);
  assert.equal(backlog.count, '4 neu');
});

test('a birthday row carries the friend and the day, for the gift', () => {
  const card = cardFor({ app: 'contacts', data: { events: [], birthdays: [{ id: 3, name: 'Anna Schmidt', date: '2026-12-20', age: 36, path: '/friend/3' }] } }, null, '2026-12-03');
  assert.deepEqual(card.rows[0].gift, { id: 3, name: 'Anna Schmidt', date: '2026-12-20' });
});

test('Watchlist: an aired episode can be ticked seen, one still to come can\'t', () => {
  const episodes = [
    { id: 11, show_id: 1, show: 'Neu', season: 2, episode: 3, title: 'Pilot', air_date: '2026-12-01', aired: true, poster: null, path: '/serien/1' },
    { id: 12, show_id: 2, show: 'Bald', season: 1, episode: 1, title: null, air_date: '2026-12-05', aired: false, poster: null, path: '/serien/2' },
    { show_id: 3, show: 'Alt', season: 1, episode: 2, title: null, air_date: '2026-12-02', aired: true, poster: null, path: '/serien/3' },
  ];
  const card = cardFor({ app: 'watchlist', data: { episodes } }, null, '2026-12-03');
  assert.deepEqual(card.rows.map((r) => r.tick), [11, null, null]);
});

test('Stammbaum: the family\'s birthdays and anniversaries by day, each opening the person, birthdays carry gift', () => {
  const data = {
    birthdays: [{ id: 'anna', name: 'Anna Berg', date: '2026-12-10', age: 36, path: '/#/p/anna' }],
    anniversaries: [{ id: 'anna+ben', names: 'Anna Berg & Ben Berg', date: '2026-12-05', years: 11, kind: 'married', path: '/#/p/anna' }],
  };
  const card = cardFor({ app: 'stammbaum', data }, 'https://family.example.org', '2026-12-03');
  assert.deepEqual(card.rows.map((r) => [r.title, r.detail, r.icon, r.href]), [
    ['Anna Berg & Ben Berg', 'Hochzeitstag, 11 Jahre', 'heart', 'https://family.example.org/#/p/anna'],
    ['Anna Berg', 'Geburtstag, wird 36', 'cake', 'https://family.example.org/#/p/anna'],
  ]);
  assert.equal(card.rows[0].gift, undefined);
  assert.deepEqual(card.rows[1].gift, { id: 'anna', name: 'Anna Berg', date: '2026-12-10' });
});

test('Calendar: a meeting opens its call, the rest open in Calendar on that day', () => {
  const events = [
    { uid: 'a#1', title: 'Stand-up', start: '2026-12-03T09:30', end: '2026-12-03T09:45', all_day: false, meeting: 'https://teams.microsoft.com/l/meetup-join/x', path: '/?day=2026-12-03&event=a%231' },
    { uid: 'b#1', title: 'Zahnarzt', start: '2026-12-04T16:00', end: '2026-12-04T17:00', all_day: false, meeting: null, path: '/?day=2026-12-04&event=b%231' },
    { uid: 'c#1', title: 'Ohne Pfad', start: '2026-12-04T18:00', end: '2026-12-04T19:00', all_day: false, meeting: null },
  ];
  const card = cardFor({ app: 'calendar', data: { today: '2026-12-03', events } }, 'https://calendar.example.org', '2026-12-03');
  assert.deepEqual(card.rows.map((r) => r.href), [
    'https://teams.microsoft.com/l/meetup-join/x',
    'https://calendar.example.org/?day=2026-12-04&event=b%231',
    'https://calendar.example.org',
  ]);
  assert.equal(cardFor({ app: 'calendar', data: { events } }, null, '2026-12-03').rows[1].href, null);
});
