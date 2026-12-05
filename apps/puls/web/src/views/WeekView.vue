<script setup>
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, errorText, online, showToast } from '../api.js';
import { lang, t } from '../i18n.js';
import { NUTRIENTS } from '../lib/food.js';
import { addDays, formatMinutes, weekNumber, weekStart } from '../lib/training.js';
import { bodyKind, nudges, summarize, weekDays } from '../lib/trends.js';
import { isDone, sportOf, store, today, toggleHabit, trainingStreakNow, trendInput } from '../store/puls.js';
import { formatNumber, toDate } from '../kit/util.js';
import TopBar from '../kit/components/TopBar.vue';
import Icon from '../kit/components/Icon.vue';
import BarList from '../kit/components/BarList.vue';
import SyncState from '../components/SyncState.vue';
import WeekTabs from '../components/WeekTabs.vue';
import TrendChart from '../components/TrendChart.vue';

// Woche: one week at a glance (this one unless ?w= names its Monday): food against the target,
// training and its load, Garmin's recovery, the body and the habits, with a few gentle nudges
// from how it compares with the four weeks before.
const route = useRoute();
const router = useRouter();

const thisWeek = computed(() => weekStart(today.value));
const start = computed(() => {
  const w = String(route.query.w || '');
  return /^\d{4}-\d{2}-\d{2}$/.test(w) && w <= thisWeek.value ? weekStart(w) : thisWeek.value;
});
const go = (weeks) => {
  const next = addDays(start.value, 7 * weeks);
  router.replace({ query: next >= thisWeek.value ? {} : { w: next } });
};

const settings = computed(() => store.settings.target);
const week = computed(() => summarize(trendInput.value, start.value, addDays(start.value, 6), settings.value, today.value));
const before = computed(() => [4, 3, 2, 1].map((n) => {
  const from = addDays(start.value, -7 * n);
  return summarize(trendInput.value, from, addDays(from, 6), settings.value, today.value);
}));
const days = computed(() => weekDays(trendInput.value, start.value, settings.value, today.value));
const notes = computed(() => nudges(week.value, before.value, { goal: settings.value.goal, elapsed: week.value.days }));

// --- weekly AI summary (cached per week on the server) ---
const summary = ref(null);
const summaryBusy = ref(false);
const hasWeekData = computed(() => week.value.food.days > 0 || week.value.training.count > 0 || Boolean(week.value.recovery));
watch(() => [start.value, online.value], async ([w, isOnline]) => {
  summary.value = null;
  if (!isOnline) return;
  try {
    const res = await api(`/summary/${w}`);
    if (start.value === w) summary.value = res.text ? res : null;
  } catch {
    // offline or unavailable: stay quiet
  }
}, { immediate: true });

async function writeSummary(force = false) {
  if (summaryBusy.value) return;
  summaryBusy.value = true;
  const w = start.value;
  try {
    const res = await api(`/summary/${w}`, { method: 'POST', body: { force } });
    if (start.value === w) summary.value = res;
  } catch (err) {
    showToast(errorText(err));
  } finally {
    summaryBusy.value = false;
  }
}

const short = (iso, opts) => new Intl.DateTimeFormat(lang.value, opts).format(toDate(iso));
const title = computed(() => {
  if (start.value === thisWeek.value) return t('week.thisWeek');
  if (start.value === addDays(thisWeek.value, -7)) return t('week.lastWeek');
  return t('week.kw', { n: weekNumber(start.value) });
});
const range = computed(() => `${short(start.value, { day: 'numeric', month: 'short' })} – ${short(addDays(start.value, 6), { day: 'numeric', month: 'short' })}`);

// --- food ---
const food = computed(() => week.value.food);
const kcalPoints = computed(() => days.value.map((d) => ({
  key: d.date,
  short: short(d.date, { weekday: 'narrow' }),
  label: short(d.date, { weekday: 'long', day: 'numeric', month: 'short' }),
  value: d.food?.kcal ?? null,
  low: d.food?.low ?? null,
  high: d.food?.high ?? null,
  tone: d.today ? 'muted' : d.food?.state === 'in' ? 'ok' : d.food?.state === 'over' ? 'warn' : null,
})));
const hasToday = computed(() => days.value.some((d) => d.today && d.food));
const shares = computed(() => {
  const s = food.value.shares;
  return s ? ['good', 'ok', 'poor'].map((q) => ({ q, pct: Math.round(s[q] * 100) })).filter((x) => x.pct > 0) : [];
});
const weekNutrients = computed(() => {
  const n = food.value.nutrients;
  if (!n) return [];
  return NUTRIENTS.slice(2).filter((k) => n[k] != null).map((k) => ({ key: k, label: t(`nutrients.${k}`), value: `${formatNumber(n[k], 1)} g` }));
});

// --- training ---
const training = computed(() => week.value.training);
const loadBefore = computed(() => {
  const trained = before.value.filter((w) => w.training.count);
  return trained.length ? Math.round(before.value.reduce((s, w) => s + w.training.load, 0) / before.value.length) : null;
});
const sportRows = computed(() => training.value.sports.map((e) => {
  const sport = sportOf(e.sport_id);
  return [`${sport?.icon || '🏅'} ${sport?.name || '–'}`, e.minutes];
}));
const minutePoints = computed(() => days.value.map((d) => ({
  key: d.date,
  short: short(d.date, { weekday: 'narrow' }),
  label: short(d.date, { weekday: 'long', day: 'numeric', month: 'short' }),
  value: d.future ? null : d.minutes,
})));
const count = (n) => (n === 1 ? t('training.one') : t('training.many', { n }));
const habitDayCols = computed(() => days.value.map((d) => ({
  date: d.date,
  short: short(d.date, { weekday: 'narrow' }),
  label: short(d.date, { weekday: 'long', day: 'numeric', month: 'short' }),
  today: d.today,
  future: d.future,
})));

// --- recovery: each against the four weeks before ---
const avgOf = (key) => {
  const list = before.value.map((w) => w.recovery?.[key]).filter((v) => v != null);
  return list.length ? list.reduce((a, b) => a + b, 0) / list.length : null;
};
const clock = (min) => `${Math.floor(min / 60)}:${String(Math.round(min % 60)).padStart(2, '0')}`;
const delta = (now, then, digits = 0, unit = '') => {
  if (now == null || then == null) return '';
  const d = Math.round((now - then) * 10 ** digits) / 10 ** digits;
  if (!d) return '';
  return t('week.vsBefore', { sign: d > 0 ? '+' : '−', n: `${formatNumber(Math.abs(d), digits)}${unit}` });
};
const recovery = computed(() => {
  const r = week.value.recovery;
  if (!r) return [];
  const out = [];
  if (r.sleep) out.push({ key: 'sleep', label: t('week.sleep'), value: clock(r.sleep), extra: r.sleepScore ? t('week.sleepScore', { n: r.sleepScore }) : '', delta: delta(r.sleep, avgOf('sleep'), 0, ' min') });
  if (r.hrv) out.push({ key: 'hrv', label: t('week.hrv'), value: formatNumber(r.hrv), delta: delta(r.hrv, avgOf('hrv')) });
  if (r.rhr) out.push({ key: 'rhr', label: t('week.rhr'), value: formatNumber(r.rhr), delta: delta(r.rhr, avgOf('rhr')) });
  if (r.stress) out.push({ key: 'stress', label: t('week.stress'), value: formatNumber(r.stress), delta: delta(r.stress, avgOf('stress')) });
  if (r.steps) out.push({ key: 'steps', label: t('week.steps'), value: formatNumber(r.steps), extra: t('week.perDay'), delta: delta(r.steps, avgOf('steps')) });
  return out;
});

// --- body ---
const body = computed(() => week.value.body.map((b) => {
  const { unit } = bodyKind(b.kind);
  const change = b.change ? `${b.change > 0 ? '+' : '−'}${formatNumber(Math.abs(b.change), 1)}` : '';
  return { ...b, label: t(`body.kinds.${b.kind}`), value: `${formatNumber(b.last, 1)} ${unit}`, change, old: !b.measured };
}));
</script>

<template>
  <TopBar :title="t('nav.week')">
    <SyncState />
  </TopBar>
  <main class="wide week-page">
    <WeekTabs />

    <div class="week-switch">
      <button type="button" class="icon-btn" :aria-label="t('week.previous')" @click="go(-1)"><Icon name="chevron-left" /></button>
      <div class="week-switch-title">
        <strong>{{ title }}</strong>
        <span class="muted small">{{ range }}</span>
      </div>
      <button type="button" class="icon-btn" :aria-label="t('week.next')" :disabled="start >= thisWeek" @click="go(1)"><Icon name="chevron-right" /></button>
    </div>

    <p v-if="!store.ready" class="muted center">{{ t('day.loading') }}</p>
    <template v-else>
      <ul v-if="notes.length" class="nudges card-list">
        <li v-for="n in notes" :key="n.key" class="nudge" :class="`nudge-${n.tone}`">
          <Icon :name="n.tone === 'good' ? 'check' : 'info'" />
          <span>{{ t(`nudge.${n.key}`, n.params) }}</span>
        </li>
      </ul>

      <section v-if="summary || (store.settings.ai && online && hasWeekData)" class="card week-card week-summary">
        <div class="summary-head">
          <h2 class="card-title"><Icon name="sparkle" />{{ t('week.summaryTitle') }}</h2>
          <button
            v-if="summary && store.settings.ai && online" type="button" class="link-btn small" :disabled="summaryBusy"
            @click="writeSummary(true)"
          ><Icon name="refresh" />{{ summaryBusy ? t('week.summaryWriting') : t('week.summaryRewrite') }}</button>
        </div>
        <p v-if="summary" class="summary-text">{{ summary.text }}</p>
        <div v-else class="summary-empty">
          <p class="muted small">{{ t('week.summaryHow') }}</p>
          <button type="button" class="btn small" :disabled="summaryBusy" @click="writeSummary(false)">
            <Icon name="sparkle" />{{ summaryBusy ? t('week.summaryWriting') : t('week.summaryWrite') }}
          </button>
        </div>
      </section>

      <div class="week-grid">
        <section class="card week-card">
          <h2 class="card-title"><Icon name="plate" />{{ t('week.food') }}</h2>
          <template v-if="food.days">
            <p class="week-big">
              <strong>{{ t('week.avgKcal', { n: formatNumber(food.kcal) }) }}</strong>
              <span class="muted small">{{ t('week.avgTarget', { low: formatNumber(food.low), high: formatNumber(food.high) }) }}</span>
            </p>
            <p class="week-facts small">
              <span>{{ t('week.daysIn', { n: food.inRange, days: food.days }) }}</span>
              <span v-if="food.over" class="warn">{{ t('week.daysOver', { n: food.over }) }}</span>
            </p>
            <p class="week-facts small">
              {{ food.proteinTarget ? t('week.proteinOf', { n: food.protein, target: food.proteinTarget, met: food.proteinMet, days: food.proteinDays }) : t('week.protein', { n: food.protein }) }}
            </p>
            <div v-if="shares.length" class="quality-split" role="img" :aria-label="shares.map((s) => `${t(`quality.${s.q}`)} ${s.pct} %`).join(', ')">
              <span v-for="s in shares" :key="s.q" :class="`q-fill q-${s.q}`" :style="{ flexGrow: s.pct }"></span>
            </div>
            <p v-if="shares.length" class="quality-legend small muted">
              {{ t('week.quality') }}:
              <span v-for="s in shares" :key="s.q"><span class="q-dot" :class="`q-${s.q}`"></span>{{ t(`quality.${s.q}`) }} {{ s.pct }} %</span>
            </p>
            <details v-if="weekNutrients.length" class="more-nutrients day-nutrients">
              <summary>{{ t('week.moreNutrients') }}</summary>
              <div class="nutrient-summary small">
                <span v-for="n in weekNutrients" :key="n.key"><span class="muted">{{ n.label }}</span> <strong>{{ n.value }}</strong></span>
              </div>
            </details>
          </template>
          <p v-else class="muted small">{{ t('week.noFood') }}</p>
          <TrendChart v-if="food.days || hasToday" :points="kcalPoints" type="bar" :height="130" :format="(v) => formatNumber(v)" :label="t('week.kcalDay')" />
          <p v-if="hasToday" class="muted small week-note">{{ t('week.todayRuns') }}</p>
        </section>

        <section class="card week-card">
          <h2 class="card-title"><Icon name="dumbbell" />{{ t('week.training') }}</h2>
          <template v-if="training.count">
            <p class="week-big">
              <strong>{{ count(training.count) }}</strong>
              <span v-if="training.minutes">· {{ formatMinutes(training.minutes) }}</span>
              <span v-if="training.distance" class="muted small">· {{ t('week.distance', { km: formatNumber(training.distance / 1000, 1) }) }}</span>
            </p>
            <p class="week-facts small" :title="t('week.loadHow')">
              <span>{{ t('week.load', { n: formatNumber(training.load) }) }}</span>
              <span v-if="loadBefore" class="muted">{{ t('week.loadBefore', { n: formatNumber(loadBefore) }) }}</span>
              <span v-if="start === thisWeek && trainingStreakNow.weeks >= 2" class="streak">{{ t('training.streak', { n: trainingStreakNow.weeks }) }}</span>
            </p>
            <BarList v-if="sportRows.length > 1" :rows="sportRows" :unit="formatMinutes" />
            <TrendChart :points="minutePoints" type="bar" :height="110" :format="(v) => `${formatNumber(v)} min`" :label="t('week.minutesDay')" />
          </template>
          <p v-else class="muted small">{{ t('week.noTraining') }}</p>
        </section>

        <section v-if="recovery.length" class="card week-card">
          <h2 class="card-title"><Icon name="pulse" />{{ t('week.recovery') }}</h2>
          <div class="stat-tiles">
            <div v-for="r in recovery" :key="r.key" class="stat-tile">
              <span class="muted small">{{ r.label }}</span>
              <strong>{{ r.value }}</strong>
              <span v-if="r.extra" class="muted small">{{ r.extra }}</span>
              <span v-if="r.delta" class="muted small">{{ r.delta }}</span>
            </div>
          </div>
        </section>

        <section class="card week-card">
          <h2 class="card-title">
            <Icon name="scale" />{{ t('week.body') }}
            <RouterLink to="/body" class="section-link">{{ t('week.measure') }}</RouterLink>
          </h2>
          <ul v-if="body.length" class="card-list body-list">
            <li v-for="b in body" :key="b.kind">
              <span>{{ b.label }}</span>
              <strong :class="{ muted: b.old }">{{ b.value }}</strong>
              <span v-if="b.change" class="muted small">{{ b.change }}</span>
            </li>
          </ul>
          <p v-else class="muted small">{{ t('body.empty') }}</p>
        </section>

        <section v-if="week.habits.length" class="card week-card">
          <h2 class="card-title"><Icon name="check" />{{ t('week.habits') }}</h2>
          <div class="habit-grid">
            <div class="habit-grid-head">
              <span></span>
              <span v-for="d in habitDayCols" :key="d.date" class="habit-day-label" :class="{ today: d.today }">{{ d.short }}</span>
              <span></span>
            </div>
            <div v-for="h in week.habits" :key="h.id" class="habit-grid-row">
              <span class="habit-grid-name"><span aria-hidden="true">{{ h.icon || '✅' }}</span>{{ h.name }}</span>
              <button
                v-for="d in habitDayCols" :key="d.date" type="button" class="habit-dot"
                :class="{ done: isDone(h.id, d.date), today: d.today }" :disabled="d.future"
                :aria-pressed="isDone(h.id, d.date)" :aria-label="`${h.name} · ${d.label}`" :title="d.label"
                @click="toggleHabit(h.id, d.date)"
              ><Icon v-if="isDone(h.id, d.date)" name="check" /></button>
              <span class="muted small habit-grid-count">{{ h.done }}/{{ h.of }}</span>
            </div>
          </div>
          <p class="muted small week-note">{{ t('week.habitsHint') }}</p>
        </section>
      </div>
    </template>
  </main>
</template>
