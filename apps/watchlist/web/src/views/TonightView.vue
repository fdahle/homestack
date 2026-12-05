<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { api } from '../api.js';
import { t } from '../i18n.js';
import { countBy, errorText, formatRuntime, itemPath, onMyServices, PATHS, serverSettings, yearOf } from '../util.js';
import TopBar from '../kit/components/TopBar.vue';
import Icon from '../kit/components/Icon.vue';
import Poster from '../components/Poster.vue';

// "Was schauen wir heute?": a film from your watchlist by chance, as long as you have time for,
// of the genre you're in the mood for, and if you like only one your streaming services have
const films = ref(null);
const error = ref('');
const length = ref('any');
const genre = ref('');
const mine = ref(false);
const myProviders = ref([]);
const pick = ref(null);
const rolling = ref(false);

// By runtime; a film without one fits only "any"
const LENGTHS = {
  any: () => true,
  short: (m) => m != null && m <= 95,
  medium: (m) => m != null && m <= 125,
  long: (m) => m != null && m > 125,
};

onMounted(async () => {
  try {
    const [data, settings] = await Promise.all([api('/films'), serverSettings().catch(() => ({}))]);
    films.value = data.films;
    myProviders.value = settings.myProviders || [];
    mine.value = myProviders.value.length > 0;
    roll();
  } catch (err) {
    error.value = errorText(err);
  }
});

const watchlist = computed(() => (films.value || []).filter((f) => f.status === 'watchlist'));
const genres = computed(() => countBy(watchlist.value, (f) => f.genres).map(([g]) => g).sort());
const candidates = computed(() => watchlist.value
  .filter((f) => LENGTHS[length.value](f.runtime))
  .filter((f) => !genre.value || f.genres.includes(genre.value))
  .filter((f) => !mine.value || onMyServices(f, myProviders.value)));

// Films already shown come last, so "another one" goes through all of them before repeating
const recent = [];
function roll() {
  const list = candidates.value;
  if (!list.length) {
    pick.value = null;
    return;
  }
  let pool = list.filter((f) => !recent.includes(f.id));
  if (!pool.length) {
    recent.length = 0;
    pool = list.length > 1 ? list.filter((f) => f.id !== pick.value?.id) : list;
  }
  const next = pool[Math.floor(Math.random() * pool.length)];
  recent.push(next.id);
  pick.value = next;
  rolling.value = true;
  setTimeout(() => (rolling.value = false), 250);
}

watch([length, genre, mine], () => {
  recent.length = 0;
  roll();
});

const services = (f) => f.stream_providers.filter((name) => myProviders.value.includes(name));
</script>

<template>
  <TopBar :title="t('tonight.title')" />
  <main>
    <p v-if="error" class="error">{{ error }}</p>
    <p v-else-if="!films" class="muted center">…</p>

    <div v-else-if="!watchlist.length" class="empty">
      <p>{{ t('tonight.empty') }}</p>
      <div class="row-buttons"><RouterLink :to="PATHS.films.add" class="btn primary"><Icon name="plus" />{{ t('library.addFirst.films') }}</RouterLink></div>
    </div>

    <template v-else>
      <div class="next-filters">
        <div class="segmented wide" role="group" :aria-label="t('tonight.length')">
          <button v-for="(fn, key) in LENGTHS" :key="key" :class="{ active: length === key }" @click="length = key">{{ t(`tonight.lengths.${key}`) }}</button>
        </div>
        <div class="next-filter-row">
          <select v-if="genres.length > 1" v-model="genre" :aria-label="t('library.genre')">
            <option value="">{{ t('library.allGenres') }}</option>
            <option v-for="g in genres" :key="g" :value="g">{{ g }}</option>
          </select>
          <label v-if="myProviders.length" class="check-label"><input v-model="mine" type="checkbox" />{{ t('library.mine') }}</label>
        </div>
      </div>

      <section v-if="pick" class="pick card" :class="{ rolling }" aria-live="polite">
        <RouterLink :to="itemPath('films', pick.id)" class="pick-cover"><Poster :item="pick" /></RouterLink>
        <div class="pick-body">
          <p class="muted small">{{ t('tonight.howAbout') }}</p>
          <h2><RouterLink :to="itemPath('films', pick.id)">{{ pick.title }}</RouterLink></h2>
          <p class="meta">
            <span v-if="pick.release_date">{{ yearOf(pick.release_date) }}</span>
            <span v-if="pick.runtime">{{ formatRuntime(pick.runtime) }}</span>
            <span v-if="pick.director">{{ pick.director }}</span>
          </p>
          <div v-if="pick.genres.length" class="tags"><span v-for="g in pick.genres.slice(0, 4)" :key="g" class="tag">{{ g }}</span></div>
          <p v-if="services(pick).length" class="muted small"><Icon name="play" /> {{ services(pick).join(', ') }}</p>
          <p v-if="pick.recommended_by?.length" class="muted small">{{ t('tonight.tip', { names: pick.recommended_by.map((p) => p.name).join(', ') }) }}</p>
          <div class="row-buttons">
            <RouterLink :to="itemPath('films', pick.id)" class="btn primary"><Icon name="film" />{{ t('tonight.open') }}</RouterLink>
            <button class="btn" :disabled="candidates.length < 2" @click="roll"><Icon name="dice" />{{ t('tonight.another') }}</button>
          </div>
        </div>
      </section>
      <div v-else class="empty"><p>{{ t('tonight.noMatch') }}</p></div>

      <p class="muted small center">{{ t('tonight.count', { n: candidates.length, total: watchlist.length }) }}</p>
    </template>
  </main>
</template>
