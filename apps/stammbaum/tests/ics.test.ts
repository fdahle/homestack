import { describe, expect, it } from 'vitest';
import { buildCalendar } from '../server/ics';
import { Family } from '../src/family';
import { parseFamily } from '../src/parser/parse';

const family = new Family(
  parseFamily(
    [
      '```family',
      'person anna "Anna Berg"  born=1990-12-10',
      'person ben  "Ben Berg"   born=1988-03-01',
      'person carl "Carl, der Alte" born=1920-05-05 died=2000',
      'anna + ben married=2015-06-12',
      '```',
    ].join('\n'),
  ),
);

describe('the calendar feed', () => {
  const now = new Date(2026, 11, 4, 12);
  const text = buildCalendar(family, { lang: 'de', alarm: false, now });

  it('has the birthdays of the living and the anniversaries, last year to next, with the age they turn', () => {
    expect(text.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(text.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(text).toContain('DTSTART;VALUE=DATE:20261210\r\nDTEND;VALUE=DATE:20261211\r\nSUMMARY:Anna Berg wird 36');
    expect(text).toContain('SUMMARY:Anna Berg wird 35');
    expect(text).toContain('SUMMARY:Anna Berg wird 37');
    expect(text).toContain('SUMMARY:Anna Berg & Ben Berg: 11. Hochzeitstag');
    expect(text).not.toContain('Carl');
    expect(text.match(/BEGIN:VEVENT/g)).toHaveLength(9);
    expect(text).not.toContain('VALARM');
  });

  it('in English, and with a reminder the day before when asked', () => {
    const english = buildCalendar(family, { lang: 'en', alarm: true, now });
    expect(english).toContain('SUMMARY:Ben Berg turns 38');
    expect(english).toContain('BEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:Ben Berg turns 38\r\nTRIGGER:-PT15H\r\nEND:VALARM');
  });
});
