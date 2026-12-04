import { ref, watch } from 'vue'
import L from 'leaflet'
import { apiJson } from '../api.js'
import { currentSettings } from '../utils/settings.js'
import { t } from '../i18n.js'

// Relatives from Stammbaum as a layer on the map (server/utils/stammbaum.js), switched on in the
// settings (this device). Read-only: small brown dots, one per place, listing who lived there,
// each with a link back to Stammbaum. While the server still looks places up, it asks again.
const COLOR = '#7a4e2d' // Stammbaum's brown
const RETRY_MS = 20_000
const MAX_RETRIES = 15

// Whether Stammbaum is linked at all (the settings row shows only then)
export const familyStatus = ref(null)
export async function loadFamilyStatus() {
  try { familyStatus.value = await apiJson('/api/stammbaum/status') } catch { familyStatus.value = { enabled: false } }
  return familyStatus.value
}

const escapeHtml = (value) => String(value ?? '').replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&#39;', '"': '&quot;' }[c]))

// Relatives at the same spot go into one dot
export function familySpots(relatives) {
  const spots = new Map()
  for (const r of relatives) {
    const key = `${r.lat.toFixed(4)},${r.lng.toFixed(4)}`
    if (!spots.has(key)) spots.set(key, { lat: r.lat, lng: r.lng, place: r.place, people: [] })
    spots.get(key).people.push(r)
  }
  return [...spots.values()]
}

function popupHtml(spot) {
  const people = spot.people.map((p) => {
    const name = `${escapeHtml(p.name)}${p.years ? ` <span class="family-years">${escapeHtml(p.years)}</span>` : ''}`
    return `<li>${p.url ? `<a href="${escapeHtml(p.url)}" target="_blank" rel="noopener">${name}</a>` : name}</li>`
  }).join('')
  return `<div class="family-popup"><strong>${escapeHtml(spot.place)}</strong><ul>${people}</ul><small>${escapeHtml(t('family.from'))}</small></div>`
}

export function useFamilyLayer(getMap) {
  const error = ref('')
  let layer = null
  let timer = null
  let retries = 0
  let token = 0

  function clear() {
    clearTimeout(timer)
    layer?.remove()
    layer = null
  }

  async function load() {
    const mine = ++token
    clear()
    error.value = ''
    if (!currentSettings.value.showFamily || !getMap()) return
    let data
    try { data = await apiJson('/api/stammbaum') } catch (err) {
      if (mine === token) error.value = err.message
      return
    }
    if (mine !== token || !data?.enabled || !getMap()) return
    layer = L.layerGroup(familySpots(data.relatives).map((spot) => L.circleMarker([spot.lat, spot.lng], {
      radius: 6, color: '#fff', weight: 1.5, fillColor: COLOR, fillOpacity: 0.9,
    }).bindPopup(popupHtml(spot)).bindTooltip(spot.people.map((p) => p.name).join(', ')))).addTo(getMap())
    if (data.pending && retries < MAX_RETRIES) {
      retries++
      timer = setTimeout(load, RETRY_MS)
    }
  }

  watch(() => currentSettings.value.showFamily, () => { retries = 0; load() })

  function dispose() {
    token++
    clear()
  }

  return { familyError: error, loadFamily: load, disposeFamily: dispose }
}
