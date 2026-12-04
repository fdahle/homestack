import { ref } from 'vue'
import { apiFetch } from '../api.js'
import { parseTrack, readKmz, simplifyTrack } from '../utils/geoImport.js'
import { useCollectionsStore } from '../stores/collections.js'
import { useMarkersStore } from '../stores/markers.js'
import { t } from '../i18n.js'

// A track from a GPX or KML file (a hike recorded on a watch, a route planned in another app)
// becomes a new trip: its start and its end are the two stops, and the line between them is
// kept as the leg's waypoints (at most 48, so OpenRouteService can route it too), drawn as the
// exact route. The trip starts on the day the track was recorded, when the file says.
export const MAX_TRACK_POINTS = 50

export function trackTrip({ name, points, date }) {
  const line = simplifyTrack(points, MAX_TRACK_POINTS)
  const first = line[0]
  const last = line.at(-1)
  return {
    collection: { name: name || t('track.untitled'), is_trip: true, show_route_line: false, show_exact_route: true, start_date: date, end_date: null },
    start: { lat: first.lat, lng: first.lng, label: t('track.start', { name: name || t('track.untitled') }) },
    end: { lat: last.lat, lng: last.lng, label: t('track.end', { name: name || t('track.untitled') }) },
    via: line.slice(1, -1).map((p) => ({ lat: +p.lat.toFixed(6), lng: +p.lng.toFixed(6) })),
  }
}

export function useTrackImport() {
  const collections = useCollectionsStore()
  const markers = useMarkersStore()
  const importing = ref(false)
  const error = ref(null)

  // → the new trip's collection id
  async function importTrack(file) {
    importing.value = true
    error.value = null
    try {
      const text = /\.kmz$/i.test(file.name) ? await readKmz(await file.arrayBuffer()) : await file.text()
      const plan = trackTrip(parseTrack(text, file.name))
      const trip = await collections.create(plan.collection)
      const stop = (fields, position) => markers.create({ ...fields, collection_ids: [trip.id], collection_positions: { [trip.id]: position } })
      const start = await stop(plan.start, 1)
      const end = await stop(plan.end, 2)
      await apiFetch(`/api/collections/${trip.id}/route`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ segments: [{ from_marker_id: start.id, to_marker_id: end.id, mode: 'walk', via_points: plan.via }] }),
      })
      markers.bumpRouteRevision()
      return trip.id
    } catch (err) {
      error.value = err.message
      return null
    } finally {
      importing.value = false
    }
  }

  return { importing, error, importTrack }
}
