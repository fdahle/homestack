// The numbers of the Stats window (components/StatsModal.vue): how many places, how many visited,
// the countries visited (with their places), the places visited by year, and per category and
// collection. visited_at is a date (a year, a month or a day) or 'yes' when the day isn't known.

const yearOf = (visited) => (/^\d{4}/.exec(visited ?? '')?.[0] ?? null)

export function placeStats(markers) {
  const visitedPlaces = markers.filter((m) => m.visited_at)
  const countries = new Map()
  const years = new Map()
  for (const m of visitedPlaces) {
    if (m.country) {
      const row = countries.get(m.country) ?? { name: m.country, ids: [] }
      row.ids.push(m.id)
      countries.set(m.country, row)
    }
    const year = yearOf(m.visited_at)
    if (year) {
      const row = years.get(year) ?? { year, ids: [] }
      row.ids.push(m.id)
      years.set(year, row)
    }
  }
  const groups = (key) => {
    const map = new Map()
    for (const m of markers) {
      for (const g of m[key] ?? []) {
        const row = map.get(g.id) ?? { id: g.id, name: g.name, color: g.color, total: 0, visited: 0 }
        row.total++
        if (m.visited_at) row.visited++
        map.set(g.id, row)
      }
    }
    return [...map.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
  }
  // The newest year first, and every year in between, so a gap shows as one (unless they lie
  // more than 30 years apart: then only the years with places)
  const known = [...years.keys()].map(Number).sort((a, b) => b - a)
  const span = known.length ? known[0] - known.at(-1) + 1 : 0
  const byYear = (span <= 30 ? Array.from({ length: span }, (_, i) => String(known[0] - i)) : known.map(String))
    .map((year) => years.get(year) ?? { year, ids: [] })
  return {
    total: markers.length,
    visited: visitedPlaces.length,
    unvisited: markers.length - visitedPlaces.length,
    countries: [...countries.values()].sort((a, b) => b.ids.length - a.ids.length || a.name.localeCompare(b.name)),
    byYear,
    undated: visitedPlaces.filter((m) => !yearOf(m.visited_at)).length,
    byCategory: groups('categories'),
    byCollection: groups('collections'),
  }
}
