<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { lang, t } from '../i18n.js';
import { errorText, relativeDay, showToast } from '../api.js';
import { garminCode, garminLogin, garminLogout, garminSync, loadSettings, store, sync } from '../store/puls.js';
import Icon from '../kit/components/Icon.vue';

// Garmin in the settings: connect once (email, password, and the code if Garmin asks), then
// it syncs by itself every few hours. The password goes to Garmin through Puls's server and is
// not kept; only the tokens are (encrypted). A broken sync shows here, and Puls keeps working.
const props = defineProps({ online: Boolean });
const g = computed(() => store.settings.garmin);

const email = ref('');
const password = ref('');
const code = ref('');
const busy = ref(false);

async function run(fn, done) {
  busy.value = true;
  try {
    const answer = await fn();
    done?.(answer);
  } catch (err) {
    showToast(errorText(err));
  } finally {
    busy.value = false;
  }
}

const connect = () => run(() => garminLogin(email.value, password.value), (answer) => {
  password.value = '';
  showToast(answer.mfa ? t('garmin.codeSent') : t('garmin.connected'));
});
const confirm = () => run(() => garminCode(code.value), () => {
  code.value = '';
  showToast(t('garmin.connected'));
});
const now = () => run(() => garminSync(), () => showToast(t('garmin.synced')));
function disconnect() {
  if (!window.confirm(t('garmin.disconnectAsk'))) return;
  run(() => garminLogout());
}

// After connecting, the first sync (30 days) runs on the server: ask until it's done, then sync
let poll = null;
watch(() => g.value?.syncing, (syncing, was) => {
  clearInterval(poll);
  if (syncing) poll = setInterval(loadSettings, 3000);
  else if (was) sync();
}, { immediate: true });
onBeforeUnmount(() => clearInterval(poll));

const when = (iso) => {
  if (!iso) return '';
  const time = new Date(iso).toLocaleTimeString(lang.value, { hour: '2-digit', minute: '2-digit' });
  return `${relativeDay(iso)}, ${time}`;
};
const result = computed(() => {
  const r = g.value?.result;
  return r ? t('garmin.result', { days: r.days, sessions: r.sessions, weights: r.weights }) : '';
});
// Show the login form: never connected, or Garmin wants a new login
const needsForm = computed(() => g.value && !g.value.mfaPending && (!g.value.connected || g.value.needsLogin));
</script>

<template>
  <section class="card form garmin-card">
    <h2><Icon name="pulse" />Garmin</h2>
    <p class="muted small">{{ t('garmin.how') }}</p>

    <p v-if="!g" class="muted small">{{ t('day.loading') }}</p>
    <p v-else-if="!g.available" class="warn small">{{ t('garmin.noSecret') }}</p>
    <template v-else>
      <p v-if="!props.online" class="warn small">{{ t('settings.offlineOnly') }}</p>

      <!-- Connected: how it's going -->
      <div v-if="g.connected && !g.needsLogin" class="sync-facts">
        <span><Icon name="check" class="ok" /> {{ t('garmin.as', { email: g.email || '–' }) }}</span>
        <span v-if="g.syncing" class="muted">{{ t('garmin.syncing') }}</span>
        <template v-else>
          <span v-if="g.lastOk" class="muted">{{ t('garmin.lastOk', { when: when(g.lastOk) }) }}<template v-if="result"> · {{ result }}</template></span>
          <span v-if="g.error" class="warn">{{ t(`garmin.paused.${g.error}`, { since: when(g.errorAt) }) }}</span>
        </template>
      </div>
      <p v-else-if="g.needsLogin" class="warn small">{{ t('garmin.paused.login', { since: when(g.errorAt) }) }}</p>

      <!-- The code Garmin sent -->
      <form v-if="g.mfaPending" class="garmin-form" @submit.prevent="confirm">
        <label>
          <span class="field-label">{{ t('garmin.code') }}</span>
          <input v-model="code" inputmode="numeric" autocomplete="one-time-code" maxlength="10" :disabled="busy" />
        </label>
        <button class="btn primary" :disabled="busy || !props.online || !code.trim()">{{ t('garmin.confirm') }}</button>
      </form>

      <!-- Email and password (not kept: only Garmin's tokens are) -->
      <form v-else-if="needsForm" class="garmin-form" @submit.prevent="connect">
        <label>
          <span class="field-label">{{ t('garmin.email') }}</span>
          <input v-model="email" type="email" autocomplete="username" :disabled="busy" />
        </label>
        <label>
          <span class="field-label">{{ t('garmin.password') }}</span>
          <input v-model="password" type="password" autocomplete="current-password" :disabled="busy" />
        </label>
        <p class="muted small">{{ t('garmin.passwordHow') }}</p>
        <button class="btn primary" :disabled="busy || !props.online || !email.trim() || !password">{{ busy ? t('garmin.connecting') : t('garmin.connect') }}</button>
      </form>

      <div v-if="g.connected" class="row-buttons">
        <button v-if="!g.needsLogin" class="btn" :disabled="busy || g.syncing || !props.online" @click="now"><Icon name="sync" />{{ t('garmin.now') }}</button>
        <button class="btn subtle danger-text" :disabled="busy || !props.online" @click="disconnect">{{ t('garmin.disconnect') }}</button>
      </div>
    </template>
  </section>
</template>
