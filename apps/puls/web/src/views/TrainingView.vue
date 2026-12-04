<script setup>
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { lang, t } from '../i18n.js';
import { addDays, bySport, formatMinutes, groupByWeek, weekNumber, weekStart } from '../lib/training.js';
import { addSession, liveSessions, sportOf, store, today, trainingStreakNow } from '../store/puls.js';
import { toDate } from '../kit/util.js';
import TopBar from '../kit/components/TopBar.vue';
import SplitView from '../kit/components/SplitView.vue';
import SportPicker from '../components/SportPicker.vue';
import SessionRow from '../components/SessionRow.vue';
import SyncState from '../components/SyncState.vue';

// Training: one tap on a sport logs a session (now, as long as last time) and opens it to adjust.
// Below, your sessions by week with the minutes per sport; ?sport= shows one sport only.
const route = useRoute();
const router = useRouter();

function start(sportId) {
  const session = addSession(sportId);
  router.push({ name: 'session', params: { id: session.id }, query: route.query });
}

const filter = computed(() => route.query.sport || null);
const setFilter = (id) => router.replace({ name: route.name, params: route.params, query: id ? { sport: id } : {} });

// The sports you have sessions of, for the filter (only worth it with two or more)
const usedSports = computed(() => bySport(liveSessions.value).map((e) => sportOf(e.sport_id)).filter(Boolean));
const shown = computed(() => (filter.value ? liveSessions.value.filter((s) => s.sport_id === filter.value) : liveSessions.value));

const thisWeek = computed(() => weekStart(today.value));
const short = (iso, opts) => new Intl.DateTimeFormat(lang.value, opts).format(toDate(iso));
function weekTitle(w) {
  if (w.start === thisWeek.value) return t('training.thisWeek');
  if (w.start === addDays(thisWeek.value, -7)) return t('training.lastWeek');
  return t('training.week', { n: weekNumber(w.start) });
}
const weekRange = (w) => `${short(w.start, { day: 'numeric', month: 'short' })} – ${short(w.end, { day: 'numeric', month: 'short' })}`;

const weeks = computed(() => groupByWeek(shown.value).map((w) => ({
  ...w,
  sports: bySport(w.sessions).map((e) => ({ ...e, sport: sportOf(e.sport_id) })),
})));
// This week always shows, even before its first session
const current = computed(() => weeks.value[0]?.start === thisWeek.value ? null : { start: thisWeek.value, end: addDays(thisWeek.value, 6) });

const count = (n) => (n === 1 ? t('training.one') : t('training.many', { n }));
const link = (s) => ({ name: 'session', params: { id: s.id }, query: route.query });
</script>

<template>
  <SplitView>
    <TopBar :title="t('nav.training')">
      <SyncState />
    </TopBar>
    <main>
      <section class="card training-start">
        <h2 class="card-title">{{ t('training.start') }}</h2>
        <SportPicker @pick="start" />
      </section>

      <div v-if="usedSports.length > 1" class="sport-filter" role="group" :aria-label="t('training.filter')">
        <button type="button" class="chip" :class="{ active: !filter }" :aria-pressed="!filter" @click="setFilter(null)">{{ t('training.all') }}</button>
        <button
          v-for="s in usedSports" :key="s.id" type="button" class="chip" :class="{ active: filter === s.id }"
          :aria-pressed="filter === s.id" @click="setFilter(filter === s.id ? null : s.id)"
        ><span aria-hidden="true">{{ s.icon || '🏅' }}</span>{{ s.name }}</button>
      </div>

      <p v-if="!store.ready" class="muted center">{{ t('day.loading') }}</p>
      <template v-else>
        <section v-if="current && !filter" class="week">
          <h2 class="section">{{ t('training.thisWeek') }}<span class="count">{{ weekRange(current) }}</span></h2>
          <p class="muted small week-none">{{ t('training.noneYet') }}</p>
        </section>
        <section v-for="w in weeks" :key="w.start" class="week">
          <h2 class="section">
            {{ weekTitle(w) }}
            <span class="count">{{ weekRange(w) }}</span>
            <span v-if="!filter && w.start === thisWeek && trainingStreakNow.weeks >= 2" class="streak" :title="t('training.streakHint', { target: trainingStreakNow.target })">{{ t('training.streak', { n: trainingStreakNow.weeks }) }}</span>
          </h2>
          <p class="week-sum">
            <strong>{{ count(w.sessions.length) }}</strong>
            <span v-if="w.minutes" class="week-minutes">· {{ formatMinutes(w.minutes) }}</span>
            <template v-if="!filter && w.sports.length > 1">
              <span v-for="e in w.sports" :key="e.sport_id" class="week-sport">
                <span aria-hidden="true">{{ e.sport?.icon || '🏅' }}</span>
                {{ e.minutes ? formatMinutes(e.minutes) : count(e.count) }}
              </span>
            </template>
          </p>
          <div class="sessions">
            <SessionRow v-for="s in w.sessions" :key="s.id" :session="s" :to="link(s)" :selected="route.params.id === s.id" />
          </div>
        </section>
        <div v-if="!liveSessions.length" class="empty small-empty">
          <img src="/icon.svg" alt="" width="56" height="56" />
          <p>{{ t('training.empty') }}</p>
        </div>
      </template>
    </main>
  </SplitView>
</template>
