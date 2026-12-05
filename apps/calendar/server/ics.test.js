import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractOwnEvents, IcsError, meetingLink, readCalendar } from './ics.js';

process.env.TZ = 'Europe/Berlin';

// Like Outlook publishes it: Windows zone names, a daily stand-up on weekdays with a day left out
// and one moved, a cancelled meeting, an all-day event over three days
const OUTLOOK = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:Microsoft Exchange Server 2010
X-WR-CALNAME:Kalender
BEGIN:VTIMEZONE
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
END:VTIMEZONE
BEGIN:VEVENT
UID:standup
SUMMARY:Daily Stand-up
DTSTART;TZID=W. Europe Standard Time:20261102T093000
DTEND;TZID=W. Europe Standard Time:20261102T094500
RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR
EXDATE;TZID=W. Europe Standard Time:20261204T093000
LOCATION:Microsoft Teams-Besprechung
DESCRIPTION:Teilnehmen: https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc/0?context=x
END:VEVENT
BEGIN:VEVENT
UID:standup
RECURRENCE-ID;TZID=W. Europe Standard Time:20261203T093000
SUMMARY:Daily Stand-up (später)
DTSTART;TZID=W. Europe Standard Time:20261203T110000
DTEND;TZID=W. Europe Standard Time:20261203T111500
END:VEVENT
BEGIN:VEVENT
UID:cancelled
SUMMARY:Abgesagt
STATUS:CANCELLED
DTSTART;TZID=W. Europe Standard Time:20261203T140000
DTEND;TZID=W. Europe Standard Time:20261203T150000
END:VEVENT
BEGIN:VEVENT
UID:conf
SUMMARY:Konferenz
DTSTART;VALUE=DATE:20261208
DTEND;VALUE=DATE:20261211
END:VEVENT
END:VCALENDAR`;

// Like Google: UTC times, a yearly birthday all day
const GOOGLE = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Google Inc//Google Calendar 70.9054//EN
X-WR-CALNAME:Privat
BEGIN:VEVENT
UID:dentist@google.com
SUMMARY:Zahnarzt
DTSTART:20261203T150000Z
DTEND:20261203T160000Z
LOCATION:Praxis Dr. Weiß\\, Hauptstr. 3
END:VEVENT
BEGIN:VEVENT
UID:oma@google.com
SUMMARY:Geburtstag Oma
DTSTART;VALUE=DATE:19500105
RRULE:FREQ=YEARLY
END:VEVENT
END:VCALENDAR`;

const day = (iso) => new Date(`${iso}T00:00:00+01:00`);

test('Outlook: the stand-up on weekdays, the day left out, the moved one, no cancelled meeting', () => {
  const cal = readCalendar(OUTLOOK);
  assert.equal(cal.name, 'Kalender');
  const week = cal.between(day('2026-11-30'), day('2026-12-07'));
  const standups = week.filter((e) => e.title.startsWith('Daily'));
  assert.deepEqual(standups.map((e) => e.start), ['2026-11-30T09:30', '2026-12-01T09:30', '2026-12-02T09:30', '2026-12-03T11:00']);
  assert.equal(standups[3].title, 'Daily Stand-up (später)');
  assert.equal(standups[0].end, '2026-11-30T09:45');
  assert.match(standups[0].meeting, /^https:\/\/teams\.microsoft\.com\/l\/meetup-join\//);
  assert.ok(!week.some((e) => e.title === 'Abgesagt'));
});

test('summer time from the file\'s own zone: 9:30 stays 9:30 in July', () => {
  const july = readCalendar(OUTLOOK).between(day('2027-07-05'), day('2027-07-06'));
  assert.deepEqual(july.map((e) => e.start), ['2027-07-05T09:30']);
});

test('all-day events: the last day, not the day after; one that started earlier still shows', () => {
  const cal = readCalendar(OUTLOOK);
  const [conf] = cal.between(day('2026-12-09'), day('2026-12-10')).filter((e) => e.all_day);
  assert.deepEqual([conf.start, conf.end, conf.all_day], ['2026-12-08', '2026-12-10', true]);
});

test('Google: UTC in local time, a yearly birthday, the location unescaped', () => {
  const cal = readCalendar(GOOGLE);
  const events = cal.between(day('2026-12-01'), day('2027-01-31'));
  const dentist = events.find((e) => e.title === 'Zahnarzt');
  assert.deepEqual([dentist.start, dentist.end, dentist.location], ['2026-12-03T16:00', '2026-12-03T17:00', 'Praxis Dr. Weiß, Hauptstr. 3']);
  const oma = events.find((e) => e.title === 'Geburtstag Oma');
  assert.deepEqual([oma.start, oma.end], ['2027-01-05', '2027-01-05']);
});

test('not a calendar is refused', () => {
  for (const text of ['', '<html>Login</html>', 'BEGIN:VCARD\nEND:VCARD']) assert.throws(() => readCalendar(text), IcsError);
});

test('meeting links: Teams, Zoom, Meet; other links are not', () => {
  assert.equal(meetingLink('Join https://us02web.zoom.us/j/123?pwd=x now'), 'https://us02web.zoom.us/j/123?pwd=x');
  assert.equal(meetingLink(null, 'https://meet.google.com/abc-defg-hij'), 'https://meet.google.com/abc-defg-hij');
  assert.equal(meetingLink('https://example.org/x'), null);
});

test('a one-off .ics file becomes own appointments: times in the server\'s zone, all-day to the last day, weekly repeats; cancelled ones left out', () => {
  const file = [
    'BEGIN:VCALENDAR', 'VERSION:2.0',
    'BEGIN:VEVENT', 'UID:a', 'SUMMARY:Flug nach Lissabon', 'DTSTART:20261210T070000Z', 'DTEND:20261210T100000Z', 'LOCATION:BER', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:b', 'SUMMARY:Urlaub', 'DTSTART;VALUE=DATE:20261210', 'DTEND;VALUE=DATE:20261214', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:c', 'SUMMARY:Kurs', 'DTSTART:20261201T170000Z', 'DTEND:20261201T180000Z', 'RRULE:FREQ=WEEKLY;UNTIL=20270201T000000Z', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:d', 'SUMMARY:Abgesagt', 'STATUS:CANCELLED', 'DTSTART:20261201T170000Z', 'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const got = extractOwnEvents(file, { kind: 'work' });
  assert.deepEqual(got.map((e) => [e.title, e.start, e.end, e.all_day, e.repeat, e.kind]), [
    ['Flug nach Lissabon', '2026-12-10T08:00', '2026-12-10T11:00', false, '', 'work'],
    ['Urlaub', '2026-12-10', '2026-12-13', true, '', 'work'],
    ['Kurs', '2026-12-01T18:00', '2026-12-01T19:00', false, 'weekly', 'work'],
  ]);
  assert.equal(got[2].repeat_until, '2027-02-01');
  assert.throws(() => extractOwnEvents('not a calendar'), IcsError);
});
