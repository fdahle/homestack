// Reading a calendar (ICS: Google, Outlook, iCloud, any "secret address in iCal format") and
// expanding it into the events of a few days or weeks, with ical.js: repeats (RRULE), the days
// left out (EXDATE), single changed occurrences (RECURRENCE-ID) and the calendar's own time
// zones (VTIMEZONE, also Outlook's Windows names like "W. Europe Standard Time").
//
//   const cal = readCalendar(text)            throws IcsError('bad_ics') when it isn't one
//   cal.between(from, to)                     from, to: Date → [event], by start
//     event: { uid, title, start, end, all_day, location, description, url, meeting }
//     start/end: 'YYYY-MM-DDTHH:MM' in the server's time zone (TZ), or 'YYYY-MM-DD' for all-day
//     events (end: the last day, not the day after as in ICS). meeting: a Teams, Zoom or Meet
//     link found in the event, or null.
//
// Times without a zone ("floating") and zones the file doesn't describe count as the server's.

import ICAL from 'ical.js';

export class IcsError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

const MAX_OCCURRENCES = 20_000; // per repeating event and range: a daily one since 1970 still ends
const MAX_TEXT = 4000;
const TZ = () => process.env.TZ || undefined;

const pad = (n) => String(n).padStart(2, '0');
// A Date as the wall clock in the server's zone: 'YYYY-MM-DDTHH:MM'
export function localStamp(date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ(), year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}
const dateOnly = (t) => `${t.year}-${pad(t.month)}-${pad(t.day)}`;

// A video call link in the text: Teams, Zoom, Google Meet, Webex
const MEETING = /https:\/\/(?:teams\.microsoft\.com\/l\/meetup-join|teams\.live\.com\/meet|[\w-]+\.zoom\.us\/[jw]\/|meet\.google\.com\/|[\w-]+\.webex\.com\/)[^\s<>"')\]]+/i;
export const meetingLink = (...texts) => texts.map((t) => (typeof t === 'string' ? MEETING.exec(t)?.[0] : null)).find(Boolean) ?? null;

const clean = (v) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim().slice(0, MAX_TEXT) : '');
const httpUrl = (v) => (typeof v === 'string' && /^https?:\/\//i.test(v) ? v.slice(0, 2000) : null);

export function readCalendar(text) {
  let root;
  try {
    root = new ICAL.Component(ICAL.parse(String(text)));
  } catch {
    throw new IcsError('bad_ics');
  }
  if (root.name !== 'vcalendar') throw new IcsError('bad_ics');

  // The file's own zones, by their names (the event's TZID points at them)
  for (const vtz of root.getAllSubcomponents('vtimezone')) {
    try {
      const zone = new ICAL.Timezone(vtz);
      if (zone.tzid && !ICAL.TimezoneService.has(zone.tzid)) ICAL.TimezoneService.register(zone);
    } catch {
      // a zone it can't read: its times count as the server's
    }
  }

  // An event and its changed occurrences share the UID; the one without RECURRENCE-ID is the series
  const byUid = new Map();
  for (const vevent of root.getAllSubcomponents('vevent')) {
    const uid = vevent.getFirstPropertyValue('uid') || `nouid-${byUid.size}`;
    if (!byUid.has(uid)) byUid.set(uid, { master: null, exceptions: [] });
    const entry = byUid.get(uid);
    if (vevent.hasProperty('recurrence-id')) entry.exceptions.push(vevent);
    else entry.master = vevent;
  }
  const events = [];
  for (const [uid, { master, exceptions }] of byUid) {
    if (master) {
      const event = new ICAL.Event(master);
      for (const ex of exceptions) event.relateException(ex);
      events.push({ uid, event });
    } else {
      // Changed occurrences without their series (a shared single date): each on its own
      for (const ex of exceptions) events.push({ uid, event: new ICAL.Event(ex) });
    }
  }

  function out(uid, item, start, end) {
    if (String(item.component.getFirstPropertyValue('status') || '').toUpperCase() === 'CANCELLED') return null;
    const allDay = start.isDate;
    let endTime = end || start;
    let startText;
    let endText;
    if (allDay) {
      startText = dateOnly(start);
      // ICS ends the day after; one day (or none given) ends on its own day
      const last = endTime.clone();
      if (end && end.compare(start) > 0) last.adjust(-1, 0, 0, 0);
      endText = dateOnly(last);
    } else {
      startText = localStamp(start.toJSDate());
      if (endTime.compare(start) < 0) endTime = start;
      endText = localStamp(endTime.toJSDate());
    }
    const description = clean(item.description);
    const location = clean(item.location);
    const url = httpUrl(item.component.getFirstPropertyValue('url'));
    return {
      uid: `${uid}#${startText}`,
      title: clean(item.summary) || '',
      start: startText,
      end: endText,
      all_day: allDay,
      location,
      description,
      url,
      meeting: meetingLink(location, description, url, item.component.getFirstPropertyValue('x-microsoft-skypeteamsmeetingurl')),
    };
  }

  // Overlaps [from, to): an all-day event by its days, the rest by the instant
  function overlaps(start, end, from, to) {
    const s = start.toJSDate();
    let e = (end || start).toJSDate();
    if (e <= s) e = new Date(s.getTime() + (start.isDate ? 86_400_000 : 1));
    return s < to && e > from;
  }

  function between(from, to) {
    const found = [];
    for (const { uid, event } of events) {
      if (!event.startDate) continue;
      if (!event.isRecurring()) {
        if (overlaps(event.startDate, event.endDate, from, to)) found.push(out(uid, event, event.startDate, event.endDate));
        continue;
      }
      const it = event.iterator();
      // Starting a little early, so an occurrence that began before `from` and lasts into it counts
      const lookBack = new Date(from.getTime() - 14 * 86_400_000);
      let next;
      for (let i = 0; i < MAX_OCCURRENCES && (next = it.next()); i++) {
        const at = next.toJSDate();
        if (at >= to) break;
        if (at < lookBack) continue;
        const details = event.getOccurrenceDetails(next);
        if (overlaps(details.startDate, details.endDate, from, to)) found.push(out(uid, details.item, details.startDate, details.endDate));
      }
    }
    return found.filter(Boolean).sort((a, b) => a.start.localeCompare(b.start) || Number(b.all_day) - Number(a.all_day) || a.title.localeCompare(b.title));
  }

  const name = clean(root.getFirstPropertyValue('x-wr-calname')) || '';
  return { between, name, size: events.length };
}
