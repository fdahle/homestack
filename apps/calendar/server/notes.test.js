import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from './db.js';
import { createMeetingNotes, noteBody, seriesOf } from './notes.js';

const store = openDatabase(':memory:');
const work = store.feeds.add({ name: 'Arbeit', url: 'https://example.org/w.ics', kind: 'work', color: 'blue', ics: 'x' });
const privat = store.feeds.add({ name: 'Privat', url: 'https://example.org/p.ics', kind: 'private', color: 'green', ics: 'x' });

// A Notizbuch that keeps its notes in a Map
const kept = new Map();
const sent = [];
let n = 0;
const fetch = async (url, init) => {
  const json = (body) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  if (init.method === 'POST') {
    const body = JSON.parse(init.body);
    sent.push(body);
    const id = `note-${++n}`;
    kept.set(id, { id, title: body.title, snippet: body.text.slice(0, 20), path: `/note/${id}` });
    return json({ added: { id, label: body.area ? 'Arbeit' : null, path: `/note/${id}` } });
  }
  const ids = new URL(url).searchParams.get('ids').split(',');
  return json({ notes: ids.map((id) => kept.get(id)).filter(Boolean) });
};
const target = { enabled: true, name: 'Notizbuch', url: 'http://notizbuch:3000', token: 't' };
const notes = createMeetingNotes({ store, target, fetch, calendarUrl: () => 'https://calendar.example.org' });

const meeting = (start, feed = work) => ({ uid: `team#${start}`, title: 'Team-Meeting', start, date: '3. Dez. 2026', when: 'Donnerstag, 3. Dezember 2026 · 10:00–11:00', location: 'Raum Elbe', feed, lang: 'de' });

test('the note: title with when, the place, a link back to the day, agenda, notes and tasks', () => {
  const body = noteBody({ when: 'Do, 3. Dez. · 10:00', location: 'Raum Elbe', day: '2026-12-03', calendarUrl: 'https://c.example' });
  assert.match(body, /^\*\*Do, 3\. Dez\. · 10:00\*\* · Raum Elbe\n\n\[In Calendar öffnen\]\(https:\/\/c\.example\/\?day=2026-12-03\)/);
  assert.match(body, /## Agenda\n\n\n## Notizen\n\n\n## Aufgaben\n\n$/);
  assert.equal(seriesOf('team#2026-12-03T10:00'), 'team');
  assert.equal(seriesOf('todo:1'), null);
});

test('a work meeting\'s note goes to the work area; a second tap opens the same note', async () => {
  const first = await notes.create(meeting('2026-12-03T10:00'));
  assert.equal(sent[0].title, 'Team-Meeting · 3. Dez. 2026');
  assert.match(sent[0].text, /^\*\*Donnerstag, 3\. Dezember 2026 · 10:00–11:00\*\* · Raum Elbe/);
  assert.equal(sent[0].area, 'Arbeit');
  const again = await notes.create(meeting('2026-12-03T10:00'));
  assert.equal(again.id, first.id);
  assert.equal(sent.length, 1);
  await notes.create(meeting('2026-12-04T10:00', privat));
  assert.equal(sent[1].area, undefined);
});

test('next week\'s meeting shows last time\'s note; a note deleted in Notizbuch is forgotten', async () => {
  const next = await notes.forEvent('team#2026-12-10T10:00');
  assert.equal(next.note, null);
  // The latest before it: the one on the 4th, not the 3rd
  assert.equal(next.previous.id, 'note-2');
  kept.delete('note-1');
  assert.equal((await notes.forEvent('team#2026-12-03T10:00')).note, null);
  assert.equal(store.notes.of('team#2026-12-03T10:00'), null);
  await assert.rejects(notes.create({ uid: 'todo:1', feed: work }), /bad_event/);
});
