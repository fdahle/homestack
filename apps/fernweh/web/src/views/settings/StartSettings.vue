<script setup>
import { inject, ref } from 'vue'
import { t } from '../../i18n.js'
import { loadSettings, saveSettings } from '../../utils/settings.js'
import TopBar from '../../kit/components/TopBar.vue'
import Icon from '../../kit/components/Icon.vue'

// Where the map stands when the app opens: typed in, this device's location, or the map as it is now
const map = inject('fernwehMap')
const saved = loadSettings()
const form = ref({ lat: saved.lat ?? 20, lng: saved.lng ?? 0, zoom: saved.zoom ?? 2 })
const locating = ref(false)
const error = ref('')

function save() {
  const { lat, lng, zoom } = form.value
  if ([lat, lng, zoom].every(Number.isFinite)) saveSettings({ lat, lng, zoom })
}

function fill(view) {
  form.value = view
  save()
}

function useCurrentView() {
  const view = map.view()
  if (view) fill(view)
}

function useMyLocation() {
  if (!navigator.geolocation) return (error.value = t('settings.noGeolocation'))
  locating.value = true
  error.value = ''
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      fill({ lat: +pos.coords.latitude.toFixed(5), lng: +pos.coords.longitude.toFixed(5), zoom: 13 })
      locating.value = false
    },
    (err) => {
      error.value = err.code === 1 ? t('settings.locationDenied') : t('settings.locationFailed')
      locating.value = false
    },
    { timeout: 10000 },
  )
}
</script>

<template>
  <TopBar :title="t('settings.start')" back="/settings" />
  <main>
    <section class="card form">
      <p class="muted small">{{ t('settings.startHint') }}</p>
      <div class="two">
        <label><span>{{ t('settings.lat') }}</span><input v-model.number="form.lat" type="number" step="any" min="-90" max="90" @change="save" /></label>
        <label><span>{{ t('settings.lng') }}</span><input v-model.number="form.lng" type="number" step="any" min="-180" max="180" @change="save" /></label>
      </div>
      <label><span>{{ t('settings.zoom') }}</span><input v-model.number="form.zoom" type="number" min="1" max="19" step="1" @change="save" /></label>
      <p class="muted small">{{ t('settings.fillIn') }}</p>
      <div class="row-buttons">
        <button class="btn small" :disabled="locating" @click="useMyLocation"><Icon name="pin" />{{ locating ? t('settings.locating') : t('settings.myLocation') }}</button>
        <button class="btn small" @click="useCurrentView">{{ t('settings.currentView') }}</button>
      </div>
      <p v-if="error" class="error small">{{ error }}</p>
    </section>
  </main>
</template>
