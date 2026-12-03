<script setup>
import { computed, ref } from 'vue';
import { lang, t } from '../i18n.js';
import { addDays, parseNumber } from '../lib/training.js';
import { BODY_KINDS, bodyKind, movingAverage, series, valueOn } from '../lib/trends.js';
import { deleteMeasurement, liveMeasurements, logMeasurement, store, today } from '../store/puls.js';
import { formatNumber, showToast, toDate } from '../kit/util.js';
import TopBar from '../kit/components/TopBar.vue';
import Icon from '../kit/components/Icon.vue';
import SyncState from '../components/SyncState.vue';
import WeekTabs from '../components/WeekTabs.vue';
import TrendChart from '../components/TrendChart.vue';

// Körper: the weight and any other measurement you like to keep (waist, hips, …: lib/trends.js
// BODY_KINDS), one value per day and kind. Enter one on top; below, each kind you have with its
// curve and its entries (a Garmin weigh-in says so), each one can go again.
const kind = ref('weight');
const value = ref('');
const date = ref(today.value);
const input = ref(null);
const unit = computed(() => bodyKind(kind.value).unit);

const lastOf = (k) => series(liveMeasurements.value, k).at(-1)?.value ?? null;
const placeholder = computed(() => {
  const last = lastOf(kind.value);
  return last != null ? formatNumber(last, 1) : '';
});

function save() {
  const { min, max } = bodyKind(kind.value);
  const n = parseNumber(value.value, { min, max, digits: 1 });
  if (n === null) return;
  if (n === undefined) return showToast(t('settings.outOfRange', { min, max }));
  const day = date.value && date.value <= today.value ? date.value : today.value;
  logMeasurement(kind.value, n, day);
  showToast(t('body.saved', { kind: t(`body.kinds.${kind.value}`), value: `${formatNumber(n, 1)} ${unit.value}` }));
  value.value = '';
}

const short = (iso, opts) => new Intl.DateTimeFormat(lang.value, opts).format(toDate(iso));
const expanded = ref(new Set());
const toggle = (k) => {
  const next = new Set(expanded.value);
  if (next.has(k)) next.delete(k);
  else next.add(k);
  expanded.value = next;
};

const kinds = computed(() => {
  const sources = new Map(liveMeasurements.value.map((m) => [m.id, m.source]));
  return BODY_KINDS.map(({ kind: k, unit: u }) => {
    const points = series(liveMeasurements.value, k);
    if (!points.length) return null;
    const last = points.at(-1);
    const month = valueOn(points, addDays(last.date, -30));
    const diff = month == null ? null : Math.round((last.value - month) * 10) / 10;
    const fmt = (v) => `${formatNumber(v, 1)} ${u}`;
    const entries = [...points].reverse().map((p) => ({ ...p, garmin: sources.get(p.id) === 'garmin', day: short(p.date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) }));
    return {
      kind: k,
      unit: u,
      title: t(`body.kinds.${k}`),
      last: fmt(last.value),
      change: diff ? t('body.change', { sign: diff > 0 ? '+' : '−', n: formatNumber(Math.abs(diff), 1), unit: u }) : '',
      format: fmt,
      points: points.length >= 2 ? movingAverage(points.slice(-120)).map((p) => ({
        key: p.date, label: short(p.date, { day: 'numeric', month: 'short', year: 'numeric' }), short: short(p.date, { day: 'numeric', month: 'numeric' }), value: p.value, avg: k === 'weight' ? p.avg : undefined, at: Date.parse(p.date) / 86_400_000,
      })) : null,
      entries: expanded.value.has(k) ? entries : entries.slice(0, 5),
      more: entries.length > 5 && !expanded.value.has(k) ? entries.length : 0,
    };
  }).filter(Boolean);
});
</script>

<template>
  <TopBar :title="t('nav.week')">
    <SyncState />
  </TopBar>
  <main class="wide week-page">
    <WeekTabs />

    <section class="card week-card body-form">
      <h2 class="card-title"><Icon name="scale" />{{ t('body.title') }}</h2>
      <p class="muted small">{{ t('body.how') }}</p>
      <div class="chips body-kinds" role="radiogroup" :aria-label="t('body.title')">
        <button
          v-for="k in BODY_KINDS" :key="k.kind" type="button" role="radio" class="chip" :class="{ active: kind === k.kind }"
          :aria-checked="kind === k.kind" @click="kind = k.kind; input?.focus()"
        >{{ t(`body.kinds.${k.kind}`) }}</button>
      </div>
      <form class="body-entry" @submit.prevent="save">
        <label class="body-value">
          <span class="small muted">{{ t('body.value') }}</span>
          <span class="with-unit">
            <input ref="input" v-model="value" type="text" inputmode="decimal" :placeholder="placeholder" enterkeyhint="done" />
            <span>{{ unit }}</span>
          </span>
        </label>
        <label class="body-date">
          <span class="small muted">{{ t('body.date') }}</span>
          <input v-model="date" type="date" :max="today" />
        </label>
        <button type="submit" class="btn primary">{{ t('body.save') }}</button>
      </form>
    </section>

    <p v-if="!store.ready" class="muted center">{{ t('day.loading') }}</p>
    <p v-else-if="!kinds.length" class="muted small center">{{ t('body.empty') }}</p>
    <div v-else class="week-grid">
      <section v-for="k in kinds" :key="k.kind" class="card week-card">
        <h2 class="card-title">{{ k.title }}</h2>
        <p class="trend-now small">
          <strong>{{ k.last }}</strong>
          <span v-if="k.change" class="muted">{{ k.change }}</span>
        </p>
        <TrendChart v-if="k.points" :points="k.points" :format="k.format" :label="k.title" />
        <ul class="card-list body-entries">
          <li v-for="e in k.entries" :key="e.date">
            <span class="muted small">{{ e.day }}</span>
            <span v-if="e.garmin" class="tag small">{{ t('body.fromGarmin') }}</span>
            <strong>{{ k.format(e.value) }}</strong>
            <button type="button" class="icon-btn" :aria-label="t('body.delete')" @click="deleteMeasurement(e.id)"><Icon name="trash" /></button>
          </li>
        </ul>
        <button v-if="k.more" type="button" class="link-btn small" @click="toggle(k.kind)">{{ t('body.showAll', { n: k.more }) }}</button>
      </section>
    </div>
  </main>
</template>
