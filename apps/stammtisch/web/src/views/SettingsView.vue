<script setup>
import { computed, onMounted } from 'vue';
import { t } from '../i18n.js';
import { loadSettings, settings } from '../settings.js';
import TopBar from '../kit/components/TopBar.vue';
import SplitView from '../kit/components/SplitView.vue';
import SettingsGroup from '../kit/components/SettingsGroup.vue';
import SettingsRow from '../kit/components/SettingsRow.vue';
import GeneralSettings from '../kit/components/GeneralSettings.vue';
import RestoreRow from '../kit/components/RestoreRow.vue';

// The settings as a list; reminders, the calendar and WhatsApp open as a page, beside the list
// on a computer
onMounted(loadSettings);

const reminders = computed(() => {
  const n = settings.value?.pushDevices;
  if (n == null) return {};
  return n ? { state: 'ok', value: n === 1 ? t('settings.devicesOne') : t('settings.devicesMany', { n }) } : { state: 'off', value: t('settings.off') };
});
const whatsappNames = computed(() => settings.value?.whatsappMe.join(', ') || null);
</script>

<template>
  <SplitView>
    <TopBar :title="t('nav.settings')" sidebar-page back="/" />
    <main>
      <SettingsGroup title="Stammtisch">
        <SettingsRow icon="bell" :label="t('settings.reminders')" v-bind="reminders" to="/settings/reminders" />
      </SettingsGroup>

      <SettingsGroup :title="t('account.connections')">
        <SettingsRow icon="calendar" :label="t('settings.calendar')" to="/settings/calendar" />
        <SettingsRow icon="chat" label="WhatsApp" :value="whatsappNames" to="/settings/whatsapp" />
      </SettingsGroup>

      <GeneralSettings>
        <SettingsRow icon="download" :label="t('settings.export')" :hint="t('settings.exportHint')" href="/api/export.json" download />
        <RestoreRow app="stammtisch" :what="(b) => t('settings.restoreWhat', { friends: b.friends?.length ?? 0, events: b.events?.length ?? 0 })" />
      </GeneralSettings>
    </main>
  </SplitView>
</template>
