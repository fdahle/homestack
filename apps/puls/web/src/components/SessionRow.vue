<script setup>
import { computed } from 'vue';
import { lang, t } from '../i18n.js';
import { formatMinutes, setsByExercise } from '../lib/training.js';
import { sportOf, today, twinsOf } from '../store/puls.js';
import { formatNumber, toDate } from '../kit/util.js';

// A session in a list: the sport, when, how long and how hard, and what the note or the
// exercises say
const props = defineProps({ session: Object, to: Object, selected: Boolean });

const sport = computed(() => sportOf(props.session.sport_id));
const when = computed(() => {
  const s = props.session;
  const day = s.date === today.value ? t('nav.today') : new Intl.DateTimeFormat(lang.value, { weekday: 'short', day: 'numeric', month: 'short' }).format(toDate(s.date));
  return s.time ? `${day}, ${s.time}` : day;
});
const exercises = computed(() => setsByExercise(props.session.sets || []).map((b) => b.exercise).filter(Boolean));
const detail = computed(() => {
  const s = props.session;
  if (exercises.value.length) return exercises.value.join(', ');
  return s.note.split('\n')[0];
});
const numbers = computed(() => {
  const s = props.session;
  return [s.distance_m ? `${formatNumber(s.distance_m / 1000, 1)} km` : '', formatMinutes(s.minutes)].filter(Boolean).join(' · ');
});
const hasTwin = computed(() => twinsOf(props.session).length > 0);
</script>

<template>
  <div class="session-row" :class="{ selected: props.selected }">
    <RouterLink :to="props.to" class="session-main">
      <span class="sport-badge" aria-hidden="true">{{ sport?.icon || '🏅' }}</span>
      <span class="grow">
        <span class="session-title">
          <strong>{{ sport?.name || t('sport.unknown') }}</strong>
          <span class="session-numbers">{{ numbers }}</span>
        </span>
        <span class="session-sub">
          <span>{{ when }}</span>
          <span v-if="session.effort" class="effort-dots" :aria-label="t('session.effortValue', { n: session.effort })">
            <span v-for="i in 5" :key="i" :class="{ on: i <= session.effort }"></span>
          </span>
          <span v-if="session.source === 'garmin'" class="garmin-tag">Garmin</span>
          <span v-if="hasTwin" class="twin-tag">{{ t('session.twin') }}</span>
        </span>
        <span v-if="detail" class="session-detail">{{ detail }}</span>
      </span>
    </RouterLink>
  </div>
</template>
