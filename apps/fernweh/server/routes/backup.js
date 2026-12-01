import { validateBackup, MARKER_BACKUP_FIELDS } from '../utils/backup.js'
import express, { Router } from 'express'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { rm } from 'node:fs/promises'
import db from '../db.js'
import { requireAuth } from '../middleware/auth.js'

const router = Router()
router.use(requireAuth)

router.get('/', (_req, res) => {
  res.set('Cache-Control', 'private, no-store') // all your places: no copy in any cache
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

  res.json({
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
  })
})

// Consistent snapshot of the whole SQLite database (account and share links included),
// safe to take while the app is running.
router.get('/database', (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store') // the whole database: no copy in any cache
  const file = join(tmpdir(), `fernweh-snapshot-${randomBytes(8).toString('hex')}.db`)
  try {
    db.exec(`VACUUM INTO '${file.replaceAll("'", "''")}'`)
  } catch (err) {
    rm(file, { force: true }).catch(() => {})
    return next(err)
  }
  res.download(file, `fernweh-${new Date().toISOString().slice(0, 10)}.db`, () => rm(file, { force: true }).catch(() => {}))
})

// Parsed only here, after authentication, so anonymous requests cannot make the server parse 100 MB.
router.post('/restore', express.json({ limit: '100mb' }), (req, res) => {
  const data = req.body
  validateBackup(data)

  const categories    = data.categories    ?? []
  const collections   = data.collections   ?? []
  const persons       = data.persons       ?? []
  const markers       = data.markers       ?? []
  const tripWaypoints = data.trip_waypoints ?? []

  db.exec('BEGIN')
  try {
    // Share filters name the replaced IDs; the restore warning in the settings says links are revoked.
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

    const catMap = {}
    const insCategory = db.prepare("INSERT INTO categories (name, color, created_at) VALUES (?, ?, COALESCE(?, datetime('now')))")
    for (const c of categories) {
      const { lastInsertRowid } = insCategory.run(c.name.trim(), c.color || '#3b82f6', c.created_at)
      catMap[c.id] = lastInsertRowid
    }

    const colMap = {}
    const insCollection = db.prepare(
      "INSERT INTO collections (name, description, start_date, end_date, color, is_trip, show_route_line, show_exact_route, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))"
    )
    for (const c of collections) {
      const { lastInsertRowid } = insCollection.run(
        c.name.trim(), c.description || null, c.start_date || null, c.end_date || null,
        c.color || '#10b981', c.is_trip ? 1 : 0, c.is_trip && c.show_route_line ? 1 : 0, c.is_trip && c.show_exact_route ? 1 : 0, c.created_at
      )
      colMap[c.id] = lastInsertRowid
    }

    const perMap = {}
    const insPerson = db.prepare("INSERT INTO persons (name, first_name, last_name, color, created_at, stammtisch_friend_id, stammtisch_address, stammtisch_address_found, stammtisch_gone) VALUES (?, ?, ?, ?, COALESCE(?, datetime('now')), ?, ?, ?, ?)")
    const flag = (value) => value == null ? null : value ? 1 : 0
    for (const p of persons) {
      const { lastInsertRowid } = insPerson.run(
        p.name.trim(), p.first_name?.trim() || p.name.trim(), p.last_name?.trim() || null, p.color || '#8b5cf6', p.created_at,
        p.stammtisch_friend_id ?? null, p.stammtisch_address ?? null, flag(p.stammtisch_address_found), flag(p.stammtisch_gone) ?? 0,
      )
      perMap[p.id] = lastInsertRowid
    }

    const markerMap = {}
    const markerFields = MARKER_BACKUP_FIELDS.filter(field => field !== 'id')
    const timestamp = field => ['created_at', 'updated_at'].includes(field) ? "COALESCE(?, datetime('now'))" : '?'
    const insMarker = db.prepare(`INSERT INTO markers (${markerFields.join(',')}) VALUES (${markerFields.map(timestamp).join(',')})`)
    const insMarkerCat = db.prepare('INSERT OR IGNORE INTO marker_categories (marker_id, category_id) VALUES (?, ?)')
    const insMarkerCol = db.prepare('INSERT OR IGNORE INTO marker_collections (marker_id, collection_id, position) VALUES (?, ?, ?)')
    const insMarkerPer = db.prepare('INSERT OR IGNORE INTO marker_persons (marker_id, person_id) VALUES (?, ?)')

    for (const m of markers) {
      const row = { ...m, is_favorite: m.is_favorite ? 1 : 0, use_coords: m.use_coords ? 1 : 0, source: m.source || 'manual', color: m.color || null, updated_at: m.updated_at ?? m.created_at }
      const { lastInsertRowid } = insMarker.run(...markerFields.map(field => row[field] ?? null))
      markerMap[m.id] = lastInsertRowid

      for (const cid of (m.category_ids ?? [])) {
        if (catMap[cid] != null) insMarkerCat.run(lastInsertRowid, catMap[cid])
      }
      for (const link of (m.collection_links ?? [])) {
        if (colMap[link.id] != null) insMarkerCol.run(lastInsertRowid, colMap[link.id], link.position ?? null)
      }
      for (const pid of (m.person_ids ?? [])) {
        if (perMap[pid] != null) insMarkerPer.run(lastInsertRowid, perMap[pid])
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
    res.json({
      ok: true,
      counts: {
        categories: categories.length,
        collections: collections.length,
        persons: persons.length,
        markers: markers.length,
      },
    })
  } catch (err) {
    db.exec('ROLLBACK')
    console.error('Restore failed:', err)
    res.status(500).json({ error: 'Restore failed' })
  }
})

export default router
