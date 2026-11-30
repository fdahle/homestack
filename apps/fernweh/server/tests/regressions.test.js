import test, { before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import express from 'express'
import { initializeDatabase } from '../schema.js'

process.env.MAPPER_DB_PATH = ':memory:'
delete process.env.AUTH_PROXY_SECRET
const { default: db } = await import('../db.js')
const { users, auth } = await import('../accounts.js')
const { mountAccount } = await import('../kit/http.js')
const { hashPassword } = await import('../kit/auth.js')
const app = express()
// Lets tests act as different clients through X-Forwarded-For; without the header req.ip is the socket.
app.set('trust proxy', 1)
app.use(express.json())
mountAccount(app, { auth, users, protect: ['/api/me'] })
for (const [path, file] of [['markers','markers'],['categories','categories'],['collections','collections'],['persons','persons'],['backup','backup'],['share-links','shareLinks'],['public/share','publicShare'],['links','links']]) app.use('/api/' + path, (await import('../routes/' + file + '.js')).default)
app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }))
let server, origin, token, passwordHash
const PASSWORD = 'test password'
before(async () => {
  server = app.listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  origin = `http://127.0.0.1:${server.address().port}`
  passwordHash = await hashPassword(PASSWORD)
})
// Signs in (the kit's POST /api/login) and returns the session cookie's value
async function signIn(username = 'felix', password = PASSWORD) {
  const res = await fetch(origin + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) })
  return res.headers.get('set-cookie')?.match(/fernweh_session=([^;]+)/)?.[1]
}
after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); db.close() })
beforeEach(() => {
  db.exec('DELETE FROM share_links; DELETE FROM deleted_markers; DELETE FROM trip_waypoints; DELETE FROM markers; DELETE FROM persons; DELETE FROM categories; DELETE FROM collections; DELETE FROM users')
  users.createUser({ username: 'felix', displayName: 'Felix', passwordHash })
})
beforeEach(async () => { token = await signIn() })
async function request(path, method = 'GET', body, cookie = token) {
  const res = await fetch(origin + '/api/' + path, { method, headers: { 'Content-Type': 'application/json', Cookie: `fernweh_session=${cookie}` }, body: body === undefined ? undefined : JSON.stringify(body) })
  return { status: res.status, data: await res.json(), cookie: res.headers.get('set-cookie')?.match(/fernweh_session=([^;]+)/)?.[1] }
}
const marker = { lat: 52, lng: 5, label: 'Place', country: 'Netherlands', planned_at: '2026-10-01', rating: 5, external_url: 'https://example.com', use_coords: true, source: 'csv' }
async function createTrip() { return (await request('collections', 'POST', { name: 'Trip', is_trip: true })).data }

test('partial updates preserve fields and trip positions; null explicitly clears a field', async () => {
  const trip = await createTrip()
  const initial = (await request('markers', 'POST', { ...marker, collection_ids: [trip.id], collection_positions: { [trip.id]: 1 } })).data
  const updated = await request('markers/' + initial.id, 'PUT', { label: 'Edited', collection_ids: [trip.id] })
  assert.equal(updated.status, 200)
  for (const key of ['country', 'planned_at', 'rating', 'external_url', 'use_coords', 'source']) assert.equal(updated.data[key], initial[key])
  assert.equal(updated.data.collections[0].position, 1)
  const cleared = await request('markers/' + initial.id, 'PATCH', { country: null, image_url: 'https://example.com/photo.jpg' })
  assert.equal(cleared.data.country, null)
  assert.equal(cleared.data.rating, 5)
})

test('invalid relationships never insert or partially update markers', async () => {
  assert.equal((await request('markers', 'POST', { ...marker, category_ids: [99999] })).status, 400)
  assert.equal((await request('markers')).data.length, 0)
  const initial = (await request('markers', 'POST', marker)).data
  assert.equal((await request('markers/' + initial.id, 'PATCH', { label: 'Must roll back', person_ids: [99999] })).status, 400)
  assert.equal((await request('markers')).data[0].label, 'Place')
})

test('a database error after marker insertion rolls back the complete write', async () => {
  const category = (await request('categories', 'POST', { name: 'Category' })).data
  db.exec("CREATE TRIGGER fail_link BEFORE INSERT ON marker_categories BEGIN SELECT RAISE(ABORT, 'simulated failure'); END")
  try {
    assert.equal((await request('markers', 'POST', { ...marker, category_ids: [category.id] })).status, 500)
    assert.equal((await request('markers')).data.length, 0)
  } finally { db.exec('DROP TRIGGER fail_link') }
})

test('backup round-trip retains marker fields, relations, addresses and waypoints', async () => {
  const trip = await createTrip()
  const category = (await request('categories', 'POST', { name: 'Museum' })).data
  const a = (await request('markers', 'POST', { ...marker, category_ids: [category.id], collection_ids: [trip.id], collection_positions: { [trip.id]: 1 } })).data
  const b = (await request('markers', 'POST', { ...marker, label: 'Second', collection_ids: [trip.id], collection_positions: { [trip.id]: 2 } })).data
  const person = (await request('persons', 'POST', { first_name: 'Review', last_name: 'Person', address_marker_id: a.id })).data
  await request('markers/' + a.id, 'PATCH', { person_ids: [person.id] })
  await request(`collections/${trip.id}/segments/${a.id}/${b.id}`, 'PUT', { mode: 'bike', via_points: [{ lat: 51, lng: 4 }] })
  const backup = (await request('backup')).data
  assert.equal(backup.version, 2)
  assert.equal((await request('backup/restore', 'POST', backup)).status, 200)
  const restored = (await request('markers')).data.find(m => m.label === 'Place')
  for (const key of ['lat', 'lng', 'country', 'planned_at', 'rating', 'external_url', 'source']) assert.equal(restored[key], marker[key])
  assert.equal(restored.use_coords, 1)
  assert.equal(restored.categories[0].name, 'Museum')
  assert.equal(restored.persons[0].name, 'Review Person')
  const persons = (await request('persons')).data
  assert.equal(persons[0].address_marker_id, restored.id)
  const segments = (await request(`collections/${restored.collections[0].id}/segments`)).data
  assert.equal(segments[0].mode, 'bike')
  assert.deepEqual(segments[0].via_points, [{ lat: 51, lng: 4 }])
})

test('backup round-trip keeps the Stammtisch links, ignored friends and friends collection', async () => {
  const friends = (await request('collections', 'POST', { name: 'Freunde' })).data
  const person = (await request('persons', 'POST', { first_name: 'Linked' })).data
  db.prepare('UPDATE persons SET stammtisch_friend_id=7, stammtisch_address=?, stammtisch_address_found=1 WHERE id=?').run('Berlin', person.id)
  db.prepare('INSERT INTO stammtisch_ignored (friend_id) VALUES (9)').run()
  db.prepare("INSERT INTO app_settings (key, value) VALUES ('stammtisch_collection_id', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(friends.id))
  try {
    const backup = (await request('backup')).data
    assert.deepEqual(backup.stammtisch, { ignored: [9], collection_id: friends.id })
    db.prepare('INSERT INTO stammtisch_ignored (friend_id) VALUES (10)').run()
    assert.equal((await request('backup/restore', 'POST', backup)).status, 200)
    const restored = db.prepare('SELECT * FROM persons').get()
    assert.equal(restored.stammtisch_friend_id, 7)
    assert.equal(restored.stammtisch_address, 'Berlin')
    assert.equal(restored.stammtisch_address_found, 1)
    assert.deepEqual(db.prepare('SELECT friend_id FROM stammtisch_ignored').all().map(r => r.friend_id), [9])
    const newFriends = db.prepare("SELECT id FROM collections WHERE name='Freunde'").get().id
    assert.equal(db.prepare("SELECT value FROM app_settings WHERE key='stammtisch_collection_id'").get().value, String(newFriends))
    // Two persons claiming one friend would break the unique index: refused before anything changes.
    const bad = structuredClone(backup)
    bad.persons.push({ ...bad.persons[0], id: bad.persons[0].id + 1000 })
    assert.equal((await request('backup/restore', 'POST', bad)).status, 400)
  } finally {
    db.exec("DELETE FROM stammtisch_ignored; DELETE FROM app_settings WHERE key='stammtisch_collection_id'")
  }
})

test('colors that are not text are refused, not a server error', async () => {
  assert.equal((await request('categories', 'POST', { name: 'Odd', color: ['#123456'] })).status, 400)
  assert.equal((await request('persons', 'POST', { first_name: 'Odd', color: ['#123456'] })).status, 400)
  assert.equal((await request('collections', 'POST', { name: 'Odd', color: ['#123456'] })).status, 400)
})

test('invalid backups are rejected before replacing data', async () => {
  await request('markers', 'POST', marker)
  const backup = (await request('backup')).data
  for (const patch of [{ lat: 100 }, { planned_at: '2026-02-30' }, { category_ids: [99999] }]) {
    const bad = structuredClone(backup)
    Object.assign(bad.markers[0], patch)
    assert.equal((await request('backup/restore', 'POST', bad)).status, 400)
    assert.equal((await request('markers')).data[0].label, 'Place')
  }
})

test('trip updates validate the final positions and save modes atomically', async () => {
  const trip = await createTrip()
  const a = (await request('markers', 'POST', { ...marker, collection_ids: [trip.id], collection_positions: { [trip.id]: 1 } })).data
  const b = (await request('markers', 'POST', { ...marker, collection_ids: [trip.id], collection_positions: { [trip.id]: 2 } })).data
  assert.equal((await request(`collections/${trip.id}/positions`, 'PUT', { positions: [{ marker_id: a.id, position: 2 }] })).status, 400)
  const positions = [{ marker_id: a.id, position: 2 }, { marker_id: b.id, position: 1 }]
  const segment = { from_marker_id: b.id, to_marker_id: a.id, mode: 'bike', via_points: [] }
  assert.equal((await request(`collections/${trip.id}/route`, 'PUT', { positions, segments: [{ ...segment, via_points: [{ lat: 100, lng: 1 }] }] })).status, 400)
  assert.equal((await request('markers')).data.find(m => m.id === a.id).collections[0].position, 1)
  assert.equal((await request(`collections/${trip.id}/route`, 'PUT', { positions, segments: [segment] })).status, 200)
  assert.equal((await request(`collections/${trip.id}/segments`)).data[0].mode, 'bike')
  // Only the legs: the stop numbers stay as they are
  assert.equal((await request(`collections/${trip.id}/route`, 'PUT', { segments: [{ ...segment, mode: 'walk' }] })).status, 200)
  assert.equal((await request(`collections/${trip.id}/segments`)).data[0].mode, 'walk')
  assert.equal((await request('markers')).data.find(m => m.id === a.id).collections[0].position, 2)
})

test('a password change signs out the other devices and keeps this one', async () => {
  const other = await signIn()
  const changed = await request('me', 'PATCH', { currentPassword: PASSWORD, newPassword: 'a new password' })
  assert.equal(changed.status, 200)
  assert.equal((await request('markers', 'GET', undefined, other)).status, 401)
  assert.equal((await request('markers', 'GET', undefined, token)).status, 401)
  assert.equal((await request('markers', 'GET', undefined, changed.cookie)).status, 200)
  assert.equal((await request('me', 'PATCH', { currentPassword: 'wrong', newPassword: 'another one' }, changed.cookie)).status, 400)
})

test('an owner from before the homestack login keeps the password, under ADMIN_USER', async () => {
  const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const { spawnSync } = await import('node:child_process')
  const { default: bcrypt } = await import('bcryptjs')
  const dir = mkdtempSync(join(tmpdir(), 'fernweh-owner-'))
  const file = join(dir, 'mapper.db')
  try {
    const old = new DatabaseSync(file)
    initializeDatabase(old) // the old users table, with its single-owner trigger
    old.prepare("INSERT INTO users (password_hash, session_version) VALUES (?, 'v')").run(await bcrypt.hash('the old password', 4))
    old.close()
    const script = join(dir, 'check.mjs')
    const accounts = new URL('../accounts.js', import.meta.url).href
    writeFileSync(script, `const { auth, users } = await import(${JSON.stringify(accounts)})
      const wrong = await auth.login('felix', 'nope', '1.1.1.1')
      const user = await auth.login('felix', 'the old password', '1.1.1.1')
      users.createUser({ username: 'anna', displayName: 'Anna', passwordHash: 'x' }) // more than one account now
      console.log(JSON.stringify({ wrong, name: user?.username, kit: user?.password_hash.startsWith('scrypt$'), n: users.countUsers() }))`)
    const run = spawnSync(process.execPath, ['--no-warnings', script], { env: { ...process.env, MAPPER_DB_PATH: file, ADMIN_USER: 'felix', AUTH_PROXY_SECRET: '' }, encoding: 'utf8' })
    assert.equal(run.status, 0, run.stderr)
    assert.deepEqual(JSON.parse(run.stdout.trim().split('\n').at(-1)), { wrong: null, name: 'felix', kit: true, n: 2 })
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('batch imports report valid and invalid rows and enforce a bound', async () => {
  const result = await request('markers/import', 'POST', { markers: [marker, { ...marker, lat: 100 }, { ...marker, label: 'Third' }] })
  assert.equal(result.status, 200)
  assert.equal(result.data.results[1].index, 1)
  assert.ok(result.data.results[1].error)
  assert.equal((await request('markers')).data.length, 2)
  assert.equal((await request('markers/import', 'POST', { markers: Array(101).fill(marker) })).status, 400)
})

test('public shares expose a fixed projection without private person address references', async () => {
  const saved = (await request('markers', 'POST', marker)).data
  const person = (await request('persons', 'POST', { first_name: 'Review', address_marker_id: saved.id })).data
  await request('markers/' + saved.id, 'PATCH', { person_ids: [person.id] })
  const share = (await request('share-links', 'POST', { filter: { persons: [person.id] } })).data
  const data = (await request(`public/share/${share.token}/data`, 'GET', undefined, '')).data
  assert.equal(data.persons[0].first_name, 'Review')
  assert.equal(Object.hasOwn(data.persons[0], 'address_marker_id'), false)
  assert.equal(Object.hasOwn(data.markers[0].persons[0], 'address_marker_id'), false)
})

test('friends’ home addresses stay out of shares unless the link selects that person', async () => {
  const friends = (await request('collections', 'POST', { name: 'Freunde' })).data
  const home = (await request('markers', 'POST', { ...marker, label: 'Anna Schmidt', address: 'Hauptstr. 1', collection_ids: [friends.id] })).data
  await request('markers', 'POST', { ...marker, label: 'Cafe', collection_ids: [friends.id] })
  const anna = (await request('persons', 'POST', { first_name: 'Anna', last_name: 'Schmidt', address_marker_id: home.id })).data
  const other = (await request('persons', 'POST', { first_name: 'Ben' })).data
  await request('markers/' + home.id, 'PATCH', { person_ids: [anna.id] })
  const load = async filter => (await request(`public/share/${(await request('share-links', 'POST', { filter })).data.token}/data`, 'GET', undefined, '')).data
  for (const filter of [{ all: true }, { all: true, persons: [anna.id] }, { collections: [friends.id] }, { collections: [friends.id], persons: [other.id] }]) {
    const data = await load(filter)
    assert.deepEqual(data.markers.map(m => m.label), ['Cafe'], JSON.stringify(filter))
    assert.doesNotMatch(JSON.stringify(data), /Anna|Hauptstr/)
  }
  assert.deepEqual((await load({ collections: [friends.id], persons: [anna.id] })).markers.map(m => m.label).sort(), ['Anna Schmidt', 'Cafe'])
  assert.deepEqual((await load({ markers: [home.id] })).markers.map(m => m.label), ['Anna Schmidt'])
  assert.equal((await request('share-links')).data.find(l => l.filter.all).markerCount, 1)
})

test('a password-protected share shows nothing, not even its name, before the password', async () => {
  const saved = (await request('markers', 'POST', marker)).data
  const share = (await request('share-links', 'POST', { name: 'Secret trip', filter: { markers: [saved.id] }, password: 'correct horse' })).data
  const locked = await request(`public/share/${share.token}/data`, 'GET', undefined, '')
  assert.equal(locked.status, 401)
  assert.equal(locked.data.requiresPassword, true)
  assert.doesNotMatch(JSON.stringify(locked.data), /Secret trip/)
  assert.equal((await request(`public/share/${share.token}/data`, 'POST', { password: 'correct horse' }, '')).data.meta.name, 'Secret trip')
})

test('legacy trip migrations are transactional, preserve links and only run once', () => {
  for (const both of [false, true]) {
    const legacy = new DatabaseSync(':memory:')
    legacy.exec(`CREATE TABLE trips (id INTEGER PRIMARY KEY, name TEXT NOT NULL, description TEXT, start_date TEXT, end_date TEXT, color TEXT DEFAULT '#10b981'); INSERT INTO trips (id,name) VALUES (1,'Old trip');
      CREATE TABLE markers (id INTEGER PRIMARY KEY, lat REAL, lng REAL, label TEXT, description TEXT, category_id INTEGER, created_at TEXT DEFAULT (datetime('now')), visited_at TEXT); INSERT INTO markers (id,lat,lng) VALUES (1,52,5);
      CREATE TABLE marker_trips (marker_id INTEGER REFERENCES markers(id),trip_id INTEGER REFERENCES trips(id),position INTEGER); INSERT INTO marker_trips VALUES (1,1,1);`)
    if (both) legacy.exec("CREATE TABLE collections (id INTEGER PRIMARY KEY, name TEXT, description TEXT, start_date TEXT, end_date TEXT, color TEXT); INSERT INTO collections (id,name) VALUES (1,'New trip')")
    initializeDatabase(legacy)
    const old = legacy.prepare("SELECT * FROM collections WHERE name='Old trip'").get()
    assert.ok(old)
    assert.equal(legacy.prepare('SELECT collection_id FROM marker_collections WHERE marker_id=1').get().collection_id, old.id)
    const count = legacy.prepare('SELECT count(*) AS n FROM collections').get().n
    initializeDatabase(legacy)
    assert.equal(legacy.prepare('SELECT count(*) AS n FROM collections').get().n, count)
    assert.equal(legacy.prepare('PRAGMA foreign_key_check').all().length, 0)
    legacy.close()
  }
})

test('existing junction-table edits remain authoritative during migration and after restart', () => {
  const legacy = new DatabaseSync(':memory:')
  legacy.exec("CREATE TABLE categories (id INTEGER PRIMARY KEY, name TEXT, color TEXT); INSERT INTO categories VALUES (1,'Old','#123456'); CREATE TABLE markers (id INTEGER PRIMARY KEY, lat REAL, lng REAL, label TEXT, description TEXT,category_id INTEGER,created_at TEXT,visited_at TEXT); INSERT INTO markers (id,lat,lng,category_id) VALUES (1,52,5,1); CREATE TABLE marker_categories (marker_id INTEGER,category_id INTEGER, PRIMARY KEY(marker_id,category_id));")
  initializeDatabase(legacy)
  initializeDatabase(legacy)
  assert.equal(legacy.prepare('SELECT count(*) AS n FROM marker_categories').get().n, 0)
  assert.equal(legacy.prepare('SELECT category_id FROM markers').get().category_id, null)
  legacy.close()
})

test('legacy values stored before validation do not block unrelated edits', async () => {
  const saved = (await request('markers', 'POST', marker)).data
  db.prepare("UPDATE markers SET external_url='example.com', color='#fff', visited_at='2024-03-15T10:00:00Z' WHERE id=?").run(saved.id)
  const edited = await request('markers/' + saved.id, 'PATCH', { label: 'Renamed' })
  assert.equal(edited.status, 200)
  assert.equal((await request(`markers/${saved.id}/country`, 'PATCH', { country: 'Belgium' })).status, 200)
  assert.equal((await request('markers/' + saved.id, 'PATCH', { external_url: 'still not a url' })).status, 400)
})

test('migration 2 repairs legacy marker values and removes stale route segments', () => {
  const legacy = new DatabaseSync(':memory:')
  initializeDatabase(legacy)
  legacy.exec(`DELETE FROM schema_migrations WHERE version=2;
    INSERT INTO collections (id,name,is_trip) VALUES (1,'Trip',1),(2,'Former trip',0);
    INSERT INTO markers (id,lat,lng,color,external_url,visited_at,planned_at,rating) VALUES
      (1,52,5,'#abc','example.com/page','2024-03-15T10:00:00Z','15.03.2025',7),
      (2,52,5,'red','not a url','someday','never',3),
      (3,52,5,NULL,'https://ok.example/',NULL,NULL,NULL);
    INSERT INTO marker_collections VALUES (1,1,1),(2,1,2),(1,2,NULL),(2,2,NULL);
    INSERT INTO trip_waypoints (collection_id,from_marker_id,to_marker_id) VALUES (1,1,2),(1,1,3),(2,1,2);`)
  initializeDatabase(legacy)
  const rows = legacy.prepare('SELECT * FROM markers ORDER BY id').all()
  assert.deepEqual([rows[0].color, rows[0].external_url, rows[0].visited_at, rows[0].planned_at, rows[0].rating], ['#aabbcc', 'https://example.com/page', '2024-03-15', '2025-03-15', null])
  assert.deepEqual([rows[1].color, rows[1].external_url, rows[1].visited_at, rows[1].planned_at, rows[1].rating], [null, null, 'yes', null, 3])
  assert.equal(rows[2].external_url, 'https://ok.example/')
  assert.deepEqual(legacy.prepare('SELECT collection_id, to_marker_id FROM trip_waypoints').all().map(r => ({ ...r })), [{ collection_id: 1, to_marker_id: 2 }])
  legacy.close()
})

test('backups with stale route segments or legacy formats still restore', async () => {
  const trip = await createTrip()
  const a = (await request('markers', 'POST', { ...marker, collection_ids: [trip.id], collection_positions: { [trip.id]: 1 } })).data
  const b = (await request('markers', 'POST', { ...marker, label: 'B', collection_ids: [trip.id], collection_positions: { [trip.id]: 2 } })).data
  await request(`collections/${trip.id}/segments/${a.id}/${b.id}`, 'PUT', { mode: 'bike', via_points: [] })
  await request('collections/' + trip.id, 'PUT', { name: 'Trip', is_trip: false })
  assert.equal(db.prepare('SELECT count(*) AS n FROM trip_waypoints').get().n, 0)
  const backup = (await request('backup')).data
  backup.trip_waypoints.push({ collection_id: trip.id, from_marker_id: a.id, to_marker_id: b.id, mode: 'walk', via_points: '[]' })
  backup.markers[0].color = '#fff'
  backup.markers[0].visited_at = '2024-03-15T10:00:00Z'
  const restored = await request('backup/restore', 'POST', backup)
  assert.equal(restored.status, 200)
  assert.ok((await request('markers')).data.some(m => m.color === '#ffffff' && m.visited_at === '2024-03-15'))
  backup.markers[0].external_url = 'not a url'
  const rejected = await request('backup/restore', 'POST', backup)
  assert.equal(rejected.status, 400)
  assert.match(rejected.data.error, /markers #1/)
})

test('share links: date-only expiry lasts the whole day, passwords travel in the body and lock out guessing', async () => {
  const { shareExpired } = await import('../utils/validation.js')
  assert.equal(shareExpired('2026-10-04', Date.parse('2026-10-04T23:00:00+02:00')), false)
  assert.equal(shareExpired('2026-10-03', Date.parse('2026-10-05T12:00:00Z')), true)
  assert.equal(shareExpired('2026-10-04T21:59:59.999Z', Date.parse('2026-10-04T22:00:00Z')), true)
  const saved = (await request('markers', 'POST', marker)).data
  assert.equal((await request('share-links', 'POST', { filter: { markers: [saved.id] }, password: '12345' })).status, 400)
  const password = 'Пароль-äöü'
  const share = (await request('share-links', 'POST', { filter: { markers: [saved.id] }, password })).data
  assert.equal((await request(`public/share/${share.token}/data`, 'GET', undefined, '')).status, 401)
  assert.equal((await request(`public/share/${share.token}/data`, 'POST', { password }, '')).data.markers.length, 1)
  for (let i = 0; i < 10; i++) assert.equal((await request(`public/share/${share.token}/data`, 'POST', { password: 'wrong-guess' }, '')).status, 403)
  assert.equal((await request(`public/share/${share.token}/data`, 'POST', { password }, '')).status, 429)
})

test('public shares include only the legs between consecutive stops; saving a new order drops old legs', async () => {
  const trip = await createTrip()
  const ids = []
  for (const position of [1, 2, 3]) ids.push((await request('markers', 'POST', { ...marker, label: 'Stop ' + position, collection_ids: [trip.id], collection_positions: { [trip.id]: position } })).data.id)
  await request(`collections/${trip.id}/segments/${ids[0]}/${ids[1]}`, 'PUT', { mode: 'bike', via_points: [{ lat: 52.1, lng: 5.1 }] })
  await request(`collections/${trip.id}/segments/${ids[1]}/${ids[2]}`, 'PUT', { mode: 'drive', via_points: [] })
  await request(`collections/${trip.id}/segments/${ids[0]}/${ids[2]}`, 'PUT', { mode: 'walk', via_points: [{ lat: 40, lng: 4 }] })
  const share = (await request('share-links', 'POST', { filter: { collections: [trip.id] } })).data
  const legs = async () => (await request(`public/share/${share.token}/data`, 'GET', undefined, '')).data.segments.map(s => `${s.from_marker_id}-${s.to_marker_id}-${s.mode}`).sort()
  assert.deepEqual(await legs(), [`${ids[0]}-${ids[1]}-bike`, `${ids[1]}-${ids[2]}-drive`].sort())

  const positions = [{ marker_id: ids[0], position: 1 }, { marker_id: ids[2], position: 2 }, { marker_id: ids[1], position: 3 }]
  const segments = [{ from_marker_id: ids[0], to_marker_id: ids[2], mode: 'hike', via_points: [] }, { from_marker_id: ids[2], to_marker_id: ids[1], mode: 'walk', via_points: [] }]
  assert.equal((await request(`collections/${trip.id}/route`, 'PUT', { positions, segments })).status, 200)
  assert.deepEqual((await request(`collections/${trip.id}/segments`)).data.map(s => `${s.from_marker_id}-${s.to_marker_id}-${s.mode}`).sort(), [`${ids[0]}-${ids[2]}-hike`, `${ids[2]}-${ids[1]}-walk`].sort())
  assert.deepEqual(await legs(), [`${ids[0]}-${ids[2]}-hike`, `${ids[2]}-${ids[1]}-walk`].sort())
})

test('signing out ends the session on every device', async () => {
  const other = await signIn()
  const result = await request('logout', 'POST', {})
  assert.equal(result.status, 200)
  assert.equal((await request('markers', 'GET', undefined, other)).status, 401)
  assert.equal((await request('markers', 'GET', undefined, token)).status, 401)
})

test('the complete database can be downloaded as a consistent SQLite snapshot', async () => {
  await request('markers', 'POST', marker)
  const res = await fetch(origin + '/api/backup/database', { headers: { Cookie: `fernweh_session=${token}` } })
  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-disposition'), /attachment; filename="?fernweh-\d{4}-\d{2}-\d{2}\.db"?$/)
  const bytes = Buffer.from(await res.arrayBuffer())
  assert.equal(bytes.subarray(0, 15).toString(), 'SQLite format 3')
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const dir = mkdtempSync(join(tmpdir(), 'fernweh-test-'))
  writeFileSync(join(dir, 'copy.db'), bytes)
  const copy = new DatabaseSync(join(dir, 'copy.db'))
  assert.equal(copy.prepare('SELECT label FROM markers').get().label, 'Place')
  assert.equal(copy.prepare('SELECT count(*) AS n FROM users').get().n, 1)
  copy.close()
  rmSync(dir, { recursive: true, force: true })
  assert.equal((await request('backup/database', 'GET', undefined, '')).status, 401)
})

test('deleted markers go to the trash and restore with links, trip stop, route and person address', async () => {
  const trip = await createTrip()
  const category = (await request('categories', 'POST', { name: 'Museum' })).data
  const a = (await request('markers', 'POST', { ...marker, label: 'A', category_ids: [category.id], collection_ids: [trip.id], collection_positions: { [trip.id]: 1 } })).data
  const b = (await request('markers', 'POST', { ...marker, label: 'B', collection_ids: [trip.id], collection_positions: { [trip.id]: 2 } })).data
  await request(`collections/${trip.id}/segments/${a.id}/${b.id}`, 'PUT', { mode: 'bike', via_points: [{ lat: 52.1, lng: 5.1 }] })
  const person = (await request('persons', 'POST', { first_name: 'Ana', address_marker_id: a.id })).data
  await request('markers/' + a.id, 'PATCH', { person_ids: [person.id] })

  assert.equal((await request('markers/' + a.id, 'DELETE')).status, 200)
  assert.equal((await request('markers')).data.length, 1)
  assert.deepEqual((await request('markers/trash')).data.map(t => t.label), ['A'])

  const restored = await request(`markers/trash/${a.id}/restore`, 'POST')
  assert.equal(restored.status, 200)
  assert.equal(restored.data.id, a.id)
  assert.equal(restored.data.categories[0].name, 'Museum')
  assert.equal(restored.data.collections[0].position, 1)
  assert.equal(restored.data.persons[0].id, person.id)
  assert.equal(restored.data.country, 'Netherlands')
  assert.equal((await request(`collections/${trip.id}/segments`)).data[0].mode, 'bike')
  assert.equal((await request('persons')).data[0].address_marker_id, a.id)
  assert.equal((await request('markers/trash')).data.length, 0)

  // A stop number taken in the meantime is cleared instead of failing the restore.
  await request('markers/' + a.id, 'DELETE')
  await request('markers', 'POST', { ...marker, label: 'C', collection_ids: [trip.id], collection_positions: { [trip.id]: 1 } })
  assert.equal((await request(`markers/trash/${a.id}/restore`, 'POST')).data.collections[0].position, null)

  await request('markers/' + b.id, 'DELETE')
  assert.equal((await request('markers/trash/' + b.id, 'DELETE')).status, 200)
  assert.equal((await request(`markers/trash/${b.id}/restore`, 'POST')).status, 404)
})

test('TRUST_PROXY=1 is a hop count, so the client address comes from X-Forwarded-For; unset trusts no proxy', async () => {
  const { parseTrustProxy } = await import('../utils/trustProxy.js')
  assert.deepEqual([parseTrustProxy(undefined), parseTrustProxy(''), parseTrustProxy(' 2 '), parseTrustProxy('false'), parseTrustProxy('loopback')], [false, false, 2, false, 'loopback'])
  const proxied = express().set('trust proxy', parseTrustProxy('1')).get('/', (req, res) => res.json(req.ip))
  const server = proxied.listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/`, { headers: { 'X-Forwarded-For': '198.51.100.1, 203.0.113.7' } })
    assert.equal(await res.json(), '203.0.113.7')
  } finally { server.closeAllConnections(); server.close() }
})

test('a share link reveals only the groups it selects and no private marker fields', async () => {
  const shared = (await request('collections', 'POST', { name: 'Shared trip', description: 'Public notes', is_trip: true })).data
  const other = (await request('collections', 'POST', { name: 'Secret collection', description: 'Private notes' })).data
  const category = (await request('categories', 'POST', { name: 'Secret category' })).data
  const person = (await request('persons', 'POST', { first_name: 'Secret', last_name: 'Person' })).data
  await request('markers', 'POST', { ...marker, is_favorite: true, category_ids: [category.id], collection_ids: [shared.id, other.id], collection_positions: { [shared.id]: 1 }, person_ids: [person.id] })
  await request('markers', 'POST', { ...marker, label: 'Unshared place', collection_ids: [other.id] })
  const load = async filter => (await request(`public/share/${(await request('share-links', 'POST', { filter })).data.token}/data`, 'GET', undefined, '')).data

  const data = await load({ collections: [shared.id] })
  assert.doesNotMatch(JSON.stringify(data), /Secret|Private|Unshared/)
  assert.deepEqual(data.collections.map(c => [c.name, c.description]), [['Shared trip', 'Public notes']])
  assert.deepEqual(data.markers.map(m => m.collections.map(c => [c.id, c.position])), [[[shared.id, 1]]])
  assert.deepEqual([data.categories, data.persons, data.markers[0].categories, data.markers[0].persons], [[], [], [], []])
  for (const key of ['planned_at', 'rating', 'is_favorite', 'source', 'created_at', 'updated_at']) assert.equal(Object.hasOwn(data.markers[0], key), false, key)
  for (const key of ['label', 'description', 'lat', 'lng', 'country', 'external_url', 'use_coords', 'visited_at']) assert.ok(Object.hasOwn(data.markers[0], key), key)

  const all = await load({ all: true, persons: [person.id] })
  assert.equal(all.markers.length, 2)
  assert.deepEqual([all.categories.length, all.collections.length, all.persons.length], [1, 2, 0])
  assert.doesNotMatch(JSON.stringify(all), /Secret Person/)
})

test('parallel wrong share passwords cannot outrun the lockout', async () => {
  const saved = (await request('markers', 'POST', marker)).data
  const share = (await request('share-links', 'POST', { filter: { markers: [saved.id] }, password: 'correct horse' })).data
  const results = await Promise.all(Array.from({ length: 20 }, () => request(`public/share/${share.token}/data`, 'POST', { password: 'wrong guess' }, '')))
  assert.equal(results.filter(r => r.status === 403).length, 10)
  assert.equal(results.filter(r => r.status === 429 && /incorrect passwords/.test(r.data.error)).length, 10)
})

test('wrong share passwords lock out only their client until the per-link ceiling is reached', async () => {
  const saved = (await request('markers', 'POST', marker)).data
  const password = 'correct horse'
  const share = (await request('share-links', 'POST', { filter: { markers: [saved.id] }, password })).data
  const attempt = async (ip, guess) => (await fetch(`${origin}/api/public/share/${share.token}/data`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip }, body: JSON.stringify({ password: guess }) })).status
  // Guesses over 72 bytes are counted but skip the slow bcrypt compare.
  const wrong = 'x'.repeat(73)
  for (let i = 0; i < 10; i++) assert.equal(await attempt('198.51.100.1', wrong), 403)
  assert.equal(await attempt('198.51.100.1', password), 429)
  assert.equal(await attempt('198.51.100.2', password), 200)
  // Addresses in one IPv6 /64 count as one client.
  for (let i = 0; i < 10; i++) assert.equal(await attempt(`2001:db8:1:2::${i + 1}`, wrong), 403)
  assert.equal(await attempt('2001:db8:1:2:ffff::1', password), 429)
  for (let client = 3; client < 11; client++) for (let i = 0; i < 10; i++) await attempt(`198.51.100.${client}`, wrong)
  assert.equal(await attempt('203.0.113.1', password), 429)
})

test('client keys group IPv6 addresses by /64 and unwrap IPv4-mapped addresses', async () => {
  const { clientKey } = await import('../utils/clientKey.js')
  assert.equal(clientKey('203.0.113.7'), '203.0.113.7')
  assert.equal(clientKey('::ffff:203.0.113.7'), '203.0.113.7')
  assert.equal(clientKey('2001:DB8:0001:0002:aaaa::1'), '2001:db8:1:2::/64')
  assert.equal(clientKey('2001:db8:1:2::9'), clientKey('2001:db8:1:2:ffff:ffff:ffff:ffff'))
  assert.notEqual(clientKey('2001:db8:1:2::1'), clientKey('2001:db8:1:3::1'))
  assert.equal(clientKey('2001:db8::1'), '2001:db8:0:0::/64')
  assert.equal(clientKey('::1'), '0:0:0:0::/64')
  assert.equal(clientKey('fe80::1%eth0'), 'fe80:0:0:0::/64')
  assert.equal(clientKey('64:ff9b::192.0.2.1'), '64:ff9b:0:0::/64')
})

test('restoring a backup revokes every share link', async () => {
  const saved = (await request('markers', 'POST', marker)).data
  const share = (await request('share-links', 'POST', { filter: { markers: [saved.id] } })).data
  const backup = (await request('backup')).data
  assert.equal((await request('backup/restore', 'POST', backup)).status, 200)
  assert.equal((await request(`public/share/${share.token}/data`, 'GET', undefined, '')).status, 404)
  assert.deepEqual((await request('share-links')).data, [])
})

test('share filters are capped, resolved without SQL variable limits and listed even when one is broken', async () => {
  const category = (await request('categories', 'POST', { name: 'A' })).data
  const second = (await request('categories', 'POST', { name: 'B' })).data
  const trip = await createTrip()
  const person = (await request('persons', 'POST', { first_name: 'P' })).data
  await request('markers', 'POST', { ...marker, category_ids: [category.id, second.id], collection_ids: [trip.id], person_ids: [person.id] })
  const ids = Array.from({ length: 5001 }, (_, i) => i + 1)
  assert.equal((await request('share-links', 'POST', { filter: { categories: ids } })).status, 400)
  const created = await request('share-links', 'POST', { filter: { categories: [category.id, second.id], collections: [trip.id], persons: [person.id] } })
  assert.equal(created.data.markerCount, 1)
  const huge = JSON.stringify({ all: false, categories: Array.from({ length: 40000 }, (_, i) => i + 1), collections: [], persons: [], markers: [] })
  db.prepare("INSERT INTO share_links (token, filter_json) VALUES ('legacy-huge', ?), ('legacy-broken', 'not json')").run(huge)
  const list = await request('share-links')
  assert.equal(list.status, 200)
  assert.equal(list.data.find(l => l.token === 'legacy-huge').markerCount, 1)
  assert.equal(list.data.find(l => l.token === 'legacy-broken').markerCount, 0)
})

test('share expiry times must carry a time zone', async () => {
  const filter = { all: true }
  assert.equal((await request('share-links', 'POST', { filter, expiresAt: '2026-10-04T23:59:59' })).status, 400)
  assert.equal((await request('share-links', 'POST', { filter, expiresAt: '2026-10-04T21:59:59.999Z' })).status, 201)
  assert.equal((await request('share-links', 'POST', { filter, expiresAt: '2026-10-04T23:59:59+02:00' })).status, 201)
  assert.equal((await request('share-links', 'POST', { filter, expiresAt: '2026-10-04' })).status, 201)
})

test('duplicate stop numbers stored before validation do not block edits and are repaired on restore', async () => {
  const trip = await createTrip()
  const a = (await request('markers', 'POST', { ...marker, collection_ids: [trip.id], collection_positions: { [trip.id]: 1 } })).data
  const b = (await request('markers', 'POST', { ...marker, collection_ids: [trip.id], collection_positions: { [trip.id]: 2 } })).data
  db.prepare('UPDATE marker_collections SET position=1 WHERE marker_id=?').run(b.id)
  assert.equal((await request('markers/' + b.id, 'PATCH', { is_favorite: true })).status, 200)
  assert.equal((await request(`markers/${b.id}/country`, 'PATCH', { country: 'Belgium' })).status, 200)
  assert.equal((await request('markers/' + a.id, 'PATCH', { collection_ids: [trip.id], collection_positions: { [trip.id]: 1 } })).status, 200)
  const backup = (await request('backup')).data
  assert.equal((await request('backup/restore', 'POST', backup)).status, 200)
  const restored = (await request('markers')).data.sort((x, y) => x.id - y.id)
  assert.deepEqual(restored.map(m => m.collections[0].position), [1, null])
})

test('migrations 4 and 5 repair duplicate stops and ISO timestamps and add indexes', () => {
  const legacy = new DatabaseSync(':memory:')
  initializeDatabase(legacy)
  legacy.exec(`DELETE FROM schema_migrations WHERE version IN (4, 5);
    INSERT INTO collections (id,name,is_trip) VALUES (1,'Trip',1);
    INSERT INTO markers (id,lat,lng,created_at,updated_at) VALUES (1,52,5,'2024-03-15T10:00:00.000Z','2024-03-15T10:00:00.000Z'),(2,52,5,'2024-03-15 09:00:00',NULL),(3,52,5,'2024-03-15 09:00:00',NULL);
    INSERT INTO marker_collections VALUES (2,1,1),(1,1,1),(3,1,2);`)
  initializeDatabase(legacy)
  assert.deepEqual(legacy.prepare('SELECT position FROM marker_collections ORDER BY marker_id').all().map(r => r.position), [1, null, 2])
  assert.deepEqual({ ...legacy.prepare('SELECT created_at, updated_at FROM markers WHERE id=1').get() }, { created_at: '2024-03-15 10:00:00', updated_at: '2024-03-15 10:00:00' })
  const indexes = legacy.prepare("SELECT name FROM sqlite_master WHERE type='index'").all().map(r => r.name)
  for (const name of ['marker_collections_collection', 'marker_categories_category', 'marker_persons_person', 'trip_waypoints_from', 'trip_waypoints_to', 'persons_address_marker']) assert.ok(indexes.includes(name), name)
  legacy.close()
})

test('backup restore type-checks every group field, defaults timestamps and colors, and accepts marker-only backups', async () => {
  const base = { type: 'backup', version: 2, markers: [{ id: 1, lat: 52, lng: 5, label: 'Only' }] }
  for (const extra of [
    { persons: [{ id: 1, name: 'X', first_name: { bad: true } }] },
    { persons: [{ id: 1, name: 'X', last_name: 5 }] },
    { collections: [{ id: 1, name: 'X', description: ['bad'] }] },
    { categories: [{ id: 1, name: 'X', created_at: { bad: true } }] },
    { markers: [{ ...base.markers[0], updated_at: 7 }] },
  ]) assert.equal((await request('backup/restore', 'POST', { ...base, ...extra })).status, 400, JSON.stringify(extra))

  assert.equal((await request('backup/restore', 'POST', base)).status, 200)
  const restored = await request('backup/restore', 'POST', { ...base, markers: [{ id: 1, lat: 52, lng: 5, label: 'Old', color: '', created_at: '2020-01-01T10:00:00Z' }, { id: 2, lat: 52, lng: 5, label: 'Undated' }],
    categories: [{ id: 1, name: 'Cat', color: '' }], collections: [{ id: 1, name: 'Col', color: '' }], persons: [{ id: 1, name: 'Per', color: '' }] })
  assert.equal(restored.status, 200)
  const markers = (await request('markers')).data
  assert.deepEqual(markers.map(m => m.label), ['Undated', 'Old'])
  assert.equal(markers[1].created_at, '2020-01-01 10:00:00')
  assert.match(markers[0].created_at, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  assert.equal(markers[1].color, null)
  for (const [path, color] of [['categories', '#3b82f6'], ['collections', '#10b981'], ['persons', '#8b5cf6']]) {
    const [group] = (await request(path)).data
    assert.equal(group.color, color)
    assert.match(group.created_at, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  }
})

test('reset-password sets the new password directly and signs out every device', async () => {
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const { fileURLToPath } = await import('node:url')
  const { spawnSync } = await import('node:child_process')
  const { createUserStore } = await import('../kit/users.js')
  const { createAuth } = await import('../kit/auth.js')
  const dir = mkdtempSync(join(tmpdir(), 'fernweh-reset-'))
  const file = join(dir, 'mapper.db')
  try {
    const setup = new DatabaseSync(file)
    initializeDatabase(setup)
    setup.prepare("INSERT INTO users (password_hash, session_version) VALUES ('old-hash', 'old-version')").run()
    setup.close()
    const script = fileURLToPath(new URL('../reset-password.js', import.meta.url))
    const run = (input, args = []) => spawnSync(process.execPath, ['--no-warnings', script, ...args], { input, env: { ...process.env, MAPPER_DB_PATH: file, ADMIN_USER: '', AUTH_PROXY_SECRET: '' }, encoding: 'utf8' })
    assert.equal(run('short\n').status, 1)
    const result = run('a brand new password\n')
    assert.equal(result.status, 0, result.stderr)
    const check = new DatabaseSync(file)
    const store = createUserStore(check)
    const user = store.getUserByName('admin')
    assert.equal(user.session_version, 1, 'every device signed out')
    assert.ok(await createAuth({ users: store, cookie: 'x' }).login('admin', 'a brand new password', '1.1.1.1'))
    assert.equal(run('another password\n', ['anna']).status, 0)
    assert.ok(store.getUserByName('anna'), 'a named account that is not there is made')
    check.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('Google Maps short links are expanded on Google hosts only; other hosts are never requested', async () => {
  const requested = []
  const nativeFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith(origin)) return nativeFetch(url, init)
    requested.push(String(url))
    if (String(url) === 'https://maps.app.goo.gl/consent') return new Response(null, { status: 302, headers: { Location: 'https://consent.google.com/m?continue=https://www.google.com/maps/place/Cafe/@52,5,17z&gl=NL' } })
    if (String(url) === 'https://maps.app.goo.gl/elsewhere') return new Response(null, { status: 302, headers: { Location: 'https://example.com/maps' } })
    if (String(url) === 'https://maps.app.goo.gl/gone') return new Response('Dynamic Link Not Found', { status: 400 })
    return new Response(null, { status: 302, headers: { Location: 'https://www.google.com/maps/place/Naka+Sushi/data=!3d35.83!4d139.64' } })
  }
  const resolve = (url) => request('links/google-maps?url=' + encodeURIComponent(url))
  try {
    assert.deepEqual((await resolve('https://maps.app.goo.gl/abc')).data, { url: 'https://www.google.com/maps/place/Naka+Sushi/data=!3d35.83!4d139.64' })
    assert.deepEqual((await resolve('https://maps.app.goo.gl/consent')).data, { url: 'https://www.google.com/maps/place/Cafe/@52,5,17z' })
    assert.equal((await resolve('https://www.google.de/maps/@52,5,15z')).data.url, 'https://www.google.de/maps/@52,5,15z')
    assert.equal((await resolve('https://maps.app.goo.gl/gone')).status, 404)
    assert.equal((await resolve('https://maps.app.goo.gl/elsewhere')).status, 400)
    for (const url of ['https://example.com/x', 'http://127.0.0.1:3000/api/backup', 'https://www.google.com/search?q=x', 'not a url']) {
      assert.equal((await resolve(url)).status, 400, url)
    }
    assert.deepEqual(requested, ['https://maps.app.goo.gl/abc', 'https://maps.app.goo.gl/consent', 'https://maps.app.goo.gl/gone', 'https://maps.app.goo.gl/elsewhere'])
    assert.equal((await request('links/google-maps?url=x', 'GET', undefined, 'bad-token')).status, 401)
  } finally { globalThis.fetch = nativeFetch }
})
