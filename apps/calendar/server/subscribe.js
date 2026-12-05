// The feed Calendar gives out: everything of a mode (your calendars, your own appointments, what
// the apps have on) as one calendar a phone subscribes to, at a secret address per mode
// (GET /ics/<secret>.ics, store.subscriptions). Calendar apps have no login: the address is the key.
//
// Each occurrence is an event of its own (a repeating meeting too), with its UID from Calendar,
// so a calendar app keeps it across fetches. Times in UTC, all-day ones as days. From 30 days
// back to a year ahead; the apps for the 120 days they answer (a week back, 16 weeks ahead).

import { dayAfter, escapeText, icsDate, icsNow, icsUtc, joinLines } from './icsout.js';

const NAMES = {
  de: { all: 'Calendar', private: 'Calendar · Privat', work: 'Calendar · Arbeit', birthday: 'Geburtstag' },
  en: { all: 'Calendar', private: 'Calendar · Private', work: 'Calendar · Work', birthday: 'Birthday' },
};

const pad = (n) => String(n).padStart(2, '0');
const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const shift = (d, days) => new Date(d.getTime() + days * 86_400_000);

// The ranges asked for a feed made at `now`
export function feedRange(now = new Date()) {
  return { from: isoDay(shift(now, -30)), to: isoDay(shift(now, 365)), appFrom: isoDay(shift(now, -7)), appTo: isoDay(shift(now, 112)) };
}

// UIDs from outside calendars can hold anything; a calendar app only needs them stable and unique
const uidOf = (e) => `${e.uid.replace(/[^\w@.#:+-]/g, '_').slice(0, 300)}@calendar`;

// events: eventsBetween()'s. appUrl(id): an app's public address (or null); calendarUrl: Calendar's.
export function buildFeed({ events, mode = 'all', lang = 'de', appUrl = () => null, calendarUrl = null }) {
  const words = NAMES[lang] || NAMES.de;
  const now = icsNow();
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//homestack//Calendar//DE',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(words[mode] || words.all)}`,
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
  ];
  for (const e of events) {
    lines.push('BEGIN:VEVENT', `UID:${uidOf(e)}`, `DTSTAMP:${now}`);
    if (e.all_day) lines.push(`DTSTART;VALUE=DATE:${icsDate(e.start)}`, `DTEND;VALUE=DATE:${icsDate(dayAfter(e.end))}`);
    else lines.push(`DTSTART:${icsUtc(e.start)}`, `DTEND:${icsUtc(e.end > e.start ? e.end : e.start)}`);
    lines.push(`SUMMARY:${escapeText(e.title || '…')}`);
    if (e.location) lines.push(`LOCATION:${escapeText(e.location)}`);
    const app = e.source.type === 'app';
    const detail = app ? (e.kind === 'birthday' ? words.birthday : e.detail) : '';
    const description = [detail, e.description, e.meeting && !String(e.description).includes(e.meeting) ? e.meeting : ''].filter(Boolean).join('\n\n');
    if (description) lines.push(`DESCRIPTION:${escapeText(description)}`);
    let url = e.url;
    if (app) url = e.path && appUrl(e.source.id) ? `${appUrl(e.source.id)}${e.path}` : null;
    else if (e.source.type === 'own') url = calendarUrl ? `${calendarUrl}/?day=${e.start.slice(0, 10)}&event=${encodeURIComponent(e.uid)}` : null;
    // A URI, not text: no escaping, only nothing that would end the line
    if (url) lines.push(`URL:${url.replace(/[\u0000-\u001f\u007f]/g, '')}`);
    // What the apps have on (a task, a birthday) doesn't make you busy
    if (app) lines.push('TRANSP:TRANSPARENT');
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return joinLines(lines);
}
