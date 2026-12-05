<!-- Copied from kit/web/components/DeviceRow.vue by kit/sync.mjs. Change it there, not here. -->
<script setup>
import { computed } from 'vue';
import { lang, t } from '../i18n.js';
import { relativeDay } from '../util.js';
import SettingsRow from './SettingsRow.vue';

// "This device" in the settings of an app that works offline (Notizbuch, To-do, Puls): how its copy
// stands with the server, from the app's offline store (web/offline.js). Opens the app's page
// with the details and "sync now".
const props = defineProps({ store: { type: Object, required: true }, to: { type: String, default: '/settings/device' } });

const status = computed(() => {
  const s = props.store;
  if (s.status === 'offline') return { state: 'warn', value: t('account.syncOffline') };
  if (s.status === 'error') return { state: 'error', value: t('account.syncError') };
  if (s.status === 'syncing') return { state: 'off', value: t('account.syncing') };
  if (s.pending) return { state: 'warn', value: t('account.syncWaiting', { n: s.pending }) };
  if (!s.lastSync) return { state: 'off', value: t('account.syncNever') };
  const time = new Date(s.lastSync).toLocaleTimeString(lang.value, { hour: '2-digit', minute: '2-digit' });
  return { state: 'ok', value: `${relativeDay(s.lastSync)}, ${time}` };
});
</script>

<template>
  <SettingsRow icon="sync" :label="t('account.device')" v-bind="status" :to="props.to" />
</template>
