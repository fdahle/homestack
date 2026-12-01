<script setup>
import { onMounted, ref } from 'vue'
import { t } from '../../i18n.js'
import { useMarkersStore } from '../../stores/markers.js'
import { loadTrash, trash } from './trash.js'
import TopBar from '../../kit/components/TopBar.vue'
import Icon from '../../kit/components/Icon.vue'

// Recently deleted markers: back with everything they had, or gone for good
const markersStore = useMarkersStore()
const busy = ref(false)
const error = ref('')

async function run(action) {
  busy.value = true
  error.value = ''
  try { await action() } catch (err) { error.value = err.message } finally { busy.value = false }
}

onMounted(() => run(loadTrash))

const label = (item) => item.label || t('settings.trashUnnamed')
const restore = (item) => run(async () => {
  await markersStore.restoreFromTrash(item.id)
  trash.value = trash.value.filter((i) => i !== item)
})
const removeForever = (item) => run(async () => {
  await markersStore.deleteFromTrash(item.id)
  trash.value = trash.value.filter((i) => i !== item)
})
const empty = () => {
  if (!confirm(t('settings.emptyTrashConfirm', { n: trash.value.length }))) return
  run(async () => {
    await markersStore.emptyTrash()
    trash.value = []
  })
}

// SQLite stores UTC as "YYYY-MM-DD HH:MM:SS".
function deletedOn(value) {
  const date = new Date(value.replace(' ', 'T') + 'Z')
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}
</script>

<template>
  <TopBar :title="t('settings.trash')" back="/settings" />
  <main>
    <p class="muted small">{{ t('settings.trashHint') }}</p>
    <p v-if="error" class="error">{{ error }}</p>
    <p v-else-if="trash && !trash.length" class="empty">{{ t('settings.trashEmpty') }}</p>
    <template v-if="trash?.length">
      <ul class="set-list trash-list">
        <li v-for="item in trash" :key="item.id" class="set-row">
          <span class="set-label">{{ label(item) }}<small class="set-hint">{{ deletedOn(item.deleted_at) }}</small></span>
          <button class="btn small" :disabled="busy" @click="restore(item)">{{ t('settings.undelete') }}</button>
          <button class="icon-btn danger" :disabled="busy" :aria-label="t('settings.deleteForever', { name: label(item) })" :title="t('settings.deleteForever', { name: label(item) })" @click="removeForever(item)"><Icon name="trash" /></button>
        </li>
      </ul>
      <button class="btn wide danger" :disabled="busy" @click="empty"><Icon name="trash" />{{ t('settings.emptyTrash') }}</button>
    </template>
  </main>
</template>

<style scoped>
.trash-list { list-style: none; margin: 12px 0 0; padding: 0; }
.trash-list .set-label { overflow: hidden; }
</style>
