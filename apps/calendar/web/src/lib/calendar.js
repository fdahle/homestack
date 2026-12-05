// The calendar's date math, without Vue, so it can be tested on its own. Days are 'YYYY-MM-DD',
// times 'YYYY-MM-DDTHH:MM' (local wall clock, as the server sends them); weeks start on Monday.

const pad = (n) => String(n).padStart(2, '0');
export const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const toDate = (day) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
};
export const addDays = (day, n) => {
  const d = toDate(day);
  d.setDate(d.getDate() + n);
  return iso(d);
};
export const weekday = (day) => ((toDate(day).getDay() + 6) % 7) + 1; // Monday 1 … Sunday 7
export const weekStart = (day) => addDays(day, 1 - weekday(day));
export const monthStart = (day) => `${day.slice(0, 7)}-01`;
export const addMonths = (day, n) => {
  const d = toDate(monthStart(day));
  d.setMonth(d.getMonth() + n);
  return iso(d);
};
export const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / 86_400_000);
export const days = (from, count) => Array.from({ length: count }, (_, i) => addDays(from, i));

export const AGENDA_DAYS = 30;
export const MAX_AGENDA_DAYS = 366;

// One hour after 'HH:MM', capped at '23:59' on the same day
export function plusHour(time) {
  const end = Math.min(23 * 60 + 59, Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5)) + 60);
  return `${pad(Math.floor(end / 60))}:${pad(end % 60)}`;
}

// The days a view shows around `anchor`: { from, to, days }
export function viewRange(view, anchor) {
  if (view === 'week') {
    const from = weekStart(anchor);
    return { from, to: addDays(from, 6), days: days(from, 7) };
  }
  if (view === 'month') {
    // Six weeks from the Monday on or before the 1st: every month fits, the grid never jumps
    const from = weekStart(monthStart(anchor));
    return { from, to: addDays(from, 41), days: days(from, 42) };
  }
  return { from: anchor, to: addDays(anchor, AGENDA_DAYS - 1), days: days(anchor, AGENDA_DAYS) };
}

// The anchor a step back or forward: a week, a month, or the agenda's length
export function step(view, anchor, by) {
  if (view === 'week') return addDays(anchor, 7 * by);
  if (view === 'month') return addMonths(anchor, by);
  return addDays(anchor, AGENDA_DAYS * by);
}

const dayOf = (stamp) => stamp.slice(0, 10);
const minutesOf = (stamp) => (stamp.length > 10 ? Number(stamp.slice(11, 13)) * 60 + Number(stamp.slice(14, 16)) : 0);

// Is the event on this day? All-day events by their days, the rest when they touch it (an
// event ending at midnight isn't on the next day)
export function onDay(e, day) {
  if (e.all_day) return dayOf(e.start) <= day && dayOf(e.end) >= day;
  const startDay = dayOf(e.start);
  const endDay = dayOf(e.end);
  if (day < startDay || day > endDay) return false;
  return !(day === endDay && day !== startDay && minutesOf(e.end) === 0);
}

// The events of each day: Map day → [event], all-day ones first, then by time
export function byDay(events, dayList) {
  const out = new Map(dayList.map((d) => [d, []]));
  for (const e of events) for (const d of dayList) if (onDay(e, d)) out.get(d).push(e);
  for (const list of out.values()) list.sort((a, b) => Number(b.all_day) - Number(a.all_day) || a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
  return out;
}

// For the week view: the timed events of a day as boxes, side by side where they overlap.
// → [{ event, top, height, left, width }] in minutes (top, height: of the day's 1440) and
// fractions (left, width: of the column). Parts before or after the day are cut off.
export function layoutDay(events, day, { minHeight = 20 } = {}) {
  const items = events
    .filter((e) => !e.all_day && onDay(e, day))
    .map((e) => {
      const start = dayOf(e.start) < day ? 0 : minutesOf(e.start);
      const end = dayOf(e.end) > day ? 1440 : Math.max(minutesOf(e.end), start);
      return { event: e, start, end: Math.max(end, start + minHeight) };
    })
    .sort((a, b) => a.start - b.start || b.end - a.end);
  const placed = [];
  let cluster = [];
  let clusterEnd = -1;
  const flush = () => {
    const cols = Math.max(1, ...cluster.map((c) => c.col + 1));
    for (const c of cluster) placed.push({ event: c.event, top: c.start, height: c.end - c.start, left: c.col / cols, width: 1 / cols });
    cluster = [];
  };
  for (const item of items) {
    if (item.start >= clusterEnd) {
      flush();
      clusterEnd = -1;
    }
    // The first column whose last box has ended
    const used = new Set(cluster.filter((c) => c.end > item.start).map((c) => c.col));
    let col = 0;
    while (used.has(col)) col++;
    cluster.push({ ...item, col });
    clusterEnd = Math.max(clusterEnd, item.end);
  }
  flush();
  return placed;
}

// "09:30" of a time, '' of a day
export const timeOf = (stamp) => (stamp.length > 10 ? stamp.slice(11, 16) : '');
