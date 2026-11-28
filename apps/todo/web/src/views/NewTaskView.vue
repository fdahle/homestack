<script setup>
import { onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { t } from '../i18n.js';
import { addTask, areaListId, lists, whenReady } from '../store/tasks.js';
import { APPS, readHandoff } from '../kit/links.js';
import { handoffToTask } from '../lib/handoff.js';

// /new#hs=… : what another homestack app handed over (kit/links.js: Notizbuch's "Als Aufgabe")
// becomes a task and opens, to give it a date. Its checklist is the subtasks, a label names the
// list (else the area's first list), and the note ends with a link back. From Stammtisch's
// "Aufgabe hinzufügen": an empty task about that friend, starting in its title. Without
// anything handed over: back to Today.
const route = useRoute();
const router = useRouter();

onMounted(async () => {
  await whenReady();
  const handed = readHandoff(route.hash);
  if (!handed) return router.replace('/');
  const fields = handoffToTask(handed, { lists: lists.value, fallbackList: areaListId.value, appName: APPS[handed.from.app]?.name });
  if (handed.people.length) fields.people = handed.people;
  const task = addTask(fields);
  router.replace({ name: 'today-task', params: { id: task.id }, query: { new: '' } });
});
</script>

<template>
  <main><p class="muted center">{{ t('task.loading') }}</p></main>
</template>
