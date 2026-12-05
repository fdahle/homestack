// Your own appointments, kept in calendar.db (store.own): a title, a day or a time span, a
// place, notes, private or work, and a simple repeat (daily, weekly, every two weeks, monthly,
// yearly; until a day or open-ended). They're written as a calendar of their own and read back
// with ics.js, so repeats, the week view and the feed treat them like any other calendar.
//
//   ownFields(body) → the fields to save, or throws BadRequest (bad_title, bad_time, bad_kind, bad_repeat)
//   createOwn(store).calendar(kind) → ics.js's calendar of that side's own appointments
//   ownId('own-12#2026-12-03T10:00') → 12
//   occurrenceOf(row, 'own-12#2026-12-03T10:00') → '2026-12-03T10:00' (one of a repeating one), or throws

import { BadRequest } from './kit/errors.js';
import { KINDS } from './db.js';
import { dayAfter, escapeText, icsDate, icsLocal, icsNow, joinLines } from './icsout.js';
import { readCalendar } from './ics.js';

export const REPEATS = ['daily', 'weekly', 'biweekly', 'monthly', 'yearly'];
const RRULE = { daily: 'FREQ=DAILY', weekly: 'FREQ=WEEKLY', biweekly: 'FREQ=WEEKLY;INTERVAL=2', monthly: 'FREQ=MONTHLY', yearly: 'FREQ=YEARLY' };
const MAX_DAYS = 62; // one appointment at most two months long (a holiday, a course)

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const STAMP = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)$/;
const realDay = (d) => {
  const m = DAY.exec(d);
  if (!m) return false;
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return date.getUTCMonth() === Number(m[2]) - 1 && date.getUTCDate() === Number(m[3]);
};
const text = (v, max) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim().slice(0, max) : '');
const daysApart = (a, b) => (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000;

export function ownFields(body = {}) {
  const title = text(body.title, 200);
  if (!title) throw new BadRequest('bad_title');
  const allDay = Boolean(body.all_day);
  const start = typeof body.start === 'string' ? body.start : '';
  const end = typeof body.end === 'string' && body.end ? body.end : start;
  if (allDay) {
    if (!realDay(start) || !realDay(end) || end < start) throw new BadRequest('bad_time');
  } else {
    const s = STAMP.exec(start);
    const e = STAMP.exec(end);
    if (!s || !e || !realDay(s[1]) || !realDay(e[1]) || end < start) throw new BadRequest('bad_time');
  }
  if (daysApart(start.slice(0, 10), end.slice(0, 10)) > MAX_DAYS) throw new BadRequest('bad_time');
  const kind = body.kind ?? 'private';
  if (!KINDS.includes(kind)) throw new BadRequest('bad_kind');
  const repeat = body.repeat || '';
  if (repeat && !REPEATS.includes(repeat)) throw new BadRequest('bad_repeat');
  const until = repeat && body.repeat_until ? body.repeat_until : null;
  if (until !== null && (typeof until !== 'string' || !realDay(until) || until < start.slice(0, 10))) throw new BadRequest('bad_repeat');
  return { title, all_day: allDay, start, end, location: text(body.location, 300), notes: text(body.notes, 4000), kind, repeat, repeat_until: until };
}

export const OWN_PREFIX = 'own-';
export function ownId(uid) {
  if (typeof uid !== 'string' || !uid.startsWith(OWN_PREFIX)) return null;
  const id = Number.parseInt(uid.slice(OWN_PREFIX.length), 10);
  return Number.isInteger(id) && id > 0 ? id : null;
}

// The start of one occurrence of a repeating appointment, from its uid (as ics.js makes it):
// to change or leave out only that one. The form must fit the appointment (a day or a time).
export function occurrenceOf(row, uid) {
  const start = typeof uid === 'string' && uid.startsWith(`${OWN_PREFIX}${row.id}#`) ? uid.slice(uid.indexOf('#') + 1) : '';
  const fits = row.all_day ? realDay(start) : STAMP.test(start) && realDay(start.slice(0, 10));
  if (!row.repeat || !fits || start.slice(0, 10) < row.start.slice(0, 10)) throw new BadRequest('bad_occurrence');
  return start;
}

// The appointments as a calendar: times without a zone, so they are the server's (TZ), summer
// time or not, as you entered them
export function ownCalendarText(rows) {
  const now = icsNow();
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//homestack//Calendar//DE'];
  for (const r of rows) {
    lines.push('BEGIN:VEVENT', `UID:${OWN_PREFIX}${r.id}`, `DTSTAMP:${now}`);
    if (r.all_day) lines.push(`DTSTART;VALUE=DATE:${icsDate(r.start)}`, `DTEND;VALUE=DATE:${icsDate(dayAfter(r.end))}`);
    else lines.push(`DTSTART:${icsLocal(r.start)}`, `DTEND:${icsLocal(r.end)}`);
    if (r.repeat && RRULE[r.repeat]) {
      const until = r.repeat_until ? `;UNTIL=${icsDate(r.repeat_until)}${r.all_day ? '' : 'T235959'}` : '';
      lines.push(`RRULE:${RRULE[r.repeat]}${until}`);
      // The occurrences left out ("Nur diesen" changed or skipped)
      for (const skip of r.skips || []) {
        if (r.all_day && DAY.test(skip)) lines.push(`EXDATE;VALUE=DATE:${icsDate(skip)}`);
        else if (!r.all_day && STAMP.test(skip)) lines.push(`EXDATE:${icsLocal(skip)}`);
      }
    }
    lines.push(`SUMMARY:${escapeText(r.title)}`);
    if (r.location) lines.push(`LOCATION:${escapeText(r.location)}`);
    if (r.notes) lines.push(`DESCRIPTION:${escapeText(r.notes)}`);
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return joinLines(lines);
}

// store: openDatabase()'s own. The calendars are made again only after a change.
export function createOwn(store) {
  let cached = null; // kind → calendar
  const changed = () => {
    cached = null;
  };
  function calendar(kind) {
    if (!cached) {
      const rows = store.list();
      cached = Object.fromEntries(KINDS.map((k) => [k, readCalendar(ownCalendarText(rows.filter((r) => r.kind === k)))]));
    }
    return cached[kind] ?? null;
  }
  return { calendar, changed };
}
