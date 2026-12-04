<script setup>
import { computed, inject, ref } from 'vue'
import { t } from '../../i18n.js'
import { useMarkersStore } from '../../stores/markers.js'
import { groupKey, keepApart, openDuplicates } from '../../utils/duplicates.js'
import TopBar from '../../kit/components/TopBar.vue'
import Icon from '../../kit/components/Icon.vue'

// Places saved twice (utils/duplicates.js): look at one on the map, delete one (it goes to the
// trash), or say a group isn't the same place (remembered on this device)
const map = inject('fernwehMap')
const markersStore = useMarkersStore()
const busy = ref(false)
const error = ref('')

const groups = computed(() => openDuplicates(markersStore.items))

async function remove(marker) {
  busy.value = true
  error.value = ''
  try { await markersStore.remove(marker.id) } catch (err) { error.value = err.message } finally { busy.value = false }
}

const label = (m) => m.label || m.address || `${m.lat.toFixed(5)}, ${m.lng.toFixed(5)}`
const details = (m) => [
  m.address && m.label ? m.address : null,
  ...(m.collections ?? []).map((c) => c.name),
  ...(m.categories ?? []).map((c) => c.name),
  m.visited_at ? t('filter.visited') : null,
].filter(Boolean).join(' · ')
</script>

<template>
  <TopBar :title="t('settings.duplicates')" back="/settings" />
  <main>
    <p class="muted small">{{ t('settings.duplicatesHint') }}</p>
    <p v-if="error" class="error">{{ error }}</p>
    <p v-if="!groups.length" class="empty">{{ t('settings.duplicatesNone') }}</p>
    <section v-for="group in groups" :key="groupKey(group)" class="card dup-group">
      <ul class="set-list">
        <li v-for="m in group" :key="m.id" class="set-row">
          <span class="set-label">{{ label(m) }}<small v-if="details(m)" class="set-hint">{{ details(m) }}</small></span>
          <button class="btn small" @click="map.openMarker(m.id)">{{ t('settings.duplicatesShow') }}</button>
          <button class="icon-btn danger" :disabled="busy" :aria-label="t('settings.duplicatesDelete', { name: label(m) })" :title="t('settings.duplicatesDelete', { name: label(m) })" @click="remove(m)"><Icon name="trash" /></button>
        </li>
      </ul>
      <button class="btn small subtle" @click="keepApart(group)">{{ t('settings.duplicatesKeep') }}</button>
    </section>
  </main>
</template>

<style scoped>
.dup-group { margin-top: 12px; display: flex; flex-direction: column; gap: 8px; align-items: flex-start; }
.dup-group .set-list { list-style: none; margin: 0; padding: 0; width: 100%; }
.dup-group .set-label { overflow: hidden; }
</style>
