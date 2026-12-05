<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { t } from '../i18n.js';
import { errorText, showToast } from '../kit/util.js';
import { APPS, readHandoff } from '../kit/links.js';
import { AGENDA_DAYS, step } from '../lib/calendar.js';
import {
  activeSources, agendaDays, anchor, eventSourceKey, hiddenCount, isSourceHidden, load, mode,
  monthTitle, range, refreshing, refreshNow, shortDay, showAllSources, sourceColor, sourceKey,
  sourceLabel, state, today, toggleSource, unhideSource, view,
} from '../store.js';
import TopBar from '../kit/components/TopBar.vue';
import Icon from '../kit/components/Icon.vue';
import AgendaList from '../components/AgendaList.vue';
import WeekGrid from '../components/WeekGrid.vue';
import MonthGrid from '../components/MonthGrid.vue';
import EventSheet from '../components/EventSheet.vue';
import EventForm from '../components/EventForm.vue';
import SearchSheet from '../components/SearchSheet.vue';

// The calendar: the list, the week or the month, around a day; all calendars, or only the
// private or the work ones. A tap on an event opens it (EventSheet); "Neu" (or a tap on a free
// time in the week) makes an appointment of your own (EventForm), and your own open there again.
const open = ref(null);
// The form: { id } for one of yours, { preset } for a new one
const form = ref(null);
const searchOpen = ref(false);
const showSources = ref(false);

const pad = (n) => String(n).padStart(2, '0');
// A new one: on the day shown (today: the next full hour), on the side you're looking at
function newEvent(at = {}) {
  const { from, to } = range.value;
  const day = at.day || (view.value === 'agenda' ? anchor.value : today.value >= from && today.value <= to ? today.value : from);
  const time = at.time || (day === today.value ? `${pad(Math.min(23, new Date().getHours() + 1))}:00` : '09:00');
  form.value = { id: null, preset: { day, time, kind: mode.value } };
}
// A tap on a free time in the week: from that half hour
const newAt = ({ day, minutes }) => newEvent({ day, time: `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}` });
// A repeating one of yours: as a whole, or { only: true } just this occurrence
function editEvent(e, { only = false } = {}) {
  open.value = null;
  form.value = { id: e.source.id, preset: {}, only: only ? { uid: e.uid, start: e.start, end: e.end } : null };
}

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
const canFilterSources = computed(() => activeSources.value.length > 1 || hiddenCount.value > 0);

async function refreshCalendar() {
  try {
    if (await refreshNow()) showToast(t('cal.refreshed'));
  } catch (err) {
    showToast(errorText(err));
  }
}

// Coming back to the page after a while: fresh, the calendars may have changed
let left = Date.now();
function onVisible() {
  if (document.visibilityState === 'hidden') left = Date.now();
  else if (Date.now() - left > 5 * 60_000) load();
}
// ← → and t on a computer, n for a new appointment, / for search
function onKey(e) {
  if (open.value || form.value || searchOpen.value || e.metaKey || e.ctrlKey || e.altKey || e.target.closest?.('input, textarea, select')) return;
  if (e.key === 'ArrowLeft') go(-1);
  else if (e.key === 'ArrowRight') go(1);
  else if (e.key === 't') goToday();
  else if (e.key === 'n') newEvent();
  else if (e.key === '/') {
    e.preventDefault();
    searchOpen.value = true;
  }
}
// /?day=YYYY-MM-DD (a meeting note's link back, Start, the search): the list from that day;
// &event=<uid> opens that event once it's loaded
const route = useRoute();
const router = useRouter();
const wanted = ref('');
function jumpTo(day, uid = '') {
  searchOpen.value = false;
  agendaDays.value = AGENDA_DAYS;
  anchor.value = day;
  view.value = 'agenda';
  if (!uid) return;
  if (state.loadedKey.startsWith(`${day}|`)) {
    const found = state.events.find((e) => e.uid === uid);
    if (found) {
      unhideSource(eventSourceKey(found));
      open.value = found;
      return;
    }
  }
  wanted.value = uid;
}
function openDayFromLink() {
  const day = String(route.query.day || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
  jumpTo(day, String(route.query.event || '').slice(0, 600));
  router.replace({ query: {} });
}
watch(() => state.events, (events) => {
  if (!wanted.value || !state.loadedKey.startsWith(`${anchor.value}|`)) return;
  const found = events.find((e) => e.uid === wanted.value);
  if (found) {
    unhideSource(eventSourceKey(found));
    open.value = found;
  }
  // Not on this side (the page was left on Arbeit, the link is private): once more with all
  else if (mode.value !== 'all') {
    mode.value = 'all';
    return;
  }
  wanted.value = '';
});
// /?day=YYYY-MM-DD&time=HH:MM#hs=… : To-do's "Termin in Calendar" hands a task over. It opens as
// a new appointment of your own on that day (and time), the task's text and subtasks in its notes
// with a link back; nothing is saved until you say so.
function openHandoff() {
  const handed = readHandoff(route.hash);
  if (!handed?.title) return;
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(route.query.day || '')) ? String(route.query.day) : today.value;
  const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(route.query.time || '')) ? String(route.query.time) : '';
  const back = handed.from.url ? `${APPS[handed.from.app]?.name || 'Link'}: ${handed.from.url}` : '';
  const notes = [handed.text, handed.items.map((i) => `- ${i.text}`).join('\n'), back].filter(Boolean).join('\n\n').slice(0, 4000);
  if (!route.query.day) router.replace({ hash: '' });
  form.value = { id: null, preset: { day, time: time || '09:00', allDay: !time, kind: mode.value === 'work' ? 'work' : 'private', title: handed.title.slice(0, 200), notes } };
}
onMounted(() => {
  openHandoff();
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
  <TopBar :title="t('nav.calendar')" class="phone-only">
    <button type="button" class="icon-btn" :aria-label="t('cal.search')" :title="t('cal.searchHint')" @click="searchOpen = true"><Icon name="search" /></button>
    <button v-if="canFilterSources" type="button" class="icon-btn filter-btn" :class="{ active: showSources || hiddenCount }" :aria-label="t('cal.sources')" :title="t('cal.sources')" :aria-expanded="showSources" @click="showSources = !showSources">
      <Icon name="filter" />
      <span v-if="hiddenCount" class="filter-dot" aria-hidden="true"></span>
    </button>
    <button type="button" class="icon-btn" :disabled="refreshing || state.loading" :aria-label="t('cal.refresh')" :title="t('cal.refresh')" @click="refreshCalendar">
      <Icon name="refresh" :class="{ spinning: refreshing }" />
    </button>
  </TopBar>
  <main class="wide cal" :class="`view-${view}`">
    <div class="cal-toolbar">
      <div class="cal-nav">
        <button type="button" class="btn small" @click="goToday">{{ t('cal.today') }}</button>
        <button type="button" class="icon-btn" :aria-label="t('cal.prev')" :title="t('cal.prev')" @click="go(-1)"><Icon name="back" /></button>
        <button type="button" class="icon-btn" :aria-label="t('cal.next')" :title="t('cal.next')" @click="go(1)"><Icon name="forward" /></button>
        <h1 class="cal-title">{{ title }}</h1>
      </div>
      <div class="cal-switches">
        <div class="cal-tools desktop-only">
          <button type="button" class="icon-btn" :aria-label="t('cal.search')" :title="t('cal.searchHint')" @click="searchOpen = true"><Icon name="search" /></button>
          <button v-if="canFilterSources" type="button" class="icon-btn filter-btn" :class="{ active: showSources || hiddenCount }" :aria-label="t('cal.sources')" :title="t('cal.sources')" :aria-expanded="showSources" @click="showSources = !showSources">
            <Icon name="filter" />
            <span v-if="hiddenCount" class="filter-dot" aria-hidden="true"></span>
          </button>
          <button type="button" class="icon-btn" :disabled="refreshing || state.loading" :aria-label="t('cal.refresh')" :title="t('cal.refresh')" @click="refreshCalendar">
            <Icon name="refresh" :class="{ spinning: refreshing }" />
          </button>
        </div>
        <button type="button" class="btn small primary cal-new" :title="t('own.newHint')" @click="newEvent()"><Icon name="plus" />{{ t('own.newShort') }}</button>
        <div class="segmented" role="radiogroup" :aria-label="t('modes.label')">
          <button v-for="m in ['all', 'private', 'work']" :key="m" type="button" role="radio" :class="{ active: mode === m }" :aria-checked="mode === m" @click="mode = m">{{ t(`modes.${m}`) }}</button>
        </div>
        <div class="segmented" role="radiogroup" :aria-label="t('views.label')">
          <button v-for="v in ['agenda', 'week', 'month']" :key="v" type="button" role="radio" :class="{ active: view === v }" :aria-checked="view === v" @click="setView(v)">{{ t(`views.${v}`) }}</button>
        </div>
      </div>
    </div>

    <div v-if="showSources && canFilterSources" class="chips cal-sources" role="group" :aria-label="t('cal.sources')">
      <button
        v-for="s in activeSources"
        :key="sourceKey(s)"
        type="button"
        class="chip source-chip"
        :class="{ off: isSourceHidden(sourceKey(s)) }"
        :aria-pressed="!isSourceHidden(sourceKey(s))"
        @click="toggleSource(sourceKey(s))"
      >
        <span class="source-dot" :style="{ background: sourceColor(s) }" aria-hidden="true"></span>
        <span>{{ sourceLabel(s) }}</span>
      </button>
      <button v-if="hiddenCount" type="button" class="link-btn small" @click="showAllSources">{{ t('cal.showAll') }}</button>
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
      <WeekGrid v-else-if="view === 'week'" @open="open = $event" @day="showDay" @new="newAt" />
      <MonthGrid v-else @open="open = $event" @day="showDay" />
    </div>

    <EventSheet v-if="open" :event="open" @close="open = null" @edit="editEvent" />
    <EventForm v-if="form" :id="form.id" :preset="form.preset" :only="form.only" @close="form = null" @saved="form = null" />
    <SearchSheet v-if="searchOpen" @close="searchOpen = false" @pick="({ day, uid }) => jumpTo(day, uid)" />
  </main>
</template>
