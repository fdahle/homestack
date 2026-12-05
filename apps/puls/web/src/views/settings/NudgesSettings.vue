<script setup>
import { computed, onMounted, ref } from 'vue';
import { api, errorText, online, showToast } from '../../api.js';
import { t } from '../../i18n.js';
import { saveNudges, setSettings, store } from '../../store/puls.js';
import TopBar from '../../kit/components/TopBar.vue';
import Icon from '../../kit/components/Icon.vue';

// Optional Web Push nudges on this device, plus each nudge's schedule (at most 2 per day).
const pushState = ref('unknown'); // unsupported | denied | off | on
const pushBusy = ref(false);
onMounted(checkPush);

const cfg = computed(() => store.settings.nudges || { noTrainingDays: 4, dinnerHour: null, weighInDay: null, habitsHour: null });

async function registration() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return null;
  return navigator.serviceWorker.getRegistration();
}

async function checkPush() {
  const reg = await registration();
  if (!reg) return (pushState.value = 'unsupported');
  if (Notification.permission === 'denied') return (pushState.value = 'denied');
  pushState.value = (await reg.pushManager.getSubscription()) ? 'on' : 'off';
}

const keyBytes = (base64url) => Uint8Array.from(atob(base64url.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function enablePush() {
  pushBusy.value = true;
  try {
    if ((await Notification.requestPermission()) !== 'granted') return await checkPush();
    const reg = await registration();
    const before = await reg.pushManager.getSubscription();
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(store.settings.pushKey) });
    try {
      setSettings(await api('/push/subscribe', { method: 'POST', body: sub.toJSON() }));
    } catch (err) {
      if (!before) await sub.unsubscribe().catch(() => {});
      throw err;
    }
    await checkPush();
  } catch (err) {
    await checkPush().catch(() => {});
    showToast(errorText(err));
  } finally {
    pushBusy.value = false;
  }
}

async function disablePush() {
  pushBusy.value = true;
  try {
    const sub = await (await registration())?.pushManager.getSubscription();
    if (sub) {
      setSettings(await api('/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }));
      await sub.unsubscribe();
    }
    await checkPush();
  } catch (err) {
    showToast(errorText(err));
  } finally {
    pushBusy.value = false;
  }
}

async function testPush() {
  try {
    const { delivered } = await api('/push/test', { method: 'POST' });
    showToast(delivered ? t('settings.pushSent') : t('settings.pushNotDelivered'));
  } catch (err) {
    showToast(errorText(err));
  }
}

async function update(key, value) {
  try {
    await saveNudges({ [key]: value === 'off' ? null : Number(value) });
    showToast(t('saved'));
  } catch (err) {
    showToast(errorText(err));
  }
}

// Mon..Sun order, mapped to JS getDay() (0 = Sun, 1 = Mon .. 6 = Sat)
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0];
const HOURS = [17, 18, 19, 20, 21, 22, 23];
const TRAINING_DAYS = [2, 3, 4, 5, 6, 7];
</script>

<template>
  <TopBar :title="t('settings.nudges')" back="/settings" />
  <main>
    <section class="card form">
      <p class="muted small">{{ t('settings.nudgesHow') }}</p>
      <p v-if="!online" class="warn small">{{ t('settings.offlineOnly') }}</p>
      <template v-else>
        <p v-if="pushState === 'unsupported'" class="warn small">{{ t('settings.pushUnsupported') }}</p>
        <p v-else-if="pushState === 'denied'" class="warn small">{{ t('settings.pushDenied') }}</p>
        <div class="row-buttons">
          <button v-if="pushState === 'off'" type="button" class="btn primary" :disabled="pushBusy || !store.settings.pushKey" @click="enablePush">
            <Icon name="bell" />{{ t('settings.pushOn') }}
          </button>
          <template v-if="pushState === 'on'">
            <span class="ok"><Icon name="check" /> {{ t('settings.pushActive') }}</span>
            <button type="button" class="btn small" @click="testPush">{{ t('settings.pushTest') }}</button>
            <button type="button" class="btn small subtle" :disabled="pushBusy" @click="disablePush">{{ t('settings.pushOff') }}</button>
          </template>
        </div>
        <p class="muted small">{{ t('settings.pushDevices', { n: store.settings.pushDevices ?? 0 }) }}</p>
      </template>
    </section>

    <section class="card form">
      <label class="setting-row">
        <span>{{ t('settings.nudgeTraining') }}</span>
        <select :value="cfg.noTrainingDays ?? 'off'" :disabled="!online" @change="update('noTrainingDays', $event.target.value)">
          <option value="off">{{ t('settings.off') }}</option>
          <option v-for="d in TRAINING_DAYS" :key="d" :value="d">{{ t('settings.nudgeDays', { n: d }) }}</option>
        </select>
      </label>

      <label class="setting-row">
        <span>{{ t('settings.nudgeDinner') }}</span>
        <select :value="cfg.dinnerHour ?? 'off'" :disabled="!online" @change="update('dinnerHour', $event.target.value)">
          <option value="off">{{ t('settings.off') }}</option>
          <option v-for="h in HOURS" :key="h" :value="h">{{ t('settings.nudgeAt', { h }) }}</option>
        </select>
      </label>

      <label class="setting-row">
        <span>{{ t('settings.nudgeWeighIn') }}</span>
        <select :value="cfg.weighInDay ?? 'off'" :disabled="!online" @change="update('weighInDay', $event.target.value)">
          <option value="off">{{ t('settings.off') }}</option>
          <option v-for="d in WEEKDAYS" :key="d" :value="d">{{ t(`settings.weekdays.${d}`) }}</option>
        </select>
      </label>

      <label class="setting-row">
        <span>{{ t('settings.nudgeHabits') }}</span>
        <select :value="cfg.habitsHour ?? 'off'" :disabled="!online" @change="update('habitsHour', $event.target.value)">
          <option value="off">{{ t('settings.off') }}</option>
          <option v-for="h in HOURS" :key="h" :value="h">{{ t('settings.nudgeAt', { h }) }}</option>
        </select>
      </label>
    </section>
  </main>
</template>
