// Places saved twice (views/settings/DuplicatesSettings.vue): two places are the same when they lie
// within 30 m of each other, or within 300 m with the same name (case, accents and punctuation
// aside), as an import or a second "save" leaves them. Groups of two or more, the largest first.
import { ref } from 'vue'
import { haversineMeters } from './trip.js'

const NEAR = 30
const SAME_NAME = 300
const CELL = 0.003 // degrees of latitude, about 330 m: neighbours are found in the 3 × 3 cells around

export const nameKey = (label) => String(label ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/ß/g, 'ss').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

// The group of places shown together: its ids sorted, so a dismissed group can be remembered
export const groupKey = (group) => group.map((m) => m.id).sort((a, b) => a - b).join('-')

export function findDuplicates(markers) {
  const cells = new Map()
  const cellOf = (m) => [Math.floor(m.lat / CELL), Math.floor(m.lng / (CELL / Math.max(0.1, Math.cos((m.lat * Math.PI) / 180))))]
  for (const m of markers) {
    const key = cellOf(m).join(',')
    if (!cells.has(key)) cells.set(key, [])
    cells.get(key).push(m)
  }
  // Union–find over the pairs that count as the same place
  const parent = new Map(markers.map((m) => [m.id, m.id]))
  const find = (id) => {
    while (parent.get(id) !== id) {
      parent.set(id, parent.get(parent.get(id)))
      id = parent.get(id)
    }
    return id
  }
  const names = new Map(markers.map((m) => [m.id, nameKey(m.label)]))
  for (const m of markers) {
    const [y, x] = cellOf(m)
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (const other of cells.get(`${y + dy},${x + dx}`) ?? []) {
          if (other.id <= m.id) continue
          const d = haversineMeters(m, other)
          const sameName = names.get(m.id) && names.get(m.id) === names.get(other.id)
          if (d <= NEAR || (sameName && d <= SAME_NAME)) parent.set(find(other.id), find(m.id))
        }
      }
    }
  }
  const groups = new Map()
  for (const m of markers) {
    const root = find(m.id)
    if (!groups.has(root)) groups.set(root, [])
    groups.get(root).push(m)
  }
  return [...groups.values()]
    .filter((g) => g.length > 1)
    .map((g) => g.sort((a, b) => a.id - b.id))
    .sort((a, b) => b.length - a.length || a[0].id - b[0].id)
}

// Groups said to be different places, remembered on this device (Settings → Duplicate places)
const DISMISSED = 'fernweh.notDuplicates'
const readDismissed = () => {
  try { return new Set(JSON.parse(globalThis.localStorage?.getItem(DISMISSED) || '[]')) } catch { return new Set() }
}
export const dismissedDuplicates = ref(readDismissed())
export function keepApart(group) {
  dismissedDuplicates.value = new Set([...dismissedDuplicates.value, groupKey(group)])
  try { globalThis.localStorage?.setItem(DISMISSED, JSON.stringify([...dismissedDuplicates.value])) } catch { /* private mode: for this visit */ }
}
export const openDuplicates = (markers) => findDuplicates(markers).filter((g) => !dismissedDuplicates.value.has(groupKey(g)))
