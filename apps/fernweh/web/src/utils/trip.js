// Pure helpers for trip summaries and GPX export.
import { lang, t } from '../i18n.js'

export function haversineMeters(a, b) {
  const R = 6371000
  const rad = (d) => d * Math.PI / 180
  const dLat = rad(b.lat - a.lat)
  const dLng = rad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

export function formatDistance(meters) {
  if (meters == null) return ''
  if (meters < 1000) return `${Math.round(meters)} m`
  const km = meters / 1000
  const digits = km < 100 ? 1 : 0
  return `${km.toLocaleString(lang.value, { minimumFractionDigits: digits, maximumFractionDigits: digits })} km`
}

export function formatDuration(seconds) {
  if (seconds == null) return ''
  const minutes = Math.max(1, Math.round(seconds / 60))
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest ? `${hours} h ${rest} min` : `${hours} h`
}

// legs: [{ distance, duration }] — duration is null when a leg was not routed.
export function summarizeLegs(legs) {
  return {
    distance: legs.reduce((sum, leg) => sum + (leg.distance ?? 0), 0),
    duration: legs.length && legs.every((leg) => leg.duration != null) ? legs.reduce((sum, leg) => sum + leg.duration, 0) : null,
  }
}

// Fractional index of the point on `path` ([[lat, lng], ...]) nearest to `point` ({ lat, lng }):
// 2.5 means halfway between path[2] and path[3]. Uses a local flat projection, fine at leg scale.
export function pathPosition(path, point) {
  const k = Math.cos(point.lat * Math.PI / 180)
  let best = 0, bestDist = Infinity
  for (let i = 0; i < path.length - 1; i++) {
    const [ay, ax] = path[i], [by, bx] = path[i + 1]
    const dx = (bx - ax) * k, dy = by - ay
    const px = (point.lng - ax) * k, py = point.lat - ay
    const len = dx * dx + dy * dy
    const t = len ? Math.max(0, Math.min(1, (px * dx + py * dy) / len)) : 0
    const d = (px - t * dx) ** 2 + (py - t * dy) ** 2
    if (d < bestDist) { bestDist = d; best = i + t }
  }
  return best
}

// Where a via-point clicked on a (possibly winding) routed leg belongs among the existing ones:
// order by position along the drawn path, not by distance to straight-line midpoints.
export function viaInsertIndex(path, viaPoints, point) {
  const at = pathPosition(path, point)
  return viaPoints.filter((vp) => pathPosition(path, vp) < at).length
}

const escapeXml =(value) => String(value ?? '').replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]))
const coord = (n) => Number(n).toFixed(6)

// stops: markers in trip order; legs: [{ path: [[lat, lng], ...] }] between consecutive stops.
export function buildGpx(name, stops, legs) {
  const waypoints = stops.map((m, i) => [
    `  <wpt lat="${coord(m.lat)}" lon="${coord(m.lng)}">`,
    `    <name>${escapeXml(`${i + 1}. ${m.label || `${coord(m.lat)}, ${coord(m.lng)}`}`)}</name>`,
    m.description ? `    <desc>${escapeXml(m.description)}</desc>` : null,
    '  </wpt>',
  ].filter(Boolean).join('\n'))
  const segments = legs.map((leg) => [
    '    <trkseg>',
    ...leg.path.map(([lat, lng]) => `      <trkpt lat="${coord(lat)}" lon="${coord(lng)}"/>`),
    '    </trkseg>',
  ].join('\n'))
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="Fernweh" xmlns="http://www.topografix.com/GPX/1/1">',
    `  <metadata><name>${escapeXml(name)}</name></metadata>`,
    ...waypoints,
    '  <trk>',
    `    <name>${escapeXml(name)}</name>`,
    ...segments,
    '  </trk>',
    '</gpx>',
    '',
  ].join('\n')
}

export function gpxFilename(name) {
  const fallback = t('trip.file')
  return `${(name || fallback).replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase() || fallback}.gpx`
}

// The shortest order of stops as the crow flies, starting at the first one (a route, not a round
// trip): nearest neighbour first, then 2-opt swaps while they shorten it. Fine for the few dozen
// stops a trip has. points: [{ lat, lng }] → their indexes in the new order.
export function optimizeOrder(points) {
  const n = points.length
  if (n < 3) return points.map((_, i) => i)
  const d = points.map((a) => points.map((b) => haversineMeters(a, b)))
  const order = [0]
  const left = new Set(points.keys())
  left.delete(0)
  while (left.size) {
    const last = order.at(-1)
    let best = null
    for (const i of left) if (best === null || d[last][i] < d[last][best]) best = i
    order.push(best)
    left.delete(best)
  }
  // Reversing order[i..j] swaps the legs (i-1 → i) and (j → j+1); at the end there is no j+1
  const gain = (i, j) => {
    const before = d[order[i - 1]][order[i]] + (j + 1 < n ? d[order[j]][order[j + 1]] : 0)
    const after = d[order[i - 1]][order[j]] + (j + 1 < n ? d[order[i]][order[j + 1]] : 0)
    return before - after
  }
  for (let improved = true, rounds = 0; improved && rounds < 50; rounds++) {
    improved = false
    for (let i = 1; i < n - 1; i++) {
      for (let j = i + 1; j < n; j++) {
        if (gain(i, j) > 0.01) {
          order.splice(i, j - i + 1, ...order.slice(i, j + 1).reverse())
          improved = true
        }
      }
    }
  }
  return order
}

// The day of a stop, for grouping a trip's stops by day: the day it is planned for, or the day it
// was visited (only full dates; 'YYYY-MM-DD' or null)
export const stopDay = (marker) => [marker?.planned_at, marker?.visited_at].find((d) => /^\d{4}-\d{2}-\d{2}$/.test(d ?? '')) ?? null
