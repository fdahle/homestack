<script setup>
import { computed } from 'vue';
import { t } from '../i18n.js';
import { online } from '../util.js';
import { areas, labelCounts, store } from '../store/notes.js';
import TopBar from '../kit/components/TopBar.vue';
import SplitView from '../kit/components/SplitView.vue';
import SettingsGroup from '../kit/components/SettingsGroup.vue';
import SettingsRow from '../kit/components/SettingsRow.vue';
import GeneralSettings from '../kit/components/GeneralSettings.vue';
import DeviceRow from '../kit/components/DeviceRow.vue';

// The settings as a list; labels, areas, this device and the import from Google Keep open as a
// page, beside the list on a computer
const labelCount = computed(() => labelCounts.value.length || null);
const areaCount = computed(() => areas.list.value.length || null);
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
        <SettingsRow icon="upload" :label="t('settings.import')" to="/settings/import" />
        <SettingsRow v-if="online" icon="download" :label="t('settings.export')" :hint="t('settings.exportShort')" href="/api/export" download />
        <SettingsRow v-else icon="download" :label="t('settings.export')" :hint="t('settings.exportOffline')" />
      </GeneralSettings>
    </main>
  </SplitView>
</template>
