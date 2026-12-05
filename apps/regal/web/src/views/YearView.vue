<script setup>
import { computed, ref, watch } from 'vue';
import { api } from '../api.js';
import { lang, t } from '../i18n.js';
import { countBy, errorText, finishes, formatNumber, starValue, yearOf } from '../util.js';
import TopBar from '../kit/components/TopBar.vue';
import Icon from '../kit/components/Icon.vue';
import BarList from '../kit/components/BarList.vue';
import BookTile from '../components/BookTile.vue';

// A year's review, opened from the stats: what you finished that year, month by month, your
// authors and favourites, and every book of it in the order you finished them.
const props = defineProps({ year: String });

const books = ref(null);
const reads = ref([]);
const error = ref('');

async function load() {
  try {
    const [data, earlier] = await Promise.all([api('/books'), api('/reads')]);
    reads.value = earlier.reads;
    books.value = data.books;
  } catch (err) {
    error.value = errorText(err);
  }
}
load();

const year = computed(() => Number(props.year));
const all = computed(() => finishes(books.value || [], reads.value));
const years = computed(() => [...new Set(all.value.map((f) => yearOf(f.finished_on)).filter(Boolean))].sort((a, b) => a - b));
const prevYear = computed(() => years.value.filter((y) => y < year.value).at(-1) ?? null);
const nextYear = computed(() => years.value.find((y) => y > year.value) ?? null);

// That year's, the last finished first (a date of only the year last)
const inYear = computed(() => all.value.filter((f) => yearOf(f.finished_on) === year.value)
  .sort((a, b) => (b.finished_on.length > 4) - (a.finished_on.length > 4) || b.finished_on.localeCompare(a.finished_on)));

const tiles = computed(() => {
  const list = inYear.value;
  const pages = list.reduce((s, f) => s + (f.book.pages || 0), 0);
  const rated = list.filter((f) => f.rating);
  const avg = rated.length ? rated.reduce((s, f) => s + f.rating, 0) / rated.length : null;
  const longest = list.filter((f) => f.book.pages).sort((a, b) => b.book.pages - a.book.pages)[0];
  return [
    { label: t('year.books'), value: formatNumber(list.length), icon: 'check' },
    { label: t('stats.pagesRead'), value: formatNumber(pages), icon: 'pages', sub: list.length && pages ? t('year.perBook', { n: formatNumber(Math.round(pages / list.filter((f) => f.book.pages).length)) }) : '' },
    { label: t('stats.avgRating'), value: avg ? `${starValue(Math.round(avg * 2) / 2)} ★` : '–', icon: 'trophy', sub: t('stats.ratedSub', { n: rated.length }) },
    longest && { label: t('year.longest'), value: formatNumber(longest.book.pages), icon: 'book', sub: longest.book.title, to: `/book/${longest.book.id}` },
  ].filter(Boolean);
});

// January to December; a date with only the year counts apart
const monthRows = computed(() => {
  const names = Array.from({ length: 12 }, (_, m) => new Date(2000, m, 1).toLocaleDateString(lang.value, { month: 'short' }));
  const counts = Array(12).fill(0);
  for (const f of inYear.value) if (f.finished_on.length > 4) counts[Number(f.finished_on.slice(5, 7)) - 1]++;
  return names.map((name, i) => [name, counts[i]]);
});
const withoutMonth = computed(() => inYear.value.filter((f) => f.finished_on.length === 4).length);

const authorRows = computed(() => countBy(inYear.value, (f) => f.book.authors).slice(0, 5));
const favourites = computed(() => inYear.value.filter((f) => f.rating).sort((a, b) => b.rating - a.rating).slice(0, 6));

watch(() => props.year, () => window.scrollTo({ top: 0 }));
</script>

<template>
  <TopBar :title="t('year.title', { year })" back="/stats" />
  <main class="wide">
    <p v-if="error" class="error">{{ error }}</p>
    <p v-else-if="!books" class="muted center">…</p>

    <template v-else>
      <nav class="year-nav" :aria-label="t('year.years')">
        <RouterLink v-if="prevYear" :to="`/stats/${prevYear}`" class="btn small"><Icon name="back" />{{ prevYear }}</RouterLink>
        <span class="grow"></span>
        <RouterLink v-if="nextYear" :to="`/stats/${nextYear}`" class="btn small">{{ nextYear }}<Icon name="forward" /></RouterLink>
      </nav>

      <div v-if="!inYear.length" class="empty"><p>{{ t('year.empty', { year }) }}</p></div>

      <template v-else>
        <div class="stat-tiles">
          <component :is="tile.to ? 'RouterLink' : 'div'" v-for="tile in tiles" :key="tile.label" :to="tile.to" class="stat-tile">
            <span class="stat-label"><Icon :name="tile.icon" />{{ tile.label }}</span>
            <strong>{{ tile.value }}</strong>
            <small v-if="tile.sub" class="muted">{{ tile.sub }}</small>
          </component>
        </div>

        <div class="stat-cards">
          <section class="card">
            <h2 class="card-title">{{ t('year.perMonth') }}</h2>
            <BarList :rows="monthRows" />
            <p v-if="withoutMonth" class="muted small">{{ t('year.withoutMonth', { n: withoutMonth }) }}</p>
          </section>
          <section v-if="authorRows.length" class="card">
            <h2 class="card-title">{{ t('stats.authors') }}</h2>
            <BarList :rows="authorRows" :to="(a) => `/?author=${encodeURIComponent(a)}`" />
          </section>
        </div>

        <section v-if="favourites.length">
          <h2 class="section">{{ t('stats.favourites') }}</h2>
          <div class="shelf">
            <BookTile v-for="(f, i) in favourites" :key="i" :book="{ ...f.book, rating: f.rating }" hide-status />
          </div>
        </section>

        <section>
          <h2 class="section">{{ t('year.all', { n: inYear.length }) }}</h2>
          <div class="grid">
            <BookTile v-for="(f, i) in inYear" :key="i" :book="f.book" hide-status />
          </div>
        </section>
      </template>
    </template>
  </main>
</template>
