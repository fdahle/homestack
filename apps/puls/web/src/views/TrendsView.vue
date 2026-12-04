<script setup>
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { lang, t } from '../i18n.js';
import { addDays, exerciseNames, formatMinutes, strengthSeries, weekNumber } from '../lib/training.js';
import { BODY_KINDS, movingAverage, series, weekly } from '../lib/trends.js';
import { liveSessions, store, today, trendInput } from '../store/puls.js';
import { formatNumber, toDate } from '../kit/util.js';
import TopBar from '../kit/components/TopBar.vue';
import SyncState from '../components/SyncState.vue';
import WeekTabs from '../components/WeekTabs.vue';
import TrendChart from '../components/TrendChart.vue';

// Trends: the months behind you, week by week: the weight curve, kcal and protein against the
// target, how good you ate, the training load, and Garmin's sleep, HRV and resting heart rate.
// One chart per measure (never two scales on one), each only when there is something to show.
const route = useRoute();
const router = useRouter();

const RANGES = [12, 26, 52];
const count = computed(() => (RANGES.includes(Number(route.query.range)) ? Number(route.query.range) : 12));
const setRange = (n) => router.replace({ query: n === 12 ? {} : { range: n } });

const weeks = computed(() => weekly(trendInput.value, store.settings.target, today.value, count.value));
const short = (iso, opts) => new Intl.DateTimeFormat(lang.value, opts).format(toDate(iso));
const weekLabel = (w) => `${t('trends.week', { n: weekNumber(w.start) })} · ${short(w.start, { day: 'numeric', month: 'short' })}`;
const weekShort = (w) => short(w.start, { day: 'numeric', month: 'numeric' });
const point = (w, value, extra = {}) => ({ key: w.start, label: weekLabel(w), short: weekShort(w), value, ...extra });

const avgOf = (values) => {
  const list = values.filter((v) => v != null);
  return list.length ? list.reduce((a, b) => a + b, 0) / list.length : null;
};
const kg = (v) => `${formatNumber(v, 1)} kg`;
const n0 = (v) => formatNumber(v);

// Body measurements as days (each weigh-in a dot, the 7-day mean as the line)
const since = computed(() => addDays(today.value, -7 * count.value + 1));
function bodyChart(kind, unit) {
  const all = movingAverage(series(trendInput.value.measurements, kind));
  const points = all.filter((p) => p.date >= since.value);
  if (points.length < 2) return null;
  const fmt = (v) => `${formatNumber(v, 1)} ${unit}`;
  return {
    key: kind,
    title: t(`body.kinds.${kind}`),
    how: kind === 'weight' ? t('trends.weightHow') : '',
    points: points.map((p) => ({ key: p.date, label: short(p.date, { day: 'numeric', month: 'short', year: 'numeric' }), short: short(p.date, { day: 'numeric', month: 'numeric' }), value: p.value, avg: p.avg, at: Date.parse(p.date) / 86_400_000 })),
    format: fmt,
    now: fmt(points.at(-1).value),
    link: '/body',
  };
}

const charts = computed(() => {
  const ws = weeks.value;
  const out = [];
  const add = (key, title, points, format, { type = 'line', how = '', zero = null, now, tick = null } = {}) => {
    const values = points.map((p) => p.value).filter((v) => v != null);
    if (values.length < 2) return;
    const avg = avgOf(values);
    out.push({ key, title, points, format, tick, type, how, zero, now: now ?? format(values.at(-1)), avg: format(Math.round(avg * 10) / 10) });
  };

  const weight = bodyChart('weight', 'kg');
  if (weight) out.push(weight);
  add('kcal', t('trends.kcal'), ws.map((w) => point(w, w.food.kcal, w.food.days ? { low: w.food.low, high: w.food.high } : {})), n0, { type: 'bar', how: t('trends.kcalHow') });
  add('protein', t('trends.protein'), ws.map((w) => point(w, w.food.protein, w.food.proteinTarget ? { low: w.food.proteinTarget, high: w.food.proteinTarget } : {})), (v) => `${n0(v)} g`, { type: 'bar', how: t('trends.proteinHow') });
  add('quality', t('trends.quality'), ws.map((w) => point(w, w.food.shares ? Math.round(w.food.shares.good * 100) : null)), (v) => `${n0(v)} %`, { type: 'bar' });
  const trained = ws.some((w) => w.training.count);
  if (trained) {
    add('load', t('trends.load'), ws.map((w) => point(w, w.training.load)), n0, { type: 'bar' });
    // In hours, so the grid falls on whole ones
    add('minutes', t('trends.minutes'), ws.map((w) => point(w, w.training.minutes / 60)), (v) => formatMinutes(Math.round(v * 60)), { type: 'bar', tick: (v) => `${formatNumber(v, 1)} h` });
  }
  const clock = (v) => `${Math.floor(v / 60)}:${String(Math.round(v % 60)).padStart(2, '0')}`;
  add('sleep', t('trends.sleep'), ws.map((w) => point(w, w.recovery?.sleep ?? null)), (v) => `${clock(v)} h`, { tick: clock });
  add('hrv', t('trends.hrv'), ws.map((w) => point(w, w.recovery?.hrv ?? null)), n0);
  add('rhr', t('trends.rhr'), ws.map((w) => point(w, w.recovery?.rhr ?? null)), n0);
  add('stress', t('trends.stress'), ws.map((w) => point(w, w.recovery?.stress ?? null)), n0);
  add('steps', t('trends.steps'), ws.map((w) => point(w, w.recovery?.steps ?? null)), n0, { type: 'bar' });
  for (const { kind, unit } of BODY_KINDS.slice(1)) {
    const chart = bodyChart(kind, unit);
    if (chart) out.push(chart);
  }
  return out;
});

// Strength progression per gym exercise (only exercises with >= 2 weighted sessions)
const strengthExercises = computed(() => exerciseNames(liveSessions.value)
  .map((name) => ({ name, all: strengthSeries(liveSessions.value, name) }))
  .filter((e) => e.all.length >= 2));

const selectedExercise = ref('');
watch(strengthExercises, (list) => {
  if (!list.length) selectedExercise.value = '';
  else if (!list.some((e) => e.name === selectedExercise.value)) selectedExercise.value = list[0].name;
}, { immediate: true });

const strengthChart = computed(() => {
  const chosen = strengthExercises.value.find((e) => e.name === selectedExercise.value);
  if (!chosen) return null;
  const inRange = chosen.all.filter((p) => p.date >= since.value);
  const pts = inRange.length >= 2 ? inRange : chosen.all;
  const best = Math.max(...pts.map((p) => p.e1rm));
  const last = pts.at(-1);
  return {
    name: chosen.name,
    now: `${formatNumber(last.e1rm, 1)} kg`,
    best: `${formatNumber(best, 1)} kg`,
    lastSet: last.reps ? `${last.reps} × ${formatNumber(last.weight, 1)} kg` : `${formatNumber(last.weight, 1)} kg`,
    points: pts.map((p) => ({
      key: p.date,
      label: `${short(p.date, { day: 'numeric', month: 'short', year: 'numeric' })}${p.reps ? ` (${p.reps}×${formatNumber(p.weight, 1)} kg)` : ''}`,
      short: short(p.date, { day: 'numeric', month: 'numeric' }),
      value: p.e1rm,
      at: Date.parse(p.date) / 86_400_000,
    })),
    format: kg,
  };
});
</script>

<template>
  <TopBar :title="t('nav.week')">
    <SyncState />
  </TopBar>
  <main class="wide week-page">
    <WeekTabs />

    <div class="segmented trend-range" role="radiogroup" :aria-label="t('trends.range')">
      <button
        v-for="n in RANGES" :key="n" type="button" role="radio" :class="{ active: count === n }" :aria-checked="count === n"
        @click="setRange(n)"
      >{{ t(`trends.ranges.${n}`) }}</button>
    </div>

    <p v-if="!store.ready" class="muted center">{{ t('day.loading') }}</p>
    <div v-else-if="charts.length || strengthChart" class="week-grid">
      <section v-for="c in charts" :key="c.key" class="card week-card trend-card">
        <h2 class="card-title">
          {{ c.title }}
          <RouterLink v-if="c.link" :to="c.link" class="section-link">{{ t('week.measure') }}</RouterLink>
        </h2>
        <p class="trend-now small">
          <strong>{{ t('trends.now', { value: c.now }) }}</strong>
          <span v-if="c.avg" class="muted">{{ t('trends.average', { value: c.avg }) }}</span>
        </p>
        <TrendChart :points="c.points" :type="c.type || 'line'" :format="c.format" :tick="c.tick" :zero="c.zero" :label="c.title" />
        <p v-if="c.how" class="muted small trend-how">{{ c.how }}</p>
      </section>

      <section v-if="strengthChart" class="card week-card trend-card">
        <h2 class="card-title strength-head">
          <span>{{ t('trends.strength') }}</span>
          <select v-model="selectedExercise" class="strength-select" :aria-label="t('session.exercise')">
            <option v-for="e in strengthExercises" :key="e.name" :value="e.name">{{ e.name }}</option>
          </select>
        </h2>
        <p class="trend-now small">
          <strong>{{ t('trends.e1rmNow', { value: strengthChart.now }) }}</strong>
          <span class="muted">{{ t('trends.e1rmBest', { value: strengthChart.best }) }}</span>
          <span class="muted">{{ strengthChart.lastSet }}</span>
        </p>
        <TrendChart :points="strengthChart.points" type="line" :format="strengthChart.format" :label="strengthChart.name" />
        <p class="muted small trend-how">{{ t('trends.strengthHow') }}</p>
      </section>
    </div>
    <div v-else class="empty small-empty">
      <img src="/icon.svg" alt="" width="56" height="56" />
      <p>{{ t('trends.empty') }}</p>
    </div>
  </main>
</template>
