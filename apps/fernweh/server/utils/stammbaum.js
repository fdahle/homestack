// Relatives from Stammbaum (the homestack family tree) on the map, read-only: a layer you switch on,
// not places or persons of your own, so nothing here has to be kept in step or deleted.
//
// Stammbaum serves GET {STAMMBAUM_URL}/api/link/places with "Authorization: Bearer {STAMMBAUM_LINK_TOKEN}"
// (or the token both derive from HOMESTACK_LINK_SECRET) → { people: [{ id, name, place, years, path }] }:
// where each relative lives or lived, as written in the family file. Fernweh looks those places up
// with Nominatim (the shared, cached geocoder: one request a second), so the first time a big family
// takes a while; the answer says how many are still being looked up.
import { askLink, homestackApps, linkTarget } from '../kit/links.js'
import { defaultGeocoder } from './stammtisch.js'

const FRESH_MS = 10 * 60_000

export function stammbaumConfig(env = process.env) {
  const target = linkTarget('STAMMBAUM', 'Stammbaum', env)
  const listed = env === process.env ? homestackApps().find((a) => a.id === 'stammbaum')?.url : null
  const publicUrl = String(env.STAMMBAUM_PUBLIC_URL || '').trim().replace(/\/+$/, '') || listed || null
  return { ...target, publicUrl }
}

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()

// people: Stammbaum's answer → the relatives with a place, checked and trimmed
export function relativesFrom(people, publicUrl) {
  if (!Array.isArray(people)) throw new Error('Stammbaum sent an answer Fernweh doesn’t understand.')
  return people
    .filter((p) => p && (typeof p.id === 'string' || Number.isInteger(p.id)) && clean(p.name) && clean(p.place))
    .map((p) => ({
      id: String(p.id),
      name: clean(p.name).slice(0, 200),
      years: clean(p.years).slice(0, 40) || null,
      place: clean(p.place).slice(0, 300),
      url: publicUrl && typeof p.path === 'string' && p.path.startsWith('/') ? publicUrl + p.path : null,
    }))
}

// Asks Stammbaum (at most every 10 minutes) and looks the places up in the background.
// → { relatives: [{ id, name, years, place, url, lat, lng }], pending, notFound }
export function createRelatives({ config = stammbaumConfig(), geocode = defaultGeocoder(), fetch, now = Date.now } = {}) {
  let list = null
  let fetchedAt = 0
  let asking = null
  const found = new Map() // place → { lat, lng } | null
  let filling = null

  function fill() {
    filling ??= (async () => {
      for (const r of list ?? []) {
        if (found.has(r.place)) continue
        try { found.set(r.place, await geocode(r.place)) } catch { break } // Nominatim down: next time
      }
    })().finally(() => { filling = null })
    return filling
  }

  return async function relatives({ waitMs = 2_000 } = {}) {
    if (!list || now() - fetchedAt > FRESH_MS) {
      asking ??= askLink(config, '/api/link/places', { fetch }).then((data) => {
        list = relativesFrom(data?.people, config.publicUrl)
        fetchedAt = now()
      }).finally(() => { asking = null })
      await asking
    }
    // Places already known come back at once; new ones get a moment, the rest follow later
    await Promise.race([fill(), new Promise((resolve) => setTimeout(resolve, waitMs).unref?.())])
    const relatives = []
    let pending = 0
    let notFound = 0
    for (const r of list) {
      if (!found.has(r.place)) pending++
      else if (!found.get(r.place)) notFound++
      else relatives.push({ ...r, lat: found.get(r.place).lat, lng: found.get(r.place).lng })
    }
    return { relatives, pending, notFound }
  }
}

let shared = null
export const stammbaumRelatives = (options) => (shared ??= createRelatives())(options)
