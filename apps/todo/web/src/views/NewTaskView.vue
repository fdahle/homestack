<script setup>
import { computed, nextTick, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { t } from '../i18n.js';
import { addTask, areaListId, lists, store, whenReady } from '../store/tasks.js';
import { APPS, readHandoff } from '../kit/links.js';
import { handoffToTask } from '../lib/handoff.js';
import { isRealDate } from '../lib/dates.js';

// /new#hs=… : what another homestack app handed over (kit/links.js: Notizbuch's "Als Aufgabe")
// becomes a task and opens, to give it a date. Its checklist is the subtasks, a label names the
// list (else the area's first list), and the note ends with a link back. From Contacts'
// "Aufgabe hinzufügen": an empty task about that friend, starting in its title. From Calendar's
// "Aufgabe in To-do": a follow-up to a meeting, due on its day (?due=). Without
// anything handed over: back to Today.
// Any page can link here, so nothing is saved until you say so: it shows as a draft first.
const route = useRoute();
const router = useRouter();

const draft = ref(null);
const title = ref('');
const titleInput = ref(null);

const listName = computed(() => (draft.value?.list_id ? store.lists.get(draft.value.list_id)?.name : '') || '');
const names = computed(() => (draft.value?.people || []).map((p) => p.name).join(', '));

onMounted(async () => {
  await whenReady();
  const handed = readHandoff(route.hash);
  if (!handed) return router.replace('/');
  const fields = handoffToTask(handed, { lists: lists.value, fallbackList: areaListId.value, appName: APPS[handed.from.app]?.name });
  if (handed.people.length) fields.people = handed.people;
  // Calendar's "Aufgabe in To-do": due on the meeting's day (/new?due=YYYY-MM-DD)
  if (isRealDate(String(route.query.due || ''))) fields.due_date = String(route.query.due);
  draft.value = fields;
  title.value = fields.title;
  await nextTick();
  titleInput.value?.focus();
});

function save() {
  const task = addTask({ ...draft.value, title: title.value.trim().slice(0, 500) });
  router.replace({ name: 'today-task', params: { id: task.id }, query: { new: '' } });
}

const discard = () => router.replace('/');
</script>

<template>
  <main>
    <p v-if="!draft" class="muted center">{{ t('task.loading') }}</p>
    <form v-else class="card handoff" @submit.prevent="save">
      <h2 class="card-title">{{ t('handoff.title') }}</h2>
      <input ref="titleInput" v-model="title" :placeholder="t('quick.placeholder')" :aria-label="t('task.title')" maxlength="500" enterkeyhint="done" />
      <p v-if="listName" class="muted">{{ t('task.list') }}: {{ listName }}</p>
      <p v-if="names" class="muted">{{ t('people.with', { names }) }}</p>
      <ul v-if="draft.subtasks.length" class="handoff-subtasks">
        <li v-for="s in draft.subtasks" :key="s.id" :class="{ done: s.done }">{{ s.title }}</li>
      </ul>
      <p v-if="draft.note" class="handoff-note">{{ draft.note }}</p>
      <div class="row-buttons">
        <button type="submit" class="btn primary">{{ t('quick.add') }}</button>
        <button type="button" class="btn subtle" @click="discard">{{ t('handoff.discard') }}</button>
      </div>
    </form>
  </main>
</template>

<style scoped>
.handoff { max-width: 560px; margin: 16px auto; display: flex; flex-direction: column; gap: 10px; }
.handoff p { margin: 0; }
.handoff-subtasks { margin: 0; padding-left: 1.2em; }
.handoff-subtasks .done { text-decoration: line-through; color: var(--muted); }
.handoff-note { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 12em; overflow: auto; color: var(--muted); font-size: 0.9rem; }
</style>
