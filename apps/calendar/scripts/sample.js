// Sample data for trying Calendar on this computer: `node try.mjs calendar --sample` fills a
// separate data folder (data-sample/) with two made-up calendars, never your real data and never
// on the server. A work calendar as Outlook publishes it (Windows zone names, a stand-up every
// weekday with one day left out and one moved, Teams links) and a private one as Google does.
// Dates are relative to today. Their addresses are made up: try.mjs runs it with FETCH_FEEDS=0,
// so what's saved here stays. A few appointments of your own too (a weekly one, a day off, an
// evening). Only fills an empty database; --fresh starts it over.

import { openDatabase } from '../server/db.js';
import { createAuth } from '../server/kit/auth.js';
import { ownFields } from '../server/own.js';

const store = openDatabase();
await createAuth({ users: store.users, cookie: 'calendar_session' }).ensureAdmin();
if (store.feeds.list().length) {
  console.log('Sample data is there already (--fresh starts it over)');
  process.exit(0);
}

const pad = (n) => String(n).padStart(2, '0');
const day = (n) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d;
};
const ymd = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
const at = (n, hhmm) => `${ymd(day(n))}T${hhmm.replace(':', '')}00`;
// Monday of this week, as an offset from today
const monday = -((new Date().getDay() + 6) % 7);
// The next one of a weekday (1 Monday … 7 Sunday), today included
const next = (wd) => (wd - (new Date().getDay() || 7) + 7) % 7;
const stamp = `${ymd(new Date())}T080000Z`;

const OUTLOOK_TZ = `BEGIN:VTIMEZONE
TZID:W. Europe Standard Time
BEGIN:STANDARD
DTSTART:16010101T030000
TZOFFSETFROM:+0200
TZOFFSETTO:+0100
RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=10
END:STANDARD
BEGIN:DAYLIGHT
DTSTART:16010101T020000
TZOFFSETFROM:+0100
TZOFFSETTO:+0200
RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=3
END:DAYLIGHT
END:VTIMEZONE`;
const GOOGLE_TZ = OUTLOOK_TZ.replace('W. Europe Standard Time', 'Europe/Berlin');

const teams = (id) => `Microsoft Teams-Besprechung\\nAuf dem Computer\\, in der mobilen App oder im Raumgerät teilnehmen\\nHier klicken\\, um an der Besprechung teilzunehmen <https://teams.microsoft.com/l/meetup-join/19%3ameeting_${id}%40thread.v2/0?context=sample>\\nBesprechungs-ID: 312 456 789 01`;

function event({ uid, title, tz, start, end, allDay, rrule, exdate, recurrenceId, location, description, status }) {
  const lines = ['BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${stamp}`, `SUMMARY:${title}`];
  if (recurrenceId) lines.push(`RECURRENCE-ID;TZID=${tz}:${recurrenceId}`);
  if (allDay) lines.push(`DTSTART;VALUE=DATE:${start}`, `DTEND;VALUE=DATE:${end}`);
  else lines.push(`DTSTART;TZID=${tz}:${start}`, `DTEND;TZID=${tz}:${end}`);
  if (rrule) lines.push(`RRULE:${rrule}`);
  if (exdate) lines.push(`EXDATE;TZID=${tz}:${exdate}`);
  if (location) lines.push(`LOCATION:${location}`);
  if (description) lines.push(`DESCRIPTION:${description}`);
  if (status) lines.push(`STATUS:${status}`);
  lines.push('END:VEVENT');
  return lines.join('\r\n');
}
const calendar = (name, prodid, tz, events) => ['BEGIN:VCALENDAR', 'VERSION:2.0', `PRODID:${prodid}`, 'METHOD:PUBLISH', `X-WR-CALNAME:${name}`, tz, ...events, 'END:VCALENDAR'].join('\r\n');

// --- work, as Outlook publishes it ---

const W = 'W. Europe Standard Time';
// The stand-up: every weekday since four weeks ago; next week's Thursday left out, its Tuesday later
const firstStandup = monday - 28;
const work = calendar('Kalender', 'Microsoft Exchange Server 2010', OUTLOOK_TZ, [
  event({ uid: 'standup', title: 'Daily Stand-up', tz: W, start: at(firstStandup, '09:30'), end: at(firstStandup, '09:45'), rrule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', exdate: at(monday + 10, '09:30'), location: 'Microsoft Teams-Besprechung', description: teams('standup') }),
  event({ uid: 'standup', title: 'Daily Stand-up (später, Kundentermin)', tz: W, recurrenceId: at(monday + 8, '09:30'), start: at(monday + 8, '11:30'), end: at(monday + 8, '11:45'), location: 'Microsoft Teams-Besprechung', description: teams('standup') }),
  event({ uid: 'one-on-one', title: '1:1 mit Jana', tz: W, start: at(monday - 14 + 1, '14:00'), end: at(monday - 14 + 1, '14:30'), rrule: 'FREQ=WEEKLY;BYDAY=TU', location: 'Raum Elbe' }),
  event({ uid: 'team', title: 'Team-Meeting', tz: W, start: at(monday - 14 + 3, '10:00'), end: at(monday - 14 + 3, '11:00'), rrule: 'FREQ=WEEKLY;BYDAY=TH', location: 'Microsoft Teams-Besprechung', description: `Agenda: Sprintstand\\, Themen der Woche\\n\\n${teams('team')}` }),
  event({ uid: 'review', title: 'Sprint Review', tz: W, start: at(monday + 4, '15:00'), end: at(monday + 4, '16:00'), rrule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=FR', location: 'Großer Saal / Teams', description: teams('review') }),
  event({ uid: 'customer', title: 'Kundentermin Müller GmbH', tz: W, start: at(1, '09:00'), end: at(1, '11:00'), location: 'Müller GmbH\\, Hafenstraße 12\\, Hamburg', description: 'Angebot besprechen. Unterlagen: Präsentation v3' }),
  event({ uid: 'today-1', title: 'Architektur-Workshop', tz: W, start: at(0, '13:00'), end: at(0, '15:30'), location: 'Raum Alster', description: 'Neue Schnittstellen\\, Migration\\, offene Fragen' }),
  event({ uid: 'today-2', title: 'Budgetrunde (abgesagt)', tz: W, start: at(0, '16:00'), end: at(0, '17:00'), status: 'CANCELLED' }),
  event({ uid: 'today-3', title: 'Abstimmung Release', tz: W, start: at(0, '15:00'), end: at(0, '15:45'), location: 'Microsoft Teams-Besprechung', description: teams('release') }),
  event({ uid: 'conf', title: 'Konferenz: Web Days Berlin', tz: W, allDay: true, start: ymd(day(next(3) + 7)), end: ymd(day(next(3) + 10)), location: 'Berlin' }),
  event({ uid: 'offsite', title: 'Team-Offsite', tz: W, start: at(next(5) + 14, '09:00'), end: at(next(5) + 14, '18:00'), location: 'Gut Kaden' }),
  event({ uid: 'long', title: 'Ein Termin mit einem sehr langen Titel, damit man sieht, wie er in der Woche und im Monat gekürzt wird', tz: W, start: at(2, '11:00'), end: at(2, '12:00') }),
]);

// --- private, as Google publishes it ---

const G = 'Europe/Berlin';
const privat = calendar('Privat', '-//Google Inc//Google Calendar 70.9054//EN', GOOGLE_TZ, [
  event({ uid: 'dentist@google.com', title: 'Zahnarzt', tz: G, start: at(1, '16:00'), end: at(1, '17:00'), location: 'Praxis Dr. Weiß\\, Hauptstr. 3' }),
  event({ uid: 'sport@google.com', title: 'Volleyball', tz: G, start: at(monday - 21, '19:00'), end: at(monday - 21, '20:30'), rrule: 'FREQ=WEEKLY;BYDAY=MO,WE', location: 'Sporthalle Nord' }),
  event({ uid: 'oma@google.com', title: 'Geburtstag Oma', tz: G, allDay: true, start: ymd(day(3 - 365 * 40)), end: ymd(day(4 - 365 * 40)), rrule: 'FREQ=YEARLY' }),
  event({ uid: 'dinner@google.com', title: 'Abendessen mit Lea', tz: G, start: at(0, '19:30'), end: at(0, '22:00'), location: 'Trattoria Da Enzo' }),
  event({ uid: 'concert@google.com', title: 'Konzert: Elbphilharmonie', tz: G, start: at(9, '20:00'), end: at(9, '22:30'), location: 'Elbphilharmonie\\, Platz der Deutschen Einheit 1' }),
  event({ uid: 'holiday@google.com', title: 'Urlaub Lissabon', tz: G, allDay: true, start: ymd(day(20)), end: ymd(day(28)) }),
  event({ uid: 'clash@google.com', title: 'Paket abholen', tz: G, start: at(0, '13:30'), end: at(0, '14:00'), location: 'Packstation 112' }),
]);

store.feeds.add({ name: 'Arbeit (Outlook)', url: 'https://outlook.office365.com/owa/calendar/sample@example.org/abc123/calendar.ics', kind: 'work', color: 'blue', ics: work });
store.feeds.add({ name: 'Privat (Google)', url: 'https://calendar.google.com/calendar/ical/sample%40gmail.com/private-abc123/basic.ics', kind: 'private', color: 'green', ics: privat });
// --- your own ---

const iso = (n) => {
  const d = day(n);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
for (const body of [
  { title: 'Laufen mit Tom', start: `${iso(monday + 1)}T07:00`, end: `${iso(monday + 1)}T08:00`, location: 'Stadtpark, Eingang Süd', repeat: 'weekly' },
  { title: 'Fokuszeit', start: `${iso(1)}T13:00`, end: `${iso(1)}T15:00`, kind: 'work', notes: 'Keine Meetings: Konzept fertig schreiben' },
  { title: 'Brückentag', all_day: true, start: iso(next(5) + 7), end: iso(next(5) + 7) },
  { title: 'Kino: Dune', start: `${iso(2)}T20:15`, end: `${iso(2)}T23:00`, location: 'Abaton' },
]) store.own.add(ownFields(body));

console.log('Sample data: two calendars (work from Outlook, private from Google) and four appointments of your own');
