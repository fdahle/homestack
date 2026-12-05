<script setup>
import { computed, onMounted, ref } from 'vue';
import { api } from '../kit/api.js';
import { errorText, showToast } from '../kit/util.js';
import { t } from '../i18n.js';
import { DEVICE } from '../lib/modes.js';
import { device, loadPrefs, prefs, savePrefs } from '../modes.js';
import TopBar from '../kit/components/TopBar.vue';
import SplitView from '../kit/components/SplitView.vue';
import SettingsGroup from '../kit/components/SettingsGroup.vue';
import SettingsRow from '../kit/components/SettingsRow.vue';
import GeneralSettings from '../kit/components/GeneralSettings.vue';
import RestoreRow from '../kit/components/RestoreRow.vue';

// Private and work: what this device follows, the work hours (the same on every device), and
// the area of To-do and Notizbuch in each mode. Then light or dark, and the account.

// The areas To-do and Notizbuch have, to pick from (they answer with them under Heute)
const areaNames = ref([]);
const restoreWhat = () => t('settings.restoreWhat');
function onRestored(result) {
  if (result?.prefs) prefs.value = result.prefs;
  else loadPrefs().catch(() => {});
}

onMounted(async () => {
  loadPrefs().catch((err) => showToast(errorText(err)));
  try {
    const { sections } = await api('/today');
    areaNames.value = [...new Set(sections.flatMap((s) => (Array.isArray(s.data?.areas) ? s.data.areas : [])))];
  } catch {
    // only the suggestions are missing
  }
});

const schedule = computed(() => prefs.value?.schedule);

async function change(patch) {
  try {
    await savePrefs({ ...prefs.value, ...patch });
  } catch (err) {
    showToast(errorText(err));
  }
}
const setSchedule = (fields) => change({ schedule: { ...schedule.value, ...fields } });
function toggleDay(d) {
  const days = new Set(schedule.value.days);
  if (days.has(d)) days.delete(d);
  else days.add(d);
  setSchedule({ days: [...days].sort() });
}
const setArea = (m, value) => {
  if (value.trim() !== prefs.value.areas[m]) change({ areas: { ...prefs.value.areas, [m]: value.trim() } });
};
const deviceLabel = (d) => (d === 'auto' ? t('settings.deviceAuto') : t(`mode.${d}`));

// --- the morning summary: on, when, and this device's push ---

const morning = computed(() => prefs.value?.morning);
const setMorning = (fields) => change({ morning: { ...morning.value, ...fields } });
function toggleMorningDay(d) {
  const days = new Set(morning.value.days);
  if (days.has(d)) days.delete(d);
  else days.add(d);
  setMorning({ days: [...days].sort() });
}

const pushState = ref('unknown'); // unsupported | denied | off | on
const pushBusy = ref(false);
const pushKey = ref(null);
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
const keyBytes = (b64) => Uint8Array.from(atob(b64.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
async function enablePush() {
  pushBusy.value = true;
  try {
    if ((await Notification.requestPermission()) !== 'granted') return await checkPush();
    const reg = await registration();
    const before = await reg.pushManager.getSubscription();
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(pushKey.value) });
    try {
      await api('/push/subscribe', { method: 'POST', body: sub.toJSON() });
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
      await api('/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } });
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
    showToast(delivered ? t('settings.morningSent') : t('settings.morningNotDelivered'));
  } catch (err) {
    showToast(errorText(err));
  }
}
onMounted(async () => {
  try {
    pushKey.value = (await api('/push')).key;
  } catch {
    // the switch stays off
  }
  checkPush().catch(() => (pushState.value = 'unsupported'));
});
</script>

<template>
  <SplitView>
    <TopBar :title="t('nav.settings')" sidebar-page back="/" />
    <main>
      <SettingsGroup v-if="prefs" :title="t('settings.modes')" :note="t('settings.modesNote')">
        <SettingsRow icon="user" :label="t('settings.device')" :hint="t('settings.deviceHint')" stack>
          <div class="segmented" role="radiogroup" :aria-label="t('settings.device')">
            <button v-for="d in DEVICE" :key="d" type="button" role="radio" :class="{ active: device === d }" :aria-checked="device === d" @click="device = d">
              {{ deviceLabel(d) }}
            </button>
          </div>
        </SettingsRow>
        <SettingsRow icon="clock" :label="t('settings.schedule')" :hint="t('settings.scheduleHint')">
          <input type="checkbox" :checked="schedule.on" :aria-label="t('settings.schedule')" @change="(e) => setSchedule({ on: e.target.checked })" />
        </SettingsRow>
        <SettingsRow v-if="schedule.on" icon="calendar" :label="t('settings.days')" stack>
          <div class="day-picks" role="group" :aria-label="t('settings.days')">
            <button v-for="(name, i) in t('settings.weekdays')" :key="i" type="button" class="chip" :class="{ active: schedule.days.includes(i + 1) }" :aria-pressed="schedule.days.includes(i + 1)" @click="toggleDay(i + 1)">
              {{ name }}
            </button>
          </div>
        </SettingsRow>
        <SettingsRow v-if="schedule.on" icon="clock" :label="`${t('settings.from')} – ${t('settings.to')}`">
          <span class="time-range">
            <input type="time" :value="schedule.from" :aria-label="t('settings.from')" @change="(e) => e.target.value && setSchedule({ from: e.target.value })" />
            <span aria-hidden="true">–</span>
            <input type="time" :value="schedule.to" :aria-label="t('settings.to')" @change="(e) => e.target.value && setSchedule({ to: e.target.value })" />
          </span>
        </SettingsRow>
        <SettingsRow v-for="m in ['private', 'work']" :key="m" icon="stack" :label="t(m === 'work' ? 'settings.areaWork' : 'settings.areaPrivate')" :hint="t('settings.areaHint')" stack>
          <input
            type="text"
            class="area-input"
            :value="prefs.areas[m]"
            :placeholder="t('settings.areaAll')"
            maxlength="40"
            list="start-areas"
            :aria-label="t(m === 'work' ? 'settings.areaWork' : 'settings.areaPrivate')"
            @change="(e) => setArea(m, e.target.value)"
          />
        </SettingsRow>
        <datalist id="start-areas">
          <option v-for="a in areaNames" :key="a" :value="a" />
        </datalist>
      </SettingsGroup>
      <SettingsGroup v-if="morning" :title="t('settings.morning')" :note="t('settings.morningNote')">
        <SettingsRow icon="clock" :label="t('settings.morningOn')" :hint="t('settings.morningOnHint')">
          <input type="checkbox" :checked="morning.on" :aria-label="t('settings.morningOn')" @change="(e) => setMorning({ on: e.target.checked })" />
        </SettingsRow>
        <template v-if="morning.on">
          <SettingsRow icon="clock" :label="t('settings.morningTime')">
            <input type="time" class="morning-time" :value="morning.time" :aria-label="t('settings.morningTime')" @change="(e) => e.target.value && setMorning({ time: e.target.value })" />
          </SettingsRow>
          <SettingsRow icon="calendar" :label="t('settings.days')" stack>
            <div class="day-picks" role="group" :aria-label="t('settings.days')">
              <button v-for="(name, i) in t('settings.weekdays')" :key="i" type="button" class="chip" :class="{ active: morning.days.includes(i + 1) }" :aria-pressed="morning.days.includes(i + 1)" @click="toggleMorningDay(i + 1)">{{ name }}</button>
            </div>
          </SettingsRow>
          <SettingsRow icon="bell" :label="t('settings.pushDevice')" :hint="t(`settings.push.${pushState}`)">
            <button v-if="pushState === 'off'" type="button" class="btn small" :disabled="pushBusy || !pushKey" @click="enablePush">{{ t('settings.pushOn') }}</button>
            <button v-else-if="pushState === 'on'" type="button" class="btn small subtle" :disabled="pushBusy" @click="disablePush">{{ t('settings.pushOff') }}</button>
          </SettingsRow>
          <SettingsRow v-if="pushState === 'on'" icon="bell" :label="t('settings.morningTest')" action @click="testPush" />
        </template>
      </SettingsGroup>
      <GeneralSettings>
        <SettingsRow icon="download" :label="t('settings.export')" :hint="t('settings.exportHint')" href="/api/export.json" download />
        <RestoreRow app="start" :what="restoreWhat" @restored="onRestored" />
      </GeneralSettings>
    </main>
  </SplitView>
</template>
