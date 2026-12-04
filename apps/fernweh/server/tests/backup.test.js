import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { initializeDatabase } from '../schema.js'
import { exportBackup, restoreBackup } from '../utils/backup.js'

test('full backup restore preserves non-sequential marker, collection, trip, category and person IDs', () => {
  const src = new DatabaseSync(':memory:')
  initializeDatabase(src)

  // Sparse IDs (as after deletions over time): URLs like /?marker=42, /?collection=19, /?trip=77 depend on them.
  src.prepare('INSERT INTO categories (id, name, color) VALUES (15, ?, ?)').run('Museum', '#ef4444')
  src.prepare('INSERT INTO collections (id, name, is_trip) VALUES (19, ?, 0)').run('Favoriten Berlin')
  src.prepare('INSERT INTO collections (id, name, is_trip, start_date, end_date, show_route_line) VALUES (77, ?, 1, ?, ?, 1)').run('Portugal 2026', '2026-05', '2026-05')
  src.prepare('INSERT INTO persons (id, name, first_name, stammtisch_friend_id) VALUES (33, ?, ?, 9)').run('Anna', 'Anna')
  src.prepare('INSERT INTO markers (id, lat, lng, label, country) VALUES (42, 38.72, -9.14, ?, ?)').run('Lissabon', 'Portugal')
  src.prepare('INSERT INTO markers (id, lat, lng, label, country) VALUES (108, 41.15, -8.61, ?, ?)').run('Porto', 'Portugal')
  src.prepare('UPDATE persons SET address_marker_id = 42 WHERE id = 33').run()
  src.prepare('INSERT INTO marker_categories (marker_id, category_id) VALUES (42, 15)').run()
  src.prepare('INSERT INTO marker_collections (marker_id, collection_id, position) VALUES (42, 19, NULL), (42, 77, 1), (108, 77, 2)').run()
  src.prepare('INSERT INTO marker_persons (marker_id, person_id) VALUES (42, 33)').run()
  src.prepare('INSERT INTO trip_waypoints (collection_id, from_marker_id, to_marker_id, mode, via_points) VALUES (77, 42, 108, ?, ?)').run('drive', '[{"lat":40,"lng":-8.8}]')
  src.prepare("INSERT INTO app_settings (key, value) VALUES ('stammtisch_collection_id', '19')").run()

  const backup = exportBackup(src)

  // Restore into a database that already had higher auto-increment IDs and unrelated rows.
  const dst = new DatabaseSync(':memory:')
  initializeDatabase(dst)
  dst.prepare('INSERT INTO markers (id, lat, lng, label) VALUES (500, 1, 1, ?)').run('Old')
  dst.prepare('INSERT INTO collections (id, name, is_trip) VALUES (600, ?, 1)').run('Old Trip')
  dst.prepare("INSERT INTO share_links (token, filter_json) VALUES ('tok', '{}')").run()

  const result = restoreBackup(dst, structuredClone(backup))
  assert.deepEqual(result, { ok: true, counts: { categories: 1, collections: 2, persons: 1, markers: 2 } })

  assert.deepEqual(dst.prepare('SELECT id, label FROM markers ORDER BY id').all().map((r) => [r.id, r.label]), [
    [42, 'Lissabon'],
    [108, 'Porto'],
  ])
  assert.deepEqual(dst.prepare('SELECT id, name, is_trip FROM collections ORDER BY id').all().map((r) => [r.id, r.name, r.is_trip]), [
    [19, 'Favoriten Berlin', 0],
    [77, 'Portugal 2026', 1],
  ])
  assert.equal(dst.prepare('SELECT id FROM categories').get().id, 15)
  assert.deepEqual({ ...dst.prepare('SELECT id, address_marker_id FROM persons').get() }, { id: 33, address_marker_id: 42 })
  assert.deepEqual(dst.prepare('SELECT marker_id, collection_id, position FROM marker_collections ORDER BY collection_id, marker_id').all().map((r) => [r.marker_id, r.collection_id, r.position]), [
    [42, 19, null],
    [42, 77, 1],
    [108, 77, 2],
  ])
  assert.deepEqual({ ...dst.prepare('SELECT collection_id, from_marker_id, to_marker_id, mode FROM trip_waypoints').get() }, {
    collection_id: 77,
    from_marker_id: 42,
    to_marker_id: 108,
    mode: 'drive',
  })
  assert.equal(dst.prepare("SELECT value FROM app_settings WHERE key='stammtisch_collection_id'").get().value, '19')
  // Share links are revoked (the backup may come from another copy, where these IDs are other places)
  assert.equal(dst.prepare('SELECT COUNT(*) AS n FROM share_links').get().n, 0)

  // Subsequent inserts after restore continue cleanly above the highest restored ID.
  const nextId = Number(dst.prepare('INSERT INTO markers (lat, lng, label) VALUES (50, 8, ?)').run('New').lastInsertRowid)
  assert.equal(nextId, 109)

  src.close()
  dst.close()
})
