<script setup>
import { computed, ref } from 'vue';
import { api } from '../kit/api.js';
import { errorText, relativeDay, showToast } from '../kit/util.js';
import { t } from '../i18n.js';
import Icon from '../kit/components/Icon.vue';

// One line to get something out of your head: Enter makes it a task in To-do (read like To-do's
// own field: "Folien morgen 9 Uhr #Büro"), the other button a note in Notizbuch. In work mode
// both go to your work area (the server adds it from the mode). Only the apps set up show.
// The app answers with its card again (emit update).
const props = defineProps({
  task: Boolean, // To-do answers
  note: Boolean, // Notizbuch answers
  mode: { type: String, required: true },
});
const emit = defineEmits(['update']);

const text = ref('');
const busy = ref('');
const placeholder = computed(() => (props.task && props.note ? t('capture.placeholder') : props.task ? t('capture.placeholderTask') : t('capture.placeholderNote')));

function added(app, answer) {
  if (app === 'todo') {
    const a = answer.data.added || {};
    const when = a.due_date ? [relativeDay(a.due_date), a.due_time].filter(Boolean).join(', ') : t('capture.noDate');
    return t('capture.addedTask', { where: [a.list || t('capture.inbox'), when].join(' · ') });
  }
  const label = answer.data.added?.label;
  return label ? t('capture.addedNoteLabel', { label }) : t('capture.addedNote');
}

async function send(app) {
  const clean = text.value.trim();
  if (!clean || busy.value) return;
  busy.value = app;
  try {
    const answer = await api(`/today/${app}/${app === 'todo' ? 'task' : 'note'}`, { method: 'POST', body: { text: clean, mode: props.mode } });
    emit('update', app, answer.data);
    if (text.value.trim() === clean) text.value = '';
    showToast(added(app, answer));
  } catch (err) {
    showToast(err?.code === 'unreachable' ? t('errors.unreachableApp', { app: app === 'todo' ? 'To-do' : 'Notizbuch' }) : errorText(err));
  } finally {
    busy.value = '';
  }
}

// Enter: a task if To-do is there, else a note
const primary = computed(() => (props.task ? 'todo' : 'notizbuch'));
</script>

<template>
  <form class="capture card" :aria-label="t('capture.label')" @submit.prevent="send(primary)">
    <input v-model="text" type="text" :placeholder="placeholder" :aria-label="t('capture.label')" maxlength="500" enterkeyhint="done" :disabled="Boolean(busy)" />
    <button v-if="task" type="submit" class="btn primary small" :disabled="!text.trim() || Boolean(busy)">
      <Icon name="check" />{{ t('capture.task') }}
    </button>
    <button v-if="note" type="button" class="btn small" :class="{ primary: !task }" :disabled="!text.trim() || Boolean(busy)" @click="send('notizbuch')">
      <Icon name="note" />{{ t('capture.note') }}
    </button>
  </form>
  <p v-if="task && text.trim()" class="capture-hint muted small">{{ t('capture.hint') }}</p>
</template>
