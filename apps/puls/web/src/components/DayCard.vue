<script setup>
import { computed } from 'vue';
import { lang, t } from '../i18n.js';
import { kcalState, NUTRIENTS } from '../lib/food.js';
import { formatNumber } from '../kit/util.js';
import Icon from '../kit/components/Icon.vue';

// The day at a glance: kcal against the target range (a band, never a countdown), protein,
// and how good the day's food was. Under the range is fine during the day: only over shows.
const props = defineProps({ totals: Object, target: Object, isToday: Boolean, nutrients: { type: Object, default: null } });

const EXTRA = NUTRIENTS.slice(2);
const extraList = computed(() => {
  if (!props.nutrients) return [];
  return EXTRA.filter((k) => props.nutrients[k] != null).map((k) => ({
    key: k,
    label: t(`nutrients.${k}`),
    value: `${formatNumber(props.nutrients[k], 1)} g`,
  }));
});

const scale = computed(() => Math.max(props.target.high * 1.15, props.totals.kcal));
const pct = (v) => `${Math.min(100, (v / scale.value) * 100)}%`;
const state = computed(() => kcalState(props.totals.kcal, props.target));
// With Garmin: "Ruhe 2040 + aktiv 312 · Garmin 14:05"
const burnLine = computed(() => {
  const b = props.target.burn;
  if (!b) return '';
  const asOf = b.asOf ? new Date(b.asOf).toLocaleTimeString(lang.value, { hour: '2-digit', minute: '2-digit' }) : '';
  return [t('day.burn', { resting: b.resting, active: b.active }), asOf && props.isToday ? t('day.garminAsOf', { time: asOf }) : ''].filter(Boolean).join(' · ');
});
const proteinPct = computed(() => (props.target.protein ? `${Math.min(100, (props.totals.protein / props.target.protein) * 100)}%` : '0%'));
</script>

<template>
  <section class="day-card" :class="`state-${state}`">
    <div class="day-row">
      <div class="day-kcal">
        <strong>{{ totals.kcal }}</strong> <span>kcal</span>
      </div>
      <div class="day-goal muted small">
        <Icon name="target" />{{ t('day.range', { low: target.low, high: target.high }) }}
      </div>
    </div>
    <div class="kcal-bar" role="img" :aria-label="t('day.barLabel', { kcal: totals.kcal, low: target.low, high: target.high })">
      <span class="kcal-range" :style="{ left: pct(target.low), width: `calc(${pct(target.high)} - ${pct(target.low)})` }"></span>
      <span class="kcal-fill" :style="{ width: pct(totals.kcal) }"></span>
    </div>
    <div class="day-facts">
      <span class="day-protein">
        <span class="protein-bar"><span :style="{ width: proteinPct }"></span></span>
        {{ target.protein ? t('day.proteinOf', { n: totals.protein, target: target.protein }) : t('day.protein', { n: totals.protein }) }}
      </span>
      <span v-if="totals.quality" class="day-quality">
        <span class="q-dot" :class="`q-${totals.quality}`"></span>{{ t(`day.quality.${totals.quality}`) }}
      </span>
      <span v-if="state === 'over'" class="warn">{{ t('day.over') }}</span>
      <span v-else-if="state === 'in'" class="ok">{{ t('day.in') }}</span>
      <span v-else-if="!isToday && totals.meals" class="muted">{{ t('day.under') }}</span>
    </div>
    <p v-if="burnLine" class="day-burn muted small" :title="t('day.burnHow')"><Icon name="pulse" />{{ burnLine }}</p>
    <details v-if="extraList.length" class="more-nutrients day-nutrients">
      <summary>{{ t('meal.more') }}</summary>
      <div class="nutrient-summary small">
        <span v-for="n in extraList" :key="n.key"><span class="muted">{{ n.label }}</span> <strong>{{ n.value }}</strong></span>
      </div>
    </details>
  </section>
</template>
