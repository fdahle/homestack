// Notes on meetings, in Notizbuch: "Notiz" on an event makes a note there with the title, when
// and where, a link back to that day in Calendar, and headings for the agenda, notes and tasks
// (checklist items written there become tasks with Notizbuch's "Als Aufgabe"). A work meeting's note gets the
// work area's first label. Calendar remembers which note is whose (store.notes), so the event
// opens it again, and a repeating meeting shows last time's note.
//
// Notizbuch is asked over the Docker network (POST /api/link/note, GET /api/link/notes;
// kit/links.js); without it the button isn't there.

import { BadRequest } from './kit/errors.js';
import { askLink, homestackApps, linkTarget } from './kit/links.js';
import { ownId } from './own.js';

const TEXT = {
  de: { open: 'In Calendar öffnen', agenda: 'Agenda', notes: 'Notizen', tasks: 'Aufgaben' },
  en: { open: 'Open in Calendar', agenda: 'Agenda', notes: 'Notes', tasks: 'Tasks' },
};

export const seriesOf = (uid) => (uid.includes('#') ? uid.slice(0, uid.lastIndexOf('#')) : null);

export function noteBody({ when, location, day, lang = 'de', calendarUrl = null }) {
  const w = TEXT[lang] || TEXT.de;
  const head = [`**${when}**`, location].filter(Boolean).join(' · ');
  const back = calendarUrl ? `\n\n[${w.open}](${calendarUrl}/?day=${day})` : '';
  return `${head}${back}\n\n## ${w.agenda}\n\n\n## ${w.notes}\n\n\n## ${w.tasks}\n\n`;
}

const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export function createMeetingNotes({ store, target = linkTarget('NOTIZBUCH', 'Notizbuch'), fetch, calendarUrl = () => homestackApps().find((a) => a.id === 'calendar')?.url ?? null } = {}) {
  const enabled = () => target.enabled;

  // The notes Notizbuch still has, by id
  async function lookup(ids) {
    const wanted = ids.filter(Boolean);
    if (!wanted.length) return new Map();
    const answer = await askLink(target, `/api/link/notes?ids=${wanted.map(encodeURIComponent).join(',')}`, { fetch, timeoutMs: 5000 });
    return new Map((answer.notes || []).map((n) => [n.id, n]));
  }

  // → { note, previous }: this meeting's note and last time's (of the same series), if Notizbuch still has them
  async function forEvent(uid) {
    const mine = store.notes.of(uid);
    const series = seriesOf(uid);
    const before = series ? store.notes.before(series, uid.slice(uid.lastIndexOf('#') + 1)) : null;
    const found = await lookup([mine?.note_id, before?.note_id]);
    // A note deleted in Notizbuch: forgotten here, so "Notiz" makes a new one
    if (mine && !found.has(mine.note_id)) store.notes.forget(uid);
    return { note: found.get(mine?.note_id) ?? null, previous: found.get(before?.note_id) ?? null };
  }

  // body: { uid, title, start, date, when, location, feed, lang } → the note (made once per meeting).
  // date: the day, short ("3. Dez. 2026", for the title); when: day and time in full (for the text).
  async function create(body) {
    const uid = text(body.uid, 600);
    const series = seriesOf(uid);
    if (!uid || !series) throw new BadRequest('bad_event');
    const existing = await forEvent(uid);
    if (existing.note) return existing.note;
    // A meeting from one of your calendars, or one of your own appointments
    const mine = ownId(uid) ? store.own.get(ownId(uid)) : null;
    const feed = mine ? null : store.feeds.get(Number(body.feed));
    if (!mine && !feed) throw new BadRequest('bad_event');
    const title = text(body.title, 200);
    const start = text(body.start, 16);
    const when = text(body.when, 120);
    const date = text(body.date, 40);
    const area = (mine || feed).kind === 'work' ? store.sources.workArea() : '';
    const answer = await askLink(target, '/api/link/note', {
      fetch,
      timeoutMs: 10_000,
      body: {
        title: [title, date].filter(Boolean).join(' · '),
        text: noteBody({ when, location: text(body.location, 300), day: start.slice(0, 10), lang: body.lang === 'en' ? 'en' : 'de', calendarUrl: calendarUrl() }),
        ...(area && { area }),
      },
    });
    const id = answer.added?.id;
    if (!id) throw new Error('Notizbuch sent no id for the new note');
    store.notes.save({ event: uid, series, start, noteId: id });
    return (await lookup([id])).get(id) ?? { id, title, path: answer.added.path };
  }

  return { enabled, forEvent, create };
}
