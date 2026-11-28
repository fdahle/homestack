<template>
  <div
    class="sidebar"
    ref="sidebarEl"
    :style="dragOffset > 0 ? { transform: `translateY(${dragOffset}px)`, transition: 'none' } : {}"
  >
    <div
      class="drag-handle"
      aria-hidden="true"
      @touchstart.passive="onDragStart"
      @touchmove.passive="onDragMove"
      @touchend="onDragEnd"
    ></div>
    <div class="mobile-mode-row">
      <div class="mobile-cm-wrap" ref="mobileCmRef">
        <button class="mobile-cm-trigger" @click.stop="mobileCmOpen = !mobileCmOpen">
          Color: <span class="mobile-cm-label">{{ currentColorLabel }}</span>
          <AppIcon name="chevronDown" class="mobile-cm-chevron" :class="{ open: mobileCmOpen }" />
        </button>
        <div v-if="mobileCmOpen" class="mobile-cm-dropdown">
          <button
            v-for="m in COLOR_MODES"
            :key="m.value"
            class="mobile-cm-option"
            :class="{ active: styleStore.colorMode === m.value }"
            @click="styleStore.setColorMode(m.value); mobileCmOpen = false"
          >{{ m.label }}</button>
        </div>
      </div>
    </div>
    <div class="pane-track" :class="{ 'is-detail': pane === 'detail' }">

      <!-- ── Overview pane ── -->
      <div class="pane">

        <div class="sidebar-header">
          <div class="header-row1">
            <div class="search-wrap">
              <input
                v-model="overviewQuery"
                type="search"
                :placeholder="activeTab === 'category' ? 'Filter categories…' : activeTab === 'collection' ? 'Filter collections…' : 'Filter persons…'"
                class="search-input"
                autocomplete="off"
              />
              <button v-if="overviewQuery" class="search-clear" type="button" @click="overviewQuery = ''" title="Clear">✕</button>
            </div>
            <div class="sort-wrap" ref="sortBtnRef">
              <button class="icon-btn sort-btn" :class="{ active: sortOverview !== DEFAULT_SORT }" @click.stop="toggleSortMenu" title="Sort" aria-label="Sort">
                <AppIcon name="sort" />
              </button>
              <div v-if="sortMenuOpen" class="sort-menu">
                <button
                  v-for="opt in sortOptions"
                  :key="opt.value"
                  class="sort-option"
                  :class="{ selected: sortOverview === opt.value || sortOverview.startsWith(opt.value + '-') }"
                  @click="setSortOverview(opt.value)"
                >
                  {{ opt.label }}
                  <span v-if="sortOverview.startsWith(opt.value + '-')" class="sort-dir">
                    {{ sortOverview.endsWith('-asc') ? '↑' : '↓' }}
                  </span>
                </button>
              </div>
            </div>
            <button class="icon-btn collapse-btn" @click="$emit('close')" title="Close" aria-label="Close">
              <AppIcon name="close" />
            </button>
          </div>
          <div class="tab-row">
            <button class="tab-btn" :class="{ active: activeTab === 'collection' }" @click="activeTab = 'collection'; overviewQuery = ''">Collections</button>
            <button class="tab-btn" :class="{ active: activeTab === 'person' }" @click="activeTab = 'person'; overviewQuery = ''">Persons</button>
            <button class="tab-btn" :class="{ active: activeTab === 'category' }" @click="activeTab = 'category'; overviewQuery = ''">Categories</button>
          </div>
        </div>

        <div class="sidebar-body">

          <!-- Smart lists (shown only when they contain something) -->
          <div v-if="!overviewQuery && (smartCounts.favorites || smartCounts.planned)" class="smart-lists">
            <button
              v-for="list in SMART_LISTS.filter(l => smartCounts[l.id])"
              :key="list.id"
              type="button"
              class="group-row smart-row"
              @click="drillInto({ type: 'smart', id: list.id })"
            >
              <span class="smart-icon" :style="{ color: list.color }" aria-hidden="true">{{ list.icon }}</span>
              <span class="group-name">{{ list.name }}</span>
              <span class="group-count">{{ smartCounts[list.id] }}</span>
              <span class="group-arrow">›</span>
            </button>
          </div>

          <!-- Categories tab -->
          <template v-if="activeTab === 'category'">
            <div
              v-for="cat in filteredCategories"
              :key="cat.id"
              class="group-row"
              @click="drillInto({ type: 'category', id: cat.id, name: cat.name, color: cat.color, item: cat })"
            >
              <span class="group-dot" :style="{ background: cat.color }" />
              <span class="group-name">{{ cat.name }}</span>
              <span class="group-count">{{ categoryCount(cat.id) }}</span>
              <span class="group-arrow">›</span>
            </div>
            <!-- Uncategorized -->
            <div
              v-if="uncategorizedCount > 0"
              class="group-row group-row-muted"
              @click="drillInto({ type: 'category', id: '__none__', name: 'Uncategorized', color: '#9ca3af', item: null })"
            >
              <span class="group-dot" style="background: #9ca3af" />
              <span class="group-name">Uncategorized</span>
              <span class="group-count">{{ uncategorizedCount }}</span>
              <span class="group-arrow">›</span>
            </div>
            <p v-if="filteredCategories.length === 0 && overviewQuery" class="empty-hint">No categories match</p>
            <p v-else-if="categoriesStore.items.length === 0" class="empty-hint">No categories yet</p>
          </template>

          <!-- Collections tab -->
          <template v-else-if="activeTab === 'collection'">
            <div
              v-for="col in filteredCollections"
              :key="col.id"
              class="group-row"
              @click="drillInto({ type: 'collection', id: col.id, name: col.name, color: col.color, item: col })"
            >
              <span class="group-dot" :style="{ background: col.color }" />
              <span class="group-name">{{ col.name }}</span>
              <AppIcon v-if="col.is_trip" name="trip" class="trip-icon" />
              <span v-if="formatDateRange(col)" class="group-dates">{{ formatDateRange(col) }}</span>
              <span class="group-count">{{ collectionCount(col.id) }}</span>
              <span class="group-arrow">›</span>
            </div>
            <!-- No collection -->
            <div
              v-if="noCollectionCount > 0"
              class="group-row group-row-muted"
              @click="drillInto({ type: 'collection', id: '__none__', name: 'No collection', color: '#9ca3af', item: null })"
            >
              <span class="group-dot" style="background: #9ca3af" />
              <span class="group-name">No collection</span>
              <span class="group-count">{{ noCollectionCount }}</span>
              <span class="group-arrow">›</span>
            </div>
            <p v-if="filteredCollections.length === 0 && overviewQuery" class="empty-hint">No collections match</p>
            <p v-else-if="collectionsStore.items.length === 0" class="empty-hint">No collections yet</p>
          </template>

          <!-- Persons tab -->
          <template v-else>
            <div
              v-for="person in filteredPersons"
              :key="person.id"
              class="group-row"
              @click="drillInto({ type: 'person', id: person.id, name: person.name, color: person.color, item: person })"
            >
              <span class="group-dot" :style="{ background: person.color }" />
              <span class="group-name">{{ styleStore.firstNameOnly ? (person.first_name || person.name) : person.name }}</span>
              <span class="group-count">{{ personCount(person.id) }}</span>
              <span class="group-arrow">›</span>
            </div>
            <!-- No person -->
            <div
              v-if="noPersonCount > 0"
              class="group-row group-row-muted"
              @click="drillInto({ type: 'person', id: '__none__', name: 'No person', color: '#9ca3af', item: null })"
            >
              <span class="group-dot" style="background: #9ca3af" />
              <span class="group-name">No person</span>
              <span class="group-count">{{ noPersonCount }}</span>
              <span class="group-arrow">›</span>
            </div>
            <p v-if="filteredPersons.length === 0 && overviewQuery" class="empty-hint">No persons match</p>
            <p v-else-if="personsStore.items.length === 0" class="empty-hint">No persons yet</p>
          </template>

        </div>

        <div class="sidebar-footer">
          <button v-if="!props.readOnly" class="add-group-btn footer-add-btn" @click="activeTab === 'category' ? $emit('new-category') : activeTab === 'collection' ? $emit('new-collection') : $emit('new-person')">
            {{ activeTab === 'category' ? '+ New category' : activeTab === 'collection' ? '+ New collection' : '+ New person' }}
          </button>
          <div class="footer-actions">
            <button v-if="!props.readOnly" class="footer-action-btn" @click="$emit('open-stats')" title="Statistics">
              <AppIcon name="barChart" />
              Stats
            </button>
            <button v-if="!props.readOnly" class="footer-action-btn" @click="$emit('open-settings')" title="Settings">
              <AppIcon name="settings" />
              Settings
            </button>
            <!-- The other homestack apps (HOMESTACK_APPS), only when there are some -->
            <AppSwitcher v-if="!props.readOnly" menu class="footer-apps" />
          </div>
        </div>
      </div>

      <!-- ── Detail pane ── -->
      <div class="pane">

        <div class="sidebar-header">
          <div class="header-row1">
            <button class="back-btn" @click="goBack" title="Back" aria-label="Back">
              <AppIcon name="chevronLeft" />
            </button>
            <span v-if="detailGroup" class="group-dot" :style="{ background: detailGroup.color }" />
            <span class="detail-title">{{ detailGroup?.name ?? '' }}</span>
            <span class="detail-count">({{ detailQuery.trim() ? `${detailMarkers.length} of ${markersStore.filtered.length}` : markersStore.filtered.length }})</span>
            <div class="sort-wrap" ref="detailSortBtnRef">
              <button class="icon-btn sort-btn" :class="{ active: sortBy !== 'added' }" @click.stop="toggleDetailSortMenu" title="Sort" aria-label="Sort">
                <AppIcon name="sort" />
              </button>
              <div v-if="detailSortMenuOpen" class="sort-menu">
                <button
                  v-for="opt in detailSortOptions"
                  :key="opt.value"
                  class="sort-option"
                  :class="{ selected: sortBy === opt.value }"
                  @click="sortBy = opt.value; detailSortMenuOpen = false"
                >{{ opt.label }}</button>
              </div>
            </div>
            <a v-if="detailStammtischUrl" class="icon-btn stammtisch-btn" :href="detailStammtischUrl" target="_blank" rel="noopener" title="Open in Stammtisch" aria-label="Open in Stammtisch">
              <AppIcon name="externalLink" />
            </a>
            <button v-if="!props.readOnly && detailGroup?.item" class="icon-btn" @click="editDetailGroup" title="Edit" aria-label="Edit">
              <AppIcon name="edit" />
            </button>
            <button class="icon-btn collapse-btn" @click="$emit('close')" title="Collapse" aria-label="Collapse">
              <AppIcon name="close" />
            </button>
          </div>
          <div v-if="detailGroup?.type === 'category' || detailGroup?.type === 'person'" class="header-row2">
            <div class="segmented">
              <button class="seg-btn" :class="{ active: markersStore.visitedFilter === 'all' }"       @click="markersStore.setVisitedFilter('all')">All</button>
              <button class="seg-btn" :class="{ active: markersStore.visitedFilter === 'visited' }"   @click="markersStore.setVisitedFilter('visited')">✓</button>
              <button class="seg-btn" :class="{ active: markersStore.visitedFilter === 'unvisited' }" @click="markersStore.setVisitedFilter('unvisited')">○</button>
            </div>
          </div>
          <!-- Refinements: further groups the listed markers must (also) belong to -->
          <div v-if="detailGroup && (refineChips.length || refineTabs.length)" class="refine-row">
            <span v-for="r in refineChips" :key="r.type + ':' + r.id" class="refine-chip" :style="{ background: r.color + '22', color: r.color }">
              <span v-if="r.or" class="refine-or">or</span>
              <span class="refine-chip-name">{{ r.name }}</span>
              <button type="button" class="refine-chip-remove" :aria-label="`Remove ${r.name}`" title="Remove" @click="markersStore.removeRefineFilter(r)">✕</button>
            </span>
            <button v-if="refineTabs.length" type="button" class="refine-add-btn" :class="{ active: refineOpen }" :aria-expanded="refineOpen" @click="toggleRefine">+ Narrow down</button>
          </div>
          <div v-if="refineOpen && detailGroup" class="refine-picker">
            <div class="refine-tabs">
              <button
                v-for="t in refineTabs"
                :key="t.type"
                type="button"
                class="tab-btn"
                :class="{ active: currentRefineTab?.type === t.type }"
                @click="refineTab = t.type; refineQuery = ''"
              >{{ t.label }}</button>
              <button type="button" class="refine-done" @click="refineOpen = false">Done</button>
            </div>
            <div v-if="(currentRefineTab?.options.length ?? 0) > 8" class="refine-search">
              <div class="search-wrap">
                <input v-model="refineQuery" type="search" :placeholder="`Filter ${currentRefineTab.label.toLowerCase()}…`" class="search-input" autocomplete="off" />
                <button v-if="refineQuery" class="search-clear" type="button" @click="refineQuery = ''" title="Clear">✕</button>
              </div>
            </div>
            <p v-if="currentRefineTab?.widens" class="refine-hint">Adds places in any of the chosen {{ currentRefineTab.label.toLowerCase() }}</p>
            <div class="refine-list">
              <button
                v-for="o in refineOptions"
                :key="o.id"
                type="button"
                class="refine-option"
                @click="markersStore.addRefineFilter({ type: currentRefineTab.type, id: o.id })"
              >
                <span class="group-dot" :style="{ background: o.color }" />
                <span class="group-name">{{ o.name }}</span>
                <span class="group-count">{{ o.count }}</span>
              </button>
              <p v-if="!currentRefineTab" class="empty-hint">Nothing more to narrow down</p>
              <p v-else-if="!refineOptions.length" class="empty-hint">No matches</p>
            </div>
          </div>
          <div class="header-search">
            <div class="search-wrap">
              <input
                v-model="detailQuery"
                type="search"
                placeholder="Search markers…"
                class="search-input"
                autocomplete="off"
              />
              <button v-if="detailQuery" class="search-clear" type="button" @click="detailQuery = ''" title="Clear">✕</button>
            </div>
          </div>
        </div>

        <div class="sidebar-body">
          <button
            v-for="m in detailMarkers"
            :key="m.id"
            class="marker-row"
            type="button"
            @click="selectMarker(m)"
          >
            <span class="color-dot" :style="{ background: effectiveColor(m) }" />
            <div class="row-body">
              <span class="row-label">
                <span v-if="detailGroup?.item?.is_trip && tripPosition(m) != null" class="stop-badge">#{{ tripPosition(m) }}</span>
                {{ m.label || coords(m) }}
                <span v-if="m.visited_at" class="visited-dot" title="Visited">✓</span>
                <span v-if="styleStore.showRatings && m.is_favorite" class="fav-dot" title="Favorite">♥</span>
                <span v-if="styleStore.showRatings && m.rating" class="rating-dot" :title="`Rated ${m.rating} of 5`">★{{ m.rating }}</span>
                <span v-if="m.planned_at && !m.visited_at" class="planned-dot" title="Planned">{{ m.planned_at }}</span>
              </span>
              <span
                class="row-meta"
                v-if="m.categories.filter(c => !(detailGroup?.type === 'category' && c.id === detailGroup.id)).length || m.collections.filter(c => !(detailGroup?.type === 'collection' && c.id === detailGroup.id)).length || (m.persons || []).filter(p => !(detailGroup?.type === 'person' && p.id === detailGroup.id)).length"
              >
                <span v-for="c in m.categories.filter(c => !(detailGroup?.type === 'category' && c.id === detailGroup.id))" :key="'cat-'+c.id" class="tag" :style="{ background: c.color + '22', color: c.color }">{{ c.name }}</span>
                <span v-for="c in m.collections.filter(c => !(detailGroup?.type === 'collection' && c.id === detailGroup.id))" :key="'col-'+c.id" class="tag" :style="{ background: c.color + '22', color: c.color }">{{ c.name }}</span>
                <span v-for="p in (m.persons || []).filter(p => !(detailGroup?.type === 'person' && p.id === detailGroup.id))" :key="'per-'+p.id" class="tag" :style="{ background: p.color + '22', color: p.color }">{{ p.name }}</span>
              </span>
            </div>
          </button>
          <p v-if="detailMarkers.length === 0" class="empty">No markers here.</p>

          <button v-if="!props.readOnly" class="add-group-btn" @click="$emit('new-marker')">+ Add marker here</button>
        </div>

      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch, onUnmounted } from 'vue'
import { COLOR_MODES, markerColors } from '../utils/mapStyle.js'
import AppIcon from './AppIcon.vue'
import AppSwitcher from '../kit/components/AppSwitcher.vue'
import { stammtischFriendUrl } from '../composables/useStammtisch.js'
import { useMarkersStore } from '../stores/markers.js'
import { useCategoriesStore } from '../stores/categories.js'
import { useCollectionsStore } from '../stores/collections.js'
import { usePersonsStore } from '../stores/persons.js'
import { useStyleStore } from '../stores/style.js'
import { searchTerms, matchesTerms } from '../utils/markerSearch.js'

const props = defineProps({
  readOnly: { type: Boolean, default: false },
})

const emit = defineEmits([
  'new-category', 'edit-category',
  'new-collection', 'edit-collection',
  'new-person', 'edit-person',
  'fly-to', 'open-marker',
  'open-settings', 'open-stats', 'close',
  'new-marker',
])

const markersStore = useMarkersStore()
const categoriesStore = useCategoriesStore()
const collectionsStore = useCollectionsStore()
const personsStore = usePersonsStore()
const styleStore = useStyleStore()

const currentColorLabel = computed(() => COLOR_MODES.find(m => m.value === styleStore.colorMode)?.label ?? 'Marker')
const mobileCmOpen = ref(false)
const mobileCmRef = ref(null)
watch(mobileCmOpen, (open) => {
  const handler = (e) => { if (mobileCmRef.value && !mobileCmRef.value.contains(e.target)) mobileCmOpen.value = false }
  if (open) document.addEventListener('click', handler, { once: true })
})

// ── Drag-to-close ───────────────────────────────────────────────────────────
const sidebarEl = ref(null)
const dragOffset = ref(0)
let touchStartY = 0
let dragging = false

function onDragStart(e) {
  touchStartY = e.touches[0].clientY
  dragging = true
  dragOffset.value = 0
}

function onDragMove(e) {
  if (!dragging) return
  const dy = e.touches[0].clientY - touchStartY
  dragOffset.value = Math.max(0, dy)
}

function onDragEnd() {
  if (!dragging) return
  dragging = false
  const offset = dragOffset.value
  dragOffset.value = 0
  if (offset > 80) emit('close')
}

// ── Navigation state ────────────────────────────────────────────────────────
const pane = ref('overview')      // 'overview' | 'detail'
const activeTab = ref('collection') // 'category' | 'collection' | 'person'

// Store only the type+id; derive everything else live from the store so renames
// and recolors are reflected immediately without navigating back.
const detailFilter = ref(null)  // { type, id } | null

const detailGroup = computed(() => {
  if (!detailFilter.value) return null
  const { type, id } = detailFilter.value
  if (type === 'smart') {
    const list = SMART_LISTS.find(l => l.id === id)
    return list ? { type, id, name: list.name, color: list.color, item: null } : null
  }
  if (id === '__none__') {
    const noneNames = { category: 'Uncategorized', collection: 'No collection', person: 'No person' }
    return { type, id, name: noneNames[type], color: '#9ca3af', item: null }
  }
  const store = type === 'category' ? categoriesStore : type === 'collection' ? collectionsStore : personsStore
  const item = store.items.find(c => c.id === id)
  if (!item) return null   // item was deleted
  return { type, id, name: item.name, color: item.color, item }
})

const detailStammtischUrl = computed(() => !props.readOnly && detailGroup.value?.type === 'person' ? stammtischFriendUrl(detailGroup.value.item) : null)

function drillInto(group) {
  detailFilter.value = { type: group.type, id: group.id }
  pane.value = 'detail'
  detailQuery.value = ''
  markersStore.setGroupFilter({ type: group.type, id: group.id })
}

function goBack() {
  pane.value = 'overview'
  detailFilter.value = null
  markersStore.clearGroupFilter()
}

// React to filter changes made from outside this panel (e.g. clicking a chip in MarkerModal).
// drillInto sets detailFilter *before* setGroupFilter, so by the time this watcher fires the
// IDs already match when the change originated here — no double-navigation occurs.
watch(() => markersStore.activeGroupFilter, (filter) => {
  // Cleared elsewhere (e.g. by a backup restore): the detail pane would list every marker.
  if (!filter) {
    if (pane.value === 'detail') { pane.value = 'overview'; detailFilter.value = null }
    return
  }
  if (detailFilter.value?.type !== filter.type || detailFilter.value?.id !== filter.id) {
    detailFilter.value = { type: filter.type, id: filter.id }
    pane.value = 'detail'
    detailQuery.value = ''
  }
})

function editDetailGroup() {
  if (!detailGroup.value) return
  if (detailGroup.value.type === 'category') emit('edit-category', detailGroup.value.item)
  else if (detailGroup.value.type === 'collection') emit('edit-collection', detailGroup.value.item)
  else emit('edit-person', detailGroup.value.item)
}

// ── Refinements ─────────────────────────────────────────────────────────────
// Narrow the open group down by further groups (the store ANDs types and ORs groups of a type).
const REFINE_TYPES = [
  { type: 'collection', label: 'Collections' },
  { type: 'person', label: 'Persons' },
  { type: 'category', label: 'Categories' },
]
const refineOpen = ref(false)
const refineTab = ref(null)
const refineQuery = ref('')

function groupStore(type) { return type === 'category' ? categoriesStore : type === 'collection' ? collectionsStore : personsStore }
function groupName(type, item) { return type === 'person' && styleStore.firstNameOnly ? (item.first_name || item.name) : item.name }

// Grouped by type, each after the first of its type (or of the primary's type) marked "or".
const refineChips = computed(() => {
  const seen = new Set([markersStore.activeGroupFilter?.type])
  const order = REFINE_TYPES.map((t) => t.type)
  return markersStore.refineFilters
    .map((r) => ({ r, item: groupStore(r.type).items.find((i) => i.id === r.id) }))
    .filter(({ item }) => item)
    .sort((a, b) => order.indexOf(a.r.type) - order.indexOf(b.r.type))
    .map(({ r, item }) => {
      const or = seen.has(r.type)
      seen.add(r.type)
      return { type: r.type, id: r.id, name: groupName(r.type, item), color: item.color, or }
    })
})

// Only groups that leave something to show: for a type already filtered on, those adding
// markers; otherwise those keeping some (in both cases the groups with extra markers).
const refineTabs = computed(() => {
  const counts = markersStore.refineCounts
  const active = [markersStore.activeGroupFilter, ...markersStore.refineFilters].filter(Boolean)
  return REFINE_TYPES.map(({ type, label }) => {
    const { base, extra } = counts[type]
    const options = groupStore(type).items
      .filter((item) => extra.get(item.id) > 0 && !active.some((g) => g.type === type && g.id === item.id))
      .map((item) => ({ id: item.id, name: groupName(type, item), color: item.color, count: base + extra.get(item.id) }))
    return { type, label, options, widens: active.some((g) => g.type === type) }
  }).filter((t) => t.options.length)
})

const currentRefineTab = computed(() => refineTabs.value.find((t) => t.type === refineTab.value) ?? refineTabs.value[0] ?? null)

const refineOptions = computed(() => {
  const q = refineQuery.value.trim().toLowerCase()
  const options = currentRefineTab.value?.options ?? []
  return q ? options.filter((o) => o.name.toLowerCase().includes(q)) : options
})

// Opens on a type that narrows down rather than one that adds to the primary group.
function toggleRefine() {
  refineOpen.value = !refineOpen.value
  if (!refineOpen.value) return
  refineQuery.value = ''
  if (refineTabs.value.some((t) => t.type === refineTab.value)) return
  const primaryType = markersStore.activeGroupFilter?.type
  refineTab.value = (refineTabs.value.find((t) => t.type !== primaryType) ?? refineTabs.value[0])?.type ?? null
}

watch(() => { const f = markersStore.activeGroupFilter; return f ? `${f.type}:${f.id}` : '' }, () => {
  refineOpen.value = false
  refineTab.value = null
  refineQuery.value = ''
})

// ── Overview ────────────────────────────────────────────────────────────────
const overviewQuery = ref('')

// The stores keep groups sorted by name, so a separate "Default" order would be the same list.
const DEFAULT_SORT = 'name-asc'
const BASE_SORT_OPTIONS = [
  { value: 'name',    label: 'Name' },
  { value: 'count',   label: 'Count' },
]
const COLLECTION_SORT_OPTIONS = [
  ...BASE_SORT_OPTIONS,
  { value: 'start', label: 'Start date' },
  { value: 'end',   label: 'End date' },
]
const sortOptions = computed(() => activeTab.value === 'collection' ? COLLECTION_SORT_OPTIONS : BASE_SORT_OPTIONS)

const SMART_LISTS = [
  { id: 'favorites', name: 'Favorites', icon: '♥', color: '#e11d48' },
  { id: 'planned', name: 'Wishlist (planned)', icon: '◷', color: '#0ea5e9' },
]
const smartCounts = computed(() => ({
  favorites: styleStore.showRatings ? markersStore.items.filter(m => m.is_favorite).length : 0,
  planned: markersStore.items.filter(m => m.planned_at && !m.visited_at).length,
}))

const groupCounts = computed(() => {
  const counts = { categories: new Map(), collections: new Map(), persons: new Map() }
  for (const marker of markersStore.items) for (const key of Object.keys(counts)) for (const item of marker[key] ?? []) counts[key].set(item.id, (counts[key].get(item.id) || 0) + 1)
  return counts
})

const filteredPersons = computed(() => {
  const q = overviewQuery.value.trim().toLowerCase()
  const items = q ? personsStore.items.filter((p) => p.name.toLowerCase().includes(q)) : personsStore.items
  return applySortOverview(items, personCount)
})

function personCount(id) { return groupCounts.value.persons.get(id) || 0 }

const noPersonCount = computed(() =>
  markersStore.items.filter((m) => !m.persons?.length).length
)

const SORT_STORAGE_KEY = 'mapper_sort'
function storedSort() {
  let value = null
  try { value = localStorage.getItem(SORT_STORAGE_KEY) } catch { /* storage blocked */ }
  return /^(name|count|start|end)-(asc|desc)$/.test(value ?? '') ? value : DEFAULT_SORT // includes the old 'default'
}
const sortOverview = ref(storedSort())
const sortMenuOpen = ref(false)
const sortBtnRef   = ref(null)

function toggleSortMenu() { sortMenuOpen.value = !sortMenuOpen.value }
function setSortOverview(base) {
  if (sortOverview.value === `${base}-asc`) {
    sortOverview.value = `${base}-desc`
  } else if (sortOverview.value === `${base}-desc`) {
    sortOverview.value = `${base}-asc`
  } else {
    sortOverview.value = `${base}-${base === 'count' ? 'desc' : 'asc'}`
  }
  sortMenuOpen.value = false
}

function onDocClick(e) {
  if (sortBtnRef.value && !sortBtnRef.value.contains(e.target)) sortMenuOpen.value = false
}
watch(sortOverview, (v) => { try { localStorage.setItem(SORT_STORAGE_KEY, v) } catch { /* storage blocked */ } }, { immediate: true })
watch(sortMenuOpen, (open) => {
  if (open) document.addEventListener('click', onDocClick)
  else document.removeEventListener('click', onDocClick)
})
watch(activeTab, (tab) => {
  if (tab !== 'collection' && (sortOverview.value.startsWith('start-') || sortOverview.value.startsWith('end-'))) {
    sortOverview.value = DEFAULT_SORT
  }
})
onUnmounted(() => {
  document.removeEventListener('click', onDocClick)
  document.removeEventListener('click', onDetailDocClick)
})

// ── Detail sort ──────────────────────────────────────────────────────────────
const detailSortMenuOpen = ref(false)
const detailSortBtnRef   = ref(null)

const detailSortOptions = computed(() => {
  const opts = [
    { value: 'added',   label: 'Added' },
    { value: 'name',    label: 'Name' },
    { value: 'visited', label: 'Visited' },
    { value: 'rating',  label: 'Rating' },
    { value: 'planned', label: 'Planned date' },
  ].filter(o => o.value !== 'rating' || (styleStore.showRatings && markersStore.items.some(m => m.rating)))
    // Share links never include ratings or planned dates, so these sorts would do nothing there.
    .filter(o => o.value !== 'planned' || markersStore.items.some(m => m.planned_at))
  if (detailGroup.value?.item?.is_trip) opts.push({ value: 'stop', label: 'Stop #' })
  return opts
})

function toggleDetailSortMenu() { detailSortMenuOpen.value = !detailSortMenuOpen.value }

function onDetailDocClick(e) {
  if (detailSortBtnRef.value && !detailSortBtnRef.value.contains(e.target)) detailSortMenuOpen.value = false
}

watch(detailSortMenuOpen, (open) => {
  if (open) document.addEventListener('click', onDetailDocClick)
  else document.removeEventListener('click', onDetailDocClick)
})

function cmpDate(a, b, desc) {
  if (!a && !b) return 0
  if (!a) return 1
  if (!b) return -1
  return desc ? b.localeCompare(a) : a.localeCompare(b)
}

function applySortOverview(items, countFn) {
  const copy = [...items]
  if (sortOverview.value === 'name-asc')   return copy.sort((a, b) => a.name.localeCompare(b.name))
  if (sortOverview.value === 'name-desc')  return copy.sort((a, b) => b.name.localeCompare(a.name))
  if (sortOverview.value === 'count-desc') return copy.sort((a, b) => countFn(b.id) - countFn(a.id))
  if (sortOverview.value === 'count-asc')  return copy.sort((a, b) => countFn(a.id) - countFn(b.id))
  if (sortOverview.value === 'start-asc')  return copy.sort((a, b) => cmpDate(a.start_date, b.start_date, false))
  if (sortOverview.value === 'start-desc') return copy.sort((a, b) => cmpDate(a.start_date, b.start_date, true))
  if (sortOverview.value === 'end-asc')    return copy.sort((a, b) => cmpDate(a.end_date, b.end_date, false))
  if (sortOverview.value === 'end-desc')   return copy.sort((a, b) => cmpDate(a.end_date, b.end_date, true))
  return copy
}

const filteredCategories = computed(() => {
  const q = overviewQuery.value.trim().toLowerCase()
  const items = q ? categoriesStore.items.filter((c) => c.name.toLowerCase().includes(q)) : categoriesStore.items
  return applySortOverview(items, categoryCount)
})

const filteredCollections = computed(() => {
  const q = overviewQuery.value.trim().toLowerCase()
  const items = q ? collectionsStore.items.filter((c) => c.name.toLowerCase().includes(q)) : collectionsStore.items
  return applySortOverview(items, collectionCount)
})

function categoryCount(id) { return groupCounts.value.categories.get(id) || 0 }

function collectionCount(id) { return groupCounts.value.collections.get(id) || 0 }

const uncategorizedCount = computed(() =>
  markersStore.items.filter((m) => !m.categories?.length).length
)

const noCollectionCount = computed(() =>
  markersStore.items.filter((m) => !m.collections?.length).length
)

// ── Detail list ─────────────────────────────────────────────────────────────
const detailQuery = ref('')
const sortBy = ref('added')

function tripPosition(m) {
  const colId = detailGroup.value?.id
  return m.collections?.find((c) => c.id === colId)?.position ?? null
}

const detailMarkers = computed(() => {
  let markers = markersStore.filtered
  const terms = searchTerms(detailQuery.value)
  if (terms.length) markers = markers.filter((m) => matchesTerms(m, terms))
  const copy = [...markers]
  if (sortBy.value === 'name') return copy.sort((a, b) => (a.label || '').localeCompare(b.label || ''))
  if (sortBy.value === 'visited') {
    // Newest visit first; visited without a date ('yes') counts as oldest, never visited comes last.
    const visitKey = (m) => (m.visited_at === 'yes' ? '' : m.visited_at)
    return copy.sort((a, b) => {
      if (!a.visited_at && !b.visited_at) return 0
      if (!a.visited_at) return 1
      if (!b.visited_at) return -1
      return visitKey(b).localeCompare(visitKey(a))
    })
  }
  if (sortBy.value === 'rating') return copy.sort((a, b) => (b.rating || 0) - (a.rating || 0))
  if (sortBy.value === 'planned') return copy.sort((a, b) => cmpDate(a.planned_at, b.planned_at, false))
  if (sortBy.value === 'stop') {
    return copy.sort((a, b) => {
      const pa = tripPosition(a) ?? Infinity
      const pb = tripPosition(b) ?? Infinity
      return pa - pb
    })
  }
  return copy
})

// Switching ratings off must not leave the list sorted or filtered by something no longer shown.
watch(() => styleStore.showRatings, (show) => {
  if (show) return
  if (sortBy.value === 'rating') sortBy.value = 'added'
  if (detailFilter.value?.type === 'smart' && detailFilter.value.id === 'favorites') goBack()
})

watch(detailGroup, (group) => {
  if (!group && pane.value === 'detail') { goBack(); return }
  if (sortBy.value === 'stop' && !group?.item?.is_trip) sortBy.value = 'added'
})

function effectiveColor(m) { return markerColors(m, styleStore.colorMode)[0] }
function coords(m) { return `(${m.lat.toFixed(4)}, ${m.lng.toFixed(4)})` }

function selectMarker(m) {
  emit('fly-to', m)
  emit('open-marker', m)
}

// ── Collection date range ───────────────────────────────────────────────────
function formatDateRange(item) {
  if (!item?.is_trip) return null
  const fmt = (d) => {
    if (!d) return null
    const parts = d.split('-')
    if (parts.length === 1) return parts[0]
    const [y, mo, day] = parts
    if (day) return new Date(+y, +mo - 1, +day).toLocaleDateString('default', { day: 'numeric', month: 'short', year: 'numeric' })
    return new Date(+y, +mo - 1, 1).toLocaleDateString('default', { month: 'short', year: 'numeric' })
  }
  const start = fmt(item?.start_date)
  const end = fmt(item?.end_date)
  if (start && end) return `${start} – ${end}`
  if (start) return `From ${start}`
  if (end) return `Until ${end}`
  return null
}
</script>

<style scoped>
/* ── Sidebar shell ──────────────────────────────────────────────────────── */
.sidebar {
  width: 300px;
  flex-shrink: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--surface);
  border-left: 1px solid var(--border);
  overflow: hidden;
}

/* ── Two-pane slide track ────────────────────────────────────────────────── */
.pane-track {
  display: flex;
  width: 200%;
  height: 100%;
  transition: transform 0.22s ease;
}
.pane-track.is-detail { transform: translateX(-50%); }

.pane {
  width: 50%;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

/* ── Header ─────────────────────────────────────────────────────────────── */
.sidebar-header {
  flex-shrink: 0;
  border-bottom: 1px solid var(--border);
}

.header-row1 {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 8px 8px 6px 10px;
}

.header-row2 {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 8px 8px 10px;
  gap: 6px;
}

/* ── Tab row ─────────────────────────────────────────────────────────────── */
.tab-row {
  display: flex;
  border-bottom: 1px solid var(--border);
}

.tab-btn {
  flex: 1;
  padding: 8px 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-2);
  background: none;
  border: none;
  border-radius: 0;
  border-bottom: 2px solid transparent;
  cursor: pointer;
  transition: color 0.12s, border-color 0.12s;
  margin-bottom: -1px;
}
.tab-btn:hover { color: var(--text); }
.tab-btn.active { color: var(--accent); border-bottom-color: var(--accent); }

/* ── Muted group row (Uncategorized / No collection) ─────────────────────── */
.group-row-muted .group-name { color: var(--text-2); font-style: italic; }

.header-search {
  padding: 0 8px 8px 10px;
}

/* ── Controls ────────────────────────────────────────────────────────────── */
.search-wrap {
  flex: 1;
  min-width: 0;
  position: relative;
}

.search-input {
  padding: 6px 28px 6px 10px;
  font-size: 13px;
  border-radius: var(--radius);
  border: 1px solid var(--border);
  background: var(--surface-2);
  color: var(--text);
  width: 100%;
}
.search-input:focus { border-color: var(--accent); outline: none; }

.search-clear {
  position: absolute;
  right: 5px;
  top: 50%;
  transform: translateY(-50%);
  background: none;
  border: none;
  padding: 2px 5px;
  font-size: 11px;
  color: var(--text-2);
  cursor: pointer;
  border-radius: 3px;
  line-height: 1;
}
.search-clear:hover { color: var(--text); background: var(--border); }

.sort-wrap {
  position: relative;
  flex-shrink: 0;
}

.sort-btn.active {
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, var(--surface));
}

.sort-menu {
  position: absolute;
  top: calc(100% + 4px);
  right: 0;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: var(--shadow-lg);
  z-index: 100;
  min-width: 120px;
  overflow: hidden;
}

.sort-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 7px 10px;
  font-size: 12px;
  background: none;
  border: none;
  border-bottom: 1px solid var(--border);
  color: var(--text);
  cursor: pointer;
  text-align: left;
  transition: background 0.1s;
}
.sort-option:last-child { border-bottom: none; }
.sort-option:hover { background: var(--surface-2); }
.sort-option.selected { color: var(--accent); font-weight: 600; }
.sort-dir { font-size: 11px; }

.icon-btn {
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: none;
  border: none;
  border-radius: 6px;
  color: var(--text-2);
  font-size: 14px;
  flex-shrink: 0;
  padding: 0;
  transition: background 0.1s, color 0.1s;
}
.icon-btn:hover { background: var(--surface-2); color: var(--text); }

.back-btn {
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: none;
  border: none;
  border-radius: 6px;
  color: var(--text-2);
  flex-shrink: 0;
  padding: 0;
  transition: background 0.1s, color 0.1s;
}
.back-btn:hover { background: var(--surface-2); color: var(--text); }

.segmented {
  display: flex;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  overflow: hidden;
}
.seg-btn {
  padding: 3px 8px;
  font-size: 11px;
  background: none;
  border: none;
  border-right: 1px solid var(--border);
  color: var(--text-2);
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.1s, color 0.1s;
}
.seg-btn:last-child { border-right: none; }
.seg-btn:hover { background: var(--surface-2); color: var(--text); }
.seg-btn.active { background: var(--accent); color: var(--accent-text); }

/* ── Detail header extras ────────────────────────────────────────────────── */
.detail-title {
  flex: 1;
  font-size: 13px;
  font-weight: 700;
  color: var(--text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  margin: 0 4px;
}
.detail-count {
  font-size: 12px;
  color: var(--text-2);
  flex-shrink: 0;
}

/* ── Refinements ─────────────────────────────────────────────────────────── */
.refine-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  padding: 0 8px 8px 10px;
}
.refine-chip {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  max-width: 100%;
  min-width: 0;
  font-size: 11px;
  font-weight: 600;
  padding: 1px 1px 1px 8px;
  border-radius: 10px;
}
.refine-or { font-weight: 500; opacity: 0.75; }
.refine-chip-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.refine-chip-remove {
  background: none;
  border: none;
  color: inherit;
  font-size: 10px;
  line-height: 1;
  padding: 3px 6px;
  border-radius: 8px;
  cursor: pointer;
}
.refine-chip-remove:hover { background: color-mix(in srgb, currentColor 18%, transparent); }
.refine-add-btn {
  font-size: 11px;
  font-weight: 600;
  color: var(--accent);
  background: none;
  border: 1px dashed color-mix(in srgb, var(--accent) 40%, var(--border));
  border-radius: 10px;
  padding: 2px 8px;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.1s;
}
.refine-add-btn:hover, .refine-add-btn.active { background: color-mix(in srgb, var(--accent) 10%, var(--surface)); }

.refine-picker {
  display: flex;
  flex-direction: column;
  margin: 0 8px 8px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--surface);
  overflow: hidden;
}
.refine-tabs { display: flex; border-bottom: 1px solid var(--border); }
.refine-tabs .tab-btn { font-size: 12px; padding: 6px 0; }
.refine-done {
  flex-shrink: 0;
  padding: 0 10px;
  font-size: 12px;
  font-weight: 600;
  color: var(--accent);
  background: none;
  border: none;
  border-left: 1px solid var(--border);
  border-radius: 0;
  cursor: pointer;
}
.refine-search { display: flex; padding: 6px 6px 0; }
.refine-hint { font-size: 11px; color: var(--text-2); padding: 6px 10px 0; margin: 0; }
.refine-list {
  display: flex;
  flex-direction: column;
  max-height: 220px;
  overflow-y: auto;
  padding: 4px 0;
}
.refine-option {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 34px;
  padding: 6px 10px;
  background: none;
  border: none;
  border-radius: 0;
  text-align: left;
  font: inherit;
  color: inherit;
  cursor: pointer;
  flex-shrink: 0;
  transition: background 0.1s;
}
.refine-option:hover { background: var(--surface-2); }

/* ── Sidebar body ────────────────────────────────────────────────────────── */
.sidebar-body {
  flex: 1;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  padding-bottom: 8px;
}

/* ── Overview sections ───────────────────────────────────────────────────── */
.section-header {
  display: flex;
  align-items: center;
  padding: 10px 12px 4px;
}
.section-label {
  font-size: 10px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--text-2);
}

.group-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 10px 9px 12px;
  min-height: 46px;
  cursor: pointer;
  border-bottom: 1px solid var(--border);
  transition: background 0.1s;
}
.group-row:hover { background: var(--surface-2); }

.group-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  flex-shrink: 0;
}

.group-name {
  flex: 1;
  font-size: 13px;
  font-weight: 500;
  color: var(--text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.group-dates {
  font-size: 10px;
  color: var(--text-2);
  white-space: nowrap;
  flex-shrink: 0;
}

.trip-icon {
  color: var(--text-2);
  flex-shrink: 0;
}

.stop-badge {
  font-size: 10px;
  font-weight: 700;
  color: var(--text-2);
  margin-right: 3px;
}

.group-count {
  font-size: 11px;
  font-weight: 600;
  background: var(--border);
  color: var(--text-2);
  padding: 1px 6px;
  border-radius: 8px;
  min-width: 20px;
  text-align: center;
  flex-shrink: 0;
}

.group-arrow {
  font-size: 16px;
  color: var(--text-2);
  flex-shrink: 0;
  line-height: 1;
}

.add-group-btn {
  margin: 8px 12px 4px;
  padding: 7px 12px;
  font-size: 13px;
  font-weight: 500;
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 8%, var(--surface));
  border: 1px dashed color-mix(in srgb, var(--accent) 30%, var(--border));
  border-radius: var(--radius);
  cursor: pointer;
  text-align: left;
  flex-shrink: 0;
  transition: background 0.1s;
}
.add-group-btn:hover { background: color-mix(in srgb, var(--accent) 14%, var(--surface)); }

.sidebar-footer {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
}

.footer-add-btn { margin: 6px 12px; }

.footer-actions {
  display: flex;
  gap: 6px;
  padding: 4px 12px 10px;
}

.footer-action-btn {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 8px 10px;
  font-size: 13px;
  font-weight: 500;
  color: var(--text-2);
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  cursor: pointer;
  transition: background 0.1s, color 0.1s;
}
.footer-action-btn:hover { background: var(--border); color: var(--text); }
/* The kit's app switcher, dressed like the buttons beside it; its apps open above it, at the right */
.footer-apps { flex: 1; }
.footer-apps :deep(.apps-btn) {
  justify-content: center;
  gap: 6px;
  padding: 8px 10px;
  font-size: 13px;
  font-weight: 500;
  color: var(--text-2);
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: var(--radius);
}
.footer-apps :deep(.apps-btn .icon) { width: 16px; height: 16px; color: inherit; }
.footer-apps :deep(.apps-btn:hover), .footer-apps :deep(.apps-btn[aria-expanded="true"]) { background: var(--border); color: var(--text); }
.footer-apps :deep(.app-grid) { left: auto; right: 0; z-index: 1000; }

/* ── Marker rows ─────────────────────────────────────────────────────────── */
.marker-row {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  text-align: left;
  padding: 8px 12px;
  background: none;
  border: none;
  border-bottom: 1px solid var(--border);
  border-radius: 0;
  cursor: pointer;
  transition: background 0.1s;
}
.marker-row:last-of-type { border-bottom: none; }
.marker-row:hover { background: var(--surface-2); }

.color-dot { width: 10px; height: 10px; border-radius: 50%; flex-shrink: 0; }

.row-body { display: flex; flex-direction: column; gap: 3px; min-width: 0; }

.row-label {
  font-size: 13px;
  font-weight: 500;
  color: var(--text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.row-meta { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }

.tag { font-size: 11px; font-weight: 600; padding: 1px 6px; border-radius: 10px; }
.visited-dot { font-size: 11px; color: var(--text-2); }
.fav-dot, .rating-dot, .planned-dot { margin-left: 4px; }
.fav-dot { font-size: 11px; color: #e11d48; }
.rating-dot { font-size: 10px; color: #b45309; }
.planned-dot { font-size: 10px; color: #0369a1; }
.smart-lists { border-bottom: 1px solid var(--border); margin-bottom: 4px; padding-bottom: 4px; }
.smart-row { width: 100%; background: none; border: none; text-align: left; font: inherit; color: inherit; }
.smart-icon { width: 10px; text-align: center; font-size: 13px; flex-shrink: 0; }

/* ── Empty / hint states ─────────────────────────────────────────────────── */
.empty, .empty-hint {
  font-size: 13px;
  color: var(--text-2);
  padding: 10px 12px;
}
.empty { text-align: center; padding: 30px 16px; }

/* ── Drag handle: only visible on mobile ─────────────────────────────────── */
.drag-handle { display: none; }

/* ── Color mode row: only visible on mobile (replaces floating map control) ── */
.mobile-mode-row { display: none; }

/* ── Collapse button: only visible on mobile ─────────────────────────────── */
.collapse-btn { display: none; }

/* ── Mobile: bottom sheet ────────────────────────────────────────────────── */
@media (max-width: 640px) {
  .sidebar {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    top: auto;
    height: auto;
    z-index: 2000;
    width: 100vw;
    max-width: 100vw;
    max-height: 82vh;
    border-left: none;
    border-top: 1px solid var(--border);
    border-radius: 16px 16px 0 0;
    box-shadow: 0 -4px 24px rgba(0, 0, 0, 0.15);
    padding-bottom: var(--sab, 0px);
    overscroll-behavior: none;
  }

  .drag-handle {
    display: block;
    width: 100%;
    padding: 12px 0 8px;
    flex-shrink: 0;
    cursor: grab;
  }
  .drag-handle::after {
    content: '';
    display: block;
    width: 36px;
    height: 4px;
    background: var(--border);
    border-radius: 2px;
    margin: 0 auto;
  }

  .mobile-mode-row {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    padding: 6px 12px;
    border-bottom: 1px solid var(--border);
  }

  .mobile-cm-wrap {
    position: relative;
  }

  .mobile-cm-trigger {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 4px 9px;
    font-size: 12px;
    font-weight: 500;
    color: var(--text-2);
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    cursor: pointer;
    white-space: nowrap;
  }

  .mobile-cm-label { color: var(--accent); font-weight: 700; }

  .mobile-cm-chevron { transition: transform 0.15s; flex-shrink: 0; }
  .mobile-cm-chevron.open { transform: rotate(180deg); }

  .mobile-cm-dropdown {
    position: absolute;
    top: calc(100% + 4px);
    left: 0;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: var(--shadow-lg);
    overflow: hidden;
    min-width: 120px;
    z-index: 50;
  }

  .mobile-cm-option {
    display: block;
    width: 100%;
    padding: 8px 12px;
    font-size: 13px;
    font-weight: 500;
    text-align: left;
    background: none;
    border: none;
    border-bottom: 1px solid var(--border);
    color: var(--text-2);
    cursor: pointer;
    transition: background 0.1s, color 0.1s;
  }
  .mobile-cm-option:last-child { border-bottom: none; }
  .mobile-cm-option:hover { background: var(--surface-2); color: var(--text); }
  .mobile-cm-option.active { color: var(--accent); font-weight: 700; background: color-mix(in srgb, var(--accent) 8%, var(--surface)); }

  /* Fix flex chain so sidebar-body scrolls within max-height */
  .pane-track {
    flex: 1;
    height: auto;
    min-height: 0;
  }
  .pane { min-height: 0; }
  .sidebar-body { min-height: 0; }

  .collapse-btn { display: flex; }

  /* Finger-sized targets; the picker leaves room for the marker list below it */
  .refine-chip-remove { padding: 6px 8px; }
  .refine-add-btn { padding: 5px 10px; }
  .refine-list { max-height: 30vh; }
  .refine-option { min-height: 42px; }
}
</style>
