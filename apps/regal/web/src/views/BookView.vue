<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { api } from '../api.js';
import { lang, t } from '../i18n.js';
import {
  bookChange, COVER_SIZE, coverPhoto, errorText, FORMAT_ICONS, FORMATS, formatIsbn, formatNumber, formatPartial,
  hasText, languageName, progressOf, NOT_STARTED, seriesText, showToast, STATUS_ICONS, STATUSES,
} from '../util.js';
import TopBar from '../kit/components/TopBar.vue';
import Icon from '../kit/components/Icon.vue';
import BookCover from '../components/BookCover.vue';
import StarRating from '../kit/components/StarRating.vue';
import PartialDate from '../kit/components/PartialDate.vue';
import ReaderCard from '../components/ReaderCard.vue';
import PeopleField from '../components/PeopleField.vue';

const props = defineProps({ id: String });
const router = useRouter();
const book = ref(null);
const calibreWebUrl = ref(null);
const series = ref([]); // the books of its series in Regal, in order
const reads = ref([]); // past finished readings
const allTags = ref([]); // all tags in library for autocomplete
const tagInput = ref('');
const reader = ref(null); // its Lesehilfe: whether it can have one, how far it is
const error = ref('');
const saveState = ref(''); // '', 'saving', 'saved'
const busy = ref(false);
const showDescription = ref(false);

// Your entries, as the form shows them
const form = ref({});
const fromBook = (b) => ({
  status: b.status, format: b.format || null, rating: b.rating, startedOn: b.started_on || '', finishedOn: b.finished_on || '', notes: b.notes || '',
  currentPage: b.current_page ?? '', pages: b.pages ?? '',
});

function setBook(b, { changed = true } = {}) {
  book.value = b;
  form.value = fromBook(b);
  if (changed) bookChange.value = { id: b.id, book: b };
}

async function loadBook(bookId) {
  error.value = '';
  editing.value = null;
  try {
    const data = await api(`/books/${bookId}`);
    setBook(data.book, { changed: false });
    calibreWebUrl.value = data.calibreWebUrl;
    series.value = data.series || [];
    reads.value = data.reads || [];
    allTags.value = data.allTags || [];
    reader.value = data.reader || null;
  } catch (err) {
    error.value = errorText(err);
  }
}

onMounted(() => loadBook(props.id));
watch(() => props.id, (nextId, prevId) => {
  if (nextId && nextId !== prevId) {
    saveNotes();
    loadBook(nextId);
  }
});

let savedTimer = null;
async function save(patch) {
  saveState.value = 'saving';
  try {
    const data = await api(`/books/${book.value.id}`, { method: 'PATCH', body: patch });
    const b = data.book;
    if (data.series) series.value = data.series;
    if (data.allTags) allTags.value = data.allTags;
    // Keep notes being typed; take everything else from the server (it may fill in dates)
    const notes = form.value.notes;
    setBook(b);
    if (!('notes' in patch)) form.value.notes = notes;
    saveState.value = 'saved';
    clearTimeout(savedTimer);
    savedTimer = setTimeout(() => (saveState.value = ''), 1500);
  } catch (err) {
    saveState.value = '';
    form.value = { ...fromBook(book.value), notes: form.value.notes };
    showToast(errorText(err));
  }
}

const setStatus = (status) => status !== form.value.status && save({ status });
const setFormat = (fmt) => save({ format: form.value.format === fmt ? null : fmt });
const setRating = (rating) => save({ rating });
const setDate = (key, value) => save({ [key]: value || null });

function addTag() {
  const raw = tagInput.value.replace(/[,;]+$/, '').trim();
  tagInput.value = '';
  if (!raw || !book.value) return;
  const current = book.value.tags || [];
  if (current.some((x) => x.toLowerCase() === raw.toLowerCase())) return;
  save({ tags: [...current, raw] });
}

function removeTag(tag) {
  if (!book.value) return;
  save({ tags: (book.value.tags || []).filter((x) => x !== tag) });
}

const tagSuggestions = computed(() => {
  const current = new Set((book.value?.tags || []).map((x) => x.toLowerCase()));
  return allTags.value.filter((x) => !current.has(x.toLowerCase()));
});

async function reread() {
  busy.value = true;
  try {
    const data = await api(`/books/${book.value.id}/reread`, { method: 'POST' });
    setBook(data.book);
    reads.value = data.reads || [];
    if (data.series) series.value = data.series;
    showToast(t('book.rereadStarted'));
  } catch (err) {
    showToast(errorText(err));
  } finally {
    busy.value = false;
  }
}

async function removeRead(readId) {
  try {
    const data = await api(`/books/${book.value.id}/reads/${readId}`, { method: 'DELETE' });
    reads.value = data.reads || [];
  } catch (err) {
    showToast(errorText(err));
  }
}

// --- where you are ---

const progress = computed(() => progressOf(book.value));
function savePage() {
  const page = form.value.currentPage === '' ? null : Number(form.value.currentPage);
  if (page !== book.value.current_page) save({ currentPage: page });
}
function savePages() {
  const pages = form.value.pages === '' ? null : Number(form.value.pages);
  if (pages !== book.value.pages) save({ pages });
}
function stepPage(delta) {
  const next = Math.max(0, Math.min(book.value.pages || Infinity, (Number(form.value.currentPage) || 0) + delta));
  form.value.currentPage = next;
  savePage();
}

// Notes save a moment after you stop typing, and when you leave the field
let notesTimer = null;
function notesInput() {
  clearTimeout(notesTimer);
  notesTimer = setTimeout(saveNotes, 1200);
}
let deleted = false; // after deleting, leaving the page saves nothing (it would only get a 404)
function saveNotes() {
  clearTimeout(notesTimer);
  if (book.value && !deleted && form.value.notes !== (book.value.notes || '')) save({ notes: form.value.notes });
}
onBeforeUnmount(saveNotes);

const showStarted = computed(() => !NOT_STARTED.includes(form.value.status) || form.value.startedOn);
const showFinished = computed(() => ['read', 'dropped'].includes(form.value.status) || form.value.finishedOn);

const facts = computed(() => {
  const b = book.value;
  if (!b) return [];
  return [
    b.series && [t('book.series'), seriesText(b)],
    b.year && [t('book.published'), String(b.year)],
    b.publisher && [t('book.publisher'), b.publisher],
    b.pages && [t('book.pages'), formatNumber(b.pages)],
    b.isbns.length && [t('book.isbn'), b.isbns.map(formatIsbn).join(', ')],
    b.language && [t('book.language'), languageName(b.language)],
  ].filter(Boolean);
});

const links = computed(() => {
  const b = book.value;
  if (!b) return [];
  return [
    b.in_calibre && calibreWebUrl.value && b.calibre_id && { href: `${calibreWebUrl.value}/book/${b.calibre_id}`, label: t('book.openCalibreWeb'), icon: 'tablet' },
    b.ol_work && { href: `https://openlibrary.org/works/${b.ol_work}`, label: t('book.onOpenLibrary'), icon: 'external' },
    !b.ol_work && b.ol_edition && { href: `https://openlibrary.org/books/${b.ol_edition}`, label: t('book.onOpenLibrary'), icon: 'external' },
    b.google_id && { href: `https://books.google.com/books?id=${encodeURIComponent(b.google_id)}`, label: t('book.onGoogle'), icon: 'external' },
  ].filter(Boolean);
});

const canRefresh = computed(() => book.value && !book.value.in_calibre && (book.value.ol_work || book.value.ol_edition || book.value.google_id));

// --- cover ---

const fileInput = ref(null);

async function uploadCover(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) return;
  busy.value = true;
  try {
    const blob = await coverPhoto(file, COVER_SIZE);
    setBook((await api(`/books/${book.value.id}/cover`, { method: 'PUT', raw: blob })).book);
  } catch (err) {
    showToast(errorText(err));
  } finally {
    busy.value = false;
  }
}

async function removePhoto() {
  busy.value = true;
  try {
    setBook((await api(`/books/${book.value.id}/cover`, { method: 'DELETE' })).book);
  } catch (err) {
    showToast(errorText(err));
  } finally {
    busy.value = false;
  }
}

// --- reload, edit, delete ---

async function refresh() {
  busy.value = true;
  try {
    const notes = form.value.notes;
    const data = await api(`/books/${book.value.id}/refresh`, { method: 'POST' });
    setBook(data.book);
    if (data.series) series.value = data.series;
    form.value.notes = notes;
    showToast(t('book.refreshed'));
  } catch (err) {
    showToast(errorText(err));
  } finally {
    busy.value = false;
  }
}

const LANGUAGES = ['de', 'en', 'fr', 'es', 'it', 'nl', 'sv', 'da', 'no', 'pl', 'pt', 'ru', 'ja'];
const editing = ref(null);
function startEdit() {
  const b = book.value;
  editing.value = {
    title: b.title, subtitle: b.subtitle || '', authors: b.authors.join(', '), series: b.series || '', seriesIndex: b.series_index ?? '',
    year: b.year ?? '', pages: b.pages ?? '', publisher: b.publisher || '', isbns: b.isbns.join(', '), language: b.language || '', description: b.description || '',
  };
}
const languageChoices = computed(() => [...new Set([...LANGUAGES, book.value?.language].filter(Boolean))]);
async function saveEdit() {
  await save({ ...editing.value, language: editing.value.language || null });
  if (saveState.value !== '') editing.value = null;
}

async function remove() {
  const key = book.value.in_calibre ? 'book.deleteConfirmCalibre' : 'book.deleteConfirm';
  if (!confirm(t(key, { title: book.value.title }))) return;
  try {
    await api(`/books/${book.value.id}`, { method: 'DELETE' });
    deleted = true;
    bookChange.value = { id: book.value.id, deleted: true };
    showToast(t('book.deleted'));
    router.replace('/');
  } catch (err) {
    showToast(errorText(err));
  }
}
</script>

<template>
  <TopBar :title="book?.title || ''" back="/">
    <template v-if="book">
      <button v-if="canRefresh" class="icon-btn" :disabled="busy" :aria-label="t('book.refresh')" :title="t('book.refresh')" @click="refresh"><Icon name="refresh" /></button>
      <button class="icon-btn" :aria-label="t('book.edit')" :title="t('book.edit')" @click="startEdit"><Icon name="edit" /></button>
      <button class="icon-btn danger" :aria-label="t('delete')" :title="t('delete')" @click="remove"><Icon name="trash" /></button>
    </template>
  </TopBar>
  <main>
    <p v-if="error" class="error">{{ error }}</p>
    <p v-else-if="!book" class="muted center">…</p>

    <template v-else>
      <section class="hero">
        <div class="hero-cover">
          <BookCover :book="book" eager />
          <div class="cover-actions">
            <button class="link-btn small" :disabled="busy" @click="fileInput.click()"><Icon name="camera" />{{ t('book.ownCover') }}</button>
            <button v-if="book.cover_source === 'photo'" class="link-btn small" :disabled="busy" @click="removePhoto">{{ book.cover_url || book.in_calibre ? t('book.originalCover') : t('book.removeCover') }}</button>
          </div>
          <input ref="fileInput" type="file" accept="image/*" hidden @change="uploadCover" />
        </div>
        <div class="hero-body">
          <h2>{{ book.title }}</h2>
          <p v-if="book.subtitle" class="subtitle">{{ book.subtitle }}</p>
          <p v-if="book.authors.length" class="authors">
            <template v-for="(a, i) in book.authors" :key="a"><RouterLink :to="{ path: '/', query: { author: a } }">{{ a }}</RouterLink>{{ i < book.authors.length - 1 ? ', ' : '' }}</template>
          </p>
          <p v-if="book.series" class="series-line"><RouterLink :to="{ path: '/', query: { series: book.series } }">{{ seriesText(book) }}</RouterLink></p>
          <p class="meta">
            <span v-if="book.year">{{ book.year }}</span>
            <span v-if="book.pages">{{ t('book.pagesN', { n: formatNumber(book.pages) }) }}</span>
            <span v-if="book.language && book.language !== lang">{{ languageName(book.language) }}</span>
          </p>
          <div v-if="book.in_calibre || book.calibre_id || book.format || book.tags.length || book.lent_to?.length" class="tags">
            <span v-if="book.lent_to?.length" class="tag lent"><Icon name="user" />{{ t('book.lentToNames', { names: book.lent_to.map((p) => p.name).join(', ') }) }}</span>
            <span v-if="book.format" class="tag"><Icon :name="FORMAT_ICONS[book.format]" />{{ t(`formats.${book.format}`) }}</span>
            <span v-if="book.in_calibre && book.formats.length" class="tag ebook"><Icon name="tablet" />{{ t('book.ebook') }} · {{ book.formats.join(', ') }}</span>
            <span v-else-if="book.in_calibre" class="tag" :title="t('book.noFileHint')">{{ t('book.noFile') }}</span>
            <span v-else-if="book.calibre_id" class="tag gone">{{ t('book.goneFromCalibre') }}</span>
            <RouterLink v-for="tg in book.tags" :key="tg" :to="{ path: '/', query: { tag: tg } }" class="tag clickable-tag">{{ tg }}</RouterLink>
          </div>
        </div>
      </section>

      <form v-if="editing" class="card form" @submit.prevent="saveEdit">
        <h2>{{ t('book.edit') }}</h2>
        <p v-if="book.in_calibre" class="info warn-box edit-note">{{ t('book.editCalibre') }}</p>
        <label><span>{{ t('book.titleField') }}</span><input v-model="editing.title" required maxlength="300" /></label>
        <label><span>{{ t('book.subtitle') }}</span><input v-model="editing.subtitle" maxlength="300" /></label>
        <label><span>{{ t('library.author') }}</span><input v-model="editing.authors" :placeholder="t('book.commaHint')" /></label>
        <div class="two">
          <label><span>{{ t('book.series') }}</span><input v-model="editing.series" maxlength="200" /></label>
          <label><span>{{ t('book.seriesIndex') }}</span><input v-model="editing.seriesIndex" inputmode="decimal" /></label>
        </div>
        <div class="two">
          <label><span>{{ t('book.year') }}</span><input v-model="editing.year" type="number" inputmode="numeric" /></label>
          <label><span>{{ t('book.pages') }}</span><input v-model="editing.pages" type="number" inputmode="numeric" min="1" /></label>
        </div>
        <label><span>{{ t('book.publisher') }}</span><input v-model="editing.publisher" maxlength="200" /></label>
        <div class="two">
          <label><span>{{ t('book.isbn') }}</span><input v-model="editing.isbns" :placeholder="t('book.commaHint')" /></label>
          <label>
            <span>{{ t('book.language') }}</span>
            <select v-model="editing.language">
              <option value="">{{ t('book.unknownLanguage') }}</option>
              <option v-for="l in languageChoices" :key="l" :value="l">{{ languageName(l) }}</option>
            </select>
          </label>
        </div>
        <label><span>{{ t('book.description') }}</span><textarea v-model="editing.description" rows="5"></textarea></label>
        <div class="row-buttons">
          <button class="btn primary">{{ t('save') }}</button>
          <button type="button" class="btn subtle" @click="editing = null">{{ t('cancel') }}</button>
        </div>
      </form>

      <section class="card form">
        <h2>{{ t('book.yourBook') }} <small class="save-state" :class="saveState" aria-live="polite">{{ saveState === 'saved' ? t('saved') : '' }}</small></h2>
        <div class="status-picker" role="radiogroup" :aria-label="t('library.status')">
          <button
            v-for="s in STATUSES" :key="s" type="button" role="radio" :aria-checked="form.status === s"
            :class="[`st-${s}`, { active: form.status === s }]" :title="hasText(`statusHint.${s}`) ? t(`statusHint.${s}`) : undefined" @click="setStatus(s)"
          >
            <Icon :name="STATUS_ICONS[s]" /><span>{{ t(`status.${s}`) }}</span>
          </button>
        </div>

        <div v-if="form.status === 'reading'" class="reading-progress st-reading">
          <span class="field-label">{{ t('book.progress') }}</span>
          <div class="page-row">
            <button type="button" class="icon-btn" aria-label="−10" title="−10" @click="stepPage(-10)"><Icon name="minus" /></button>
            <input v-model="form.currentPage" type="number" inputmode="numeric" min="0" :max="book.pages || undefined" :placeholder="t('book.page')" :aria-label="t('book.page')" @change="savePage" />
            <button type="button" class="icon-btn" aria-label="+10" title="+10" @click="stepPage(10)"><Icon name="plus" /></button>
            <span class="muted">{{ t('book.of') }}</span>
            <input v-model="form.pages" type="number" inputmode="numeric" min="1" :placeholder="t('book.pages')" :aria-label="t('book.pages')" @change="savePages" />
          </div>
          <div v-if="progress !== null" class="progress-line">
            <div class="progress" :style="{ '--p': progress }"><span></span></div>
            <span class="percent">{{ progress }} %</span>
          </div>
          <p v-else class="muted small">{{ t('book.pagesUnknown') }}</p>
          <button type="button" class="btn small st-read finish-btn" @click="setStatus('read')"><Icon name="check" />{{ t('book.finish') }}</button>
        </div>

        <div class="rating-row">
          <span class="field-label">{{ t('rating.label') }}</span>
          <StarRating v-model="form.rating" @update:model-value="setRating" />
        </div>

        <div v-if="showStarted" class="date-field">
          <span class="field-label">{{ t('book.started') }}</span>
          <PartialDate :model-value="form.startedOn" @update:model-value="setDate('startedOn', $event)" />
        </div>
        <div v-if="showFinished" class="date-field">
          <span class="field-label">{{ form.status === 'dropped' ? t('book.dropped') : t('book.finished') }}</span>
          <PartialDate :model-value="form.finishedOn" @update:model-value="setDate('finishedOn', $event)" />
        </div>

        <div v-if="form.status === 'read'" class="row-buttons">
          <button type="button" class="btn small" :disabled="busy" @click="reread"><Icon name="book-open" />{{ t('book.reread') }}</button>
        </div>

        <div>
          <span class="field-label">{{ t('book.format') }}</span>
          <div class="chips" role="group" :aria-label="t('book.format')">
            <button v-for="fmt in FORMATS" :key="fmt" type="button" class="chip" :class="{ active: form.format === fmt }" @click="setFormat(fmt)">
              <Icon :name="FORMAT_ICONS[fmt]" />{{ t(`formats.${fmt}`) }}
            </button>
          </div>
        </div>

        <PeopleField :label="t('book.lentTo')" :model-value="book.lent_to || []" @update:model-value="save({ lentTo: $event })" />
        <PeopleField :label="t('book.recommendedBy')" :model-value="book.recommended_by || []" @update:model-value="save({ recommendedBy: $event })" />

        <!-- A Calibre book's tags are Calibre's: the sync would put them back, so they're only shown above -->
        <div v-if="!book.in_calibre">
          <label for="book-tag-input"><span>{{ t('book.tags') }}</span></label>
          <div class="tag-editor">
            <span v-for="tg in book.tags" :key="tg" class="tag-chip">
              <RouterLink :to="{ path: '/', query: { tag: tg } }">{{ tg }}</RouterLink>
              <button type="button" class="chip-x" :aria-label="t('delete')" @click="removeTag(tg)"><Icon name="close" /></button>
            </span>
            <input
              id="book-tag-input" v-model="tagInput" list="regal-tag-list" :placeholder="t('book.tagPlaceholder')"
              @keydown.enter.prevent="addTag" @input="tagInput.endsWith(',') && addTag()" @blur="addTag"
            />
          </div>
          <datalist id="regal-tag-list"><option v-for="tg in tagSuggestions" :key="tg" :value="tg" /></datalist>
        </div>

        <div v-if="reads.length" class="reads-history">
          <span class="field-label">{{ t('book.pastReads') }}</span>
          <ul class="reads-list">
            <li v-for="r in reads" :key="r.id">
              <span class="grow">
                {{ [r.started_on && formatPartial(r.started_on), r.finished_on && formatPartial(r.finished_on)].filter(Boolean).join(' – ') || t('book.readEarlier') }}
                <small v-if="r.rating" class="muted"> · {{ (r.rating / 2).toFixed(r.rating % 2 ? 1 : 0) }} ★</small>
              </span>
              <button type="button" class="icon-btn small danger" :aria-label="t('delete')" @click="removeRead(r.id)"><Icon name="close" /></button>
            </li>
          </ul>
        </div>

        <label>
          <span>{{ t('book.notes') }}</span>
          <textarea v-model="form.notes" rows="4" :placeholder="t('book.notesHint')" @input="notesInput" @blur="saveNotes"></textarea>
        </label>
      </section>

      <ReaderCard v-if="reader" :book="book" :info="reader" />

      <section v-if="series.length > 1" class="card">
        <h2 class="card-title">{{ book.series }} <small class="muted">{{ t('book.seriesBooks', { n: series.length }) }}</small></h2>
        <ol class="card-list series-list">
          <li v-for="s in series" :key="s.id" :class="[`st-${s.status}`, { current: s.id === book.id }]">
            <RouterLink :to="`/book/${s.id}`" :aria-current="s.id === book.id ? 'page' : undefined">
              <span class="series-no">{{ s.series_index != null ? formatNumber(s.series_index, 2) : '–' }}</span>
              <span class="series-title">{{ s.title }}</span>
              <Icon v-if="s.in_calibre && s.formats.length" name="tablet" class="series-ebook" :title="t('book.ebook')" />
              <span class="series-status" :title="t(`status.${s.status}`)"><Icon :name="STATUS_ICONS[s.status]" /></span>
            </RouterLink>
          </li>
        </ol>
        <RouterLink :to="{ path: '/', query: { series: book.series } }" class="link-btn small">{{ t('book.seriesAll') }}</RouterLink>
      </section>

      <section v-if="facts.length || book.description || links.length" class="card">
        <dl v-if="facts.length" class="facts">
          <template v-for="[label, value] in facts" :key="label">
            <dt>{{ label }}</dt>
            <dd>{{ value }}</dd>
          </template>
        </dl>
        <template v-if="book.description">
          <p class="summary" :class="{ clamped: !showDescription }">{{ book.description }}</p>
          <button v-if="book.description.length > 260" class="link-btn small" @click="showDescription = !showDescription">{{ showDescription ? t('less') : t('more') }}</button>
        </template>
        <p v-for="l in links" :key="l.href" class="source">
          <a :href="l.href" target="_blank" rel="noopener noreferrer"><Icon :name="l.icon" />{{ l.label }}</a>
        </p>
      </section>
    </template>
  </main>
</template>
