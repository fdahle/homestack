<script setup>
import { computed, ref } from 'vue'
import { t } from '../../i18n.js'
import { apiList } from '../../api.js'
import { EXPORT_FORMATS, exportFilename } from '../../utils/geoExport.js'
import { useMarkersStore } from '../../stores/markers.js'
import { useCategoriesStore } from '../../stores/categories.js'
import { useCollectionsStore } from '../../stores/collections.js'
import { usePersonsStore } from '../../stores/persons.js'
import { useImportExport } from '../../composables/useImportExport.js'
import TopBar from '../../kit/components/TopBar.vue'
import Icon from '../../kit/components/Icon.vue'

// What goes out: a backup (everything, to restore), a markers file (to pass on), the database
const categories = useCategoriesStore()
const collections = useCollectionsStore()
const { backingUp, backupError, doBackup, exporting, doExport, importError: exportError } =
  useImportExport(useMarkersStore(), categories, collections, usePersonsStore())

// Places for other map apps (utils/geoExport.js): all, or one collection or category
const scope = ref('all')
const mapExporting = ref(false)
const mapError = ref(null)
const scopeGroup = computed(() => {
  const [type, id] = scope.value.split(':')
  const list = type === 'collection' ? collections.items : type === 'category' ? categories.items : []
  return list.find((g) => String(g.id) === id) ?? null
})
async function exportMap(format) {
  mapExporting.value = true
  mapError.value = null
  try {
    const all = await apiList('/api/markers')
    const [type] = scope.value.split(':')
    const group = scopeGroup.value
    const markers = !group ? all : all.filter((m) => (type === 'collection' ? m.collections : m.categories)?.some((g) => g.id === group.id))
    if (!markers.length) throw new Error(t('settings.mapFileEmpty'))
    const name = group?.name || 'Fernweh'
    const { ext, type: mime, build } = EXPORT_FORMATS[format]
    const url = URL.createObjectURL(new Blob([build(name, markers, { trip: type === 'collection' ? group : null })], { type: mime }))
    Object.assign(document.createElement('a'), { href: url, download: exportFilename(name, ext) }).click()
    URL.revokeObjectURL(url)
  } catch (err) {
    mapError.value = err.message
  } finally { mapExporting.value = false }
}
</script>

<template>
  <TopBar :title="t('settings.export')" back="/settings" />
  <main>
    <section class="card form">
      <h2>{{ t('settings.backup') }}</h2>
      <p class="muted small">{{ t('settings.backupHint') }}</p>
      <div class="row-buttons">
        <button class="btn small" :disabled="backingUp" @click="doBackup"><Icon name="download" />{{ backingUp ? t('settings.preparing') : t('settings.backupButton') }}</button>
      </div>
      <p v-if="backupError" class="error small">{{ backupError }}</p>
    </section>

    <section class="card form">
      <h2>{{ t('settings.markerFile') }}</h2>
      <p class="muted small">{{ t('settings.markerFileHint') }}</p>
      <div class="row-buttons">
        <button class="btn small" :disabled="exporting" @click="doExport"><Icon name="download" />{{ exporting ? t('settings.preparing') : t('settings.markerFileButton') }}</button>
      </div>
      <p v-if="exportError" class="error small">{{ exportError }}</p>
    </section>

    <section class="card form">
      <h2>{{ t('settings.mapFile') }}</h2>
      <p class="muted small">{{ t('settings.mapFileHint') }}</p>
      <label>
        <span>{{ t('settings.mapFileWhich') }}</span>
        <select v-model="scope">
          <option value="all">{{ t('settings.mapFileAll') }}</option>
          <optgroup v-if="collections.items.length" :label="t('settings.mapFileCollections')">
            <option v-for="c in collections.items" :key="c.id" :value="`collection:${c.id}`">{{ c.name }}</option>
          </optgroup>
          <optgroup v-if="categories.items.length" :label="t('settings.mapFileCategories')">
            <option v-for="c in categories.items" :key="c.id" :value="`category:${c.id}`">{{ c.name }}</option>
          </optgroup>
        </select>
      </label>
      <div class="row-buttons">
        <button v-for="f in ['geojson', 'kml', 'gpx']" :key="f" class="btn small" :disabled="mapExporting" @click="exportMap(f)"><Icon name="download" />{{ f === 'geojson' ? 'GeoJSON' : f.toUpperCase() }}</button>
      </div>
      <p v-if="mapError" class="error small">{{ mapError }}</p>
    </section>

    <section class="card form">
      <h2>{{ t('settings.database') }}</h2>
      <p class="muted small">{{ t('settings.databaseHint') }}</p>
      <div class="row-buttons">
        <a class="btn small" href="/api/backup/database" download><Icon name="download" />{{ t('settings.databaseButton') }}</a>
      </div>
    </section>
  </main>
</template>
