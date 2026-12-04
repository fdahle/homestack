<script setup>
import { computed } from 'vue';
import { lang, t } from '../i18n.js';
import { garminDay, today } from '../store/puls.js';
import { formatNumber } from '../kit/util.js';
import Icon from '../kit/components/Icon.vue';

// Heute's line from Garmin: last night's sleep, Body Battery, HRV, resting heart rate, steps so
// far. Only what Garmin has; nothing when it has nothing for today.
const day = computed(() => garminDay(today.value));

const parts = computed(() => {
  const d = day.value;
  if (!d) return [];
  const out = [];
  if (d.sleep_min) {
    const h = Math.floor(d.sleep_min / 60);
    const m = String(d.sleep_min % 60).padStart(2, '0');
    out.push({ key: 'sleep', text: d.sleep_score ? t('garmin.sleepScore', { time: `${h}:${m}`, score: d.sleep_score }) : t('garmin.sleep', { time: `${h}:${m}` }) });
  }
  if (d.bb_high != null) {
    const text = d.bb_low != null && d.bb_low !== d.bb_high
      ? t('garmin.batteryRange', { high: d.bb_high, low: d.bb_low })
      : t('garmin.battery', { n: d.bb_high });
    out.push({ key: 'bb', text });
  }
  if (d.hrv) out.push({ key: 'hrv', text: t('garmin.hrv', { n: d.hrv }), warn: d.hrv_status && !['BALANCED'].includes(d.hrv_status) });
  if (d.rhr) out.push({ key: 'rhr', text: t('garmin.rhr', { n: d.rhr }) });
  if (d.stress) out.push({ key: 'stress', text: t('garmin.stress', { n: d.stress }) });
  if (d.steps) out.push({ key: 'steps', text: t('garmin.steps', { n: formatNumber(d.steps) }) });
  return out;
});
const asOf = computed(() => (day.value?.as_of ? new Date(day.value.as_of).toLocaleTimeString(lang.value, { hour: '2-digit', minute: '2-digit' }) : ''));
</script>

<template>
  <p v-if="parts.length" class="garmin-line small" :title="asOf ? t('day.garminAsOf', { time: asOf }) : ''">
    <Icon name="pulse" />
    <span v-for="p in parts" :key="p.key" :class="{ warn: p.warn }">{{ p.text }}</span>
  </p>
</template>
