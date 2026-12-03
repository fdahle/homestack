// Start's search (GET /api/link/search?q=, utils/today.js), against the real app with a link token
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'

const TOKEN = 'c'.repeat(64)
process.env.MAPPER_DB_PATH = ':memory:'
process.env.PORT = '0'
process.env.LINK_TOKEN = TOKEN
// The app logs only the message of a refused query then
process.env.NODE_ENV = 'production'
delete process.env.AUTH_PROXY_SECRET
delete process.env.STAMMTISCH_URL
const { server } = await import('../server.js')
const { default: db } = await import('../db.js')
const { startSearch } = await import('../utils/today.js')

const collection = (name, start = null, end = null) => Number(db.prepare('INSERT INTO collections (name, start_date, end_date, description) VALUES (?, ?, ?, ?)').run(name, start, end, 'private note').lastInsertRowid)
const marker = (label, address = null, country = null) => Number(db.prepare('INSERT INTO markers (lat, lng, label, address, country, description) VALUES (48.1, 11.5, ?, ?, ?, ?)').run(label, address, country, 'private note').lastInsertRowid)

let base
before(async () => {
  if (!server.listening) await new Promise((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${server.address().port}`
})
after(async () => { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)) })

const ask = (q, token = TOKEN) => fetch(`${base}/api/link/search${q}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })

const muenchen = collection('München 2027', '2027-03-01', '2027-03-05')
const wishes = collection('Wünsche in München')
const day = collection('Ausflug nach Münster', '2027-05-01', null)
const hofbraeu = marker('Hofbräuhaus München', 'Platzl 9, 80331 München', 'Deutschland')
const noName = marker(null, 'Münchner Straße 3, Freising', 'Deutschland')
const elsewhere = marker('Biergarten', 'Leopoldstraße 1, München', null)
const gone = marker('Münchner Freiheit', null, null)
db.prepare("INSERT INTO deleted_markers (id, label, deleted_at, snapshot) VALUES (?, ?, datetime('now'), '{}')").run(gone, 'Münchner Freiheit')
db.prepare('DELETE FROM markers WHERE id = ?').run(gone)

test('trips, collections and places: the name starts before a word, before inside, before the address', () => {
  const { hits, more } = startSearch(db, 'munch')
  assert.deepEqual(hits.map((h) => [h.kind, h.title]), [
    ['trip', 'München 2027'], ['place', 'Münchner Straße 3, Freising'],
    ['collection', 'Wünsche in München'], ['place', 'Hofbräuhaus München'],
    ['place', 'Biergarten'],
  ])
  assert.equal(more, 0)
  assert.deepEqual(hits[0], { id: `c${muenchen}`, title: 'München 2027', detail: '2027-03-01 – 2027-03-05', path: `/?collection=${muenchen}`, kind: 'trip' })
  assert.deepEqual(hits[1], { id: `m${noName}`, title: 'Münchner Straße 3, Freising', detail: 'Deutschland', path: `/?marker=${noName}`, kind: 'place' })
  assert.deepEqual(hits[2], { id: `c${wishes}`, title: 'Wünsche in München', detail: '', path: `/?collection=${wishes}`, kind: 'collection' })
  assert.deepEqual(hits[3], { id: `m${hofbraeu}`, title: 'Hofbräuhaus München', detail: 'Platzl 9, 80331 München', path: `/?marker=${hofbraeu}`, kind: 'place' })
  assert.equal(hits[4].path, `/?marker=${elsewhere}`)
  assert.ok(!JSON.stringify(hits).includes('private note'))
  assert.ok(!JSON.stringify(hits).includes('48.1'))
})

test('case, accents and umlauts aside; a deleted place is never found', () => {
  assert.deepEqual(startSearch(db, 'MUNSTER').hits.map((h) => [h.title, h.detail]), [['Ausflug nach Münster', '2027-05-01']])
  assert.equal(startSearch(db, 'munster').hits[0].id, `c${day}`)
  assert.deepEqual(startSearch(db, 'leopoldstrasse').hits.map((h) => h.title), ['Biergarten'])
  assert.deepEqual(startSearch(db, 'hofbrau').hits.map((h) => h.title), ['Hofbräuhaus München'])
  assert.deepEqual(startSearch(db, 'freiheit'), { hits: [], more: 0 })
})

test('over HTTP: the token, 6 hits and the rest counted, and 2 to 100 characters', async () => {
  for (let i = 0; i < 9; i++) marker(`Strand ${i}`)
  const res = await ask('?q=strand')
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('cache-control'), 'no-store')
  const body = await res.json()
  assert.equal(body.hits.length, 6)
  assert.equal(body.more, 3)
  assert.equal(new Set(body.hits.map((h) => h.id)).size, 6)
  for (const q of ['', '?q=', '?q=s', '?q=%20s%20', `?q=${'x'.repeat(101)}`]) {
    const bad = await ask(q)
    assert.equal(bad.status, 400, q)
    assert.deepEqual(await bad.json(), { error: 'bad_query' })
  }
  assert.equal((await ask('?q=strand', null)).status, 401)
  assert.equal((await ask('?q=strand', 'wrong')).status, 401)
})
