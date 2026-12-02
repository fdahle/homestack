import { loadSettings } from '../utils/settings.js'
import { apiFetch } from '../api.js'
import { fetchJson } from '../utils/fetchJson.js'
import { t } from '../i18n.js'

export function getOrsApiKey() { return loadSettings().orsApiKey?.trim() || '' }

export async function loadSegments(collectionId, signal) {
  const res = await apiFetch(`/api/collections/${collectionId}/segments`, { signal })
  if (!res.ok) throw new Error(t('route.loadFailed'))
  const rows = await res.json()
  return Object.fromEntries(rows.map(r => [`${r.from_marker_id}-${r.to_marker_id}`, r]))
}

export async function saveSegment(collectionId, fromId, toId, mode, viaPoints) {
  const res = await apiFetch(`/api/collections/${collectionId}/segments/${fromId}/${toId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode, via_points: viaPoints }),
  })
  if (!res.ok) throw new Error((await res.json()).error || t('route.saveFailed'))
}

// Routed paths are cached so re-rendering a trip does not query the routing service again.
const ROUTE_CACHE_SIZE = 200
const ROUTE_TIMEOUT_MS = 15000
const routeCache = new Map()

function cacheRoute(key, route) {
  routeCache.set(key, route)
  if (routeCache.size > ROUTE_CACHE_SIZE) routeCache.delete(routeCache.keys().next().value)
}

const routeKey = (service, mode, points) => JSON.stringify([service, mode, points.map(p => [+p.lat.toFixed(6), +p.lng.toFixed(6)])])

// Resolves to { path, distance, duration, warning? }. A rejected ORS key falls back to OSRM
// (with a warning) so a typo in Settings does not take every route down.
export async function fetchSegmentRoute(from, to, viaPoints, mode, signal) {
  const orsKey = getOrsApiKey()
  const all = [{ lat: from.lat, lng: from.lng }, ...(viaPoints || []), { lat: to.lat, lng: to.lng }]
  const osrmKey = routeKey('osrm', mode, all)
  if (orsKey) {
    const key = routeKey('ors', mode, all)
    if (routeCache.has(key)) return routeCache.get(key)
    try {
      const route = await fetchOrsRoute(all, mode, orsKey, signal)
      cacheRoute(key, route)
      return route
    } catch (err) {
      if (err.status !== 401 && err.status !== 403) throw err
    }
    // Cached under the OSRM key only, so ORS is asked again once the key is fixed.
    const route = routeCache.get(osrmKey) ?? await fetchOsrmRoute(all, mode, signal)
    cacheRoute(osrmKey, route)
    return { ...route, warning: t('route.orsFallback') }
  }
  if (routeCache.has(osrmKey)) return routeCache.get(osrmKey)
  const route = await fetchOsrmRoute(all, mode, signal)
  cacheRoute(osrmKey, route)
  return route
}

// Turns transport failures into messages a user can act on; keeps .status for callers.
function routingError(err, service, messages) {
  if (err.name === 'AbortError') return err
  const message = err.name === 'TimeoutError' ? t('route.timeout', { service, s: ROUTE_TIMEOUT_MS / 1000 })
    : err.status ? messages[err.status] ?? t('route.failed', { service, status: err.status })
    : t('route.unreachable', { service })
  return Object.assign(new Error(message), { status: err.status })
}

// Routes resolve to { path: [[lat, lng], ...], distance (m), duration (s) }.
// The OSRM demo server only has a car profile, so walking and cycling routes (and their
// durations) were really driving routes. The FOSSGIS servers run one OSRM per profile.
const OSRM_PROFILES = { walk: ['routed-foot', 'foot'], hike: ['routed-foot', 'foot'], bike: ['routed-bike', 'bike'], drive: ['routed-car', 'driving'] }
async function fetchOsrmRoute(points, mode, signal) {
  const [server, profile] = OSRM_PROFILES[mode] || OSRM_PROFILES.walk
  const coords = points.map(p => `${+p.lng.toFixed(6)},${+p.lat.toFixed(6)}`).join(';')
  let data
  try {
    data = await fetchJson(`https://routing.openstreetmap.de/${server}/route/v1/${profile}/${coords}?overview=full&geometries=geojson`, { signal, timeoutMs: ROUTE_TIMEOUT_MS, label: 'OSRM' })
  } catch (err) {
    // OSRM answers 400 when a point cannot be snapped to a road or path.
    throw routingError(err, t('route.osrm'), {
      400: t('route.noRoute'),
      404: t('route.noRoute'),
      429: t('route.osrmBusy'),
    })
  }
  const route = data?.routes?.[0]
  if (!route) throw new Error(t('route.noRoute'))
  return { path: route.geometry.coordinates.map(([lng, lat]) => [lat, lng]), distance: route.distance, duration: route.duration }
}

async function fetchOrsRoute(points, mode, apiKey, signal) {
  const profile = { walk: 'foot-walking', hike: 'foot-hiking', bike: 'cycling-regular', drive: 'driving-car' }[mode] || 'foot-walking'
  const coordinates = points.map(p => [+p.lng.toFixed(6), +p.lat.toFixed(6)])
  let data
  try {
    data = await fetchJson(`https://api.openrouteservice.org/v2/directions/${profile}/geojson`, {
      signal,
      timeoutMs: ROUTE_TIMEOUT_MS,
      label: 'OpenRouteService',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': apiKey },
      body: JSON.stringify({ coordinates }),
    })
  } catch (err) {
    throw routingError(err, 'OpenRouteService', {
      400: t('route.orsCantRoute'),
      401: t('route.orsRejected'),
      403: t('route.orsRejected'),
      404: t('route.noRouteFar'),
      429: t('route.orsQuota'),
    })
  }
  const feature = data?.features?.[0]
  if (!feature) throw new Error(t('route.noRoute'))
  const summary = feature.properties?.summary ?? {}
  return { path: feature.geometry.coordinates.map(([lng, lat]) => [lat, lng]), distance: summary.distance ?? null, duration: summary.duration ?? null }
}
