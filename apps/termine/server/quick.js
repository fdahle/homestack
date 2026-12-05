// One line becomes an appointment of your own (Start's quick capture: "Zahnarzt Fr 14:30",
// "Team-Essen morgen 12-13 Uhr", "Urlaub 24.12."). The day: heute, morgen, übermorgen, a weekday
// (the next one, today included), 24.12. or 24.12.2026 or 2026-12-24 (a day already past this
// year is next year's); none: today. The time: 14:30, 14 Uhr, 9h, 2pm, a range 14-15 Uhr or
// 14:00–15:30; none: all day. The rest is the title. Times without a range last an hour (to 23:59
// at most). English words work too (today, tomorrow, mon, friday, at).
//
//   parseLine(text, { today: 'YYYY-MM-DD' }) → { title, all_day, start, end } (ownFields' shape)

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const addDays = (day, n) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
};
const weekday = (day) => new Date(`${day}T12:00:00Z`).getUTCDay(); // 0 Sunday
const real = (y, m, d) => {
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? iso(date) : null;
};

const RELATIVE = { heute: 0, today: 0, morgen: 1, tomorrow: 1, übermorgen: 2, uebermorgen: 2 };
// Weekday words → 0 (Sunday) … 6
const WEEKDAYS = {
  so: 0, sonntag: 0, sun: 0, sunday: 0,
  mo: 1, montag: 1, mon: 1, monday: 1,
  di: 2, dienstag: 2, tue: 2, tues: 2, tuesday: 2,
  mi: 3, mittwoch: 3, wed: 3, wednesday: 3,
  do: 4, donnerstag: 4, thu: 4, thurs: 4, thursday: 4,
  fr: 5, freitag: 5, fri: 5, friday: 5,
  sa: 6, samstag: 6, sat: 6, saturday: 6,
};

const WORD = '(?<![\\p{L}\\p{N}])';
const END = '(?![\\p{L}\\p{N}])';
const DATE_RULES = [
  { re: new RegExp(`${WORD}(?:am\\s+|on\\s+)?(\\d{4})-(\\d{2})-(\\d{2})${END}`, 'iu'), day: (m) => real(Number(m[1]), Number(m[2]), Number(m[3])) },
  {
    re: new RegExp(`${WORD}(?:am\\s+|on\\s+)?(\\d{1,2})\\.(\\d{1,2})\\.(\\d{4}|\\d{2})?${END}`, 'iu'),
    day: (m, today) => {
      const year = m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : Number(today.slice(0, 4));
      const found = real(year, Number(m[2]), Number(m[1]));
      if (!found || m[3] || found >= today) return found;
      return real(year + 1, Number(m[2]), Number(m[1]));
    },
  },
  { re: new RegExp(`${WORD}(heute|today|übermorgen|uebermorgen|morgen|tomorrow)${END}`, 'iu'), day: (m, today) => addDays(today, RELATIVE[m[1].toLowerCase()]) },
  {
    re: new RegExp(`${WORD}(am\\s+|on\\s+|next\\s+|nächsten\\s+|naechsten\\s+)?(${Object.keys(WEEKDAYS).sort((a, b) => b.length - a.length).join('|')})(\\.)?${END}`, 'iu'),
    day: (m, today) => {
      const word = m[2].toLowerCase();
      // "so" and "do" are words too: Sonntag and Donnerstag only as "am So" or "So."
      if ((word === 'so' || word === 'do') && !m[1] && !m[3]) return null;
      return addDays(today, (WEEKDAYS[word] - weekday(today) + 7) % 7);
    },
  },
];

const H = '([01]?\\d|2[0-3])';
const MIN = '(?:[:.]([0-5]\\d))';
const TIME_RULES = [
  // 14-15 Uhr, 14:00–15:30, 9:30 - 10 Uhr
  { re: new RegExp(`${WORD}(?:um\\s+|at\\s+|von\\s+|from\\s+)?${H}${MIN}?\\s*(?:-|–|bis|to)\\s*${H}${MIN}?\\s*(?:uhr|h)?${END}`, 'iu'), range: true },
  // 14:30 (Uhr), um 14 Uhr, 9h
  { re: new RegExp(`${WORD}(?:um\\s+|at\\s+)?${H}${MIN}\\s*(?:uhr|h)?${END}`, 'iu') },
  { re: new RegExp(`${WORD}(?:um\\s+|at\\s+)?${H}\\s*(?:uhr|h)${END}`, 'iu') },
  // 2pm, 9:30 am
  { re: new RegExp(`${WORD}(?:at\\s+)?(1[0-2]|0?[1-9])${MIN}?\\s*(am|pm)${END}`, 'iu'), ampm: true },
];

const hhmm = (h, m) => `${pad(Number(h))}:${pad(Number(m || 0))}`;
const toMinutes = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const fromMinutes = (n) => hhmm(Math.floor(n / 60), n % 60);

export function parseLine(text, { today }) {
  let rest = ` ${String(text || '').replace(/\s+/g, ' ').trim()} `;
  const cut = (m) => {
    rest = `${rest.slice(0, m.index)} ${rest.slice(m.index + m[0].length)}`;
  };

  let day = null;
  for (const rule of DATE_RULES) {
    const m = rule.re.exec(rest);
    const found = m && rule.day(m, today);
    if (found) {
      day = found;
      cut(m);
      break;
    }
  }

  let from = null;
  let to = null;
  for (const rule of TIME_RULES) {
    const m = rule.re.exec(rest);
    if (!m) continue;
    if (rule.ampm) {
      const h = (Number(m[1]) % 12) + (m[3].toLowerCase() === 'pm' ? 12 : 0);
      from = hhmm(h, m[2]);
    } else {
      from = hhmm(m[1], m[2]);
      if (rule.range) to = hhmm(m[3], m[4]);
    }
    cut(m);
    break;
  }

  const title = rest.replace(/\s+/g, ' ').replace(/\s+([,.;:!?])/g, '$1').replace(/^[\s,;:-]+|[\s,;:-]+$/g, '').trim();
  const on = day || today;
  if (!from) return { title, all_day: true, start: on, end: on };
  const end = to && toMinutes(to) > toMinutes(from) ? to : fromMinutes(Math.min(23 * 60 + 59, toMinutes(from) + 60));
  return { title, all_day: false, start: `${on}T${from}`, end: `${on}T${end}` };
}
