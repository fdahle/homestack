<script setup>
import { computed, ref, watch } from 'vue';
import { api } from '../../api.js';
import { t } from '../../i18n.js';
import { hasText } from '../../kit/i18n.js';
import { errorText, relativeDay, showToast, STATUSES } from '../../util.js';
import { patchSettings, settings } from '../../settings.js';
import TopBar from '../../kit/components/TopBar.vue';
import Icon from '../../kit/components/Icon.vue';

// Calibre: the last sync, sync now, the status new books get, the ones left out
const syncing = ref(false);
watch(() => settings.value?.calibre.running, (running) => (syncing.value = !!running), { immediate: true });
const calibre = computed(() => settings.value?.calibre);

async function syncNow() {
  syncing.value = true;
  try {
    settings.value = await api('/calibre/sync', { method: 'POST' });
  } catch (err) {
    showToast(errorText(err));
  } finally {
    syncing.value = false;
  }
}

async function unignore() {
  await patchSettings({ calibreIgnored: [] });
  await syncNow();
}

const last = computed(() => calibre.value?.last);
const lastTime = computed(() => {
  if (!last.value) return '';
  const d = new Date(last.value.at);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return `${relativeDay(last.value.at)}, ${time}`;
});
const lastError = computed(() => {
  const code = last.value?.error;
  if (!code) return '';
  return hasText(`errors.${code}`) ? t(`errors.${code}`) : last.value.message || code;
});
</script>

<template>
  <TopBar :title="t('settings.calibre')" back="/settings" />
  <main>
    <section v-if="calibre" class="card form">
      <template v-if="calibre.configured">
        <p class="muted small">{{ calibre.syncHours ? t('settings.calibreHow', { hours: calibre.syncHours }) : t('settings.calibreHowManual') }}</p>
        <div class="sync-result">
          <template v-if="last">
            <strong>{{ t('settings.lastSync', { when: lastTime }) }}</strong>
            <span v-if="last.ok">{{ t('settings.syncCounts', last) }}<template v-if="last.covers"> · {{ t('settings.syncCovers', { n: last.covers }) }}</template></span>
            <span v-else class="error">{{ t('settings.syncFailed', { error: lastError }) }}</span>
            <template v-if="last.problems?.length">
              <span class="warn">{{ t('settings.syncProblems') }}</span>
              <ul><li v-for="p in last.problems" :key="p">{{ p }}</li></ul>
            </template>
          </template>
          <span v-else class="muted">{{ t('settings.neverSynced') }}</span>
        </div>
        <div class="row-buttons">
          <button class="btn" :disabled="syncing" @click="syncNow"><Icon name="sync" />{{ syncing ? t('settings.syncing') : t('settings.syncNow') }}</button>
        </div>
        <label>
          <span>{{ t('settings.defaultStatus') }}</span>
          <select :value="calibre.defaultStatus" @change="patchSettings({ calibreDefaultStatus: $event.target.value })">
            <option v-for="s in STATUSES" :key="s" :value="s">{{ t(`status.${s}`) }}</option>
          </select>
        </label>
        <p v-if="calibre.ignored" class="setting-row small muted">
          {{ t('settings.ignored', { n: calibre.ignored }) }}
          <button class="link-btn small" :disabled="syncing" @click="unignore">{{ t('settings.unignore') }}</button>
        </p>
      </template>
      <p v-else class="info warn-box">{{ t('settings.calibreOff') }}</p>
    </section>
  </main>
</template>
