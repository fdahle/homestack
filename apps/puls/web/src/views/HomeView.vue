<script setup>
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import { lang, t } from '../i18n.js';
import { dayNutrients, dayTotals } from '../lib/food.js';
import { formatMinutes, weekStart } from '../lib/training.js';
import { addSession, liveSessions, mealsOn, store, target, today, trainingStreakNow } from '../store/puls.js';
import { toDate } from '../kit/util.js';
import TopBar from '../kit/components/TopBar.vue';
import Icon from '../kit/components/Icon.vue';
import DayCard from '../components/DayCard.vue';
import MealInput from '../components/MealInput.vue';
import MealRow from '../components/MealRow.vue';
import SessionRow from '../components/SessionRow.vue';
import SportPicker from '../components/SportPicker.vue';
import SyncState from '../components/SyncState.vue';
import CheckIns from '../components/CheckIns.vue';
import GarminLine from '../components/GarminLine.vue';

// Heute: the whole day at a glance. On top the check-ins (habits, weight), then food and
// training (side by side on a computer), each with its quick logging. The details live in the
// tabs Essen and Training; a row here opens it there.
const router = useRouter();

const dateLine = computed(() => new Intl.DateTimeFormat(lang.value, { weekday: 'long', day: 'numeric', month: 'long' }).format(toDate(today.value)));

const garminPaused = computed(() => {
  const g = store.settings.garmin;
  return g && (g.needsLogin || g.error) ? g : null;
});
const meals = computed(() => mealsOn(today.value));
const totals = computed(() => dayTotals(meals.value));
const nutrients = computed(() => dayNutrients(meals.value));
const mealLink = (m) => ({ name: 'meal', params: { id: m.id } });

// --- training ---
const todays = computed(() => liveSessions.value.filter((s) => s.date === today.value));
const week = computed(() => {
  const start = weekStart(today.value);
  const list = liveSessions.value.filter((s) => s.date >= start && s.date <= today.value);
  return { count: list.length, minutes: list.reduce((sum, s) => sum + (s.minutes || 0), 0) };
});
const weekLine = computed(() => {
  const { count, minutes } = week.value;
  if (!count) return t('home.weekNone');
  const n = count === 1 ? t('training.one') : t('training.many', { n: count });
  return minutes ? t('home.week', { n, time: formatMinutes(minutes) }) : t('home.weekCount', { n });
});
const sessionLink = (s) => ({ name: 'session', params: { id: s.id } });

function start(sportId) {
  const session = addSession(sportId);
  router.push(sessionLink(session));
}
</script>

<template>
  <TopBar :title="t('nav.today')">
    <SyncState />
  </TopBar>
  <main class="wide home">
    <p class="muted home-date">{{ dateLine }}</p>
    <RouterLink v-if="garminPaused" to="/settings/garmin" class="nudge nudge-warn home-alert">
      <Icon name="info" />
      <span>{{ garminPaused.needsLogin ? t('garmin.bannerLogin') : t('garmin.bannerPaused') }}</span>
    </RouterLink>
    <CheckIns />
    <GarminLine />

    <div class="home-grid">
      <section class="home-part">
        <h2 class="section">
          <Icon name="plate" />{{ t('nav.food') }}
          <RouterLink to="/food" class="section-link">{{ t('home.allFood') }}</RouterLink>
        </h2>
        <DayCard :totals="totals" :target="target" :is-today="true" :nutrients="nutrients" />
        <MealInput :date="today" />
        <div v-if="meals.length" class="meals">
          <MealRow v-for="m in meals" :key="m.id" :meal="m" :to="mealLink(m)" />
        </div>
        <p v-else-if="store.ready" class="muted small home-none">{{ t('home.noMeals') }}</p>
      </section>

      <section class="home-part">
        <h2 class="section">
          <Icon name="dumbbell" />{{ t('nav.training') }}
          <RouterLink to="/training" class="section-link">{{ t('home.allTraining') }}</RouterLink>
        </h2>
        <p class="week-sum home-week">
          <span>{{ weekLine }}</span>
          <span v-if="trainingStreakNow.weeks >= 2" class="streak" :title="t('training.streakHint', { target: trainingStreakNow.target })">{{ t('training.streak', { n: trainingStreakNow.weeks }) }}</span>
        </p>
        <div v-if="todays.length" class="sessions home-sessions">
          <SessionRow v-for="s in todays" :key="s.id" :session="s" :to="sessionLink(s)" />
        </div>
        <p v-else-if="store.ready" class="muted small home-none">{{ t('home.noTraining') }}</p>
        <section class="card training-start">
          <h3 class="card-title">{{ t('training.start') }}</h3>
          <SportPicker @pick="start" />
        </section>
      </section>
    </div>
  </main>
</template>
