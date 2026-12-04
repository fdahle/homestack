<script setup>
import { computed, onMounted } from 'vue';
import { t } from '../i18n.js';
import { online } from '../util.js';
import { areas, loadSettings, store, sync, trashedTasks } from '../store/tasks.js';
import TopBar from '../kit/components/TopBar.vue';
import SplitView from '../kit/components/SplitView.vue';
import SettingsGroup from '../kit/components/SettingsGroup.vue';
import SettingsRow from '../kit/components/SettingsRow.vue';
import GeneralSettings from '../kit/components/GeneralSettings.vue';
import DeviceRow from '../kit/components/DeviceRow.vue';
import RestoreRow from '../kit/components/RestoreRow.vue';

// The settings as a list; areas, reminders, the calendar and this device open as a page,
// beside the list on a computer
onMounted(loadSettings);

const reminders = computed(() => {
  const n = store.settings?.pushDevices;
  if (n == null) return {};
  return n ? { state: 'ok', value: n === 1 ? t('settings.devicesOne') : t('settings.devicesMany', { n }) } : { state: 'off', value: t('settings.off') };
});
const areaCount = computed(() => areas.list.value.length || null);
const trashCount = computed(() => trashedTasks.value.length || null);
// What the question before a restore says (kit/components/RestoreRow.vue)
const restoreWhat = (backup) => t('settings.restoreWhat', { tasks: backup.tasks?.length ?? 0, lists: backup.lists?.length ?? 0 });
</script>

<template>
  <SplitView>
    <TopBar :title="t('nav.settings')" sidebar-page back="/" />
    <main>
      <SettingsGroup title="To-do">
        <SettingsRow icon="grid" :label="t('areas.title')" :value="areaCount" to="/settings/areas" />
        <SettingsRow icon="bell" :label="t('settings.reminders')" v-bind="reminders" to="/settings/reminders" />
        <SettingsRow icon="trash" :label="t('trash.title')" :value="trashCount" to="/settings/trash" />
      </SettingsGroup>

      <SettingsGroup :title="t('account.connections')">
        <SettingsRow icon="calendar" :label="t('settings.calendar')" to="/settings/calendar" />
      </SettingsGroup>

      <GeneralSettings>
        <DeviceRow :store="store" />
        <SettingsRow v-if="online" icon="download" :label="t('settings.export')" :hint="t('settings.exportShort')" href="/api/export.json" download />
        <SettingsRow v-else icon="download" :label="t('settings.export')" :hint="t('settings.offlineOnly')" />
        <RestoreRow v-if="online" app="todo" :what="restoreWhat" @restored="sync()" />
      </GeneralSettings>
    </main>
  </SplitView>
</template>
