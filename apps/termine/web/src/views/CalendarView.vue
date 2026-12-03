<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { t } from '../i18n.js';
import { AGENDA_DAYS, step } from '../lib/calendar.js';
import { agendaDays, anchor, load, mode, monthTitle, range, shortDay, state, today, view } from '../store.js';
import TopBar from '../kit/components/TopBar.vue';
import Icon from '../kit/components/Icon.vue';
import AgendaList from '../components/AgendaList.vue';
import WeekGrid from '../components/WeekGrid.vue';
import MonthGrid from '../components/MonthGrid.vue';
import EventSheet from '../components/EventSheet.vue';

// The calendar: the list, the week or the month, around a day; all calendars, or only the
// private or the work ones. A tap on an event opens it (EventSheet).
const open = ref(null);

const title = computed(() => {
  const { from, to } = range.value;
  if (view.value === 'month') return monthTitle(anchor.value);
  if (from.slice(0, 7) === to.slice(0, 7)) return `${Number(from.slice(8, 10))}. – ${shortDay(to)}`;
  return `${shortDay(from)} – ${shortDay(to)}`;
});

function go(by) {
  agendaDays.value = AGENDA_DAYS;
  anchor.value = step(view.value, anchor.value, by);
}
function goToday() {
  agendaDays.value = AGENDA_DAYS;
  anchor.value = today.value;
}
// To the list from a week or month: from today if it's in them, else from their first day
function setView(v) {
  agendaDays.value = AGENDA_DAYS;
  if (v === 'agenda' && view.value !== 'agenda') {
    const { from, to } = range.value;
    anchor.value = today.value >= from && today.value <= to ? today.value : view.value === 'month' ? `${anchor.value.slice(0, 7)}-01` : from;
  }
  view.value = v;
}
// A day in the week or the month: the list from that day
function showDay(day) {
  agendaDays.value = AGENDA_DAYS;
  anchor.value = day;
  view.value = 'agenda';
}

const noCalendars = computed(() => !state.loading && !state.sources.some((s) => s.type === 'feed'));
const broken = computed(() => state.sources.filter((s) => s.on && s.error));

// Coming back to the page after a while: fresh, the calendars may have changed
let left = Date.now();
function onVisible() {
  if (document.visibilityState === 'hidden') left = Date.now();
  else if (Date.now() - left > 5 * 60_000) load();
}
// ← → and t on a computer
function onKey(e) {
  if (open.value || e.target.closest?.('input, textarea, select')) return;
  if (e.key === 'ArrowLeft') go(-1);
  else if (e.key === 'ArrowRight') go(1);
  else if (e.key === 't') goToday();
}
// /?day=YYYY-MM-DD (a meeting note's link back): the list from that day
const route = useRoute();
const router = useRouter();
function openDayFromLink() {
  const day = String(route.query.day || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
  anchor.value = day;
  view.value = 'agenda';
  router.replace({ query: {} });
}
onMounted(() => {
  openDayFromLink();
  load();
  document.addEventListener('visibilitychange', onVisible);
  document.addEventListener('keydown', onKey);
});
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', onVisible);
  document.removeEventListener('keydown', onKey);
});
</script>

<template>
  <TopBar :title="t('nav.calendar')" class="phone-only" />
  <main class="wide cal" :class="`view-${view}`">
    <div class="cal-toolbar">
      <div class="cal-nav">
        <button type="button" class="btn small" @click="goToday">{{ t('cal.today') }}</button>
        <button type="button" class="icon-btn" :aria-label="t('cal.prev')" :title="t('cal.prev')" @click="go(-1)"><Icon name="back" /></button>
        <button type="button" class="icon-btn" :aria-label="t('cal.next')" :title="t('cal.next')" @click="go(1)"><Icon name="forward" /></button>
        <h1 class="cal-title">{{ title }}</h1>
      </div>
      <div class="cal-switches">
        <div class="segmented" role="radiogroup" :aria-label="t('modes.label')">
          <button v-for="m in ['all', 'private', 'work']" :key="m" type="button" role="radio" :class="{ active: mode === m }" :aria-checked="mode === m" @click="mode = m">{{ t(`modes.${m}`) }}</button>
        </div>
        <div class="segmented" role="radiogroup" :aria-label="t('views.label')">
          <button v-for="v in ['agenda', 'week', 'month']" :key="v" type="button" role="radio" :class="{ active: view === v }" :aria-checked="view === v" @click="setView(v)">{{ t(`views.${v}`) }}</button>
        </div>
      </div>
    </div>

    <p v-if="noCalendars" class="info hint cal-hint">
      {{ t('cal.noCalendars') }} <RouterLink to="/settings">{{ t('cal.addCalendar') }}</RouterLink>
    </p>
    <p v-if="state.failed" class="info warn-box">{{ t('errors.generic') }}</p>
    <p v-if="broken.length" class="muted small cal-broken">
      {{ t(broken.some((s) => s.type === 'app') ? 'cal.unreachable' : 'cal.failed', { names: broken.map((s) => s.name).join(', ') }) }}
    </p>

    <div class="cal-body" :class="{ loading: state.loading }">
      <AgendaList v-if="view === 'agenda'" @open="open = $event" />
      <WeekGrid v-else-if="view === 'week'" @open="open = $event" @day="showDay" />
      <MonthGrid v-else @open="open = $event" @day="showDay" />
    </div>

    <EventSheet v-if="open" :event="open" @close="open = null" />
  </main>
</template>
