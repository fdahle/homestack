<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { api } from '../api.js';
import { t } from '../i18n.js';
import {
  authorsText, byTitle, compareText, countBy, errorText, FORMAT_ICONS, FORMATS, formatNumber, relativeDay,
  seriesText, showToast,
} from '../util.js';
import TopBar from '../kit/components/TopBar.vue';
import Icon from '../kit/components/Icon.vue';
import BookCover from '../components/BookCover.vue';

const router = useRouter();
const books = ref(null);
const error = ref('');
const poolMode = ref('unread'); // 'unread' (owned/in Calibre) or 'all' (unread + want)
const length = ref('any');
const tag = ref('');
const format = ref('');
const pick = ref(null);
const rolling = ref(false);
const starting = ref(false);

const LENGTHS = {
  any: () => true,
  short: (p) => p != null && p < 250,
  medium: (p) => p != null && p >= 250 && p <= 450,
  long: (p) => p != null && p > 450,
};

onMounted(async () => {
  try {
    const loaded = (await api('/books')).books;
    books.value = loaded;
    if (!loaded.some((b) => b.status === 'unread') && loaded.some((b) => b.status === 'want')) {
      poolMode.value = 'all';
    }
    roll();
  } catch (err) {
    error.value = errorText(err);
  }
});

const waitingAll = computed(() => (books.value || []).filter((b) => b.status === 'unread' || b.status === 'want'));
const pool = computed(() => (poolMode.value === 'unread' ? waitingAll.value.filter((b) => b.status === 'unread') : waitingAll.value));
const reading = computed(() => (books.value || []).filter((b) => b.status === 'reading').sort(byTitle));
const tags = computed(() => countBy(pool.value, (b) => b.tags || []).map(([tg]) => tg).sort(compareText));
const formats = computed(() => FORMATS.filter((f) => pool.value.some((b) => b.format === f || (f === 'ebook' && b.in_calibre))));

const hasFormat = (b, f) => b.format === f || (!b.format && f === 'ebook' && b.in_calibre);

const candidates = computed(() => pool.value
  .filter((b) => !tag.value || (b.tags || []).includes(tag.value))
  .filter((b) => !format.value || hasFormat(b, format.value))
  .filter((b) => LENGTHS[length.value](b.pages)));

const recent = [];

function roll() {
  const list = candidates.value;
  if (!list.length) {
    pick.value = null;
    return;
  }
  let choices = list.filter((b) => !recent.includes(b.id));
  if (!choices.length) {
    recent.length = 0;
    choices = list.length > 1 ? list.filter((b) => b.id !== pick.value?.id) : list;
  }
  const next = choices[Math.floor(Math.random() * choices.length)];
  recent.push(next.id);
  pick.value = next;
  rolling.value = true;
  setTimeout(() => (rolling.value = false), 250);
}

watch([poolMode, length, tag, format], () => {
  recent.length = 0;
  roll();
});

async function startReading() {
  starting.value = true;
  try {
    await api(`/books/${pick.value.id}`, { method: 'PATCH', body: { status: 'reading' } });
    showToast(t('next.started', { title: pick.value.title }));
    router.push(`/book/${pick.value.id}`);
  } catch (err) {
    showToast(errorText(err));
  } finally {
    starting.value = false;
  }
}
</script>

<template>
  <TopBar :title="t('next.title')" />
  <main>
    <p v-if="error" class="error">{{ error }}</p>
    <p v-else-if="!books" class="muted center">…</p>

    <div v-else-if="!waitingAll.length" class="empty">
      <p>{{ t('next.empty') }}</p>
      <div class="row-buttons"><RouterLink to="/add" class="btn primary"><Icon name="plus" />{{ t('nav.add') }}</RouterLink></div>
    </div>

    <template v-else>
      <p v-if="reading.length" class="info reading-note">
        <Icon name="book-open" />
        <span>{{ t('next.alreadyReading') }} <template v-for="(b, i) in reading" :key="b.id"><RouterLink :to="`/book/${b.id}`">{{ b.title }}</RouterLink>{{ i < reading.length - 1 ? ', ' : '' }}</template></span>
      </p>

      <div class="next-filters">
        <div class="segmented wide" role="group" :aria-label="t('next.pool')">
          <button :class="{ active: poolMode === 'unread' }" @click="poolMode = 'unread'">{{ t('next.poolUnread') }}</button>
          <button :class="{ active: poolMode === 'all' }" @click="poolMode = 'all'">{{ t('next.poolAll') }}</button>
        </div>
        <div class="segmented wide" role="group" :aria-label="t('next.length')">
          <button v-for="(fn, key) in LENGTHS" :key="key" :class="{ active: length === key }" @click="length = key">{{ t(`next.lengths.${key}`) }}</button>
        </div>
        <div v-if="formats.length > 1" class="chips" role="group" :aria-label="t('book.format')">
          <button class="chip" :class="{ active: !format }" @click="format = ''">{{ t('library.allFormats') }}</button>
          <button v-for="f in formats" :key="f" class="chip" :class="{ active: format === f }" @click="format = f">
            <Icon :name="FORMAT_ICONS[f]" />{{ t(`formats.${f}`) }}
          </button>
        </div>
        <select v-if="tags.length > 1" v-model="tag" :aria-label="t('book.tags')">
          <option value="">{{ t('library.allTags') }}</option>
          <option v-for="tg in tags" :key="tg" :value="tg">{{ tg }}</option>
        </select>
      </div>

      <section v-if="pick" class="pick card" :class="{ rolling }" aria-live="polite">
        <RouterLink :to="`/book/${pick.id}`" class="pick-cover"><BookCover :book="pick" eager /></RouterLink>
        <div class="pick-body">
          <p class="muted small">{{ t('next.howAbout') }}</p>
          <h2><RouterLink :to="`/book/${pick.id}`">{{ pick.title }}</RouterLink></h2>
          <p v-if="pick.authors.length" class="authors">{{ authorsText(pick) }}</p>
          <p v-if="pick.series" class="muted small">{{ seriesText(pick) }}</p>
          <p class="meta">
            <span v-if="pick.year">{{ pick.year }}</span>
            <span v-if="pick.pages">{{ t('book.pagesN', { n: formatNumber(pick.pages) }) }}</span>
            <span>{{ t(`status.${pick.status}`) }}</span>
          </p>
          <div v-if="pick.tags?.length" class="tags"><span v-for="tg in pick.tags.slice(0, 4)" :key="tg" class="tag">{{ tg }}</span></div>
          <p v-if="pick.recommended_by?.length" class="small">{{ t('book.recommendedBy') }} {{ pick.recommended_by.map((p) => p.name).join(', ') }}</p>
          <p class="muted small">{{ t('next.waiting', { when: relativeDay(pick.created_at) }) }}</p>
          <div class="row-buttons">
            <button class="btn primary" :disabled="starting" @click="startReading"><Icon name="book-open" />{{ t('next.start') }}</button>
            <button class="btn" :disabled="candidates.length < 2" @click="roll"><Icon name="dice" />{{ t('next.another') }}</button>
          </div>
        </div>
      </section>
      <div v-else class="empty"><p>{{ t('next.noMatch') }}</p></div>

      <p class="muted small center">{{ t('next.count', { n: candidates.length, total: waitingAll.length }) }}</p>
    </template>
  </main>
</template>
