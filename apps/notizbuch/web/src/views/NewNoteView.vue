<script setup>
import { nextTick, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { t } from '../i18n.js';
import { areaLabel, createNote, whenReady } from '../store/notes.js';
import { APPS, readHandoff } from '../kit/links.js';
import { handoffToNote } from '../lib/handoff.js';

// /new makes a note and opens it (with ?label=… it starts with that label, else with the
// first label of the area shown).
// /share does the same with what another app shared (the manifest's share_target):
// a page's title, a text, a link.
// /new#hs=… does it with what another homestack app handed over (kit/links.js: To-do's
// "Als Notiz"): title, text, the subtasks as a checklist, a link back.
// Any page can link to /share and /new#hs=…, so what comes with them is a draft first, saved
// only when you say so.
const route = useRoute();
const router = useRouter();

const draft = ref(null);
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
    handedOver = Boolean(fields.title || fields.body);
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
const save = () => open(createNote({ ...draft.value, title: title.value.slice(0, 300) }));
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
.handoff-body { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 16em; overflow: auto; color: var(--muted); font-size: 0.9rem; }
</style>
