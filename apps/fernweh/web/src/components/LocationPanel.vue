<template>
  <Transition name="panel">
    <div v-if="open" class="location-panel" :class="{ 'is-poi': isPoi }">
      <div class="panel-header">
        <div class="header-main">
          <h2>{{ loading ? t('place.lookingUp') : (displayTitle || t('place.location')) }}</h2>
          <div v-if="!loading && categoryLabel" class="category-badge">
            <span>{{ categoryIcon }}</span>
            {{ categoryLabel }}
          </div>
          <div v-else-if="!loading && hint" class="category-badge">{{ t('place.fromGoogle') }}</div>
        </div>
        <button class="close-btn" @click="$emit('close')">✕</button>
      </div>

      <div class="panel-body">
        <div v-if="loading" class="loading">
          <span class="spinner" />
          {{ t('place.fetching') }}
        </div>

        <div v-else class="info-rows">
          <div v-if="hint?.approximate" class="panel-warning">
            <span class="panel-warning-icon">⚠</span>
            <span>{{ t('place.approximate') }}</span>
          </div>

          <!-- Address lookup failed (Nominatim unreachable) -->
          <div v-if="locationError" class="panel-warning">
            <span class="panel-warning-icon">⚠</span>
            <span>{{ locationError }}</span>
          </div>

          <!-- POI-specific rich fields -->
          <template v-if="isPoi">
            <div v-if="cuisine" class="info-row">
              <span class="info-label">{{ t('place.cuisine') }}</span>
              <span class="info-value">{{ cuisine }}</span>
            </div>
            <div v-if="openingHours" class="info-row">
              <span class="info-label">{{ t('place.hours') }}</span>
              <span class="info-value">{{ openingHours }}</span>
            </div>
            <div v-if="safePhone" class="info-row">
              <span class="info-label">{{ t('place.phone') }}</span>
              <a class="info-value info-link" :href="`tel:${safePhone}`">{{ safePhone }}</a>
            </div>
            <div v-if="safeWebsite" class="info-row">
              <span class="info-label">{{ t('place.website') }}</span>
              <a class="info-value info-link" :href="safeWebsite" target="_blank" rel="noopener noreferrer">{{ websiteDisplay }}</a>
            </div>
          </template>

          <!-- Address fields (always shown) -->
          <div v-if="streetLine" class="info-row">
            <span class="info-label">{{ t('place.street') }}</span>
            <span class="info-value">{{ streetLine }}</span>
          </div>
          <div v-if="cityLine" class="info-row">
            <span class="info-label">{{ t('place.city') }}</span>
            <span class="info-value">{{ cityLine }}</span>
          </div>
          <div v-if="countryLine" class="info-row">
            <span class="info-label">{{ t('place.country') }}</span>
            <span class="info-value">{{ countryLine }}</span>
          </div>
          <div v-if="!streetLine && !cityLine && info?.display_name && !isPoi" class="info-row">
            <span class="info-label">{{ t('place.area') }}</span>
            <span class="info-value">{{ info.display_name }}</span>
          </div>
          <div class="info-row">
            <span class="info-label">{{ t('place.coords') }}</span>
            <span class="info-value mono">{{ latStr }}, {{ lngStr }}</span>
          </div>

          <!-- Overpass failed (all mirrors busy/unreachable) -->
          <div v-if="poiError && !poiLoading && !isPoi" class="panel-warning">
            <span class="panel-warning-icon">⚠</span>
            <span>{{ poiError }}</span>
          </div>

          <!-- Inline hint while Overpass is still resolving -->
          <div v-if="(poiLoading || progressVisible) && !isPoi && !poiError" class="poi-checking">
            <span>
              {{ t('place.checking') }}
              <span v-if="poiElapsed >= 5" class="poi-elapsed">{{ poiElapsed }}s</span>
            </span>
            <span v-if="poiStatus" class="poi-status">{{ poiStatus }}</span>
            <div class="poi-progress-track">
              <div
                class="poi-progress-bar"
                :class="{ running: progressRunning }"
                :style="{ width: progressWidth }"
              />
            </div>
          </div>

          <!-- Alternative POI picker -->
          <div v-if="poiAlternatives.length > (isPoi ? 1 : 0)" class="alt-section">
            <button class="wrong-place-btn" type="button" @click="showAlternatives = !showAlternatives">
              {{ isPoi ? t('place.wrongPlace') : t('place.oneOfThese') }}
            </button>
            <div v-if="showAlternatives" class="alt-list">
              <button
                v-for="alt in poiAlternatives"
                :key="`${alt.osmType}/${alt.id}`"
                type="button"
                class="alt-item"
                :class="{ 'alt-item--active': poiData && alt.osmType === poiData.osmType && alt.id === poiData.id }"
                @click="emit('select-poi', alt); showAlternatives = false"
              >
                <span class="alt-name">{{ poiLabel(alt) }}</span>
                <span v-if="poiSubLabel(alt)" class="alt-sub">{{ poiSubLabel(alt) }}</span>
              </button>
              <button
                v-if="hint?.name && isPoi"
                type="button"
                class="alt-item"
                @click="emit('select-poi', null); showAlternatives = false"
              >
                <span class="alt-name">{{ t('place.noneOfThese') }}</span>
                <span class="alt-sub">{{ t('place.saveAs', { name: hint.name }) }}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <div class="panel-footer">
        <button
          class="btn-save"
          :disabled="loading || saving"
          @click="saveAsMarker"
        >
          {{ saving ? t('place.loadingDetails') : t('place.saveAsMarker') }}
        </button>
        <div class="footer-links">
          <a
            v-if="osmLink"
            :href="osmLink"
            target="_blank"
            rel="noopener"
            class="btn-link"
          >OSM ↗</a>
          <a
            :href="googleMapsLink"
            target="_blank"
            rel="noopener"
            class="btn-link"
          >Google Maps ↗</a>
        </div>
      </div>
    </div>
  </Transition>
</template>

<script setup>
import { computed, ref, watch, onUnmounted } from 'vue'
import { formatAddress, countryName, localCountryName } from '../utils/nominatim.js'
import { t } from '../i18n.js'

const props = defineProps({
  open: { type: Boolean, default: false },
  latlng: { type: Object, default: null },
  info: { type: Object, default: null },
  loading: { type: Boolean, default: false },
  poiData: { type: Object, default: null },
  poiLoading: { type: Boolean, default: false },
  poiAlternatives: { type: Array, default: () => [] },
  locationError: { type: String, default: null },
  poiError: { type: String, default: null },
  poiStatus: { type: String, default: null },
  // { name, approximate } of a place opened from a Google Maps link
  hint: { type: Object, default: null },
})

const emit = defineEmits(['close', 'save-as-marker', 'select-poi'])

const showAlternatives = ref(false)
const saving = ref(false)
let saveToken = 0
// Keyed on the location: the list also grows while a lookup is still running
watch(() => props.latlng, () => {
  showAlternatives.value = false
  saveToken++
  saving.value = false
})

// POI progress bar
const progressVisible = ref(false)
const progressRunning = ref(false)
const progressWidth = ref('0%')
let progressHideTimer = null

// Elapsed seconds while Overpass is slow, so it's visible the lookup is still going
const poiElapsed = ref(0)
let elapsedTimer = null

// Also keyed on latlng so a new click while still loading restarts the timer; stops once the panel closes.
watch(() => [props.poiLoading && props.open, props.latlng], ([loading]) => {
  clearTimeout(progressHideTimer)
  clearInterval(elapsedTimer)
  poiElapsed.value = 0
  if (loading) {
    const start = Date.now()
    elapsedTimer = setInterval(() => {
      poiElapsed.value = Math.floor((Date.now() - start) / 1000)
    }, 1000)
    progressVisible.value = true
    progressRunning.value = false
    progressWidth.value = '0%'
    setTimeout(() => {
      if (props.poiLoading && props.open) {
        progressRunning.value = true
        progressWidth.value = '85%'
      }
    }, 30)
  } else {
    progressRunning.value = false
    progressWidth.value = '100%'
    progressHideTimer = setTimeout(() => { progressVisible.value = false }, 350)
  }
})

onUnmounted(() => {
  clearTimeout(progressHideTimer)
  clearInterval(elapsedTimer)
})

function poiLabel(alt) {
  return alt.name || alt.categoryValue?.replace(/_/g, ' ') || alt.categoryKey || t('place.unknown')
}

function poiSubLabel(alt) {
  const type = alt.categoryValue?.replace(/_/g, ' ')
  const key = alt.categoryKey
  if (alt.name && type && type !== alt.name.toLowerCase()) return `${key} · ${type}`
  if (!alt.name && type) return null
  return key || null
}

const TYPE_ICONS = {
  restaurant: '🍽', cafe: '☕', bar: '🍺', pub: '🍺', fast_food: '🍔',
  hospital: '🏥', clinic: '🏥', pharmacy: '💊',
  school: '🎓', university: '🎓', college: '🎓', library: '📚',
  fuel: '⛽', parking: '🅿', bank: '🏦', atm: '💳',
  place_of_worship: '⛪',
  hotel: '🏨', hostel: '🏨', motel: '🏨', guest_house: '🏨',
  museum: '🏛', gallery: '🖼', attraction: '📍', viewpoint: '👁',
  park: '🌳', garden: '🌷', playground: '🎠', sports_centre: '🏋',
  peak: '⛰', beach: '🏖', water: '💧', wood: '🌲',
  supermarket: '🛒', mall: '🛍', bakery: '🥖', convenience: '🏪',
}

const CAT_ICONS = {
  amenity: '🏪', tourism: '📍', leisure: '🌳', natural: '🌿',
  shop: '🛍', highway: '🛣', historic: '🏛', landuse: '🏙',
  building: '🏢', waterway: '💧', railway: '🚂',
}

function fmt(s) { return s?.replace(/_/g, ' ') }
function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s }

const isPoi = computed(() => !!props.poiData)

const categoryIcon = computed(() => {
  if (props.poiData) {
    return TYPE_ICONS[props.poiData.categoryValue] || CAT_ICONS[props.poiData.categoryKey] || '📌'
  }
  if (!props.info) return null
  return TYPE_ICONS[props.info.type] || CAT_ICONS[props.info.category] || '📌'
})

const categoryLabel = computed(() => {
  if (props.poiData) {
    const cat = cap(fmt(props.poiData.categoryKey))
    const typ = cap(fmt(props.poiData.categoryValue))
    if (typ && typ.toLowerCase() !== cat?.toLowerCase()) return `${cat} · ${typ}`
    return cat
  }
  if (!props.info?.category) return null
  const cat = cap(fmt(props.info.category))
  const typ = cap(fmt(props.info.type))
  if (typ && typ.toLowerCase() !== cat.toLowerCase()) return `${cat} · ${typ}`
  return cat
})

const displayTitle = computed(() => {
  if (props.poiData?.name) return props.poiData.name
  if (props.hint?.name) return props.hint.name
  if (!props.info) return null
  return props.info.name || props.info.address?.road || null
})

// POI extra fields from Overpass tags
const cuisine = computed(() => {
  const c = props.poiData?.tags?.cuisine
  return c ? cap(fmt(c)) : null
})

const openingHours = computed(() => props.poiData?.tags?.opening_hours || null)

const phone = computed(() => {
  const tags = props.poiData?.tags
  return tags?.phone || tags?.['contact:phone'] || null
})

const safePhone = computed(() => {
  if (!phone.value) return null
  const stripped = phone.value.replace(/[^+\d\s\-()\u00a0]/g, '')
  return stripped || null
})

// OSM values may list several sites ("a;b") or omit the scheme ("www.example.com"); only http(s) is linked.
function safeWebsiteOf(tags) {
  const raw = (tags?.website || tags?.['contact:website'])?.split(';')[0].trim()
  if (!raw) return null
  const href = /^[a-z][a-z\d+.-]*:(?!\d)/i.test(raw) ? raw : `https://${raw}`
  try {
    const url = new URL(href)
    return (url.protocol === 'http:' || url.protocol === 'https:') ? href : null
  } catch {
    return null
  }
}

const safeWebsite = computed(() => safeWebsiteOf(props.poiData?.tags))

const websiteDisplay = computed(() => {
  if (!safeWebsite.value) return null
  try {
    const url = new URL(safeWebsite.value)
    const host = url.hostname.replace(/^www\./, '')
    return host.length > 30 ? host.slice(0, 30) + '…' : host
  } catch {
    return safeWebsite.value.slice(0, 30)
  }
})

// Address rows from Nominatim
const streetLine = computed(() => {
  const a = props.info?.address
  if (!a) return null
  const parts = [a.house_number, a.road].filter(Boolean)
  return parts.length ? parts.join(' ') : null
})

const cityLine = computed(() => {
  const a = props.info?.address
  if (!a) return null
  const city = a.city || a.town || a.village || a.hamlet || a.municipality
  const parts = [a.postcode, city].filter(Boolean)
  return parts.length ? parts.join(' ') : null
})

const countryLine = computed(() => localCountryName(props.info?.address))

const latStr = computed(() => props.latlng?.lat.toFixed(5) ?? '')
const lngStr = computed(() => props.latlng?.lng.toFixed(5) ?? '')

// External links
const osmLink = computed(() => {
  if (props.poiData) {
    const typeMap = { node: 'node', way: 'way', relation: 'relation' }
    const type = typeMap[props.poiData.osmType]
    if (type) return `https://www.openstreetmap.org/${type}/${props.poiData.id}`
  }
  return null
})

const googleMapsLink = computed(() => {
  if (!props.latlng) return null
  const addr = props.info?.display_name
  return addr
    ? `https://www.google.com/maps?q=${encodeURIComponent(addr)}`
    : `https://www.google.com/maps?q=${props.latlng.lat},${props.latlng.lng}`
})

// The details (website, Wikipedia, address) of a place found by Photon arrive about a second later.
// Saving closes the panel, which would cancel that lookup, so a quick save waits for it (bounded).
const DETAILS_WAIT_MS = 3000

function saveAsMarker() {
  const poi = props.poiData
  if (poi?.details) return saveAfterDetails(poi)
  emitSave(poi)
}

async function saveAfterDetails(poi) {
  const latlng = props.latlng
  const key = p => `${p.osmType}/${p.id}`
  const token = ++saveToken
  let timer
  saving.value = true
  const details = await Promise.race([poi.details, new Promise(resolve => { timer = setTimeout(resolve, DETAILS_WAIT_MS, null) })])
  clearTimeout(timer)
  if (token !== saveToken) return
  saving.value = false
  // Closed or another spot clicked meanwhile: that save no longer applies.
  if (!props.open || props.latlng !== latlng) return
  const current = props.poiData
  if (current && key(current) === key(poi) && !current.details) emitSave(current)
  else if (details) emitSave({ ...poi, tags: { ...details.tags, ...poi.tags }, address: details.address ?? poi.address })
  else emitSave(poi)
}

// A selected place is saved at its own position, with its website, Wikipedia article and, when it has
// one, its own address; without a place, the address already looked up for the clicked point is reused.
// Address and country together spare the marker form another (queued) Nominatim request.
function emitSave(poi) {
  const latlng = poi?.lat != null && poi?.lon != null ? { lat: poi.lat, lng: poi.lon } : props.latlng
  const prefill = {
    external_url: safeWebsiteOf(poi?.tags),
    wikipedia: poi?.tags?.wikipedia || (!poi && props.info?.extratags?.wikipedia) || null,
  }
  const info = props.info?.address
  if (poi?.address?.road) {
    prefill.address = formatAddress(poi.address) || null
    // A place's own tags rarely name the country; the clicked point is in the same one.
    prefill.country = countryName(poi.address) || countryName(info)
  } else if (!poi && info) {
    prefill.address = formatAddress(info) || null
    prefill.country = countryName(info)
  }
  emit('save-as-marker', { latlng, suggestedLabel: poi?.name || suggestedLabel.value, prefill })
}

const suggestedLabel = computed(() => {
  if (props.poiData?.name) return props.poiData.name
  if (props.hint?.name) return props.hint.name
  if (!props.info) return ''
  return props.info.name ||
    [props.info.address?.road, props.info.address?.city || props.info.address?.town]
      .filter(Boolean).join(', ') ||
    ''
})
</script>

<style scoped>
.location-panel {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 320px;
  background: var(--surface);
  box-shadow: 4px 0 24px rgba(0, 0, 0, 0.18);
  z-index: 1010;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

@media (max-width: 640px) {
  .location-panel {
    width: 100vw;
    padding-top: var(--sat, 0px);
  }
  .panel-footer {
    padding-bottom: calc(16px + var(--sab, 0px));
  }
}

/* Slide-in transition */
.panel-enter-active,
.panel-leave-active {
  transition: transform 0.22s ease;
}
.panel-enter-from,
.panel-leave-to {
  transform: translateX(-100%);
}

.panel-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  padding: 20px 16px 14px;
  border-bottom: 1px solid var(--border);
  gap: 8px;
}

.is-poi .panel-header {
  border-left: 3px solid var(--accent);
  padding-left: 13px;
}

.header-main {
  flex: 1;
  min-width: 0;
}

h2 {
  font-size: 17px;
  font-weight: 700;
  line-height: 1.3;
  margin-bottom: 6px;
  word-break: break-word;
}

.category-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 20px;
  padding: 2px 10px 2px 7px;
  font-size: 11px;
  font-weight: 600;
  color: var(--text-2);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.is-poi .category-badge {
  background: color-mix(in srgb, var(--accent) 12%, var(--surface));
  border-color: color-mix(in srgb, var(--accent) 30%, var(--border));
  color: var(--accent);
}

.close-btn {
  background: none;
  color: var(--text-2);
  padding: 4px 7px;
  font-size: 14px;
  border-radius: 4px;
  flex-shrink: 0;
}
.close-btn:hover { background: var(--surface-2); color: var(--text); }
.close-btn:active { background: var(--border); }

.panel-body {
  flex: 1;
  min-height: 0;
  padding: 16px;
  overflow-y: auto;
}

.loading {
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--text-2);
  font-size: 14px;
}

.spinner {
  display: inline-block;
  width: 16px;
  height: 16px;
  border: 2px solid var(--border);
  border-top-color: var(--accent);
  border-radius: 50%;
  animation: spin 0.7s linear infinite;
  flex-shrink: 0;
}

.poi-checking {
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 11px;
  color: var(--text-2);
  margin-top: 2px;
}

.poi-elapsed {
  margin-left: 4px;
  font-variant-numeric: tabular-nums;
  opacity: 0.75;
}

.poi-status {
  color: var(--warn);
}

.panel-warning {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 9px 11px;
  border-radius: var(--radius);
  background: color-mix(in srgb, #e0a800 14%, var(--surface));
  border: 1px solid color-mix(in srgb, #e0a800 35%, var(--border));
  color: var(--text);
  font-size: 12.5px;
  line-height: 1.4;
}

.panel-warning-icon {
  flex-shrink: 0;
  color: #e0a800;
  font-size: 13px;
  line-height: 1.4;
}

.poi-progress-track {
  height: 3px;
  background: var(--border);
  border-radius: 1.5px;
  overflow: hidden;
}

.poi-progress-bar {
  height: 100%;
  background: var(--accent);
  border-radius: 1.5px;
  width: 0%;
  transition: width 0.3s ease;
}

.poi-progress-bar.running {
  transition: width 8s cubic-bezier(0.05, 0.5, 0.4, 1);
}

@keyframes spin { to { transform: rotate(360deg); } }

.info-rows {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.info-row {
  display: flex;
  gap: 12px;
  font-size: 14px;
  line-height: 1.4;
}

.info-label {
  color: var(--text-2);
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  /* Room for the longest label, German „Koordinaten“ */
  width: 92px;
  flex-shrink: 0;
  padding-top: 1px;
}

.info-value {
  color: var(--text);
  flex: 1;
  min-width: 0;
}

.info-link {
  color: var(--accent);
  text-decoration: none;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.info-link:hover { text-decoration: underline; }

.mono {
  font-family: monospace;
  font-size: 13px;
  color: var(--text-2);
}

.panel-footer {
  padding: 12px 16px 16px;
  border-top: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.btn-save {
  width: 100%;
  background: var(--accent);
  color: var(--accent-text);
  font-weight: 600;
  font-size: 14px;
  padding: 10px;
  border-radius: 999px;
  border: none;
}
.btn-save:hover:not(:disabled) { background: var(--accent-hover); }
.btn-save:active:not(:disabled) { opacity: 0.85; }
.btn-save:disabled { opacity: 0.5; cursor: default; }

.footer-links {
  display: flex;
  gap: 8px;
}

.btn-link {
  flex: 1;
  text-align: center;
  padding: 7px 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-2);
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  text-decoration: none;
}
.btn-link:hover { color: var(--text); background: var(--surface); }

/* ── Alternative POI picker ── */
.alt-section {
  margin-top: 10px;
  border-top: 1px solid var(--border);
  padding-top: 8px;
}

.wrong-place-btn {
  background: none;
  border: none;
  padding: 0;
  font-size: 12px;
  color: var(--text-2);
  cursor: pointer;
  text-decoration: underline;
  text-underline-offset: 2px;
}
.wrong-place-btn:hover { color: var(--text); }

.alt-list {
  margin-top: 6px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.alt-item {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1px;
  width: 100%;
  padding: 6px 8px;
  border-radius: 6px;
  background: none;
  border: 1px solid transparent;
  text-align: left;
  cursor: pointer;
  transition: background 0.12s;
}
.alt-item:hover { background: var(--surface-2); }
.alt-item--active {
  background: color-mix(in srgb, var(--accent) 10%, var(--surface));
  border-color: color-mix(in srgb, var(--accent) 30%, var(--border));
}

.alt-name {
  font-size: 13px;
  font-weight: 500;
  color: var(--text);
  line-height: 1.3;
}

.alt-sub {
  font-size: 11px;
  color: var(--text-2);
  text-transform: capitalize;
}
</style>
