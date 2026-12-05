// Pure helpers behind the Stats window, the duplicate finder and the trip order
import test from 'node:test'
import assert from 'node:assert/strict'
import { placeStats } from '../src/utils/stats.js'
import { findDuplicates, groupKey, nameKey } from '../src/utils/duplicates.js'
import { haversineMeters, optimizeOrder, stopDay } from '../src/utils/trip.js'

test('stats: visited countries with their places, visited by year with the gaps, groups by size', () => {
  const s = placeStats([
    { id: 1, visited_at: '2024-05-01', country: 'Portugal', categories: [{ id: 9, name: 'Stadt', color: '#111111' }], collections: [] },
    { id: 2, visited_at: '2024', country: 'Portugal', categories: [{ id: 9, name: 'Stadt', color: '#111111' }], collections: [{ id: 4, name: 'Reise', color: '#222222' }] },
    { id: 3, visited_at: '2021-07', country: 'Italien', categories: [], collections: [{ id: 4, name: 'Reise', color: '#222222' }] },
    { id: 4, visited_at: 'yes', country: null, categories: [], collections: [] },
    { id: 5, visited_at: null, country: 'Spanien', categories: [{ id: 9, name: 'Stadt', color: '#111111' }], collections: [] },
  ])
  assert.deepEqual([s.total, s.visited, s.unvisited, s.undated], [5, 4, 1, 1])
  assert.deepEqual(s.countries.map((c) => [c.name, c.ids]), [['Portugal', [1, 2]], ['Italien', [3]]])
  assert.deepEqual(s.byYear.map((y) => [y.year, y.ids.length]), [['2024', 2], ['2023', 0], ['2022', 0], ['2021', 1]])
  assert.deepEqual(s.byCategory, [{ id: 9, name: 'Stadt', color: '#111111', total: 3, visited: 2 }])
  assert.deepEqual(s.byCollection.map((c) => [c.id, c.total, c.visited]), [[4, 2, 2]])
  // Years far apart: only those with places
  assert.deepEqual(placeStats([{ id: 1, visited_at: '1950' }, { id: 2, visited_at: '2020' }]).byYear.map((y) => y.year), ['2020', '1950'])
})

test('duplicates: close together, or near with the same name; far apart or different names are not', () => {
  const places = [
    { id: 1, lat: 48.137154, lng: 11.576124, label: 'Marienplatz' },
    { id: 2, lat: 48.13716, lng: 11.57615, label: 'Rathaus' }, // 2 m away
    { id: 3, lat: 48.1385, lng: 11.5735, label: 'Frauenkirche' }, // 250 m away, another name
    { id: 4, lat: 48.1395, lng: 11.5740, label: 'Café Münchner Freiheit' },
    { id: 5, lat: 48.1405, lng: 11.5745, label: 'cafe munchner-freiheit' }, // 120 m, same name
    { id: 6, lat: 52.52, lng: 13.405, label: 'Marienplatz' }, // Berlin: same name, far away
  ]
  const groups = findDuplicates(places)
  assert.deepEqual(groups.map((g) => g.map((m) => m.id)), [[1, 2], [4, 5]])
  assert.equal(groupKey([{ id: 5 }, { id: 4 }]), '4-5')
  assert.equal(nameKey('Café  Münchner-Freiheit!'), 'cafe munchner freiheit')
  assert.deepEqual(findDuplicates([]), [])
})

test('trip order: the shortest way from the first stop, no crossing back', () => {
  // Along a line, given out of order: the first stays first, the rest follow along the line
  const line = [0, 3, 1, 4, 2].map((i) => ({ lat: 48, lng: 11 + i * 0.01 }))
  assert.deepEqual(optimizeOrder(line), [0, 2, 4, 1, 3])
  // A square visited crosswise becomes its edge
  const square = [{ lat: 0, lng: 0 }, { lat: 1, lng: 1 }, { lat: 0, lng: 1 }, { lat: 1, lng: 0 }]
  const order = optimizeOrder(square)
  const length = (o) => o.slice(1).reduce((sum, i, k) => sum + haversineMeters(square[o[k]], square[i]), 0)
  assert.equal(order[0], 0)
  assert.ok(length(order) < length([0, 1, 2, 3]))
  assert.deepEqual(optimizeOrder(square.slice(0, 2)), [0, 1])
  assert.equal(stopDay({ planned_at: '2026-05-03' }), '2026-05-03')
  assert.equal(stopDay({ planned_at: null, visited_at: '2025-08-14' }), '2025-08-14')
  assert.equal(stopDay({ planned_at: '2026-05', visited_at: 'yes' }), null)
})
