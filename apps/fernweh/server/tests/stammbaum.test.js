// Relatives from Stammbaum on the map's family layer, against a fake Stammbaum and geocoder
import test from 'node:test'
import assert from 'node:assert/strict'

process.env.MAPPER_DB_PATH = ':memory:'
const { createRelatives, relativesFrom, stammbaumConfig } = await import('../utils/stammbaum.js')

const config = { enabled: true, name: 'Stammbaum', url: 'http://stammbaum:3000', token: 't', publicUrl: 'https://family.example' }
const PEOPLE = [
  { id: 'anna', name: 'Anna  Weber', place: 'Kassel', years: '1931–2010', path: '/#/p/anna' },
  { id: 'otto', name: 'Otto', place: 'Atlantis', years: '1890', path: '/#/p/otto' },
  { id: 'ohne', name: 'Ohne Ort', place: '', path: '/#/p/ohne' },
  { id: 'emma', name: 'Emma', place: 'Kassel', path: 'javascript:alert(1)' },
]

test('relatives with a place come with their spot on the map and a link back; unknown places are counted', async () => {
  let asked = 0
  const fetch = async (url, init) => {
    asked++
    assert.equal(url, 'http://stammbaum:3000/api/link/places')
    assert.equal(init.headers.Authorization, 'Bearer t')
    return new Response(JSON.stringify({ people: PEOPLE }), { headers: { 'Content-Type': 'application/json' } })
  }
  const lookedUp = []
  const geocode = async (place) => { lookedUp.push(place); return place === 'Kassel' ? { lat: 51.31, lng: 9.49 } : null }
  let time = 0
  const relatives = createRelatives({ config, geocode, fetch, now: () => time })

  const first = await relatives()
  assert.deepEqual(first, {
    relatives: [
      { id: 'anna', name: 'Anna Weber', years: '1931–2010', place: 'Kassel', url: 'https://family.example/#/p/anna', lat: 51.31, lng: 9.49 },
      { id: 'emma', name: 'Emma', years: null, place: 'Kassel', url: null, lat: 51.31, lng: 9.49 },
    ],
    pending: 0,
    notFound: 1,
  })
  assert.deepEqual(lookedUp, ['Kassel', 'Atlantis']) // each place once
  await relatives()
  assert.equal(asked, 1) // asked again only after ten minutes
  time += 11 * 60_000
  await relatives()
  assert.equal(asked, 2)
})

test('slow lookups: the answer comes after a moment, with how many are still being looked up', async () => {
  const fetch = async () => new Response(JSON.stringify({ people: PEOPLE.slice(0, 2) }), { headers: { 'Content-Type': 'application/json' } })
  let release
  const geocode = (place) => (place === 'Kassel' ? Promise.resolve({ lat: 1, lng: 2 }) : new Promise((resolve) => { release = () => resolve(null) }))
  const relatives = createRelatives({ config, geocode, fetch })
  const early = await relatives({ waitMs: 20 })
  assert.equal(early.relatives.length, 1)
  assert.equal(early.pending, 1)
  release()
  const later = await relatives({ waitMs: 20 })
  assert.deepEqual([later.pending, later.notFound], [0, 1])
})

test('a broken answer is an error; without the link it is off', () => {
  assert.throws(() => relativesFrom({ nope: true }, null), /doesn’t understand/)
  assert.equal(stammbaumConfig({}).enabled, false)
  const shared = stammbaumConfig({ HOMESTACK_LINK_SECRET: 's'.repeat(64), HOMESTACK_APPS: 'stammbaum=https://family.example' })
  assert.deepEqual([shared.enabled, shared.url], [true, 'http://stammbaum:3000'])
})
