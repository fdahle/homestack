import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from './db.js';
import { createFeeds } from './feeds.js';
import { appTargets, eventsBetween } from './events.js';

process.env.TZ = 'Europe/Berlin';

const ics = (title, when) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:${title}\r\nSUMMARY:${title}\r\nDTSTART:${when}\r\nDTEND:${when.replace('T09', 'T10')}\r\nEND:VEVENT\r\nEND:VCALENDAR`;
const store = openDatabase(':memory:');
store.feeds.add({ name: 'Arbeit', url: 'https://example.org/w.ics', kind: 'work', color: 'blue', ics: ics('Meeting', '20261203T090000Z') });
store.feeds.add({ name: 'Privat', url: 'https://example.org/p.ics', kind: 'private', color: 'green', ics: ics('Zahnarzt', '20261203T090000Z') });
const feeds = createFeeds(store.feeds);
const target = (name) => ({ enabled: true, name, url: `http://${name.toLowerCase()}:3000`, token: 't' });
const targets = { todo: target('Todo'), contacts: target('Contacts'), fernweh: { enabled: false } };

const asked = [];
const fetch = async (url) => {
  asked.push(url);
  if (url.startsWith('http://contacts')) throw new Error('down');
  return new Response(JSON.stringify({ events: [{ id: 't1', title: 'Steuer', date: '2026-12-03', time: null, path: '/task/t1' }, { id: 't2', title: 'Anruf', date: '2026-12-03', time: '14:00' }] }), { headers: { 'content-type': 'application/json' } });
};
const quiet = console.warn;

test('a mode shows its calendars and the apps set to it; at work To-do is asked for its work area, Contacts for its colleagues', async () => {
  console.warn = () => {};
  try {
    const all = await eventsBetween({ store, feeds, targets, from: '2026-12-03', to: '2026-12-03', mode: 'all', fetch });
    // All-day first, then by time (the calendars' 09:00 UTC is 10:00 in Berlin)
    assert.deepEqual(all.events.map((e) => e.title), ['Steuer', 'Meeting', 'Zahnarzt', 'Anruf']);
    assert.equal(all.events.find((e) => e.title === 'Meeting').start, '2026-12-03T10:00');
    const call = all.events.find((e) => e.title === 'Anruf');
    assert.deepEqual([call.start, call.end, call.all_day], ['2026-12-03T14:00', '2026-12-03T15:00', false]);
    assert.equal(all.sources.find((s) => s.id === 'contacts').error, 'unreachable');
    assert.ok(!all.sources.some((s) => s.id === 'fernweh'));

    asked.length = 0;
    const work = await eventsBetween({ store, feeds, targets, from: '2026-12-03', to: '2026-12-03', mode: 'work', fetch });
    assert.deepEqual(work.events.map((e) => e.title).sort(), ['Anruf', 'Meeting', 'Steuer']);
    assert.deepEqual(asked.sort(), [
      'http://contacts:3000/api/link/calendar?from=2026-12-03&to=2026-12-03&mode=work',
      'http://todo:3000/api/link/calendar?from=2026-12-03&to=2026-12-03&area=Arbeit',
    ]);

    store.sources.set({ todo: 'off' });
    const priv = await eventsBetween({ store, feeds, targets, from: '2026-12-03', to: '2026-12-03', mode: 'private', fetch });
    assert.ok(!priv.events.some((e) => e.source.id === 'todo'));
    assert.ok(priv.events.some((e) => e.title === 'Zahnarzt'));
  } finally {
    console.warn = quiet;
  }
});

test('Stammbaum\'s anniversaries keep their years and kind of partnership; anything else is dropped', async () => {
  const family = { stammbaum: target('Stammbaum') };
  const answer = { events: [
    { id: 'a-1', title: 'Anna & Ben', date: '2026-12-12', kind: 'anniversary', years: 11, partnership: 'married', detail: '', path: '/#/p/anna' },
    { id: 'a-2', title: 'C & D', date: '2026-12-12', kind: 'anniversary', years: '7', partnership: 'secret', detail: '' },
  ] };
  const answers = async () => new Response(JSON.stringify(answer), { headers: { 'content-type': 'application/json' } });
  const { events } = await eventsBetween({ store, feeds, targets: family, from: '2026-12-12', to: '2026-12-12', mode: 'private', fetch: answers });
  const [first, second] = events.filter((e) => e.source.id === 'stammbaum');
  assert.deepEqual([first.kind, first.years, first.partnership, first.path, first.all_day], ['anniversary', 11, 'married', '/#/p/anna', true]);
  assert.deepEqual([second.years, second.partnership], [undefined, undefined]);
});

test('late 23:xx app events cap at 23:59 and ranges over 120 days are chunked cleanly', async () => {
  const todoOnly = { todo: target('Todo') };
  store.sources.set({ todo: 'both' });
  const calls = [];
  const mockFetch = async (url) => {
    calls.push(url);
    return new Response(JSON.stringify({
      events: [
        { id: 'late1', title: 'Late Call', date: '2026-12-03', time: '23:30' },
        { id: 'late2', title: 'Midnight Edge', date: '2026-12-03', time: '23:59' },
        { id: 'span', title: 'Multi-day', date: '2027-03-30', end_date: '2027-04-05', time: null },
      ],
    }), { headers: { 'content-type': 'application/json' } });
  };
  const { events } = await eventsBetween({ store, feeds, targets: todoOnly, from: '2026-12-03', to: '2027-06-03', mode: 'all', fetch: mockFetch });
  const late1 = events.find((e) => e.title === 'Late Call');
  const late2 = events.find((e) => e.title === 'Midnight Edge');
  assert.deepEqual([late1.start, late1.end], ['2026-12-03T23:30', '2026-12-03T23:59']);
  assert.deepEqual([late2.start, late2.end], ['2026-12-03T23:59', '2026-12-03T23:59']);
  assert.equal(calls.length, 2);
  assert.equal(events.filter((e) => e.title === 'Multi-day').length, 1);
});

test('a birthday in Contacts and in Stammbaum shows once, as Stammbaum\'s; someone else\'s stays', async () => {
  const both = { contacts: target('Contacts'), stammbaum: target('Stammbaum') };
  store.sources.set({ contacts: 'both', stammbaum: 'private' });
  const answers = async (url) => new Response(JSON.stringify({ events: url.startsWith('http://contacts')
    ? [{ id: 'b1', title: 'Anna', date: '2026-12-12', kind: 'birthday', age: 40, path: '/friend/1' }, { id: 'b2', title: 'Anna', date: '2026-12-13', kind: 'birthday', age: 30 }]
    : [{ id: 'b-anna', title: 'Anna Müller', date: '2026-12-12', kind: 'birthday', age: 40, path: '/#/p/anna' }] }), { headers: { 'content-type': 'application/json' } });
  const { events } = await eventsBetween({ store, feeds, targets: both, from: '2026-12-12', to: '2026-12-13', mode: 'private', fetch: answers });
  assert.deepEqual(events.filter((e) => e.kind === 'birthday').map((e) => e.uid), ['stammbaum:b-anna', 'contacts:b2']);
});

test('Watchlist and Checkpoint are sources, private unless set; Contacts falls back to the STAMMTISCH_ variables', async () => {
  const fresh = openDatabase(':memory:');
  assert.equal(fresh.sources.get().watchlist, 'private');
  assert.equal(fresh.sources.get().checkpoint, 'private');
  const t = appTargets({ WATCHLIST_URL: 'http://watchlist:3000', WATCHLIST_LINK_TOKEN: 'w', STAMMTISCH_URL: 'http://stammtisch:3000', STAMMTISCH_LINK_TOKEN: 's' });
  assert.deepEqual([t.watchlist.enabled, t.watchlist.name, t.checkpoint.enabled], [true, 'Watchlist', false]);
  assert.deepEqual([t.contacts.enabled, t.contacts.url, t.contacts.name], [true, 'http://stammtisch:3000', 'Contacts']);
  const answers = async () => new Response(JSON.stringify({ events: [{ id: 'e1', title: 'Severance S3E1', date: '2026-12-12', time: '21:00', path: '/show/1' }] }), { headers: { 'content-type': 'application/json' } });
  const { events } = await eventsBetween({ store: fresh, feeds: createFeeds(fresh.feeds), targets: { watchlist: t.watchlist }, from: '2026-12-12', to: '2026-12-12', mode: 'work', fetch: answers });
  assert.equal(events.length, 0);
  const priv = await eventsBetween({ store: fresh, feeds: createFeeds(fresh.feeds), targets: { watchlist: t.watchlist }, from: '2026-12-12', to: '2026-12-12', mode: 'private', fetch: answers });
  assert.deepEqual(priv.events.map((e) => [e.uid, e.start, e.path]), [['watchlist:e1', '2026-12-12T21:00', '/show/1']]);
});
