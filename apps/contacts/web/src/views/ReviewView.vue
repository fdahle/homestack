<script setup>
// The year in review: how often you met or spoke, with whom most, who was new, the trips and
// places. /review is this year (in January still the last one), /review/2025 another.
import { computed, ref, watch } from 'vue';
import { api } from '../api.js';
import { lang, t } from '../i18n.js';
import { errorText, firstName, formatDate, isoDate } from '../util.js';
import TopBar from '../kit/components/TopBar.vue';
import Icon from '../kit/components/Icon.vue';
import BarList from '../kit/components/BarList.vue';
import Avatar from '../components/Avatar.vue';

const props = defineProps({ year: { type: String, default: null } });
const today = isoDate();
// Without a year: this one, but in January the one just ended (there is little to see yet)
const year = computed(() => Number(props.year) || Number(today.slice(0, 4)) - (today.slice(5, 7) === '01' ? 1 : 0));
const data = ref(null);
const error = ref('');

watch(year, async (y) => {
  data.value = null;
  error.value = '';
  try {
    data.value = await api(`/review/${y}`);
  } catch (err) {
    error.value = errorText(err);
  }
}, { immediate: true });

// The years with something in them, for going back and forth (this one always there)
const years = computed(() => [...new Set([Number(today.slice(0, 4)), ...(data.value?.years || []), year.value])].sort((a, b) => b - a));
const newer = computed(() => years.value[years.value.indexOf(year.value) - 1] ?? null);
const older = computed(() => years.value[years.value.indexOf(year.value) + 1] ?? null);

const tiles = computed(() => {
  const d = data.value;
  return [
    { icon: 'users', label: t('review.meetings'), value: d.kinds.meet + d.kinds.party },
    { icon: 'phone', label: t('review.calls'), value: d.kinds.call },
    { icon: 'map', label: t('review.trips'), value: d.kinds.trip },
    { icon: 'heart', label: t('review.people'), value: d.people },
  ];
});
const monthName = (i) => new Intl.DateTimeFormat(lang.value, { month: 'short' }).format(new Date(2000, i, 1));
const monthRows = computed(() => data.value.months.map((n, i) => [monthName(i), n]));
const topRows = computed(() => data.value.top.map((x) => [x.friend.name, x.n]));
const friendLink = (name) => {
  const hit = data.value.top.find((x) => x.friend.name === name);
  return hit ? `/friend/${hit.friend.id}` : null;
};
</script>

<template>
  <TopBar :title="t('review.title', { year })" back="/timeline">
    <RouterLink v-if="older" class="icon-btn" :to="`/review/${older}`" :aria-label="String(older)" :title="String(older)"><Icon name="back" /></RouterLink>
    <RouterLink v-if="newer" class="icon-btn" :to="`/review/${newer}`" :aria-label="String(newer)" :title="String(newer)"><Icon name="forward" /></RouterLink>
  </TopBar>
  <main class="wide">
    <p v-if="error" class="error">{{ error }}</p>
    <p v-else-if="!data" class="muted center">…</p>
    <div v-else-if="!data.total && !data.newPeople.length" class="empty"><p>{{ t('review.empty', { year }) }}</p></div>

    <template v-else>
      <p class="muted">{{ t('review.intro', { n: data.total, people: data.people }) }}</p>
      <div class="stat-tiles">
        <div v-for="tile in tiles" :key="tile.label" class="stat-tile">
          <span class="stat-label"><Icon :name="tile.icon" />{{ tile.label }}</span>
          <strong>{{ tile.value }}</strong>
        </div>
      </div>

      <div class="stat-cards">
        <section v-if="data.top.length" class="card">
          <h2 class="card-title">{{ t('review.most') }}</h2>
          <BarList :rows="topRows" :to="friendLink" />
        </section>

        <section v-if="data.total" class="card">
          <h2 class="card-title">{{ t('review.perMonth') }}</h2>
          <BarList :rows="monthRows" />
        </section>

        <section v-if="data.newPeople.length" class="card">
          <h2 class="card-title">{{ t('review.new') }}</h2>
          <ul class="plain-list review-people">
            <li v-for="f in data.newPeople" :key="f.id">
              <RouterLink :to="`/friend/${f.id}`" class="person-row">
                <Avatar :friend="f" :size="32" />
                <span class="person-body"><strong>{{ f.name }}</strong></span>
              </RouterLink>
            </li>
          </ul>
        </section>

        <section v-if="data.trips.length" class="card">
          <h2 class="card-title">{{ t('review.tripList') }}</h2>
          <ul class="plain-list">
            <li v-for="trip in data.trips" :key="trip.id">
              <RouterLink :to="`/timeline/event/${trip.id}`">{{ trip.title }}</RouterLink>
              <small class="muted"> · {{ formatDate(trip.date, { weekday: false }) }}<template v-if="trip.end_date"> – {{ formatDate(trip.end_date, { weekday: false }) }}</template></small>
            </li>
          </ul>
        </section>

        <section v-if="data.places.length" class="card">
          <h2 class="card-title">{{ t('review.places') }}</h2>
          <BarList :rows="data.places" />
        </section>
      </div>
      <p v-if="data.top.length" class="muted small">{{ t('review.footer', { name: firstName(data.top[0].friend) }) }}</p>
    </template>
  </main>
</template>
