// Start's search across the apps (GET /api/link/search?q=, kit/links.js): your appointments
// from 30 days ago to 120 days ahead, by title and place. Each repeating meeting once: the next
// time it's on (or the last, if it's over). path opens that day in the list, and the event on it.
//
//   → { hits: [{ id, title, detail, path }], more }

import { BadRequest } from './kit/errors.js';

const MAX = 6;
export const fold = (s) => String(s || '').normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/ß/g, 'ss').toLowerCase();

export function rank(title, others, q) {
  const t = fold(title);
  if (t.startsWith(q)) return 0;
  if (t.split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(q))) return 1;
  if (t.includes(q)) return 2;
  return others.some((o) => fold(o).includes(q)) ? 3 : -1;
}

const pad = (n) => String(n).padStart(2, '0');
const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// events: [{ uid, title, start, end, all_day, location, description? }] of the range, by start
export function searchEvents(events, rawQuery, now = new Date(), { limit = MAX, details = false } = {}) {
  const raw = typeof rawQuery === 'string' ? rawQuery.trim() : '';
  if (raw.length < 2 || raw.length > 100) throw new BadRequest('bad_query');
  const q = fold(raw);
  const today = isoDay(now);
  const bySeries = new Map();
  for (const e of events) {
    const r = rank(e.title, [e.location, e.description], q);
    if (r < 0) continue;
    const series = e.uid.includes('#') ? e.uid.slice(0, e.uid.lastIndexOf('#')) : e.uid;
    const upcoming = e.end.slice(0, 10) >= today;
    const known = bySeries.get(series);
    // The next one still to come wins; failing that, the latest that was
    if (!known || (upcoming && (!known.upcoming || e.start < known.e.start)) || (!upcoming && !known.upcoming && e.start > known.e.start)) {
      bySeries.set(series, { e, r, upcoming });
    }
  }
  const found = [...bySeries.values()].sort((a, b) => a.r - b.r || Number(b.upcoming) - Number(a.upcoming) || (a.upcoming ? a.e.start.localeCompare(b.e.start) : b.e.start.localeCompare(a.e.start)));
  return {
    hits: found.slice(0, limit).map(({ e }) => ({
      id: e.uid,
      title: e.title,
      detail: [e.all_day ? e.start : `${e.start.slice(0, 10)} ${e.start.slice(11, 16)}`, e.location].filter(Boolean).join(' · '),
      path: `/?day=${e.start.slice(0, 10)}&event=${encodeURIComponent(e.uid)}`,
      ...(details && {
        day: e.start.slice(0, 10),
        start: e.start,
        end: e.end,
        all_day: Boolean(e.all_day),
        location: e.location || '',
        source: e.source || null,
      }),
    })),
    more: Math.max(0, found.length - limit),
  };
}
