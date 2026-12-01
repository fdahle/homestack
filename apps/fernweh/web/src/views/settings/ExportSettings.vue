<script setup>
import { t } from '../../i18n.js'
import { useMarkersStore } from '../../stores/markers.js'
import { useCategoriesStore } from '../../stores/categories.js'
import { useCollectionsStore } from '../../stores/collections.js'
import { usePersonsStore } from '../../stores/persons.js'
import { useImportExport } from '../../composables/useImportExport.js'
import TopBar from '../../kit/components/TopBar.vue'
import Icon from '../../kit/components/Icon.vue'

// What goes out: a backup (everything, to restore), a markers file (to pass on), the database
const { backingUp, backupError, doBackup, exporting, doExport, importError: exportError } =
  useImportExport(useMarkersStore(), useCategoriesStore(), useCollectionsStore(), usePersonsStore())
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
      <h2>{{ t('settings.database') }}</h2>
      <p class="muted small">{{ t('settings.databaseHint') }}</p>
      <div class="row-buttons">
        <a class="btn small" href="/api/backup/database" download><Icon name="download" />{{ t('settings.databaseButton') }}</a>
      </div>
    </section>
  </main>
</template>
