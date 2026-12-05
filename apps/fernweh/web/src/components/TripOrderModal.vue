<template>
  <div class="overlay" @mousedown="onOverlayMousedown" @click="onOverlayClick">
    <div ref="dialogEl" class="modal" role="dialog" aria-modal="true" aria-labelledby="trip-order-title" tabindex="-1">
      <div class="modal-header">
        <h2 id="trip-order-title">{{ t('trip.orderTitle', { name: collection.name }) }}</h2>
        <button class="close-btn" :aria-label="t('close')" @click="requestClose"><AppIcon name="close" /></button>
      </div>

      <p class="hint">{{ t('trip.orderHint') }}</p>
      <div v-if="includedCount > 1" class="trip-tools">
        <span class="total">{{ t('trip.total', { distance: formatDistance(totalDistance) }) }}</span>
        <button type="button" class="btn-secondary btn-sm" :disabled="includedCount < 3" :title="t('trip.optimizeHint')" @click="optimize">{{ t('trip.optimize') }}</button>
      </div>

      <div class="modal-body">
        <p v-if="localItems.length === 0" class="empty">{{ t('trip.empty') }}</p>
        <template v-for="(item, index) in localItems" :key="item.markerId">
          <!-- A new day begins: the stops carry the day they're planned for or were visited -->
          <div v-if="dayHeader(index)" class="day-row">{{ dayHeader(index) }}</div>
          <div
            class="order-row"
            :class="{ 'is-drag-over': dragOverIndex === index, 'is-excluded': item.excluded }"
            draggable="true"
            @dragstart="onDragStart(index, $event)"
            @dragover.prevent="onDragOver(index)"
            @drop.prevent="onDrop(index)"
            @dragend="onDragEnd"
          >
            <span class="drag-handle">⠿</span>
            <span class="stop-num">{{ item.excluded ? '–' : stopNum(item) }}</span>
            <span class="dot" :style="{ background: effectiveColor(item.marker) }" />
            <span class="marker-name">{{ item.marker.label || coords(item.marker) }}</span>
            <button type="button" class="move-btn" :disabled="index === 0" :aria-label="t('trip.moveUp', { name: item.marker.label || t('trip.stop') })" :title="t('trip.up')" @click="move(index, -1)">↑</button>
            <button type="button" class="move-btn" :disabled="index === localItems.length - 1" :aria-label="t('trip.moveDown', { name: item.marker.label || t('trip.stop') })" :title="t('trip.down')" @click="move(index, 1)">↓</button>
            <button type="button" class="exclude-btn" :class="{ active: item.excluded }" :aria-pressed="item.excluded" :aria-label="t('trip.exclude', { name: item.marker.label || t('trip.stop') })" @click="toggleExclude(item)" :title="t('trip.excludeHint')">⊘</button>
          </div>
          <div v-if="!item.excluded && nextStop(index)" class="segment-row">
            <div class="seg-line" :style="{ background: collection.color || '#10b981' }" />
            <div class="mode-pills">
              <button
                v-for="mode in MODES"
                :key="mode"
                type="button"
                class="mode-pill"
                :class="{ active: getSegMode(index) === mode }"
                @click="setSegMode(index, mode)"
              >{{ t(`trip.modes.${mode}`) }}</button>
            </div>
            <span class="leg-distance" :title="t('trip.straight')">{{ formatDistance(haversineMeters(item.marker, nextStop(index).marker)) }}</span>
          </div>
        </template>
      </div>

      <p v-if="error" class="error">{{ error }}</p>

      <div class="modal-actions">
        <div class="spacer" />
        <button type="button" class="btn-secondary" @click="requestClose">{{ t('cancel') }}</button>
        <button type="button" class="btn-primary" @click="save" :disabled="saving || loading || loadError">
          {{ saving ? '…' : t('save') }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, ref, onMounted } from 'vue'
import { loadSegments } from '../composables/useTripRouting.js'
import { formatDistance, haversineMeters, optimizeOrder, stopDay } from '../utils/trip.js'
import { useMarkersStore } from '../stores/markers.js'
import AppIcon from './AppIcon.vue'
import { useDialog } from '../composables/useDialog.js'
import { lang, t } from '../i18n.js'

const MODES = ['walk', 'hike', 'bike', 'drive']

const props = defineProps({
  collection: { type: Object, required: true },
})
const emit = defineEmits(['close'])

const markersStore = useMarkersStore()
const saving = ref(false)
const error = ref(null)
const localItems = ref([])
const segments = ref({})
const loading = ref(true)
const loadError = ref(false)

// Order, exclusions and modes as loaded; any difference counts as unsaved.
let initialState = null
const orderKey = () => JSON.stringify([localItems.value.map((item) => [item.markerId, item.excluded]), segments.value])
const isDirty = () => initialState !== null && orderKey() !== initialState
const dialogEl = ref(null)
const { requestClose, onOverlayMousedown, onOverlayClick } = useDialog(dialogEl, { close: () => emit('close'), isDirty })

onMounted(async () => {
  localItems.value = markersStore.items
    .filter((m) => m.collections.some((c) => c.id === props.collection.id))
    .map((m) => {
      const pos = m.collections.find((c) => c.id === props.collection.id)?.position ?? null
      return { markerId: m.id, marker: m, position: pos, excluded: pos === null }
    })
    .sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity))

  try { segments.value = await loadSegments(props.collection.id) }
  catch (err) { error.value = t('trip.loadFailed', { error: err.message }); loadError.value = true }
  finally { loading.value = false; initialState = orderKey() }
})

// Keyboard- and touch-friendly alternative to dragging.
function move(index, dir) {
  const to = index + dir
  if (to < 0 || to >= localItems.value.length) return
  const [item] = localItems.value.splice(index, 1)
  localItems.value.splice(to, 0, item)
}

function nextStop(index) { return localItems.value.slice(index + 1).find(item => !item.excluded) }
function getSegMode(index) {
  const from = localItems.value[index], to = nextStop(index)
  return to ? segments.value[from.markerId + '-' + to.markerId]?.mode || 'walk' : 'walk'
}
function setSegMode(index, mode) {
  const from = localItems.value[index], to = nextStop(index)
  if (!to) return
  const key = from.markerId + '-' + to.markerId
  segments.value = { ...segments.value, [key]: { ...(segments.value[key] || {}), mode } }
}

// ── Drag and drop ────────────────────────────────────────────────────────────
const dragIndex     = ref(null)
const dragOverIndex = ref(null)

function onDragStart(index, e) {
  dragIndex.value = index
  e.dataTransfer.effectAllowed = 'move'
}

function onDragOver(index) {
  if (dragIndex.value !== null) dragOverIndex.value = index
}

function onDrop(index) {
  if (dragIndex.value === null || dragIndex.value === index) {
    dragIndex.value = dragOverIndex.value = null
    return
  }
  const [item] = localItems.value.splice(dragIndex.value, 1)
  localItems.value.splice(index, 0, item)
  dragIndex.value = dragOverIndex.value = null
}

function onDragEnd() {
  dragIndex.value = dragOverIndex.value = null
}

function stopNum(item) {
  if (item.excluded) return null
  return localItems.value.filter(i => !i.excluded).indexOf(item) + 1
}

function toggleExclude(item) { item.excluded = !item.excluded }

// ── Distances, the shortest order, days ──────────────────────────────────────
const included = computed(() => localItems.value.filter((item) => !item.excluded))
const includedCount = computed(() => included.value.length)
// As the crow flies: the routed distances show on the map once the trip is saved
const totalDistance = computed(() => included.value.slice(1).reduce((sum, item, i) => sum + haversineMeters(included.value[i].marker, item.marker), 0))

// The stops in the shortest order from the first one (utils/trip.js); left out ones stay at the end.
// The modes between stops that stay neighbours stay too; a new pair starts on foot as usual.
function optimize() {
  const stops = included.value
  const order = optimizeOrder(stops.map((item) => item.marker))
  localItems.value = [...order.map((i) => stops[i]), ...localItems.value.filter((item) => item.excluded)]
}

// "Day 2 · Sat 3 May" above the first stop of a day, when the stops have days and the day changes
function dayHeader(index) {
  const item = localItems.value[index]
  if (item.excluded) return null
  const day = stopDay(item.marker)
  if (!day) return null
  const previous = localItems.value.slice(0, index).filter((i) => !i.excluded).map((i) => stopDay(i.marker)).filter(Boolean).at(-1)
  if (previous === day) return null
  const days = [...new Set(included.value.map((i) => stopDay(i.marker)).filter(Boolean))].sort()
  const date = new Date(`${day}T12:00:00`).toLocaleDateString(lang.value, { weekday: 'short', day: 'numeric', month: 'short' })
  return t('trip.day', { n: days.indexOf(day) + 1, date })
}

// ── Save ─────────────────────────────────────────────────────────────────────
async function save() {
  error.value = null
  saving.value = true
  try {
    let pos = 0
    const included = localItems.value.filter(item => !item.excluded)
    const route = included.slice(0, -1).map((from, i) => {
      const to = included[i + 1]
      const segment = segments.value[from.markerId + '-' + to.markerId]
      return { from_marker_id: from.markerId, to_marker_id: to.markerId, mode: segment?.mode || 'walk', via_points: segment?.via_points || [] }
    })
    await markersStore.updateTripPositions(
      props.collection.id,
      localItems.value.map((item) => ({
        marker_id: item.markerId,
        position: item.excluded ? null : ++pos,
      })),
      route,
    )
    emit('close')
  } catch (err) {
    error.value = err.message
    saving.value = false
  }
}

function effectiveColor(m) { return m.color || m.categories?.[0]?.color || '#6c757d' }
function coords(m) { return `(${m.lat.toFixed(4)}, ${m.lng.toFixed(4)})` }
</script>

<style scoped>
.overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.4);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 3100;
}

.modal {
  background: var(--surface);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-lg);
  width: 440px;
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

h2 { font-size: 15px; font-weight: 700; }

.close-btn {
  background: none;
  color: var(--text-2);
  padding: 4px 8px;
  border-radius: 4px;
}
.close-btn:hover { background: var(--surface-2); }

.hint {
  font-size: 12px;
  color: var(--text-2);
  padding: 8px 20px 4px;
  flex-shrink: 0;
}

.modal-body {
  overflow-y: auto;
  flex: 1;
  padding: 4px 0;
}

.empty {
  font-size: 13px;
  color: var(--text-2);
  padding: 20px;
  text-align: center;
}

.order-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 16px;
  border-bottom: 1px solid var(--border);
  cursor: grab;
  user-select: none;
  transition: background 0.1s;
}
.order-row:last-child { border-bottom: none; }
.order-row:hover { background: var(--surface-2); }
.order-row.is-drag-over { background: color-mix(in srgb, var(--accent) 10%, var(--surface)); border-top: 2px solid var(--accent); }
.order-row:active { cursor: grabbing; }
.order-row.is-excluded { opacity: 0.45; }

.drag-handle {
  font-size: 16px;
  color: var(--text-2);
  flex-shrink: 0;
  line-height: 1;
}

.stop-num {
  font-size: 11px;
  font-weight: 700;
  color: var(--text-2);
  width: 18px;
  text-align: right;
  flex-shrink: 0;
}

.dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  flex-shrink: 0;
}

.marker-name {
  flex: 1;
  font-size: 13px;
  color: var(--text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}

.exclude-btn {
  font-size: 14px;
  padding: 2px 4px;
  background: none;
  border: none;
  color: var(--text-2);
  cursor: pointer;
  flex-shrink: 0;
  opacity: 0;
  transition: opacity 0.12s, color 0.12s;
  border-radius: 4px;
}
.order-row:hover .exclude-btn,
.exclude-btn:focus-visible { opacity: 1; }
.exclude-btn.active { opacity: 1; color: var(--danger, #ef4444); }
.exclude-btn:hover { background: var(--surface-2); }
/* Touch screens have no hover to reveal it. */
@media (hover: none) { .exclude-btn { opacity: 1; } }

.move-btn {
  font-size: 13px;
  line-height: 1;
  padding: 3px 6px;
  background: none;
  border: 1px solid var(--border);
  border-radius: 4px;
  color: var(--text-2);
  cursor: pointer;
  flex-shrink: 0;
}
.move-btn:hover:not(:disabled) { background: var(--surface-2); color: var(--text); }
.move-btn:disabled { opacity: 0.3; cursor: default; }

.segment-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 16px 0 48px;
  min-height: 28px;
}

.seg-line {
  width: 2px;
  height: 20px;
  border-radius: 1px;
  opacity: 0.5;
  flex-shrink: 0;
}

.mode-pills {
  display: flex;
  gap: 4px;
}

.mode-pill {
  font-size: 11px;
  font-weight: 500;
  padding: 2px 8px;
  border-radius: 10px;
  background: var(--surface-2);
  border: 1px solid var(--border);
  color: var(--text-2);
  cursor: pointer;
  transition: background 0.12s, color 0.12s, border-color 0.12s;
}
.mode-pill:hover { background: var(--border); color: var(--text); }
.mode-pill.active { background: var(--accent); color: var(--accent-text); border-color: var(--accent); }

.trip-tools {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 20px 8px;
  font-size: 12px;
  color: var(--text-2);
  flex-shrink: 0;
}
.trip-tools .total { font-variant-numeric: tabular-nums; }
.btn-sm { font-size: 12px; padding: 4px 10px; }

.day-row {
  padding: 10px 16px 4px;
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-2);
  border-bottom: 1px solid var(--border);
}

.leg-distance {
  margin-left: auto;
  font-size: 11px;
  color: var(--text-2);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.error { color: var(--danger); font-size: 13px; margin: 0 20px 8px; }

.modal-actions {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 12px 20px 16px;
  border-top: 1px solid var(--border);
  flex-shrink: 0;
}

.spacer { flex: 1; }

.btn-primary { background: var(--accent); color: var(--accent-text); font-weight: 600; }
.btn-primary:hover:not(:disabled) { background: var(--accent-hover); }
.btn-primary:disabled { opacity: 0.5; cursor: not-allowed; }

.btn-secondary { background: var(--surface-2); color: var(--text); border: 1px solid var(--border); }
.btn-secondary:hover { background: var(--border); }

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
  .modal-actions { padding-bottom: calc(16px + var(--sab, 0px)); }
}
</style>
