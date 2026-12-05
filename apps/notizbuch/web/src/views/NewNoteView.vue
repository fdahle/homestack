<script setup>
import { nextTick, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { t } from '../i18n.js';
import { addFiles, areaLabel, createNote, whenReady } from '../store/notes.js';
import { formatSize } from '../lib/files.js';
import { takeSharedFiles } from '../lib/share.js';
import Icon from '../kit/components/Icon.vue';
import { APPS, readHandoff } from '../kit/links.js';
import { handoffToNote } from '../lib/handoff.js';

// /new makes a note and opens it (with ?label=… it starts with that label, else with the
// first label of the area shown).
// /share does the same with what another app shared (the manifest's share_target):
// a page's title, a text, a link, and pictures or files (photos, PDFs: the service worker keeps
// them until this page takes them, lib/share.js).
// /new#hs=… does it with what another homestack app handed over (kit/links.js: To-do's
// "Als Notiz"): title, text, the subtasks as a checklist, a link back.
// Any page can link to /share and /new#hs=…, so what comes with them is a draft first, saved
// only when you say so.
const route = useRoute();
const router = useRouter();

const draft = ref(null);
const sharedFiles = ref([]);
const title = ref('');
const titleInput = ref(null);

const text = (v) => (typeof v === 'string' ? v.trim() : '');

onMounted(async () => {
  await whenReady();
  let fields = {};
  let handedOver = false;
  const handed = route.name === 'new' ? readHandoff(route.hash) : null;
  if (handed) {
    fields = handoffToNote(handed, APPS[handed.from.app]?.name);
    handedOver = true;
  } else if (route.name === 'share') {
    const shareTitle = text(route.query.title);
    let body = text(route.query.text);
    const url = text(route.query.url);
    // Many apps put the link into the text already
    if (url && !body.includes(url)) body = body ? `${body}\n\n${url}` : url;
    fields.title = shareTitle.slice(0, 300);
    fields.body = body.slice(0, 500_000);
    if (route.query.files) sharedFiles.value = await takeSharedFiles().catch(() => []);
    handedOver = Boolean(fields.title || fields.body || sharedFiles.value.length);
  }
  // Without a label asked for, the area shown gives its first one
  const label = text(route.query.label).slice(0, 60) || areaLabel();
  if (!fields.labels?.length && label) fields.labels = [label];
  if (!handedOver) return open(createNote(fields));
  draft.value = fields;
  title.value = fields.title || '';
  await nextTick();
  titleInput.value?.focus();
});

const open = (note) => router.replace({ name: 'notes-note', params: { id: note.id }, query: { new: '' } });
async function save() {
  const note = createNote({ ...draft.value, title: title.value.slice(0, 300) });
  if (sharedFiles.value.length) await addFiles(note.id, sharedFiles.value);
  open(note);
}
const discard = () => router.replace('/');
</script>

<template>
  <main>
    <p v-if="!draft" class="muted center">{{ t('note.loading') }}</p>
    <form v-else class="card handoff" @submit.prevent="save">
      <h2 class="card-title">{{ t('note.handoffTitle') }}</h2>
      <input ref="titleInput" v-model="title" :placeholder="t('note.title')" :aria-label="t('note.title')" maxlength="300" enterkeyhint="done" />
      <p v-if="draft.labels?.length" class="muted">{{ t('note.labels') }}: {{ draft.labels.join(', ') }}</p>
      <p v-if="draft.body" class="handoff-body">{{ draft.body }}</p>
      <ul v-if="sharedFiles.length" class="handoff-files">
        <li v-for="(file, i) in sharedFiles" :key="i"><Icon name="paperclip" /><span class="grow">{{ file.name }}</span><small class="muted">{{ formatSize(file.size) }}</small></li>
      </ul>
      <div class="row-buttons">
        <button type="submit" class="btn primary">{{ t('save') }}</button>
        <button type="button" class="btn subtle" @click="discard">{{ t('note.discard') }}</button>
      </div>
    </form>
  </main>
</template>

<style scoped>
.handoff { max-width: 560px; margin: 16px auto; display: flex; flex-direction: column; gap: 10px; }
.handoff p { margin: 0; }
.handoff-files { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; font-size: 0.9rem; }
.handoff-files li { display: flex; align-items: center; gap: 8px; min-width: 0; }
.handoff-files .grow { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.handoff-files .icon { width: 16px; height: 16px; color: var(--muted); }
.handoff-body { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 16em; overflow: auto; color: var(--muted); font-size: 0.9rem; }
</style>
