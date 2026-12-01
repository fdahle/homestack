<script setup>
import { onMounted, ref } from 'vue';
import { api } from '../../api.js';
import { t } from '../../i18n.js';
import { errorText, online, showToast } from '../../util.js';
import { store } from '../../store/tasks.js';
import TopBar from '../../kit/components/TopBar.vue';
import Icon from '../../kit/components/Icon.vue';

// Reminders on this device (push), and the morning summary. The server's answer goes into the
// store's settings, so the list shows it too.
const pushState = ref('unknown'); // unsupported | denied | off | on
const pushBusy = ref(false);
onMounted(checkPush);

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
      store.settings = await api('/push/subscribe', { method: 'POST', body: sub.toJSON() });
    } catch (err) {
      // The server didn't take it: a subscription made just now goes again, so the switch doesn't
      // show "on" without reminders (one from before, e.g. another account's, stays)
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
      store.settings = await api('/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } });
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
    if (!delivered) showToast(t('settings.pushNotDelivered'));
  } catch (err) {
    showToast(errorText(err));
  }
}

async function setDigest(value) {
  try {
    store.settings = await api('/settings', { method: 'PATCH', body: { digestHour: value === 'off' ? null : Number(value) } });
    showToast(t('saved'));
  } catch (err) {
    showToast(errorText(err));
  }
}
</script>

<template>
  <TopBar :title="t('settings.reminders')" back="/settings" />
  <main>
    <section class="card form">
      <p class="muted small">{{ t('settings.remindersHow') }}</p>
      <p v-if="!online" class="warn small">{{ t('settings.offlineOnly') }}</p>
      <template v-else-if="store.settings">
        <p v-if="pushState === 'unsupported'" class="warn small">{{ t('settings.pushUnsupported') }}</p>
        <p v-else-if="pushState === 'denied'" class="warn small">{{ t('settings.pushDenied') }}</p>
        <div class="row-buttons">
          <button v-if="pushState === 'off'" class="btn primary" :disabled="pushBusy" @click="enablePush"><Icon name="bell" />{{ t('settings.pushOn') }}</button>
          <template v-if="pushState === 'on'">
            <span class="ok"><Icon name="check" /> {{ t('settings.pushActive') }}</span>
            <button class="btn small" @click="testPush">{{ t('settings.pushTest') }}</button>
            <button class="btn small subtle" :disabled="pushBusy" @click="disablePush">{{ t('settings.pushOff') }}</button>
          </template>
        </div>
        <p class="muted small">{{ t('settings.pushDevices', { n: store.settings.pushDevices }) }}</p>
        <label class="setting-row">
          <span>{{ t('settings.digest') }}</span>
          <select :value="store.settings.digestHour ?? 'off'" @change="setDigest($event.target.value)">
            <option value="off">{{ t('settings.digestOff') }}</option>
            <option v-for="h in [5, 6, 7, 8, 9, 10, 11, 12]" :key="h" :value="h">{{ t('settings.digestAt', { h }) }}</option>
          </select>
        </label>
      </template>
    </section>
  </main>
</template>
