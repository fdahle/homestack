<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { lang, t } from '../i18n.js';
import { relativeDay, rememberedRef, showToast } from '../util.js';
import { wide } from '../kit/util.js';
import { applyTheme, theme } from '../kit/theme.js';
import {
  addFiles, archiveNote, filesOf, isEmpty, pinNote, purgeNote, restoreNote, store, trashNote, updateNote,
} from '../store/notes.js';
import TopBar from '../kit/components/TopBar.vue';
import Icon from '../kit/components/Icon.vue';
import NoteEditor from '../components/NoteEditor.vue';
import LabelEditor from '../components/LabelEditor.vue';
import Attachments from '../components/Attachments.vue';
import ColorPicker from '../components/ColorPicker.vue';
import { handOff, hasApp } from '../kit/links.js';
import { noteToHandoff } from '../lib/handoff.js';

// One note, to read and write. What you type is kept as a draft and saved to the device a
// moment after you stop (and when you leave); the sync takes it from there.
const props = defineProps({ id: { type: String, required: true } });
const route = useRoute();
const router = useRouter();

const note = computed(() => store.notes.get(props.id));
const files = computed(() => filesOf(props.id));
const trashed = computed(() => Boolean(note.value?.deleted_at));
const listPath = computed(() => route.matched[0].path);

// --- the draft ---

const draft = reactive({ title: note.value?.title ?? '', body: note.value?.body ?? '' });
let timer = null;

function changed() {
  clearTimeout(timer);
  timer = setTimeout(flush, 400);
}

function flush() {
  clearTimeout(timer);
  timer = null;
  const n = note.value;
  if (!n || n.deleted_at) return;
  const patch = {};
  if (draft.title !== n.title) patch.title = draft.title;
  if (draft.body !== n.body) patch.body = draft.body;
  if (Object.keys(patch).length) updateNote(n.id, patch);
}

// Changes from elsewhere (another device, the notes arriving after a fresh start) show,
// unless you're typing right now: then yours win, and the sync keeps both if they clash.
watch(() => note.value?.title, (value) => {
  if (value !== undefined && !timer) draft.title = value;
});
watch(() => note.value?.body, (value) => {
  if (value !== undefined && !timer) draft.body = value;
});

function setTitle(event) {
  draft.title = event.target.value;
  changed();
}
function setBody(value) {
  draft.body = value;
  changed();
}

const onHide = () => document.visibilityState === 'hidden' && flush();
onMounted(() => document.addEventListener('visibilitychange', onHide));
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', onHide);
  flush();
  // An empty note isn't worth keeping (a "New" tapped by mistake)
  const n = note.value;
  if (n && !n.deleted_at && isEmpty(n)) purgeNote(n.id);
});

// A new note starts in its title
const titleInput = ref(null);
onMounted(async () => {
  if (route.query.new === undefined) return;
  await nextTick();
  titleInput.value?.focus();
  router.replace({ query: {} });
});

// --- actions ---

// Back to the list, with its search and label as they were when you came from it
function back() {
  const previous = window.history.state?.back;
  if (previous && previous.split('?')[0] === listPath.value) router.back();
  else router.push(listPath.value);
}

function togglePin() {
  pinNote(props.id, !note.value.pinned);
}

function toggleArchive() {
  flush();
  const archived = !note.value.archived_at;
  archiveNote(props.id, archived);
  showToast(t(archived ? 'note.archived' : 'note.unarchived'), { label: t('note.undo'), run: () => archiveNote(props.id, !archived) });
  back();
}

// With To-do there (HOMESTACK_APPS): the note becomes a task, its checklist the subtasks, with
// a link back here. The note goes to the archive, so nothing is lost; its files stay with it.
const canTask = computed(() => hasApp('todo'));
function toTask() {
  flush();
  const id = props.id;
  const wasArchived = Boolean(note.value.archived_at);
  if (!handOff('todo', '/new', noteToHandoff(note.value, `${window.location.origin}/note/${id}`))) return;
  if (!wasArchived) archiveNote(id, true);
  showToast(t('note.toTaskDone'), wasArchived ? null : { label: t('note.undo'), run: () => archiveNote(id, false) });
  back();
}

function toTrash() {
  flush();
  const id = props.id;
  // An empty note simply goes
  if (isEmpty(note.value)) {
    purgeNote(id);
    return back();
  }
  trashNote(id);
  showToast(t('note.trashed'), { label: t('note.undo'), run: () => restoreNote(id) });
  back();
}

function restore() {
  restoreNote(props.id);
  showToast(t('note.restored'));
}

function purge() {
  if (!confirm(t('note.purgeConfirm'))) return;
  purgeNote(props.id);
  back();
}

// The formatting buttons: hidden until asked for (typing "- [ ] ", "# ", … works without them).
// This device remembers whether they're out.
const tools = rememberedRef('notizbuch.format', 'off', { allowed: ['on', 'off'] });
const toggleTools = () => (tools.value = tools.value === 'on' ? 'off' : 'on');

function setLabels(labels) {
  updateNote(props.id, { labels });
}

// The colour tints the open note: the sheet on a computer, the whole page on the phone
// (style.css reads it from <html data-note-color>, as the page around the note isn't ours)
const color = computed(() => note.value?.color || '');
const setColor = (value) => updateNote(props.id, { color: value });
watch(color, (value) => {
  if (value) document.documentElement.dataset.noteColor = value;
  else delete document.documentElement.dataset.noteColor;
}, { immediate: true });
// On the phone the status bar takes the note's colour too; the kit's colours come back after
let painted = false;
function unpaint() {
  if (painted) applyTheme(theme.value, { store: false });
  painted = false;
}
watch([color, wide], async ([value, isWide]) => {
  await nextTick();
  if (!value || isWide) return unpaint();
  const bg = getComputedStyle(document.body).backgroundColor;
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) meta.content = bg;
  painted = true;
}, { immediate: true });
onBeforeUnmount(() => {
  delete document.documentElement.dataset.noteColor;
  unpaint();
});

// --- files ---

const fileInput = ref(null);
const dragging = ref(false);

function attach(list) {
  const picked = [...list];
  if (picked.length && !trashed.value) addFiles(props.id, picked);
}
function onPick(event) {
  attach(event.target.files);
  event.target.value = '';
}
function onDrop(event) {
  dragging.value = false;
  attach(event.dataTransfer?.files || []);
}
const hasFiles = (event) => [...(event.dataTransfer?.types || [])].includes('Files');

// --- dates ---

const edited = computed(() => {
  const at = note.value?.updated_at;
  if (!at) return '';
  const d = new Date(at);
  const today = new Date().toDateString() === d.toDateString();
  const time = d.toLocaleTimeString(lang.value, { hour: '2-digit', minute: '2-digit' });
  return t('note.edited', { when: today ? time : `${relativeDay(at)}, ${time}` });
});
const created = computed(() => (note.value ? t('note.created', { date: new Date(note.value.created_at).toLocaleDateString(lang.value, { day: 'numeric', month: 'long', year: 'numeric' }) }) : ''));
// The footer shows when it was edited; a tap there shows when it was made
const showCreated = ref(false);
</script>

<template>
  <!-- On the phone a bar with the way back and the note's tools. On a computer the sheet has no
       header (Escape, a click beside it or "Close" close it): the pin beside the title, the
       tools in the footer, like Keep. -->
  <TopBar v-if="!wide" :title="''" :back="listPath">
    <template v-if="note && !trashed">
      <button class="icon-btn" :class="{ active: tools === 'on' }" :aria-label="t('note.format')" :aria-pressed="tools === 'on'" :title="t('note.format')" @click="toggleTools"><Icon name="format" /></button>
      <button class="icon-btn" :class="{ on: note.pinned }" :aria-label="note.pinned ? t('note.unpin') : t('note.pin')" :aria-pressed="note.pinned" :title="note.pinned ? t('note.unpin') : t('note.pin')" @click="togglePin"><Icon name="pin" /></button>
      <ColorPicker :model-value="color" @update:model-value="setColor" />
      <button v-if="canTask" class="icon-btn" :aria-label="t('note.toTask')" :title="t('note.toTask')" @click="toTask"><Icon name="task" /></button>
      <button class="icon-btn" :aria-label="note.archived_at ? t('note.unarchive') : t('note.archive')" :title="note.archived_at ? t('note.unarchive') : t('note.archive')" @click="toggleArchive"><Icon :name="note.archived_at ? 'unarchive' : 'archive'" /></button>
    </template>
    <template v-else-if="note">
      <button class="btn small" @click="restore"><Icon name="restore" />{{ t('note.restore') }}</button>
      <button class="icon-btn danger" :aria-label="t('note.purge')" :title="t('note.purge')" @click="purge"><Icon name="trash" /></button>
    </template>
  </TopBar>

  <main
    class="note-page"
    :class="{ dragging }"
    @dragover.prevent="dragging = hasFiles($event)"
    @dragleave.self="dragging = false"
    @drop.prevent="onDrop"
  >
    <p v-if="!store.ready" class="muted center">{{ t('note.loading') }}</p>
    <div v-else-if="!note" class="empty">
      <p>{{ t('note.notFound') }}</p>
      <RouterLink :to="listPath" class="btn">{{ t('back') }}</RouterLink>
    </div>

    <template v-else>
      <p v-if="trashed" class="info warn-box"><Icon name="trash" />{{ t('note.inTrash') }}</p>
      <p v-else-if="note.archived_at" class="tag archived-tag"><Icon name="archive" />{{ t('note.inArchive') }}</p>

      <div class="title-row">
        <input
          ref="titleInput"
          class="note-title"
          :value="draft.title"
          :placeholder="t('note.title')"
          :aria-label="t('note.title')"
          :readonly="trashed"
          maxlength="300"
          enterkeyhint="next"
          @input="setTitle"
          @keydown.enter.prevent="$refs.editor?.focus('start')"
        />
        <button v-if="wide && !trashed" class="icon-btn" :class="{ on: note.pinned }" :aria-label="note.pinned ? t('note.unpin') : t('note.pin')" :aria-pressed="note.pinned" :title="note.pinned ? t('note.unpin') : t('note.pin')" @click="togglePin"><Icon name="pin" /></button>
      </div>

      <Attachments :files="files" :readonly="trashed" />

      <NoteEditor ref="editor" :key="note.id" :model-value="draft.body" :editable="!trashed" :tools="tools === 'on'" @update:model-value="setBody" @files="attach" />

      <!-- Under the text, at the bottom of the screen however short the note is -->
      <LabelEditor :model-value="note.labels" :disabled="trashed" @update:model-value="setLabels" />

      <footer v-if="wide" class="note-foot note-tools">
        <div class="tool-group">
          <template v-if="!trashed">
            <button class="icon-btn" :aria-label="t('note.attach')" :title="t('note.attach')" @click="fileInput.click()"><Icon name="paperclip" /></button>
            <button class="icon-btn" :class="{ active: tools === 'on' }" :aria-label="t('note.format')" :aria-pressed="tools === 'on'" :title="t('note.format')" @click="toggleTools"><Icon name="format" /></button>
            <ColorPicker :model-value="color" @update:model-value="setColor" />
            <button v-if="canTask" class="icon-btn" :aria-label="t('note.toTask')" :title="t('note.toTask')" @click="toTask"><Icon name="task" /></button>
            <button class="icon-btn" :aria-label="note.archived_at ? t('note.unarchive') : t('note.archive')" :title="note.archived_at ? t('note.unarchive') : t('note.archive')" @click="toggleArchive"><Icon :name="note.archived_at ? 'unarchive' : 'archive'" /></button>
            <button class="icon-btn" :aria-label="t('note.trash')" :title="t('note.trash')" @click="toTrash"><Icon name="trash" /></button>
          </template>
          <template v-else>
            <button class="btn small" @click="restore"><Icon name="restore" />{{ t('note.restore') }}</button>
            <button class="icon-btn danger" :aria-label="t('note.purge')" :title="t('note.purge')" @click="purge"><Icon name="trash" /></button>
          </template>
        </div>
        <button type="button" class="note-dates" :title="showCreated ? edited : created" @click="showCreated = !showCreated">{{ showCreated ? created : edited }}</button>
        <button type="button" class="btn small close-note" :title="`${t('close')} (Esc)`" @click="back">{{ t('close') }}</button>
      </footer>
      <footer v-else class="note-foot">
        <button v-if="!trashed" class="icon-btn" :aria-label="t('note.attach')" :title="t('note.attach')" @click="fileInput.click()"><Icon name="paperclip" /></button>
        <span v-else></span>
        <button type="button" class="note-dates" :title="showCreated ? edited : created" @click="showCreated = !showCreated">{{ showCreated ? created : edited }}</button>
        <button v-if="!trashed" class="icon-btn" :aria-label="t('note.trash')" :title="t('note.trash')" @click="toTrash"><Icon name="trash" /></button>
        <span v-else></span>
      </footer>

      <input ref="fileInput" type="file" multiple hidden @change="onPick" />
      <div v-if="dragging" class="drop-hint"><Icon name="paperclip" />{{ t('files.dropHere') }}</div>
    </template>
  </main>
</template>
