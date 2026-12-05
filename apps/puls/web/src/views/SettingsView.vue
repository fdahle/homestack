<script setup>
import { computed, onMounted } from 'vue';
import { t } from '../i18n.js';
import { online, relativeDay } from '../api.js';
import { habits, liveFoods, loadSettings, sports, store, sync, target } from '../store/puls.js';
import TopBar from '../kit/components/TopBar.vue';
import SplitView from '../kit/components/SplitView.vue';
import SettingsGroup from '../kit/components/SettingsGroup.vue';
import SettingsRow from '../kit/components/SettingsRow.vue';
import GeneralSettings from '../kit/components/GeneralSettings.vue';
import DeviceRow from '../kit/components/DeviceRow.vue';
import RestoreRow from '../kit/components/RestoreRow.vue';

// The settings as a list; each part opens as a page, beside the list on a computer
onMounted(loadSettings);

const count = (n) => n || null;

const garmin = computed(() => {
  const g = store.settings.garmin;
  if (!g) return {};
  if (!g.available) return { state: 'off', value: t('settings.off') };
  if (g.needsLogin || g.error) return { state: 'warn', value: t('settings.garminPaused') };
  if (g.connected) return { state: 'ok', value: g.lastOk ? relativeDay(g.lastOk) : t('settings.garminConnected') };
  return { state: 'off', value: t('settings.garminNotConnected') };
});
const ai = computed(() => (store.settings.ai ? { state: 'ok', value: t('settings.aiOn') } : { state: 'off', value: t('settings.off') }));
const pushRow = computed(() => {
  const n = store.settings.pushDevices ?? 0;
  return n > 0 ? { state: 'ok', value: t('settings.pushOnShort', { n }) } : { state: 'off', value: t('settings.off') };
});
// What the question before a restore says (kit/components/RestoreRow.vue)
const restoreWhat = (backup) => t('settings.restoreWhat', { meals: backup.meals?.length ?? 0, sessions: backup.sessions?.length ?? 0 });
// Then the target from the backup, and everything else with the sync
const restored = () => {
  loadSettings();
  sync();
};
</script>

<template>
  <SplitView>
    <TopBar :title="t('nav.settings')" sidebar-page back="/" />
    <main>
      <SettingsGroup title="Puls">
        <SettingsRow icon="target" :label="t('settings.target')" :value="t('settings.targetShort', { low: target.low, high: target.high })" to="/settings/target" />
        <SettingsRow icon="plate" :label="t('settings.foods')" :value="count(liveFoods.length)" to="/settings/foods" />
        <SettingsRow icon="dumbbell" :label="t('settings.sports')" :value="count(sports.length)" to="/settings/sports" />
        <SettingsRow icon="check" :label="t('settings.habits')" :value="count(habits.length)" to="/settings/habits" />
        <SettingsRow icon="bell" :label="t('settings.nudges')" v-bind="pushRow" to="/settings/nudges" />
      </SettingsGroup>

      <SettingsGroup :title="t('account.connections')">
        <SettingsRow icon="pulse" label="Garmin" v-bind="garmin" to="/settings/garmin" />
        <SettingsRow icon="sparkle" :label="t('settings.ai')" v-bind="ai" to="/settings/ai" />
      </SettingsGroup>

      <GeneralSettings>
        <DeviceRow :store="store" />
        <SettingsRow v-if="online" icon="download" :label="t('settings.export')" :hint="t('settings.exportShort')" href="/api/export.json" download />
        <SettingsRow v-else icon="download" :label="t('settings.export')" :hint="t('settings.offlineOnly')" />
        <RestoreRow v-if="online" app="puls" :what="restoreWhat" @restored="restored" />
      </GeneralSettings>
    </main>
  </SplitView>
</template>
