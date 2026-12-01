<script setup>
import { inject } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import { t } from '../../i18n.js'
import { useMarkersStore } from '../../stores/markers.js'
import { useCategoriesStore } from '../../stores/categories.js'
import { useCollectionsStore } from '../../stores/collections.js'
import { usePersonsStore } from '../../stores/persons.js'
import { useImportExport } from '../../composables/useImportExport.js'
import TopBar from '../../kit/components/TopBar.vue'
import Icon from '../../kit/components/Icon.vue'

// What comes in: a Fernweh markers file (adds), places from other apps (a preview on the map),
// a backup (replaces everything)
const map = inject('fernwehMap')
const {
  restoreInput, restoreFile, restoreData, restoreError, restoreStatus,
  restoring, onRestoreFileSelected, cancelRestore, doRestore,
  fileInput, importFile, importMarkers, importError, importStatus,
  importing, importProgress, importFailed, onFileSelected, doImport,
} = useImportExport(useMarkersStore(), useCategoriesStore(), useCollectionsStore(), usePersonsStore())

// Leaving stops a running import (its requests end with the page)
onBeforeRouteLeave(() => !(importing.value || restoring.value) || confirm(t('settings.leaveRunning')))
</script>

<template>
  <TopBar :title="t('settings.import')" back="/settings" />
  <main>
    <section class="card form">
      <h2>{{ t('settings.importFile') }}</h2>
      <p class="muted small">{{ t('settings.importFileHint') }}</p>
      <input ref="fileInput" type="file" accept=".json" hidden @change="onFileSelected" />
      <div class="row-buttons">
        <button class="btn small" :disabled="importing" @click="fileInput.click()"><Icon name="upload" />{{ t('settings.importFileButton') }}</button>
        <span v-if="importFile" class="muted small file">{{ importFile.name }}<template v-if="importMarkers"> · {{ t('settings.markersCount', { n: importMarkers.length }) }}</template></span>
      </div>
      <p v-if="importError" class="error small">{{ importError }}</p>
      <p v-if="importStatus" class="ok-text small">{{ importStatus }}</p>
      <p v-if="importFailed.length" class="error small">{{ t('settings.importFailed', { names: importFailed.map((f) => f.label).join(', ') }) }}</p>
      <button v-if="importMarkers?.length" class="btn primary" :disabled="importing" @click="doImport">
        {{ importing ? t('settings.importRunning', { done: importProgress, n: importMarkers.length }) : t('settings.importRun', { n: importMarkers.length }) }}
      </button>
    </section>

    <section class="card form">
      <h2>{{ t('settings.places') }}</h2>
      <p class="muted small">{{ t('settings.placesHint') }}</p>
      <div class="row-buttons">
        <button class="btn small" @click="map.openPlacesImport()"><Icon name="pin" />{{ t('settings.placesButton') }}</button>
      </div>
    </section>

    <section class="card form">
      <h2>{{ t('settings.restore') }}</h2>
      <p class="muted small">{{ t('settings.restoreHint') }}</p>
      <input ref="restoreInput" type="file" accept=".json" hidden @change="onRestoreFileSelected" />
      <div class="row-buttons">
        <button class="btn small" :disabled="restoring" @click="restoreInput.click()"><Icon name="upload" />{{ t('settings.restoreButton') }}</button>
        <span v-if="restoreFile && restoreData" class="muted small file">{{ restoreFile.name }}</span>
      </div>
      <p v-if="restoreData" class="muted small">
        {{ t('settings.counted', { markers: restoreData.markers.length, categories: restoreData.categories.length, collections: restoreData.collections.length, persons: restoreData.persons.length }) }}
      </p>
      <p v-if="restoreError" class="error small">{{ restoreError }}</p>
      <p v-if="restoreStatus" class="ok-text small">{{ restoreStatus }}</p>
      <template v-if="restoreData && !restoreStatus">
        <p class="info warn-box">{{ t('settings.restoreWarn') }}</p>
        <div class="row-buttons">
          <button class="btn small subtle" @click="cancelRestore">{{ t('settings.cancel') }}</button>
          <button class="btn small danger" :disabled="restoring" @click="doRestore">{{ restoring ? t('settings.restoring') : t('settings.restoreRun') }}</button>
        </div>
      </template>
    </section>
  </main>
</template>

<style scoped>
.file { overflow-wrap: anywhere; }
.warn-box { margin: 0; }
</style>
