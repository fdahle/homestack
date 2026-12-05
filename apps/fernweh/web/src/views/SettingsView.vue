<script setup>
import { computed, inject, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import 'virtual:kit-page.css'
import { lang, t } from '../i18n.js'
import { addIcons } from '../kit/icons.js'
import { relativeDay, toast, useShortcut } from '../kit/util.js'
import { currentSettings, DEFAULT_RADIUS, saveSettings } from '../utils/settings.js'
import { TILES, validTileKey } from '../utils/mapStyle.js'
import { useStyleStore } from '../stores/style.js'
import { loadTrash, trash } from './settings/trash.js'
import { useStammtisch } from '../composables/useStammtisch.js'
import { familyStatus, loadFamilyStatus } from '../composables/useFamilyLayer.js'
import { useMarkersStore } from '../stores/markers.js'
import { openDuplicates } from '../utils/duplicates.js'
import Icon from '../kit/components/Icon.vue'
import TopBar from '../kit/components/TopBar.vue'
import SplitView from '../kit/components/SplitView.vue'
import SettingsGroup from '../kit/components/SettingsGroup.vue'
import SettingsRow from '../kit/components/SettingsRow.vue'
import GeneralSettings from '../kit/components/GeneralSettings.vue'

// Fernweh's settings, the list every homestack app has: the map and the markers, the services it
// talks to, then light or dark, import, export and the account. Bigger parts open as a page,
// beside the list on a computer. They lie over the map, which MapView provides as `fernwehMap`.
addIcons({
  pin: '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.5"/>',
  route: '<circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="5.5" r="2.5"/><path d="M8 18.5h7.5a3.5 3.5 0 0 0 0-7h-7a3.5 3.5 0 0 1 0-6H16"/>',
  table: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M3.5 9.5h17M3.5 14.5h17M9.5 9.5v10"/>',
})

const map = inject('fernwehMap')
const route = useRoute()
const styleStore = useStyleStore()
const stammtisch = useStammtisch()

// Escape closes the settings (an open page beside the list first: SplitView)
useShortcut('Escape', () => (route.matched.length > 2 ? false : map.close()))

const s = currentSettings
const start = computed(() => {
  const { lat, lng, zoom } = s.value
  return lat == null ? null : `${(+lat).toFixed(2)}, ${(+lng).toFixed(2)} · ${t('settings.zoomValue', { n: zoom ?? 2 })}`
})
const style = computed(() => TILES[validTileKey(s.value.tile)].label)
const cluster = computed(() => s.value.cluster !== false)
function setCluster(on) {
  saveSettings({ cluster: on })
  map.setCluster(on)
}
const routing = computed(() => (s.value.orsApiKey ? t('settings.routingOwn') : t('settings.routingFree')))

onMounted(() => {
  stammtisch.load()
  loadFamilyStatus()
  loadTrash().catch(() => {}) // the page says why
})
const markersStore = useMarkersStore()
const trashCount = computed(() => trash.value?.length || null)
// Groups of places saved twice (utils/duplicates.js), not counting those said to be different
const duplicateCount = computed(() => openDuplicates(markersStore.items).length || null)

const sync = computed(() => {
  if (!stammtisch.enabled.value) return { state: 'off', value: t('settings.stammtischOff') }
  if (stammtisch.syncing.value) return { state: 'off', value: t('settings.syncing') }
  const last = stammtisch.last.value
  if (stammtisch.syncError.value || last?.errors.length) return { state: 'error', value: t('account.syncError') }
  if (!last?.finished_at) return { state: 'off', value: t('settings.notYet') }
  const time = new Date(last.finished_at).toLocaleTimeString(lang.value, { hour: '2-digit', minute: '2-digit' })
  return { state: last.not_found.length ? 'warn' : 'ok', value: `${relativeDay(last.finished_at)}, ${time}` }
})
</script>

<template>
  <SplitView>
    <TopBar :title="t('nav.settings')">
      <button class="icon-btn" :aria-label="t('close')" :title="`${t('close')} (Esc)`" @click="map.close()"><Icon name="close" /></button>
    </TopBar>
    <main>
      <SettingsGroup :title="t('settings.map')" :note="t('settings.mapNote')">
        <SettingsRow icon="pin" :label="t('settings.start')" :value="start" to="/settings/start" />
        <SettingsRow icon="stack" :label="t('settings.style')" :value="style" to="/settings/map-style" />
        <SettingsRow icon="grid" :label="t('settings.cluster')" :hint="t('settings.clusterHint')">
          <input type="checkbox" :checked="cluster" :aria-label="t('settings.cluster')" @change="setCluster($event.target.checked)" />
        </SettingsRow>
        <SettingsRow v-if="familyStatus?.enabled" icon="user" :label="t('settings.family')" :hint="t('settings.familyHint')">
          <input type="checkbox" :checked="!!s.showFamily" :aria-label="t('settings.family')" @change="saveSettings({ showFamily: $event.target.checked })" />
        </SettingsRow>
        <SettingsRow icon="search" :label="t('settings.nearby')" :value="`${s.poiRadius ?? DEFAULT_RADIUS} m`" to="/settings/nearby" />
      </SettingsGroup>

      <SettingsGroup :title="t('settings.markers')">
        <SettingsRow icon="heart" :label="t('settings.ratings')" :hint="t('settings.ratingsHint')">
          <input type="checkbox" :checked="styleStore.showRatings" :aria-label="t('settings.ratings')" @change="styleStore.setShowRatings($event.target.checked)" />
        </SettingsRow>
        <SettingsRow icon="user" :label="t('settings.firstNames')" :hint="t('settings.firstNamesHint')">
          <input type="checkbox" :checked="styleStore.firstNameOnly" :aria-label="t('settings.firstNames')" @change="styleStore.setFirstNameOnly($event.target.checked)" />
        </SettingsRow>
        <SettingsRow icon="table" :label="t('settings.table')" :hint="t('settings.tableHint')" action @click="map.openMarkerTable()" />
        <SettingsRow icon="stack" :label="t('settings.duplicates')" :value="duplicateCount" to="/settings/duplicates" />
        <SettingsRow icon="trash" :label="t('settings.trash')" :value="trashCount" to="/settings/trash" />
      </SettingsGroup>

      <SettingsGroup :title="t('account.connections')">
        <SettingsRow icon="route" :label="t('settings.routing')" :value="routing" to="/settings/routing" />
        <SettingsRow icon="sync" label="Contacts" v-bind="sync" to="/settings/contacts" />
      </SettingsGroup>

      <GeneralSettings>
        <SettingsRow icon="upload" :label="t('settings.import')" :hint="t('settings.importHint')" to="/settings/import" />
        <SettingsRow icon="download" :label="t('settings.export')" :hint="t('settings.exportHint')" to="/settings/export" />
      </GeneralSettings>
    </main>
  </SplitView>
  <div v-if="toast.text" class="toast" role="status">{{ toast.text }}</div>
</template>

<style>
/* Fernweh's own element styles (App.vue) are for the map's panels; here the kit's look applies */
.kit-page label { margin: 0; font-size: inherit; font-weight: inherit; color: inherit; }
.kit-page button.set-row { border-radius: 0; }
</style>
