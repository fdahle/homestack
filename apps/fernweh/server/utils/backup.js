import { MARKER_BACKUP_FIELDS } from '../../shared/markers.js'
import { invalid, normalizeLegacyMarker, sqliteTimestamp, validId, validateCollection, validateColor, validateMarker, validatePosition, validateSegment } from './validation.js'

export { MARKER_BACKUP_FIELDS }
// The link of a person to the Stammtisch friend it comes from (backups since version 2 may carry it).
function validateStammtischLink(person) {
  if (person.stammtisch_friend_id != null && !Number.isSafeInteger(person.stammtisch_friend_id)) throw invalid('stammtisch_friend_id must be an integer')
  if (person.stammtisch_address != null && typeof person.stammtisch_address !== 'string') throw invalid('stammtisch_address must be text')
  for (const field of ['stammtisch_address_found', 'stammtisch_gone']) {
    if (person[field] != null && ![true, false, 0, 1].includes(person[field])) throw invalid(`${field} must be a boolean`)
  }
}

// Validates a backup before restore. Repairs legacy values (marker fields, timestamps, duplicate
// stop numbers) and drops stale trip segments in place.
export function validateBackup(data) {
  if (data?.type !== 'backup' || !Array.isArray(data.markers) || (data.version != null && ![1, 2].includes(data.version))) throw invalid('Unsupported backup file')
  const groups = {}
  for (const key of ['markers', 'categories', 'collections', 'persons']) {
    const rows = data[key] ?? []
    if (!Array.isArray(rows)) throw invalid(`${key} must be an array`)
    groups[key] = new Map()
    rows.forEach((row, index) => {
      const where = `${key} #${index + 1}`
      if (!row || typeof row !== 'object' || !validId(row.id) || groups[key].has(row.id)) throw invalid(`Invalid or duplicate ID in ${where}`)
      groups[key].set(row.id, row)
      try {
        if (key === 'markers') validateMarker(normalizeLegacyMarker(row))
        else if (key === 'collections') validateCollection(row)
        else {
          if (typeof row.name !== 'string' || !row.name.trim()) throw invalid('Name required')
          validateColor(row.color)
          for (const field of ['first_name', 'last_name']) if (key === 'persons' && row[field] != null && typeof row[field] !== 'string') throw invalid(`${field} must be text`)
          if (key === 'persons') validateStammtischLink(row)
        }
        for (const field of ['created_at', 'updated_at']) row[field] = sqliteTimestamp(row[field])
      } catch (err) { throw invalid(`${where}${key === 'markers' ? ` (${row.label || 'unnamed'})` : ''}: ${err.message}`) }
    })
  }
  const firstStop = new Map()
  for (const marker of data.markers) {
    for (const [key, target] of [['category_ids', 'categories'], ['person_ids', 'persons']]) {
      if (marker[key] != null && (!Array.isArray(marker[key]) || marker[key].some(id => !groups[target].has(id)))) throw invalid(`Unknown ${key} on marker ${marker.label || marker.id}`)
    }
    if (marker.collection_links != null && !Array.isArray(marker.collection_links)) throw invalid('Invalid collection links')
    const seen = new Set()
    for (const link of marker.collection_links ?? []) {
      if (!link || !groups.collections.has(link.id) || seen.has(link.id)) throw invalid(`Invalid collection link on marker ${marker.label || marker.id}`)
      seen.add(link.id)
      validatePosition(link.position)
      const key = `${link.id}-${link.position}`
      if (link.position != null && !(firstStop.get(key) < marker.id)) firstStop.set(key, marker.id)
    }
  }
  // Exports from before stop numbers were validated may repeat one; like migration 4, the lowest marker ID keeps it.
  for (const marker of data.markers) {
    for (const link of marker.collection_links ?? []) if (link.position != null && firstStop.get(`${link.id}-${link.position}`) !== marker.id) link.position = null
  }
  for (const person of groups.persons.values()) if (person.address_marker_id != null && !groups.markers.has(person.address_marker_id)) throw invalid('Person address marker is missing')
  const friendIds = [...groups.persons.values()].map(p => p.stammtisch_friend_id).filter(id => id != null)
  if (new Set(friendIds).size !== friendIds.length) throw invalid('Two persons are linked to the same Stammtisch friend')
  const st = data.stammtisch
  if (st != null) {
    if (typeof st !== 'object' || Array.isArray(st)) throw invalid('Invalid Stammtisch settings')
    if (st.ignored != null && (!Array.isArray(st.ignored) || !st.ignored.every(Number.isSafeInteger))) throw invalid('Invalid ignored Stammtisch friends')
    if (st.collection_id != null && !groups.collections.has(st.collection_id)) throw invalid('Unknown Stammtisch collection')
  }
  if (data.trip_waypoints != null && !Array.isArray(data.trip_waypoints)) throw invalid('Invalid trip waypoints')
  const segments = new Set()
  const inTrip = (markerId, collectionId) => groups.markers.get(markerId)?.collection_links?.some(c => c.id === collectionId)
  data.trip_waypoints = (data.trip_waypoints ?? []).filter(row => {
    if (!row || typeof row !== 'object') throw invalid('Invalid trip segment')
    let points
    try { points = typeof row.via_points === 'string' ? JSON.parse(row.via_points) : row.via_points ?? [] } catch { throw invalid('Invalid waypoint JSON') }
    validateSegment({ mode: row.mode ?? 'walk', via_points: points })
    // Segments left behind by un-tripped collections or removed stops are harmless; skip them.
    if (!groups.collections.get(row.collection_id)?.is_trip || row.from_marker_id === row.to_marker_id || !inTrip(row.from_marker_id, row.collection_id) || !inTrip(row.to_marker_id, row.collection_id)) return false
    const key = `${row.collection_id}-${row.from_marker_id}-${row.to_marker_id}`
    if (segments.has(key)) throw invalid('Duplicate trip segment')
    segments.add(key)
    return true
  })
}

export function exportBackup(db) {
  const categories = db.prepare('SELECT id, name, color, created_at FROM categories').all()
  const collections = db.prepare('SELECT id, name, description, start_date, end_date, color, is_trip, show_route_line, show_exact_route, created_at FROM collections').all()
  const persons = db.prepare('SELECT id, name, first_name, last_name, color, address_marker_id, created_at, stammtisch_friend_id, stammtisch_address, stammtisch_address_found, stammtisch_gone FROM persons').all()
  const rawMarkers = db.prepare('SELECT ' + MARKER_BACKUP_FIELDS.join(',') + ' FROM markers').all()

  const catLinks = db.prepare('SELECT marker_id, category_id FROM marker_categories').all()
  const colLinks = db.prepare('SELECT marker_id, collection_id, position FROM marker_collections').all()
  const perLinks = db.prepare('SELECT marker_id, person_id FROM marker_persons').all()

  const catsByMarker = {}
  for (const r of catLinks) {
    if (!catsByMarker[r.marker_id]) catsByMarker[r.marker_id] = []
    catsByMarker[r.marker_id].push(r.category_id)
  }
  const colsByMarker = {}
  for (const r of colLinks) {
    if (!colsByMarker[r.marker_id]) colsByMarker[r.marker_id] = []
    colsByMarker[r.marker_id].push({ id: r.collection_id, position: r.position ?? null })
  }
  const persByMarker = {}
  for (const r of perLinks) {
    if (!persByMarker[r.marker_id]) persByMarker[r.marker_id] = []
    persByMarker[r.marker_id].push(r.person_id)
  }

  const markers = rawMarkers.map((m) => ({
    ...m,
    category_ids:      catsByMarker[m.id] ?? [],
    collection_links:  colsByMarker[m.id] ?? [],
    person_ids:        persByMarker[m.id] ?? [],
  }))

  const trip_waypoints = db.prepare(
    'SELECT collection_id, from_marker_id, to_marker_id, mode, via_points FROM trip_waypoints'
  ).all()

  return {
    type: 'backup',
    version: 2,
    created_at: new Date().toISOString(),
    categories,
    collections,
    persons,
    markers,
    trip_waypoints,
    // Which friends the sync leaves out (deleted here) and the collection it puts addresses in.
    stammtisch: {
      ignored: db.prepare('SELECT friend_id FROM stammtisch_ignored').all().map((r) => r.friend_id),
      collection_id: Number(db.prepare('SELECT value FROM app_settings WHERE key = ?').get('stammtisch_collection_id')?.value) || null,
    },
  }
}

// Replaces all entities with the backup's rows, keeping marker, collection/trip, category and
// person IDs so bookmarked ?marker=, ?collection= and ?trip= URLs continue to resolve.
export function restoreBackup(db, data, { validated = false } = {}) {
  if (!validated) validateBackup(data)

  const categories    = data.categories    ?? []
  const collections   = data.collections   ?? []
  const persons       = data.persons       ?? []
  const markers       = data.markers       ?? []
  const tripWaypoints = data.trip_waypoints ?? []

  db.exec('BEGIN')
  try {
    // Share links go: the backup may come from another copy of Fernweh, where the same IDs are other
    // places, so a link could show what it was never meant to. The restore warning says so.
    db.exec('DELETE FROM share_links')
    // Trashed markers refer to the replaced IDs and cannot be restored into the new data.
    db.exec('DELETE FROM deleted_markers')
    db.exec('DELETE FROM trip_waypoints')
    db.exec('DELETE FROM marker_persons')
    db.exec('DELETE FROM marker_categories')
    db.exec('DELETE FROM marker_collections')
    db.exec('DELETE FROM markers')
    db.exec('DELETE FROM persons')
    db.exec('DELETE FROM collections')
    db.exec('DELETE FROM categories')
    db.exec('DELETE FROM stammtisch_ignored')
    db.prepare('DELETE FROM app_settings WHERE key = ?').run('stammtisch_collection_id')
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='sqlite_sequence'").get()) {
      db.exec("DELETE FROM sqlite_sequence WHERE name IN ('categories', 'collections', 'persons', 'markers', 'trip_waypoints')")
    }

    const catMap = {}
    const insCategory = db.prepare("INSERT INTO categories (id, name, color, created_at) VALUES (?, ?, ?, COALESCE(?, datetime('now')))")
    for (const c of categories) {
      const { lastInsertRowid } = insCategory.run(validId(c.id) ? c.id : null, c.name.trim(), c.color || '#3b82f6', c.created_at)
      catMap[c.id] = Number(lastInsertRowid)
    }

    const colMap = {}
    const insCollection = db.prepare(
      "INSERT INTO collections (id, name, description, start_date, end_date, color, is_trip, show_route_line, show_exact_route, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))"
    )
    for (const c of collections) {
      const { lastInsertRowid } = insCollection.run(
        validId(c.id) ? c.id : null, c.name.trim(), c.description || null, c.start_date || null, c.end_date || null,
        c.color || '#10b981', c.is_trip ? 1 : 0, c.is_trip && c.show_route_line ? 1 : 0, c.is_trip && c.show_exact_route ? 1 : 0, c.created_at
      )
      colMap[c.id] = Number(lastInsertRowid)
    }

    const perMap = {}
    const insPerson = db.prepare("INSERT INTO persons (id, name, first_name, last_name, color, created_at, stammtisch_friend_id, stammtisch_address, stammtisch_address_found, stammtisch_gone) VALUES (?, ?, ?, ?, ?, COALESCE(?, datetime('now')), ?, ?, ?, ?)")
    const flag = (value) => value == null ? null : value ? 1 : 0
    for (const p of persons) {
      const { lastInsertRowid } = insPerson.run(
        validId(p.id) ? p.id : null, p.name.trim(), p.first_name?.trim() || p.name.trim(), p.last_name?.trim() || null, p.color || '#8b5cf6', p.created_at,
        p.stammtisch_friend_id ?? null, p.stammtisch_address ?? null, flag(p.stammtisch_address_found), flag(p.stammtisch_gone) ?? 0,
      )
      perMap[p.id] = Number(lastInsertRowid)
    }

    const markerMap = {}
    const markerFields = MARKER_BACKUP_FIELDS
    const timestamp = field => ['created_at', 'updated_at'].includes(field) ? "COALESCE(?, datetime('now'))" : '?'
    const insMarker = db.prepare(`INSERT INTO markers (${markerFields.join(',')}) VALUES (${markerFields.map(timestamp).join(',')})`)
    const insMarkerCat = db.prepare('INSERT OR IGNORE INTO marker_categories (marker_id, category_id) VALUES (?, ?)')
    const insMarkerCol = db.prepare('INSERT OR IGNORE INTO marker_collections (marker_id, collection_id, position) VALUES (?, ?, ?)')
    const insMarkerPer = db.prepare('INSERT OR IGNORE INTO marker_persons (marker_id, person_id) VALUES (?, ?)')

    for (const m of markers) {
      const row = {
        ...m,
        id: validId(m.id) ? m.id : null,
        is_favorite: m.is_favorite ? 1 : 0,
        use_coords: m.use_coords ? 1 : 0,
        source: m.source || 'manual',
        color: m.color || null,
        updated_at: m.updated_at ?? m.created_at,
      }
      const { lastInsertRowid } = insMarker.run(...markerFields.map(field => row[field] ?? null))
      const newId = Number(lastInsertRowid)
      markerMap[m.id] = newId

      for (const cid of (m.category_ids ?? [])) {
        if (catMap[cid] != null) insMarkerCat.run(newId, catMap[cid])
      }
      for (const link of (m.collection_links ?? [])) {
        if (colMap[link.id] != null) insMarkerCol.run(newId, colMap[link.id], link.position ?? null)
      }
      for (const pid of (m.person_ids ?? [])) {
        if (perMap[pid] != null) insMarkerPer.run(newId, perMap[pid])
      }
    }

    const updPersonAddr = db.prepare('UPDATE persons SET address_marker_id=? WHERE id=?')
    for (const p of persons) {
      if (p.address_marker_id != null && markerMap[p.address_marker_id] != null) {
        updPersonAddr.run(markerMap[p.address_marker_id], perMap[p.id])
      }
    }

    const insIgnored = db.prepare('INSERT OR IGNORE INTO stammtisch_ignored (friend_id) VALUES (?)')
    for (const id of data.stammtisch?.ignored ?? []) insIgnored.run(id)
    const friendsCollection = colMap[data.stammtisch?.collection_id]
    if (friendsCollection != null) db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?)').run('stammtisch_collection_id', String(friendsCollection))

    const insWaypoint = db.prepare(
      'INSERT OR IGNORE INTO trip_waypoints (collection_id, from_marker_id, to_marker_id, mode, via_points) VALUES (?, ?, ?, ?, ?)'
    )
    for (const w of tripWaypoints) {
      const newCol  = colMap[w.collection_id]
      const newFrom = markerMap[w.from_marker_id]
      const newTo   = markerMap[w.to_marker_id]
      if (newCol != null && newFrom != null && newTo != null) {
        insWaypoint.run(newCol, newFrom, newTo, w.mode ?? 'walk', typeof w.via_points === 'string' ? w.via_points : JSON.stringify(w.via_points ?? []))
      }
    }

    db.exec('COMMIT')
    return {
      ok: true,
      counts: {
        categories: categories.length,
        collections: collections.length,
        persons: persons.length,
        markers: markers.length,
      },
    }
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}
