<script setup>
import { computed } from 'vue';
import { lang, t } from '../../i18n.js';
import { relativeDay } from '../../api.js';
import { liveMeals, liveSessions, store, sync } from '../../store/puls.js';
import TopBar from '../../kit/components/TopBar.vue';
import Icon from '../../kit/components/Icon.vue';
import SyncState from '../../components/SyncState.vue';

// This device's copy: what it holds, what's still to send, the last sync, sync now
const lastSync = computed(() => {
  if (!store.lastSync) return t('settings.never');
  const time = new Date(store.lastSync).toLocaleTimeString(lang.value, { hour: '2-digit', minute: '2-digit' });
  return t('settings.lastSync', { when: `${relativeDay(store.lastSync)}, ${time}` });
});
</script>

<template>
  <TopBar :title="t('account.device')" back="/settings"><SyncState /></TopBar>
  <main>
    <section class="card form">
      <p class="muted small">{{ t('settings.deviceHow') }}</p>
      <div class="sync-facts">
        <span>{{ t('settings.stored', { n: liveMeals.length, sessions: liveSessions.length }) }}</span>
        <span v-if="store.pending" class="warn">{{ t('settings.pending', { n: store.pending }) }}</span>
        <span class="muted">{{ lastSync }}</span>
        <span v-if="store.status === 'offline'" class="warn">{{ t('sync.offline') }}</span>
      </div>
      <button class="btn" :disabled="store.status === 'syncing'" @click="sync()"><Icon name="sync" />{{ t('settings.syncNow') }}</button>
    </section>
  </main>
</template>
