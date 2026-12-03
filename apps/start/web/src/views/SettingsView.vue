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

// Private and work: what this device follows, the work hours (the same on every device), and
// the area of To-do and Notizbuch in each mode. Then light or dark, and the account.

// The areas To-do and Notizbuch have, to pick from (they answer with them under Heute)
const areaNames = ref([]);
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
      <GeneralSettings />
    </main>
  </SplitView>
</template>
