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

        <!-- Clicking a row shows its places on the map -->
        <template v-if="stats.visited > 0">
          <div class="stat-divider" />
          <div class="stat-section-label">
            {{ t('stats.countriesVisited') }} · {{ stats.countries.length }}
            <span v-if="geocoding" class="geocoding-hint">{{ t('stats.lookingUp', { n: geocodeRemaining }) }}</span>
          </div>
          <button v-for="row in stats.countries" :key="row.name" type="button" class="stat-row clickable" @click="showPlaces(row.ids)">
            <span class="stat-label">{{ row.name }}</span>
            <span class="stat-value">{{ row.ids.length }}</span>
          </button>
        </template>

        <template v-if="stats.byYear.length">
          <div class="stat-divider" />
          <div class="stat-section-label">{{ t('stats.byYear') }}</div>
          <button v-for="row in stats.byYear" :key="row.year" type="button" class="stat-row clickable year-row" :disabled="!row.ids.length" @click="showPlaces(row.ids)">
            <span class="stat-label year">{{ row.year }}</span>
            <span class="bar-track"><span class="bar" :style="{ width: `${(row.ids.length / maxPerYear) * 100}%` }" /></span>
            <span class="stat-value">{{ row.ids.length }}</span>
          </button>
          <p v-if="stats.undated" class="stat-sub undated">{{ t('stats.undated', { n: stats.undated }) }}</p>
        </template>

        <template v-if="stats.byCategory.length">
          <div class="stat-divider" />
          <div class="stat-section-label">{{ t('stats.byCategory') }}</div>
          <button v-for="row in stats.byCategory" :key="row.id" type="button" class="stat-row clickable" @click="showGroup('category', row.id)">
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
          </button>
        </template>

        <template v-if="stats.byCollection.length">
          <div class="stat-divider" />
          <div class="stat-section-label">{{ t('stats.byCollection') }}</div>
          <button v-for="row in stats.byCollection" :key="row.id" type="button" class="stat-row clickable" @click="showGroup('collection', row.id)">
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
          </button>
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
import { placeStats } from '../utils/stats.js'
import { t } from '../i18n.js'

// show: { ids } (places to fit the map to) or { filter: { type, id } } (a category or collection as the filter)
const emit = defineEmits(['close', 'show'])
const dialogEl = ref(null)
const { requestClose, onOverlayMousedown, onOverlayClick } = useDialog(dialogEl, { close: () => emit('close') })

const markersStore = useMarkersStore()
const geocoding = ref(false)
const geocodeRemaining = ref(0)

const stats = computed(() => placeStats(markersStore.items))
const maxPerYear = computed(() => Math.max(1, ...stats.value.byYear.map((row) => row.ids.length)))

const showPlaces = (ids) => emit('show', { ids })
const showGroup = (type, id) => emit('show', { filter: { type, id } })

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
  width: 420px;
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
  width: 100%;
  background: none;
  border: 0;
  color: inherit;
  font: inherit;
  text-align: left;
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  padding: 4px 0;
  gap: 8px;
}

.stat-row.clickable { cursor: pointer; border-radius: 6px; padding-inline: 6px; margin-inline: -6px; width: calc(100% + 12px); }
.stat-row.clickable:hover:not(:disabled) { background: var(--surface-2); }
.stat-row.clickable:disabled { cursor: default; opacity: 0.55; }
.year-row .year { width: 3.2em; font-variant-numeric: tabular-nums; }
.bar-track { flex: 1; height: 8px; border-radius: 4px; background: var(--surface-2); overflow: hidden; }
.bar { display: block; height: 100%; background: var(--accent, #7b3fa0); border-radius: 4px; }
.undated { margin: 2px 0 0; }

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
