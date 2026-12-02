<template>
  <div class="overlay" @mousedown="onOverlayMousedown" @click="onOverlayClick">
    <div ref="dialogEl" class="modal" role="dialog" aria-modal="true" aria-labelledby="stats-modal-title" tabindex="-1">
      <div class="modal-header">
        <h2 id="stats-modal-title">{{ t('stats.title') }}</h2>
        <button class="close-btn" :aria-label="t('close')" @click="requestClose"><AppIcon name="close" /></button>
      </div>

      <div class="modal-body">
        <div class="stat-row">
          <span class="stat-label">{{ t('stats.total') }}</span>
          <span class="stat-value">{{ stats.total }}</span>
        </div>
        <div class="stat-row">
          <span class="stat-label">{{ t('stats.visited') }}</span>
          <span class="stat-value">{{ stats.visited }}</span>
        </div>
        <div class="stat-row">
          <span class="stat-label">{{ t('stats.notVisited') }}</span>
          <span class="stat-value">{{ stats.unvisited }}</span>
        </div>
        <div v-if="stats.visited > 0" class="stat-row">
          <span class="stat-label">
            {{ t('stats.countriesVisited') }}
            <span v-if="geocoding" class="geocoding-hint">{{ t('stats.lookingUp', { n: geocodeRemaining }) }}</span>
          </span>
          <span class="stat-value">{{ stats.countriesVisited }}</span>
        </div>

        <template v-if="stats.byCategory.length">
          <div class="stat-divider" />
          <div class="stat-section-label">{{ t('stats.byCategory') }}</div>
          <div v-for="row in stats.byCategory" :key="row.name" class="stat-row">
            <span class="stat-label">
              <span class="dot" :style="{ background: row.color }" />
              {{ row.name }}
            </span>
            <span class="stat-value-group">
              <span class="stat-value">{{ row.total }}</span>
              <span v-if="stats.visited > 0" class="stat-sub">
                {{ t('stats.visitedCount', { n: row.visited }) }}
                <span class="stat-pct">{{ t('stats.pct', { n: pct(row.visited, row.total) }) }}</span>
              </span>
            </span>
          </div>
        </template>

        <template v-if="stats.byCollection.length">
          <div class="stat-divider" />
          <div class="stat-section-label">{{ t('stats.byCollection') }}</div>
          <div v-for="row in stats.byCollection" :key="row.name" class="stat-row">
            <span class="stat-label">
              <span class="dot" :style="{ background: row.color }" />
              {{ row.name }}
            </span>
            <span class="stat-value-group">
              <span class="stat-value">{{ row.total }}</span>
              <span v-if="stats.visited > 0" class="stat-sub">
                {{ t('stats.visitedCount', { n: row.visited }) }}
                <span class="stat-pct">{{ t('stats.pct', { n: pct(row.visited, row.total) }) }}</span>
              </span>
            </span>
          </div>
        </template>

        <p v-if="!stats.total" class="empty">{{ t('stats.empty') }}</p>
      </div>
    </div>
  </div>
</template>

<script>
// Background country lookups are shared across openings of this modal and capped per opening.
const MAX_LOOKUPS_PER_OPEN = 50
const attempted = new Set()
let lookupRunning = false
</script>

<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useMarkersStore } from '../stores/markers.js'
import { reverseGeocode, countryName } from '../utils/nominatim.js'
import AppIcon from './AppIcon.vue'
import { useDialog } from '../composables/useDialog.js'
import { t } from '../i18n.js'

const emit = defineEmits(['close'])
const dialogEl = ref(null)
const { requestClose, onOverlayMousedown, onOverlayClick } = useDialog(dialogEl, { close: () => emit('close') })

const markersStore = useMarkersStore()
const geocoding = ref(false)
const geocodeRemaining = ref(0)

const stats = computed(() => {
  const markers = markersStore.items
  const visited = markers.filter((m) => m.visited_at).length

  const visitedCountries = new Set(
    markers.filter((m) => m.visited_at && m.country).map((m) => m.country)
  )

  const catMap = {}
  const collectionMap = {}
  for (const m of markers) {
    for (const c of m.categories ?? []) {
      if (!catMap[c.id]) catMap[c.id] = { name: c.name, color: c.color, total: 0, visited: 0 }
      catMap[c.id].total++
      if (m.visited_at) catMap[c.id].visited++
    }
    for (const c of m.collections ?? []) {
      if (!collectionMap[c.id]) collectionMap[c.id] = { name: c.name, color: c.color, total: 0, visited: 0 }
      collectionMap[c.id].total++
      if (m.visited_at) collectionMap[c.id].visited++
    }
  }

  return {
    total: markers.length,
    visited,
    unvisited: markers.length - visited,
    countriesVisited: visitedCountries.size,
    byCategory: Object.values(catMap).sort((a, b) => b.total - a.total),
    byCollection: Object.values(collectionMap).sort((a, b) => b.total - a.total),
  }
})

function pct(n, total) {
  if (!total) return 0
  return Math.round((n / total) * 100)
}

const controller = new AbortController()
onUnmounted(() => controller.abort())

onMounted(async () => {
  if (lookupRunning) return
  const toGeocode = markersStore.items
    .filter((m) => m.visited_at && !m.country && !attempted.has(m.id))
    .slice(0, MAX_LOOKUPS_PER_OPEN)
  if (!toGeocode.length) return
  lookupRunning = true
  geocoding.value = true
  geocodeRemaining.value = toGeocode.length
  try {
    for (const m of toGeocode) {
      attempted.add(m.id)
      let country = null
      try {
        country = countryName((await reverseGeocode(m.lat, m.lng, { zoom: 3, addressdetails: 1 }, { signal: controller.signal }))?.address)
      } catch {
        if (controller.signal.aborted) return
      }
      // Places without a country (e.g. at sea) stay unset and are not retried this session.
      if (country) {
        try { await markersStore.patchCountry(m.id, country) }
        catch { return } // most likely the write rate limit: never compete with the user's own edits
      }
      geocodeRemaining.value--
    }
  } finally {
    lookupRunning = false
    geocoding.value = false
  }
})
</script>

<style scoped>
.overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.4);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 3000;
}

.modal {
  background: var(--surface);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-lg);
  width: 380px;
  max-width: calc(100vw - 32px);
  max-height: calc(100vh - 64px);
  max-height: calc(100dvh - 32px);
  display: flex;
  flex-direction: column;
}
.modal:focus { outline: none; }

.modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 20px 12px;
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}

h2 { font-size: 16px; font-weight: 700; }

.close-btn {
  background: none;
  color: var(--text-2);
  padding: 4px 8px;
  border-radius: 4px;
}
.close-btn:hover { background: var(--surface-2); }

.modal-body {
  padding: 16px 20px 20px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.stat-section-label {
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--text-2);
  margin-top: 6px;
  margin-bottom: 2px;
}

.stat-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  padding: 4px 0;
  gap: 8px;
}

.stat-label {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--text-2);
  flex-shrink: 0;
}

.stat-value {
  font-weight: 600;
  color: var(--text);
  font-variant-numeric: tabular-nums;
}

.stat-value-group {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  justify-content: flex-end;
}

.stat-sub {
  font-size: 12px;
  color: var(--text-2);
  font-variant-numeric: tabular-nums;
}

.stat-pct {
  color: var(--text-3, var(--text-2));
}

.stat-divider {
  height: 1px;
  background: var(--border);
  margin: 6px 0;
}

.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
  display: inline-block;
}

.geocoding-hint {
  font-size: 11px;
  color: var(--text-2);
  font-weight: 400;
  font-style: italic;
}

.empty {
  font-size: 13px;
  color: var(--text-2);
  text-align: center;
  padding: 20px 0;
}

@media (max-width: 640px) {
  .overlay { align-items: stretch; padding: 0; }
  .modal {
    width: 100vw;
    max-width: 100vw;
    height: 100dvh;
    max-height: 100dvh;
    border-radius: 0;
  }
  .modal-header { padding-top: calc(16px + var(--sat, 0px)); }
  .modal-body { padding-bottom: calc(16px + var(--sab, 0px)); }
}
</style>
