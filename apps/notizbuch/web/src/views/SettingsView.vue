<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { api } from '../api.js';
import { t } from '../i18n.js';
import { online } from '../util.js';
import { formatSize } from '../lib/files.js';
import { areas, labelCounts, store } from '../store/notes.js';
import TopBar from '../kit/components/TopBar.vue';
import SplitView from '../kit/components/SplitView.vue';
import SettingsGroup from '../kit/components/SettingsGroup.vue';
import SettingsRow from '../kit/components/SettingsRow.vue';
import GeneralSettings from '../kit/components/GeneralSettings.vue';
import DeviceRow from '../kit/components/DeviceRow.vue';

// The settings as a list; labels, areas, this device and import open as a page,
// beside the list on a computer.
const labelCount = computed(() => labelCounts.value.length || null);
const areaCount = computed(() => areas.list.value.length || null);

// Server file storage quota: live from /api/storage when online, cached from /api/settings offline
const liveStorage = ref(null);
async function refreshStorage() {
  if (!online.value) return;
  try {
    liveStorage.value = await api('/storage');
  } catch { /* keep cached */ }
}
onMounted(refreshStorage);
watch(online, (isOnline) => isOnline && refreshStorage());

const storage = computed(() => {
  if (liveStorage.value) return liveStorage.value;
  if (store.settings?.storageLimit > 0) {
    return { used: store.settings.storageUsed || 0, limit: store.settings.storageLimit };
  }
  return null;
});
const storagePercent = computed(() => {
  if (!storage.value || !storage.value.limit) return 0;
  return Math.min(100, Math.round((storage.value.used / storage.value.limit) * 100));
});
const storageHint = computed(() =>
  storage.value ? t('settings.storageUsed', { used: formatSize(storage.value.used), limit: formatSize(storage.value.limit) }) : '',
);
</script>

<template>
  <SplitView>
    <TopBar :title="t('nav.settings')" sidebar-page back="/" />
    <main>
      <SettingsGroup title="Notizbuch">
        <SettingsRow icon="tag" :label="t('settings.labels')" :value="labelCount" to="/settings/labels" />
        <SettingsRow icon="grid" :label="t('areas.title')" :value="areaCount" to="/settings/areas" />
      </SettingsGroup>

      <GeneralSettings>
        <DeviceRow :store="store" />
        <SettingsRow
          v-if="storage"
          class="storage-row"
          icon="stack"
          :label="t('settings.storage')"
          :hint="storageHint"
          :value="`${storagePercent}%`"
        >
          <div
            class="storage-bar"
            role="progressbar"
            :aria-label="t('settings.storage')"
            :aria-valuenow="storagePercent"
            aria-valuemin="0"
            aria-valuemax="100"
          >
            <div
              class="storage-fill"
              :class="{ warn: storagePercent >= 80 && storagePercent < 95, danger: storagePercent >= 95 }"
              :style="{ width: `${storagePercent}%` }"
            ></div>
          </div>
        </SettingsRow>
        <SettingsRow icon="upload" :label="t('settings.import')" :hint="t('settings.importShort')" to="/settings/import" />
        <SettingsRow v-if="online" icon="download" :label="t('settings.export')" :hint="t('settings.exportShort')" href="/api/export" download />
        <SettingsRow v-else icon="download" :label="t('settings.export')" :hint="t('settings.exportOffline')" />
      </GeneralSettings>
    </main>
  </SplitView>
</template>
