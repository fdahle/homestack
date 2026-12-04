<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { t } from '../i18n.js';
import { rememberedRef, showToast, useShortcut, wide } from '../util.js';
import { checklistCount } from '../lib/markdown.js';
import { noteComparator, noteMatches, SORT_MODES } from '../lib/search.js';
import {
  archiveNote, areaLabel, areas, countLabels, createNote, filesOf, IN_LIST, inArea, labelCounts, NOTE_COLORS, pinNote,
  purgeNote, restoreNote, store, trashNote, updateNote,
} from '../store/notes.js';
import AreaSwitch from '../kit/components/AreaSwitch.vue';
import TopBar from '../kit/components/TopBar.vue';
import HeaderCorner from '../kit/components/HeaderCorner.vue';
import Icon from '../kit/components/Icon.vue';
import NoteTile from '../components/NoteTile.vue';
import NoteMasonry from '../components/NoteMasonry.vue';
import NoteModal from '../components/NoteModal.vue';
import MoreMenu from '../components/MoreMenu.vue';
import SyncState from '../components/SyncState.vue';

// The notes, the archive or the trash (the route says which), with search, filters and sort.
// A note opens on top of the list on a computer, in its place on the phone.
const route = useRoute();
const router = useRouter();
const mode = route.matched[0].name; // notes | archive | trash
const listPath = route.matched[0].path;
const hasNote = computed(() => route.matched.length > 1);

const validColor = (c) => (NOTE_COLORS.includes(String(c || '')) ? String(c) : '');
const q = ref(String(route.query.q || ''));
const label = ref(String(route.query.label || ''));
const color = ref(validColor(route.query.color));
const filterFiles = ref(route.query.files === '1');
const filterChecks = ref(route.query.checks === '1');
const sort = rememberedRef('notizbuch.sort', 'updated', { allowed: SORT_MODES });

// Color filter popover
const colorOpen = ref(false);
const colorMenu = ref(null);
const colorChoices = ['', ...NOTE_COLORS];
const onOutsideColor = (event) => !colorMenu.value?.contains(event.target) && (colorOpen.value = false);
watch(colorOpen, (value) => {
  if (value) document.addEventListener('pointerdown', onOutsideColor);
  else document.removeEventListener('pointerdown', onOutsideColor);
});
onBeforeUnmount(() => document.removeEventListener('pointerdown', onOutsideColor));

function pickColor(c) {
  color.value = color.value === c ? '' : c;
  colorOpen.value = false;
}

// Filters live in the address, so "back" from a note returns to the same view
watch([q, label, color, filterFiles, filterChecks], () => {
  if (route.name !== mode) return;
  const query = {};
  if (q.value.trim()) query.q = q.value.trim();
  if (label.value) query.label = label.value;
  if (color.value) query.color = color.value;
  if (filterFiles.value) query.files = '1';
  if (filterChecks.value) query.checks = '1';
  router.replace({ query });
});
// A label link (on a note or sidebar) while the list is open
watch(() => route.query.label, (value) => {
  if (route.name === mode) label.value = String(value || '');
});

const searchInput = ref(null);
useShortcut('/', () => {
  if (hasNote.value) return false;
  searchInput.value?.focus();
});
useShortcut('n', () => {
  if (hasNote.value || mode !== 'notes') return false;
  write();
});

// The list's notes in the area shown
const all = computed(() => [...store.notes.values()].filter((n) => IN_LIST[mode](n) && inArea(n)));
// Another area: a label of the last one would show nothing
watch(areas.currentId, () => (label.value = ''));
// As chips above the notes on the phone; a computer has them in the sidebar (LabelNav)
const labels = computed(() => countLabels(all.value));
const fileNotesCount = computed(() => all.value.filter((n) => filesOf(n.id).length > 0).length);
const checkNotesCount = computed(() => all.value.filter((n) => checklistCount(n.body) !== null).length);

const shown = computed(() => {
  const order = noteComparator(sort.value, { trash: mode === 'trash' });
  return all.value
    .filter((n) =>
      noteMatches(n, {
        query: q.value,
        label: label.value,
        color: color.value,
        files: filterFiles.value,
        checks: filterChecks.value,
        fileNames: filesOf(n.id).map((f) => f.name),
      }),
    )
    .sort(order);
});
const pinned = computed(() => (mode === 'notes' ? shown.value.filter((n) => n.pinned) : []));
const others = computed(() => (mode === 'notes' ? shown.value.filter((n) => !n.pinned) : shown.value));

const title = computed(() => t(`nav.${mode}`));
const searchLabel = computed(() => t(`notes.search.${mode}`));
// Two columns on the phone, as many as fit on a computer
const columns = computed(() => (wide.value ? { minWidth: 230, gap: 14 } : { minWidth: 150, gap: 8 }));
const cardLink = (n) => ({ name: `${mode}-note`, params: { id: n.id } });
const menu = computed(() => [
  { to: '/archive', icon: 'archive', label: t('nav.archive') },
  { to: '/trash', icon: 'trash', label: t('nav.trash') },
]);

// A new note opens right on top of the list, with the label that's filtered by (or the
// first label of the area shown, so it stays in it)
function write() {
  const start = label.value || areaLabel();
  const fields = {};
  if (start) fields.labels = [start];
  if (color.value) fields.color = color.value;
  const note = createNote(fields);
  router.push({ name: 'notes-note', params: { id: note.id }, query: { new: '' } });
}

// Back to the list, with its search and filters as they were when you came from it
function closeNote() {
  const previous = window.history.state?.back;
  if (previous && previous.split('?')[0] === listPath) router.back();
  else router.push(listPath);
}

function reset() {
  q.value = '';
  label.value = '';
  color.value = '';
  filterFiles.value = false;
  filterChecks.value = false;
}

// --- picking several notes (NoteTile: the circle, or a long press on the phone) ---

const picked = ref(new Set());
// Only what's still shown counts (a note may have left the list meanwhile)
const pickedNotes = computed(() => shown.value.filter((n) => picked.value.has(n.id)));
const picking = computed(() => pickedNotes.value.length > 0);
const allPinned = computed(() => pickedNotes.value.every((n) => n.pinned));

function toggle(id) {
  const next = new Set(picked.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  picked.value = next;
}
const pickAll = () => (picked.value = new Set(shown.value.map((n) => n.id)));
const unpick = () => {
  picked.value = new Set();
  labelOpen.value = false;
};
useShortcut('Escape', () => {
  if (!picking.value || hasNote.value) return false;
  unpick();
});

// One note's quick action (NoteTile) or the same for all picked; archive, trash and restore
// can be undone from the message that follows
function act(action, notes) {
  const ids = notes.map((n) => n.id);
  const n = ids.length;
  if (!n) return;
  if (action === 'pin') {
    const pin = !notes.every((note) => note.pinned);
    for (const id of ids) pinNote(id, pin);
  } else if (action === 'archive') {
    const archive = !notes.every((note) => note.archived_at);
    const before = new Map(notes.map((note) => [note.id, note.archived_at]));
    for (const id of ids) archiveNote(id, archive);
    showToast(n > 1 ? t(archive ? 'select.archived' : 'select.unarchived', { n }) : t(archive ? 'note.archived' : 'note.unarchived'), {
      label: t('note.undo'),
      run: () => before.forEach((at, id) => updateNote(id, { archived_at: at })),
    });
  } else if (action === 'trash') {
    const wasPinned = new Set(notes.filter((note) => note.pinned).map((note) => note.id));
    for (const id of ids) trashNote(id);
    showToast(n > 1 ? t('select.trashed', { n }) : t('note.trashed'), {
      label: t('note.undo'),
      run: () => ids.forEach((id) => {
        restoreNote(id);
        if (wasPinned.has(id)) pinNote(id, true);
      }),
    });
  } else if (action === 'restore') {
    for (const id of ids) restoreNote(id);
    showToast(n > 1 ? t('select.restored', { n }) : t('note.restored'), { label: t('note.undo'), run: () => ids.forEach((id) => trashNote(id)) });
  } else if (action === 'purge') {
    if (!confirm(n > 1 ? t('select.purgeConfirm', { n }) : t('note.purgeConfirm'))) return;
    for (const id of ids) purgeNote(id);
    if (ids.includes(route.params.id)) router.replace({ name: mode });
  }
  if (notes.length > 1 || picked.value.size) unpick();
}
const actOnPicked = (action) => act(action, pickedNotes.value);

// Labels for the picked notes: a label all of them have comes off all, any other goes on all
const labelOpen = ref(false);
const labelMenu = ref(null);
const newLabel = ref('');
const onOutsideLabel = (event) => !labelMenu.value?.contains(event.target) && (labelOpen.value = false);
watch(labelOpen, (value) => {
  if (value) document.addEventListener('pointerdown', onOutsideLabel);
  else document.removeEventListener('pointerdown', onOutsideLabel);
  newLabel.value = '';
});
onBeforeUnmount(() => document.removeEventListener('pointerdown', onOutsideLabel));
const labelState = (l) => {
  const have = pickedNotes.value.filter((n) => n.labels.includes(l)).length;
  return have === 0 ? 'none' : have === pickedNotes.value.length ? 'all' : 'some';
};
function toggleLabel(l) {
  const remove = labelState(l) === 'all';
  for (const n of pickedNotes.value) {
    if (remove) updateNote(n.id, { labels: n.labels.filter((x) => x !== l) });
    else if (!n.labels.includes(l)) updateNote(n.id, { labels: [...n.labels, l] });
  }
}
function addNewLabel() {
  const l = newLabel.value.trim().replace(/\s+/g, ' ').slice(0, 60);
  if (!l) return;
  const known = labelCounts.value.find(([x]) => x.toLowerCase() === l.toLowerCase())?.[0] || l;
  if (labelState(known) !== 'all') toggleLabel(known);
  newLabel.value = '';
}

function emptyTrash() {
  if (!confirm(t('notes.emptyTrashConfirm', { n: all.value.length }))) return;
  for (const n of all.value) purgeNote(n.id);
  if (route.name !== mode) router.replace({ name: mode });
}
</script>

<template>
  <div class="notes" :class="{ 'has-note': hasNote }">
    <div class="notes-list">
      <!-- The search is the header, like a notepad you look things up in. On the phone the
           archive and the trash have a title and a way back instead (there is no sidebar). -->
      <header v-if="picking" class="top select-bar" role="toolbar" :aria-label="t('select.title')">
        <button type="button" class="icon-btn" :aria-label="t('select.cancel')" :title="`${t('select.cancel')} (Esc)`" @click="unpick"><Icon name="close" /></button>
        <h1 aria-live="polite">{{ t('select.count', { n: pickedNotes.length }) }}</h1>
        <div class="actions">
          <button v-if="pickedNotes.length < shown.length" type="button" class="btn small subtle" @click="pickAll">{{ t('select.all') }}</button>
          <template v-if="mode !== 'trash'">
            <button v-if="mode === 'notes'" type="button" class="icon-btn" :class="{ on: allPinned }" :aria-label="allPinned ? t('note.unpin') : t('note.pin')" :title="allPinned ? t('note.unpin') : t('note.pin')" @click="actOnPicked('pin')"><Icon name="pin" /></button>
            <div ref="labelMenu" class="more-menu" @keydown.esc.stop="labelOpen = false">
              <button type="button" class="icon-btn" :aria-label="t('note.labels')" :title="t('note.labels')" aria-haspopup="true" :aria-expanded="labelOpen" @click="labelOpen = !labelOpen"><Icon name="tag" /></button>
              <div v-if="labelOpen" class="menu-pop label-pop">
                <form class="label-new" @submit.prevent="addNewLabel">
                  <input v-model="newLabel" :placeholder="t('select.newLabel')" :aria-label="t('select.newLabel')" maxlength="60" enterkeyhint="done" />
                </form>
                <button v-for="[l] in labelCounts" :key="l" type="button" role="menuitemcheckbox" :aria-checked="labelState(l) === 'all' ? 'true' : labelState(l) === 'some' ? 'mixed' : 'false'" @click="toggleLabel(l)">
                  <Icon :name="labelState(l) === 'all' ? 'check-box' : labelState(l) === 'some' ? 'minus' : 'box'" />{{ l }}
                </button>
              </div>
            </div>
            <button type="button" class="icon-btn" :aria-label="mode === 'archive' ? t('note.unarchive') : t('note.archive')" :title="mode === 'archive' ? t('note.unarchive') : t('note.archive')" @click="actOnPicked('archive')"><Icon :name="mode === 'archive' ? 'unarchive' : 'archive'" /></button>
            <button type="button" class="icon-btn" :aria-label="t('note.trash')" :title="t('note.trash')" @click="actOnPicked('trash')"><Icon name="trash" /></button>
          </template>
          <template v-else>
            <button type="button" class="btn small" @click="actOnPicked('restore')"><Icon name="restore" />{{ t('note.restore') }}</button>
            <button type="button" class="icon-btn danger" :aria-label="t('note.purge')" :title="t('note.purge')" @click="actOnPicked('purge')"><Icon name="trash" /></button>
          </template>
        </div>
      </header>
      <header v-else-if="mode === 'notes' || wide" class="top notes-top">
        <div class="search-box top-search">
          <Icon name="search" />
          <input ref="searchInput" v-model="q" type="search" :placeholder="searchLabel" :aria-label="searchLabel" />
          <kbd v-if="!q" class="desktop-only">/</kbd>
        </div>
        <div class="actions">
          <SyncState />
          <MoreMenu v-if="mode === 'notes'" class="phone-only" :items="menu" />
          <HeaderCorner to="/settings" />
        </div>
      </header>
      <TopBar v-else :title="title" back="/" sidebar-page>
        <SyncState />
      </TopBar>

      <main class="wide">
        <p v-if="!store.ready" class="muted center">{{ t('note.loading') }}</p>

        <template v-else>
          <AreaSwitch v-if="!wide" class="page-areas" :areas="areas" />

          <div v-if="mode !== 'notes' && !wide && all.length" class="search-box">
            <Icon name="search" />
            <input ref="searchInput" v-model="q" type="search" :placeholder="searchLabel" :aria-label="searchLabel" />
          </div>

          <button v-if="mode === 'notes' && all.length" type="button" class="write-box desktop-only" @click="write">
            <span class="grow">{{ t('notes.write') }}</span><kbd>N</kbd><Icon name="edit" />
          </button>

          <div v-if="labels.length" class="chips phone-only" role="group" :aria-label="t('notes.labels')">
            <button class="chip" :class="{ active: !label }" @click="label = ''">{{ t('notes.allLabels') }}</button>
            <button v-for="[l, n] in labels" :key="l" class="chip" :class="{ active: label === l }" @click="label = label === l ? '' : l">
              {{ l }}<span class="chip-count">{{ n }}</span>
            </button>
          </div>

          <div v-if="all.length" class="list-controls">
            <div class="filter-chips" role="group" :aria-label="t('notes.filters')">
              <div ref="colorMenu" class="more-menu color-filter" @keydown.esc="colorOpen = false">
                <button
                  type="button"
                  class="chip"
                  :class="{ active: Boolean(color) }"
                  aria-haspopup="true"
                  :aria-expanded="colorOpen"
                  @click="colorOpen = !colorOpen"
                >
                  <span v-if="color" class="color-dot" :style="{ background: `var(--note-${color})` }"></span>
                  <Icon v-else name="palette" />
                  {{ color ? t(`colors.${color}`) : t('notes.filterColor') }}
                </button>
                <div v-if="colorOpen" class="menu-pop color-pop color-filter-pop" role="group" :aria-label="t('notes.filterColor')">
                  <button
                    v-for="c in colorChoices"
                    :key="c || 'none'"
                    type="button"
                    class="swatch"
                    :class="{ none: !c, current: color === c }"
                    :style="c ? { background: `var(--note-${c})` } : null"
                    :aria-label="c ? t(`colors.${c}`) : t('notes.allColors')"
                    :aria-pressed="color === c"
                    :title="c ? t(`colors.${c}`) : t('notes.allColors')"
                    @click="pickColor(c)"
                  >
                    <Icon v-if="color === c" name="check" />
                    <Icon v-else-if="!c" name="color-off" />
                  </button>
                </div>
              </div>

              <button
                type="button"
                class="chip"
                :class="{ active: filterFiles }"
                :aria-pressed="filterFiles"
                @click="filterFiles = !filterFiles"
              >
                <Icon name="paperclip" />{{ t('notes.filterFiles') }}<span v-if="fileNotesCount" class="chip-count">{{ fileNotesCount }}</span>
              </button>

              <button
                type="button"
                class="chip"
                :class="{ active: filterChecks }"
                :aria-pressed="filterChecks"
                @click="filterChecks = !filterChecks"
              >
                <Icon name="checklist" />{{ t('notes.filterChecks') }}<span v-if="checkNotesCount" class="chip-count">{{ checkNotesCount }}</span>
              </button>
            </div>

            <label class="sort-control" :title="t('notes.sort')">
              <Icon name="sort" />
              <select v-model="sort" :aria-label="t('notes.sort')">
                <option value="updated">{{ mode === 'trash' ? t('notes.sortDeleted') : t('notes.sortUpdated') }}</option>
                <option value="created">{{ t('notes.sortCreated') }}</option>
                <option value="title">{{ t('notes.sortTitle') }}</option>
              </select>
            </label>
          </div>

          <div v-if="mode === 'trash' && all.length" class="info trash-info">
            <Icon name="info" />
            <span class="grow">{{ store.settings.trashDays > 0 ? t('notes.trashHint', { days: store.settings.trashDays }) : t('notes.trashKept') }}</span>
            <button class="btn small danger" @click="emptyTrash">{{ t('notes.emptyTrash') }}</button>
          </div>

          <div v-if="!all.length" class="empty">
            <img src="/icon.svg" alt="" width="72" height="72" />
            <p>{{ mode === 'notes' ? t('notes.empty') : mode === 'archive' ? t('notes.archiveEmpty') : t('notes.trashEmpty') }}</p>
            <div v-if="mode === 'notes'" class="row-buttons">
              <button type="button" class="btn primary" @click="write"><Icon name="plus" />{{ t('notes.write') }}</button>
            </div>
          </div>

          <div v-else-if="!shown.length" class="empty">
            <p>{{ t('notes.noMatch') }}</p>
            <button class="btn" @click="reset">{{ t('notes.reset') }}</button>
          </div>

          <template v-else>
            <template v-if="pinned.length">
              <h2 class="section">{{ t('notes.pinned') }}</h2>
              <NoteMasonry :items="pinned" v-bind="columns" v-slot="{ item: n }">
                <NoteTile :note="n" :to="cardLink(n)" :mode="mode" :selected="route.params.id === n.id" :picking="picking" :picked="picked.has(n.id)" @toggle="toggle(n.id)" @act="act($event, [n])" />
              </NoteMasonry>
              <h2 v-if="others.length" class="section">{{ t('notes.others') }}</h2>
            </template>
            <NoteMasonry :items="others" v-bind="columns" v-slot="{ item: n }">
              <NoteTile :note="n" :to="cardLink(n)" :mode="mode" :selected="route.params.id === n.id" :picking="picking" :picked="picked.has(n.id)" @toggle="toggle(n.id)" @act="act($event, [n])" />
            </NoteMasonry>
          </template>
        </template>
      </main>

      <button v-if="mode === 'notes' && store.ready && !picking" type="button" class="fab phone-only" :aria-label="t('notes.write')" :title="t('notes.write')" @click="write"><Icon name="plus" /></button>
    </div>

    <RouterView v-slot="{ Component, route: inner }">
      <NoteModal v-if="Component" @close="closeNote">
        <component :is="Component" :key="inner.path" />
      </NoteModal>
    </RouterView>
  </div>
</template>
