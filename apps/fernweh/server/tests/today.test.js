import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { initializeDatabase } from '../schema.js'
import { calendarBetween, calendarRange, startToday } from '../utils/today.js'

const db = new DatabaseSync(':memory:')
initializeDatabase(db)
const collection = (name, start, end) => Number(db.prepare('INSERT INTO collections (name, start_date, end_date) VALUES (?, ?, ?)').run(name, start, end).lastInsertRowid)
const marker = (label, planned, visited = null) => Number(db.prepare('INSERT INTO markers (lat, lng, label, planned_at, visited_at, description) VALUES (1, 2, ?, ?, ?, ?)').run(label, planned, visited, 'private note').lastInsertRowid)

const lisbon = collection('Lissabon', '2026-12-20', '2026-12-27')
collection('Gestern vorbei', '2026-11-20', '2026-12-02')
const now = collection('Läuft', '2026-12-01', '2026-12-05')
collection('Zu weit weg', '2027-06-01', '2027-06-10')
collection('Ein Tag', '2026-12-10', null)
collection('Ohne Datum', null, null)
db.prepare('INSERT INTO marker_collections (marker_id, collection_id) VALUES (?, ?)').run(marker('Pastéis', null), lisbon)
const cafe = marker('Café', '2026-12-04')
marker('Schon da gewesen', '2026-12-04', '2026-12-04')
marker('Vor zwei Wochen', '2026-11-19')
marker('Nächstes Jahr', '2027-03-01')

test('trips on now or within 60 days, soonest first; places planned around today, not visited', () => {
  const answer = startToday(db, '2026-12-03')
  assert.deepEqual(answer.trips.map((c) => c.name), ['Läuft', 'Ein Tag', 'Lissabon'])
  assert.equal(answer.trips[0].path, `/?collection=${now}`)
  assert.equal(answer.trips[1].end_date, '2026-12-10')
  assert.equal(answer.trips[2].places, 1)
  assert.deepEqual(answer.planned.map((m) => m.label), ['Café'])
  assert.equal(answer.planned[0].path, `/?marker=${cafe}`)
  assert.ok(!JSON.stringify(answer).includes('private note'))
})

test('the calendar: trips that overlap the range, places planned in it; ranges checked', () => {
  const { events } = calendarBetween(db, '2026-12-04', '2026-12-21')
  assert.deepEqual(events.map((e) => [e.kind, e.title]), [['trip', 'Läuft'], ['trip', 'Ein Tag'], ['trip', 'Lissabon'], ['place', 'Café'], ['place', 'Schon da gewesen']].filter(([, t]) => t !== 'Schon da gewesen'))
  assert.equal(events[0].end_date, '2026-12-05')
  assert.deepEqual(calendarRange({ from: '2026-12-01', to: '2026-12-31' }), { from: '2026-12-01', to: '2026-12-31' })
  for (const bad of [{}, { from: '2026-12-31', to: '2026-12-01' }, { from: '2026-01-01', to: '2026-12-31' }, { from: 'x', to: 'y' }]) assert.equal(calendarRange(bad), null)
})
