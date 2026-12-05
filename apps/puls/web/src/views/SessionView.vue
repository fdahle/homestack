<script setup>
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { lang, t } from '../i18n.js';
import { EFFORTS, formatMinutes, lastWorkoutSets, parseNumber } from '../lib/training.js';
import { deleteSession, liveSessions, mergeSessions, sportOf, store, twinsOf, updateSession } from '../store/puls.js';
import { formatNumber, showToast, toDate } from '../kit/util.js';
import TopBar from '../kit/components/TopBar.vue';
import Icon from '../kit/components/Icon.vue';
import SportPicker from '../components/SportPicker.vue';
import GymSets from '../components/GymSets.vue';

// One session: sport, when, how long, how hard, a note, and (if you want) the exercises with
// their sets. Every change is saved as you make it.
const props = defineProps({ id: String });
const route = useRoute();
const router = useRouter();

const session = computed(() => {
  const s = store.sessions.get(props.id);
  return s && !s.deleted_at ? s : null;
});
const sport = computed(() => session.value && sportOf(session.value.sport_id));
const back = computed(() => (route.query.sport ? `/training?sport=${encodeURIComponent(route.query.sport)}` : '/training'));
const set = (changes) => updateSession(props.id, changes);

const changingSport = ref(false);
function pickSport(id) {
  set({ sport_id: id });
  changingSport.value = false;
}

const QUICK_MINUTES = [30, 45, 60, 90];
function setMinutes(value) {
  const n = parseNumber(value, { max: 24 * 60, digits: 0 });
  if (n === undefined) return showToast(t('session.badNumber'));
  if (n !== session.value.minutes) set({ minutes: n });
}

const setEffort = (n) => set({ effort: session.value.effort === n ? null : n });

function setDistance(value) {
  const km = parseNumber(value, { max: 1000, digits: 2 });
  if (km === undefined) return showToast(t('session.badNumber'));
  const m = km == null ? null : Math.round(km * 1000);
  if (m !== session.value.distance_m) set({ distance_m: m });
}

// The exercises show once there are some, or when you ask for them
const showSets = ref(false);
const hasSets = computed(() => session.value?.sets?.length > 0);
const prevWorkout = computed(() => (session.value && !hasSets.value ? lastWorkoutSets(liveSessions.value, session.value) : null));
const prevDate = computed(() => (prevWorkout.value ? new Intl.DateTimeFormat(lang.value, { day: 'numeric', month: 'short' }).format(toDate(prevWorkout.value.date)) : ''));
function copyLastWorkout() {
  if (!prevWorkout.value) return;
  set({ sets: prevWorkout.value.sets });
  showSets.value = true;
}

// Logged yourself and from Garmin too: one tap makes them one
const twins = computed(() => (session.value ? twinsOf(session.value) : []));
function merge(other) {
  const kept = mergeSessions(props.id, other.id);
  if (kept && kept !== props.id) router.replace({ name: 'session', params: { id: kept }, query: route.query });
}

function remove() {
  deleteSession(props.id);
  if (window.history.state?.back) router.back();
  else router.replace(back.value);
}
</script>

<template>
  <TopBar :title="''" :back="back" />
  <main v-if="session" class="session-page">
    <div class="session-head">
      <span class="sport-badge big" aria-hidden="true">{{ sport?.icon || '🏅' }}</span>
      <div class="grow">
        <h1 class="session-name">{{ sport?.name || t('sport.unknown') }}</h1>
        <p class="muted small">{{ [formatMinutes(session.minutes), session.effort ? t(`session.efforts.${session.effort}`) : ''].filter(Boolean).join(' · ') || t('session.noDetails') }}</p>
      </div>
      <button class="link-btn small" :aria-expanded="changingSport" @click="changingSport = !changingSport">{{ t('sport.change') }}</button>
    </div>
    <section v-if="changingSport" class="card">
      <SportPicker :selected="session.sport_id" @pick="pickSport" />
    </section>

    <section v-for="o in twins" :key="o.id" class="card twin">
      <p><strong>{{ t('session.twin') }}</strong> {{ t(o.source === 'garmin' ? 'session.twinGarmin' : 'session.twinYours', { time: o.time || '–', minutes: formatMinutes(o.minutes) || '–' }) }}</p>
      <button class="btn small" @click="merge(o)">{{ t('session.merge') }}</button>
    </section>

    <section class="card form">
      <div class="when-row two">
        <label>
          <span>{{ t('session.date') }}</span>
          <input type="date" :value="session.date" required @change="$event.target.value && set({ date: $event.target.value })" />
        </label>
        <label>
          <span>{{ t('session.time') }}</span>
          <input type="time" :value="session.time || ''" @change="set({ time: $event.target.value || null })" />
        </label>
      </div>

      <div class="field-block">
        <span class="field-label">{{ t('session.minutes') }}</span>
        <div class="minutes-row">
          <input type="text" inputmode="numeric" class="minutes-input" :value="session.minutes ?? ''" placeholder="–" :aria-label="t('session.minutes')" @change="setMinutes($event.target.value)" />
          <span class="muted">min</span>
          <button
            v-for="m in QUICK_MINUTES" :key="m" type="button" class="chip" :class="{ active: session.minutes === m }"
            @click="set({ minutes: m })"
          >{{ formatMinutes(m) }}</button>
        </div>
      </div>

      <div class="field-block">
        <span class="field-label">{{ t('session.effort') }}<template v-if="session.effort">: {{ t(`session.efforts.${session.effort}`) }}</template></span>
        <div class="segmented wide effort-picker" role="radiogroup" :aria-label="t('session.effort')">
          <button
            v-for="n in EFFORTS" :key="n" type="button" role="radio" :aria-checked="session.effort === n"
            :aria-label="t(`session.efforts.${n}`)" :title="t(`session.efforts.${n}`)"
            :class="[{ active: session.effort === n }, `effort-${n}`]" @click="setEffort(n)"
          >{{ n }}</button>
        </div>
      </div>

      <label class="distance">
        <span class="field-label">{{ t('session.distance') }}</span>
        <input type="text" inputmode="decimal" :value="session.distance_m != null ? formatNumber(session.distance_m / 1000, 2) : ''" placeholder="–" @change="setDistance($event.target.value)" />
      </label>

      <label>
        <span class="field-label">{{ t('session.note') }}</span>
        <textarea class="session-note" :value="session.note" :placeholder="t('session.notePlaceholder')" maxlength="5000" @change="set({ note: $event.target.value })"></textarea>
      </label>

      <p v-if="session.source === 'garmin'" class="muted small">
        {{ t('session.fromGarmin') }}<template v-if="session.avg_hr"> · {{ t('session.avgHr', { n: session.avg_hr }) }}</template><template v-if="session.kcal"> · {{ session.kcal }} kcal</template>
      </p>
    </section>

    <section class="card form">
      <h2>{{ t('session.sets') }}</h2>
      <GymSets v-if="hasSets || showSets" :session="session" />
      <template v-else>
        <p class="muted small">{{ t('session.setsHow') }}</p>
        <div class="row-buttons">
          <button v-if="prevWorkout" type="button" class="btn small primary" @click="copyLastWorkout">
            <Icon name="repeat" />{{ t('session.copyLast', { date: prevDate }) }}
          </button>
          <button type="button" class="btn small" @click="showSets = true"><Icon name="plus" />{{ t('session.addSets') }}</button>
        </div>
        <p v-if="prevWorkout" class="muted small">{{ prevWorkout.exercises.join(' · ') }}</p>
      </template>
    </section>

    <button class="btn subtle danger-text" @click="remove"><Icon name="trash" />{{ t('session.delete') }}</button>
  </main>
  <main v-else>
    <p class="muted center">{{ t('session.gone') }}</p>
  </main>
</template>
