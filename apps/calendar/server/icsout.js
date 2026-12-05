// Writing iCalendar: the pieces Calendar needs for its own appointments (own.js, read back with
// ics.js like any calendar) and for the combined feed it gives out (subscribe.js).

// Every kind of line break becomes \n (a bare one would end the line early), other control
// characters go: they have no place in a calendar entry and some calendar apps choke on them
export const escapeText = (s) =>
  String(s ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');

// Lines may be at most 75 bytes; longer ones continue on the next line after a space
export function foldLine(line) {
  const bytes = Buffer.from(line);
  if (bytes.length <= 75) return line;
  const parts = [];
  let start = 0;
  while (start < bytes.length) {
    let end = Math.min(start + (start ? 74 : 75), bytes.length);
    while (end < bytes.length && (bytes[end] & 0xc0) === 0x80) end--; // don't split a UTF-8 character
    parts.push(bytes.subarray(start, end).toString());
    start = end;
  }
  return parts.join('\r\n ');
}

export const joinLines = (lines) => `${lines.map(foldLine).join('\r\n')}\r\n`;

// 'YYYY-MM-DD' → '20261203'; 'YYYY-MM-DDTHH:MM' → '20261203T093000' (no zone: floating)
export const icsDate = (day) => day.slice(0, 10).replaceAll('-', '');
export const icsLocal = (stamp) => `${icsDate(stamp)}T${stamp.slice(11, 13)}${stamp.slice(14, 16)}00`;
// A wall-clock time in the server's zone (TZ) as UTC: '20261203T083000Z'
export const icsUtc = (stamp) => new Date(stamp).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
export const icsNow = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');

export function dayAfter(day) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}
