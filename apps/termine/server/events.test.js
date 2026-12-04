import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from './db.js';
import { createFeeds } from './feeds.js';
import { eventsBetween } from './events.js';

process.env.TZ = 'Europe/Berlin';

const ics = (title, when) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:${title}\r\nSUMMARY:${title}\r\nDTSTART:${when}\r\nDTEND:${when.replace('T09', 'T10')}\r\nEND:VEVENT\r\nEND:VCALENDAR`;
const store = openDatabase(':memory:');
store.feeds.add({ name: 'Arbeit', url: 'https://example.org/w.ics', kind: 'work', color: 'blue', ics: ics('Meeting', '20261203T090000Z') });
store.feeds.add({ name: 'Privat', url: 'https://example.org/p.ics', kind: 'private', color: 'green', ics: ics('Zahnarzt', '20261203T090000Z') });
const feeds = createFeeds(store.feeds);
const target = (name) => ({ enabled: true, name, url: `http://${name.toLowerCase()}:3000`, token: 't' });
const targets = { todo: target('Todo'), stammtisch: target('Stammtisch'), fernweh: { enabled: false } };

const asked = [];
const fetch = async (url) => {
  asked.push(url);
  if (url.startsWith('http://stammtisch')) throw new Error('down');
  return new Response(JSON.stringify({ events: [{ id: 't1', title: 'Steuer', date: '2026-12-03', time: null, path: '/task/t1' }, { id: 't2', title: 'Anruf', date: '2026-12-03', time: '14:00' }] }), { headers: { 'content-type': 'application/json' } });
};
const quiet = console.warn;

test('a mode shows its calendars and the apps set to it; at work To-do is asked for its work area', async () => {
  console.warn = () => {};
  try {
    const all = await eventsBetween({ store, feeds, targets, from: '2026-12-03', to: '2026-12-03', mode: 'all', fetch });
    // All-day first, then by time (the calendars' 09:00 UTC is 10:00 in Berlin)
    assert.deepEqual(all.events.map((e) => e.title), ['Steuer', 'Meeting', 'Zahnarzt', 'Anruf']);
    assert.equal(all.events.find((e) => e.title === 'Meeting').start, '2026-12-03T10:00');
    const call = all.events.find((e) => e.title === 'Anruf');
    assert.deepEqual([call.start, call.end, call.all_day], ['2026-12-03T14:00', '2026-12-03T15:00', false]);
    assert.equal(all.sources.find((s) => s.id === 'stammtisch').error, 'unreachable');
    assert.ok(!all.sources.some((s) => s.id === 'fernweh'));

    asked.length = 0;
    const work = await eventsBetween({ store, feeds, targets, from: '2026-12-03', to: '2026-12-03', mode: 'work', fetch });
    assert.deepEqual(work.events.map((e) => e.title).sort(), ['Anruf', 'Meeting', 'Steuer']);
    assert.deepEqual(asked, ['http://todo:3000/api/link/calendar?from=2026-12-03&to=2026-12-03&area=Arbeit']);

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
