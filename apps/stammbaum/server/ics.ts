import type { Family } from '../src/family';
import { between } from './link';

/**
 * The calendar feed, `ics/<token>.ics`: the birthdays of the living and the anniversaries of
 * lasting partnerships, as all-day events, from the start of last year to the end of next —
 * each with the age they turn or the years together, which a yearly repeat could not say.
 * Calendar apps fetch it again on their own, so it stays current. With `alarm`, each comes
 * with a reminder at 9 o'clock the day before (calendar apps that honour reminders in a
 * subscribed feed — Apple's do — ring then; that is all the push reminder Stammbaum has).
 */
export interface CalendarOptions {
  lang: 'de' | 'en';
  alarm: boolean;
  now: Date;
}

const WORDS = {
  de: {
    name: 'Stammbaum — Geburtstage',
    birthday: (name: string, age: number) => `${name} wird ${age}`,
    married: (names: string, years: number) => `${names}: ${years}. Hochzeitstag`,
    together: (names: string, years: number) => `${names}: ${years} Jahre zusammen`,
  },
  en: {
    name: 'Family tree — birthdays',
    birthday: (name: string, age: number) => `${name} turns ${age}`,
    married: (names: string, years: number) => `${names}: ${years} years married`,
    together: (names: string, years: number) => `${names}: ${years} years together`,
  },
};

export function buildCalendar(family: Family, { lang, alarm, now }: CalendarOptions): string {
  const words = WORDS[lang];
  const year = now.getFullYear();
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//homestack//Stammbaum//DE',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escape(words.name)}`,
    'REFRESH-INTERVAL;VALUE=DURATION:PT12H',
    'X-PUBLISHED-TTL:PT12H',
  ];
  for (const event of between(family, `${year - 1}-01-01`, `${year + 1}-12-31`)) {
    const day = event.date.replace(/-/g, '');
    const summary =
      event.kind === 'birthday' ? words.birthday(event.title, event.age ?? 0) : words[event.partnership ?? 'married'](event.title, event.years ?? 0);
    lines.push(
      'BEGIN:VEVENT',
      `UID:${event.id}@stammbaum`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${day}`,
      `DTEND;VALUE=DATE:${nextDay(event.date)}`,
      `SUMMARY:${escape(summary)}`,
      'TRANSP:TRANSPARENT',
    );
    // 9 o'clock the day before: 15 hours before the day starts.
    if (alarm) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escape(summary)}`, 'TRIGGER:-PT15H', 'END:VALARM');
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}

/** Commas, semicolons, backslashes and line breaks as the format wants them. */
function escape(text: string): string {
  return text.replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');
}

/** Lines longer than 75 bytes go on in the next one, after a space — without splitting a letter. */
function fold(line: string): string {
  const out: string[] = [];
  let current = '';
  let bytes = 0;
  for (const char of line) {
    const size = Buffer.byteLength(char);
    if (bytes + size > (out.length ? 74 : 75)) {
      out.push(current);
      current = '';
      bytes = 0;
    }
    current += char;
    bytes += size;
  }
  out.push(current);
  return out.join('\r\n ');
}

function nextDay(date: string): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10).replace(/-/g, '');
}
