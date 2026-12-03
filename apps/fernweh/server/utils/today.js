// What Start shows from Fernweh under "Heute" (GET /api/link/today, server to server with the
// token from LINK_TOKEN or HOMESTACK_LINK_SECRET, kit/links.js):
//
//   → { trips: [{ id, name, start_date, end_date, places, color, path }],
//       planned: [{ id, label, planned_at, address, path }] }
//
//   trips: collections with dates that are on now or start within the next 60 days, the
//   soonest first (at most 4). planned: places with a planned date from a week ago to 30 days
//   ahead, not visited yet (at most 6). path opens it on the map (?collection=<id>, ?marker=<id>).
//   Only the few fields Start shows: no notes, photos or coordinates.
//
//   GET /api/link/search?q=<text>   (Start, its search across the apps; 2 to 100 characters)
//   → { hits: [{ id, title, detail, path, kind: 'trip' | 'collection' | 'place' }], more }
//   Collections by name (a trip when it has dates; detail: the dates) and places by name or
//   address (detail: the address, or the country), no case, accents or umlauts (utils/search.js),
//   at most 6; more counts the rest. Deleted places are in deleted_markers, so never found.

import { search } from './search.js'

const DAY = 86_400_000
const shift = (iso, days) => new Date(Date.parse(`${iso}T12:00:00Z`) + days * DAY).toISOString().slice(0, 10)

export function startToday(db, today) {
  const trips = db.prepare(`
    SELECT c.id, c.name, c.start_date, COALESCE(c.end_date, c.start_date) AS end_date, c.color,
      (SELECT COUNT(*) FROM marker_collections mc WHERE mc.collection_id = c.id) AS places
    FROM collections c
    WHERE c.start_date IS NOT NULL AND c.start_date <= ? AND COALESCE(c.end_date, c.start_date) >= ?
    ORDER BY c.start_date, c.name LIMIT 4`).all(shift(today, 60), today)
  const planned = db.prepare(`
    SELECT id, label, planned_at, address FROM markers
    WHERE planned_at IS NOT NULL AND planned_at >= ? AND planned_at <= ? AND (visited_at IS NULL OR visited_at = '')
    ORDER BY planned_at, label LIMIT 6`).all(shift(today, -7), shift(today, 30))
  return {
    trips: trips.map((c) => ({ ...c, path: `/?collection=${c.id}` })),
    planned: planned.map((m) => ({ ...m, label: m.label || '', address: m.address || '', path: `/?marker=${m.id}` })),
  }
}

// For Termine (GET /api/link/calendar?from=…&to=…): trips that overlap the range (date: the first
// day, end_date: the last) and places planned in it, the same few fields as above
export function calendarBetween(db, from, to) {
  const trips = db.prepare(`
    SELECT id, name, start_date, COALESCE(end_date, start_date) AS end_date,
      (SELECT COUNT(*) FROM marker_collections mc WHERE mc.collection_id = collections.id) AS places
    FROM collections WHERE start_date IS NOT NULL AND start_date <= ? AND COALESCE(end_date, start_date) >= ?
    ORDER BY start_date LIMIT 100`).all(to, from)
  const planned = db.prepare(`
    SELECT id, label, planned_at, address FROM markers
    WHERE planned_at >= ? AND planned_at <= ? AND (visited_at IS NULL OR visited_at = '')
    ORDER BY planned_at LIMIT 300`).all(from, to)
  return {
    events: [
      ...trips.map((c) => ({ id: `c${c.id}`, title: c.name, date: c.start_date, end_date: c.end_date, time: null, detail: '', places: c.places, kind: 'trip', path: `/?collection=${c.id}` })),
      ...planned.map((m) => ({ id: `m${m.id}`, title: m.label || m.address || '', date: m.planned_at, time: null, detail: m.label ? m.address || '' : '', kind: 'place', path: `/?marker=${m.id}` })),
    ],
  }
}

export function startSearch(db, q) {
  const collections = db.prepare(`SELECT id, name, start_date, end_date FROM collections
    ORDER BY start_date IS NULL, start_date DESC, name COLLATE NOCASE, id`).all()
    .map((c) => ({ ...c, kind: c.start_date ? 'trip' : 'collection' }))
  const places = db.prepare('SELECT id, label, address, country FROM markers ORDER BY label COLLATE NOCASE, id').all()
    .map((m) => ({ ...m, kind: 'place' }))
  // A place without a name goes by its address, and its country is the line under it
  const title = (x) => (x.kind === 'place' ? x.label || x.address || x.country || '' : x.name)
  const dates = (c) => (!c.start_date ? '' : c.end_date && c.end_date !== c.start_date ? `${c.start_date} – ${c.end_date}` : c.start_date)
  return search(q, [...collections, ...places], {
    titles: title,
    other: (x) => (x.kind === 'place' ? [x.address || ''] : []),
    hit: (x) => (x.kind === 'place'
      ? { id: `m${x.id}`, title: title(x), detail: (x.label ? x.address || x.country : x.address && x.country) || '', path: `/?marker=${x.id}`, kind: 'place' }
      : { id: `c${x.id}`, title: x.name, detail: dates(x), path: `/?collection=${x.id}`, kind: x.kind }),
  })
}

// ?from=…&to=…: real days, `to` not before `from`, at most 120 days apart; null if not
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
export function calendarRange({ from, to } = {}) {
  const ok = (d) => typeof d === 'string' && DAY_RE.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`))
  if (!ok(from) || !ok(to) || to < from || Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`) > 120 * DAY) return null
  return { from, to }
}
