<script setup>
// The Lesehilfe of a book: where you are at the top, then Fragen, Bisher, Personen, Begriffe and
// Suche. The server only ever hands out what lies before where you are.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '../api.js';
import { t } from '../i18n.js';
import { bookChange, errorText, formatNumber, showToast } from '../util.js';
import TopBar from '../kit/components/TopBar.vue';
import Icon from '../kit/components/Icon.vue';
import ReaderEntry from '../components/ReaderEntry.vue';

const props = defineProps({ id: String });
const route = useRoute();
const router = useRouter();
const data = ref(null);
const error = ref('');

const TABS = ['ask', 'recap', 'people', 'terms', 'search'];
const TAB_ICONS = { ask: 'chat', recap: 'book-open', people: 'user', terms: 'tag', search: 'search' };
const tab = computed({
  get: () => (TABS.includes(route.query.tab) ? route.query.tab : 'ask'),
  set: (v) => router.replace({ query: { ...route.query, tab: v === 'ask' ? undefined : v } }),
});

async function load() {
  try {
    data.value = await api(`/books/${props.id}/reader/overview`);
  } catch (err) {
    error.value = err.code === 'not_set_up' ? t('reader.notSetUp') : errorText(err);
  }
}
onMounted(load);

// While Gemini still works on the book, look again now and then
let timer = null;
watch(() => data.value?.setup, (s) => {
  clearTimeout(timer);
  if (s && s.state !== 'ready' && !s.error) timer = setTimeout(load, 4000);
});
onBeforeUnmount(() => clearTimeout(timer));

const setup = computed(() => data.value?.setup);
const ready = computed(() => setup.value?.state === 'ready');
const searchable = computed(() => setup.value && setup.value.state !== 'reading');
const chapters = computed(() => data.value?.chapters || []);
const total = computed(() => data.value?.total || 0);
const chapterLabel = (idx, title) => (title ? t('reader.chapterTitle', { n: idx + 1, title }) : t('reader.chapter', { n: idx + 1 }));
const percentOf = (words) => (total.value ? Math.round((100 * words) / total.value) : 0);

// --- where you are ---

const pos = ref(0); // in words, as the controls show it until it is saved
watch(() => data.value?.position.limit, (v) => (pos.value = v ?? 0), { immediate: true });
const full = computed(() => data.value?.position.full);
const posChapter = computed(() => chapters.value.find((c) => pos.value < c.start + c.words) || chapters.value.at(-1));
const inChapter = computed(() => {
  const c = posChapter.value;
  return c ? Math.min(100, Math.round((100 * (pos.value - c.start)) / c.words)) : 0;
});
const aboutPage = computed(() => {
  const pages = data.value?.book.pages;
  return pages && total.value ? Math.round((pages * pos.value) / total.value) : null;
});

// The chapter slider and the arrows beside it put you at a chapter's start. Dragging shows the
// chapter as you go and saves on letting go; the arrows wait a moment, so a few taps are one save.
let stepTimer = null;
function toChapter(idx) {
  const c = chapters.value[Math.max(0, Math.min(chapters.value.length - 1, idx))];
  if (c) pos.value = c.start;
}
function pickChapter(idx) {
  clearTimeout(stepTimer);
  toChapter(idx);
  savePosition();
}
function stepChapter(by) {
  toChapter((posChapter.value?.idx ?? 0) + by);
  clearTimeout(stepTimer);
  stepTimer = setTimeout(savePosition, 600);
}
onBeforeUnmount(() => clearTimeout(stepTimer));
function slide(percent) {
  const c = posChapter.value;
  if (c) pos.value = Math.round(c.start + (c.words * percent) / 100);
}

// A book you've read: reading it again starts at its beginning; "Wieder das ganze Buch" ends that
function readAgain() {
  pos.value = 0;
  savePosition();
}
const wholeBook = () => savePosition(null);

async function savePosition(position = pos.value) {
  try {
    data.value = await api(`/books/${props.id}/reader/position`, { method: 'PUT', body: { position } });
    // The page and maybe the status changed: the list beside shows it
    const { id, status, current_page: page, pages } = data.value.book;
    bookChange.value = { id, book: { status, current_page: page, pages } };
    if (search.value.trim()) runSearch();
  } catch (err) {
    showToast(errorText(err));
  }
}

// --- questions ---

const question = ref('');
const detailed = ref(false);
const asking = ref(false);
const open = ref(new Set()); // `${question id}:${source number}` shown below the answer

async function ask() {
  const q = question.value.trim();
  if (!q || asking.value) return;
  asking.value = true;
  try {
    const answer = await api(`/books/${props.id}/reader/ask`, { method: 'POST', body: { question: q, detailed: detailed.value } });
    data.value.questions.unshift(answer);
    question.value = '';
  } catch (err) {
    showToast(errorText(err));
  } finally {
    asking.value = false;
  }
}

function askKey(e) {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    ask();
  }
}

const sourceKey = (q, n) => `${q.id}:${n}`;
function toggleSource(q, n) {
  const next = new Set(open.value);
  if (next.has(sourceKey(q, n))) next.delete(sourceKey(q, n));
  else next.add(sourceKey(q, n));
  open.value = next;
}
const openSources = (q) => q.answer.sources.filter((s) => open.value.has(sourceKey(q, s.n)));
const sourceLabel = (q, s) => [
  q.answer.books?.length ? s.bookTitle : null,
  chapterLabel(s.chapter, s.chapterTitle),
  s.kind === 'summary' ? t('reader.sourceSummary') : null,
].filter(Boolean).join(' · ');
const checkText = (s) => (s.check === 'unsupported' ? t('reader.checkUnsupported') : s.check === 'partly' ? t('reader.checkPartly') : '');

async function deleteQuestion(q) {
  try {
    await api(`/books/${props.id}/reader/questions/${q.id}`, { method: 'DELETE' });
    data.value.questions = data.value.questions.filter((x) => x.id !== q.id);
  } catch (err) {
    showToast(errorText(err));
  }
}

// --- characters and terms ---

const filter = ref('');
const matches = (entry) => {
  const f = filter.value.trim().toLowerCase();
  return !f || [entry.name, ...(entry.otherNames || [])].some((n) => n.toLowerCase().includes(f));
};
const people = computed(() => (data.value?.people || []).filter(matches));
// Every name a character goes by → that character, weighed by how much the book has said about them
const knownPeople = computed(() => {
  const map = new Map();
  for (const p of data.value?.people || []) {
    const value = { name: p.name, weight: p.notes?.length || 0 };
    for (const n of [p.name, ...(p.otherNames || [])]) if (!map.has(n.toLowerCase())) map.set(n.toLowerCase(), value);
  }
  return map;
});
// A relation tapped: show that person, opened (null first, so the same person twice works too)
const focusName = ref(null);
async function goTo(name) {
  filter.value = '';
  focusName.value = null;
  await nextTick();
  focusName.value = name;
}
const KINDS = ['place', 'group', 'concept', 'thing'];
const termGroups = computed(() => KINDS
  .map((kind) => ({ kind, terms: (data.value?.terms || []).filter((x) => x.kind === kind && matches(x)) }))
  .filter((g) => g.terms.length));

// --- search ---

const search = ref('');
const hits = ref(null);
let searchTimer = null;
async function runSearch() {
  clearTimeout(searchTimer);
  const q = search.value.trim();
  if (!q) {
    hits.value = null;
    return;
  }
  try {
    hits.value = (await api(`/books/${props.id}/reader/search?q=${encodeURIComponent(q)}`)).hits;
  } catch (err) {
    showToast(errorText(err));
  }
}
function searchInput() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(runSearch, 300);
}
// The server marks the found words with \u0002 … \u0003
const snippetParts = (s) => String(s).split(/(\u0002[^\u0003]*\u0003)/).filter(Boolean)
  .map((part) => (part.startsWith('\u0002') ? { mark: true, text: part.slice(1, -1) } : { mark: false, text: part }));
</script>

<template>
  <TopBar :title="t('reader.title')" :back="`/book/${id}`" />
  <main class="reader">
    <p v-if="error" class="error">{{ error }} <RouterLink :to="`/book/${id}`">{{ t('reader.toBook') }}</RouterLink></p>
    <p v-else-if="!data" class="muted center">…</p>

    <template v-else>
      <p class="reader-book">
        <RouterLink :to="`/book/${id}`"><strong>{{ data.book.title }}</strong></RouterLink>
        <span v-if="data.book.authors?.length" class="muted"> · {{ data.book.authors.join(', ') }}</span>
      </p>

      <section v-if="!ready && setup" class="card">
        <p v-if="setup.error" class="error small">{{ t('reader.failed', { error: errorText({ code: setup.error }) }) }}</p>
        <template v-else>
          <p class="small">{{ setup.waitingForBatch ? t('reader.batchWaiting') : t(`reader.states.${setup.state}`, { step: formatNumber(setup.step), steps: formatNumber(setup.steps) }) }}</p>
          <div v-if="setup.steps && !setup.waitingForBatch" class="progress" :style="{ '--p': Math.round((100 * setup.step) / setup.steps) }"><span></span></div>
        </template>
      </section>

      <section class="card form reader-where">
        <h2><Icon name="bookmark" />{{ t('reader.where') }}</h2>
        <template v-if="full">
          <p class="ok"><Icon name="check" />{{ t('reader.readWhole') }}</p>
          <div class="row-buttons"><button type="button" class="btn small" @click="readAgain"><Icon name="refresh" />{{ t('reader.readAgain') }}</button></div>
        </template>
        <template v-else-if="chapters.length">
          <div class="reader-chapter">
            <div class="reader-chapter-head">
              <strong class="reader-chapter-name">{{ posChapter ? chapterLabel(posChapter.idx, posChapter.title) : '' }}</strong>
              <span class="muted small">{{ t('reader.chapterOf', { n: (posChapter?.idx ?? 0) + 1, total: chapters.length }) }}</span>
            </div>
            <div class="reader-chapter-row">
              <button type="button" class="icon-btn" :disabled="!posChapter || posChapter.idx === 0" :aria-label="t('reader.prevChapter')" :title="t('reader.prevChapter')" @click="stepChapter(-1)"><Icon name="back" /></button>
              <input
                type="range" class="reader-range" min="0" :max="chapters.length - 1" step="1" :value="posChapter?.idx ?? 0"
                :aria-label="t('reader.chapterSlider')" :aria-valuetext="posChapter ? chapterLabel(posChapter.idx, posChapter.title) : undefined"
                @input="toChapter(Number($event.target.value))" @change="pickChapter(Number($event.target.value))"
              />
              <button type="button" class="icon-btn" :disabled="!posChapter || posChapter.idx === chapters.length - 1" :aria-label="t('reader.nextChapter')" :title="t('reader.nextChapter')" @click="stepChapter(1)"><Icon name="forward" /></button>
            </div>
          </div>
          <label class="reader-slider">
            <span class="field-label">{{ t('reader.inChapter') }}</span>
            <input type="range" min="0" max="100" step="1" :value="inChapter" @input="slide(Number($event.target.value))" @change="savePosition()" />
          </label>
          <p class="muted small reader-where-line">
            <span>{{ t('reader.percent', { p: percentOf(pos) }) }}</span>
            <span v-if="aboutPage !== null">{{ t('reader.aboutPage', { page: formatNumber(aboutPage), pages: formatNumber(data.book.pages) }) }}</span>
            <span v-if="data.position.fromPage && data.position.limit > 0">{{ t('reader.fromPage') }}</span>
          </p>
          <p v-if="data.position.rereading" class="muted small reader-where-line">
            <span>{{ t('reader.rereading') }}</span>
            <button type="button" class="link-btn small" @click="wholeBook">{{ t('reader.wholeBook') }}</button>
          </p>
          <p v-if="data.position.limit === 0" class="info warn-box">{{ t('reader.nothingYet') }}</p>
        </template>
      </section>

      <div class="segmented wide reader-tabs" role="tablist">
        <button
          v-for="k in TABS" :key="k" type="button" role="tab" :aria-selected="tab === k" :class="{ active: tab === k }"
          :aria-label="t(`reader.tabs.${k}`)" @click="tab = k"
        >
          <Icon :name="TAB_ICONS[k]" /><span class="tab-label">{{ t(`reader.tabs.${k}`) }}</span>
        </button>
      </div>

      <!-- Fragen -->
      <template v-if="tab === 'ask'">
        <p v-if="!ready" class="muted small">{{ t('reader.notYet') }}</p>
        <template v-else>
          <form class="card form reader-ask" @submit.prevent="ask">
            <textarea v-model="question" rows="2" maxlength="1000" :placeholder="t('reader.askPlaceholder')" :disabled="asking" @keydown="askKey"></textarea>
            <div class="row-buttons">
              <button class="btn primary" :disabled="asking || !question.trim()">{{ asking ? t('reader.asking') : t('reader.ask') }}</button>
              <label class="check-label" :title="t('reader.detailedHint')"><input v-model="detailed" type="checkbox" />{{ t('reader.detailed') }}</label>
            </div>
            <p v-if="data.seriesBooks.length" class="muted small">{{ t('reader.seriesNote', { books: data.seriesBooks.map((b) => b.title).join(', ') }) }}</p>
          </form>
          <p v-if="!data.questions.length" class="muted small">{{ t('reader.noQuestions') }}</p>
          <article v-for="q in data.questions" :key="q.id" class="card qa">
            <header class="qa-head">
              <h3>{{ q.question }}</h3>
              <span class="muted small">{{ t('reader.askedUpTo', { p: percentOf(q.position) }) }}</span>
              <button class="icon-btn" :aria-label="t('reader.deleteQuestion')" :title="t('reader.deleteQuestion')" @click="deleteQuestion(q)"><Icon name="close" /></button>
            </header>
            <p class="qa-answer">
              <template v-for="(s, i) in q.answer.sentences" :key="i">
                <span :class="['qa-sentence', s.check && `check-${s.check}`]" :title="checkText(s) || undefined">{{ s.text }}</span>
                <button
                  v-for="n in s.sources" :key="n" type="button" class="cite" :class="{ active: open.has(sourceKey(q, n)) }"
                  :aria-expanded="open.has(sourceKey(q, n))" @click="toggleSource(q, n)"
                >{{ n }}</button>
                <small v-if="checkText(s)" class="check-tag">{{ checkText(s) }}</small>{{ ' ' }}
              </template>
            </p>
            <div v-for="s in openSources(q)" :key="s.n" class="source-box">
              <div class="source-head"><span class="cite static">{{ s.n }}</span>{{ sourceLabel(q, s) }}</div>
              <p class="source-text">{{ s.text }}</p>
            </div>
          </article>
        </template>
      </template>

      <!-- Bisher -->
      <template v-if="tab === 'recap'">
        <p v-if="!ready" class="muted small">{{ t('reader.pending') }}</p>
        <p v-if="!data.recap.length" class="muted small">{{ t('reader.recapEmpty') }}</p>
        <section v-else class="card">
          <ol class="card-list recap-list">
            <li v-for="c in data.recap" :key="c.idx">
              <h3>{{ chapterLabel(c.idx, c.title) }}</h3>
              <p>{{ c.summary }}</p>
            </li>
          </ol>
        </section>
        <p v-if="!full && data.position.chapter !== null && data.position.limit > 0" class="muted small">{{ t('reader.currentChapter', { n: data.position.chapter + 1 }) }}</p>
      </template>

      <!-- Personen and Begriffe -->
      <template v-if="tab === 'people' || tab === 'terms'">
        <div v-if="(tab === 'people' ? data.people : data.terms).length > 8" class="search-box">
          <Icon name="search" />
          <input v-model="filter" type="search" :placeholder="t('reader.filter')" :aria-label="t('reader.filter')" />
        </div>
      </template>
      <template v-if="tab === 'people'">
        <p v-if="!ready" class="muted small">{{ t('reader.pending') }}</p>
        <p v-if="!data.people.length" class="muted small">{{ t('reader.peopleEmpty') }}</p>
        <section v-else class="card entry-card">
          <ul class="card-list">
            <ReaderEntry v-for="p in people" :key="p.name" :entry="p" person :known="knownPeople" :focus="focusName === p.name" @go="goTo" />
          </ul>
        </section>
      </template>
      <template v-if="tab === 'terms'">
        <p v-if="!ready" class="muted small">{{ t('reader.pending') }}</p>
        <p v-if="!data.terms.length" class="muted small">{{ t('reader.termsEmpty') }}</p>
        <section v-for="g in termGroups" :key="g.kind" class="card entry-card">
          <h2 class="card-title">{{ t(`reader.kinds.${g.kind}`) }} <small class="muted">{{ g.terms.length }}</small></h2>
          <ul class="card-list">
            <ReaderEntry v-for="x in g.terms" :key="x.name" :entry="x" />
          </ul>
        </section>
      </template>

      <!-- Suche -->
      <template v-if="tab === 'search'">
        <p v-if="!searchable" class="muted small">{{ t('reader.notYet') }}</p>
        <template v-else>
          <form class="search-box" @submit.prevent="runSearch">
            <Icon name="search" />
            <input v-model="search" type="search" :placeholder="t('reader.searchPlaceholder')" :aria-label="t('reader.tabs.search')" @input="searchInput" />
          </form>
          <p class="muted small">{{ hits ? (hits.length ? t('reader.hits', { n: hits.length }) : t('reader.noHits')) : t('reader.onlyRead') }}</p>
          <section v-if="hits?.length" class="card">
            <ul class="card-list hit-list">
              <li v-for="h in hits" :key="h.id">
                <span class="muted small">{{ chapterLabel(h.chapter, h.chapterTitle) }}</span>
                <p><template v-for="(part, i) in snippetParts(h.snippet)" :key="i"><mark v-if="part.mark">{{ part.text }}</mark><template v-else>{{ part.text }}</template></template></p>
              </li>
            </ul>
          </section>
        </template>
      </template>
    </template>
  </main>
</template>
