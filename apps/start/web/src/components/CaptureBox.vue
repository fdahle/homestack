<script setup>
import { computed, ref } from 'vue';
import { api } from '../kit/api.js';
import { errorText, relativeDay, showToast } from '../kit/util.js';
import { t } from '../i18n.js';
import Icon from '../kit/components/Icon.vue';

// One line to get something out of your head: Enter makes it a task in To-do (read like To-do's
// own field: "Folien morgen 9 Uhr #Büro", "@Anna" links someone from Contacts), the other buttons
// a note in Notizbuch or an appointment in Calendar ("Zahnarzt Fr 14:30", read by Calendar). In work
// mode they go to your work area or work side (the server adds it from the mode). Only the apps
// set up show. The app answers with its card again (emit update).
const props = defineProps({
  task: Boolean, // To-do answers
  note: Boolean, // Notizbuch answers
  event: Boolean, // Calendar answers
  mode: { type: String, required: true },
});
const ACTION = { todo: 'task', notizbuch: 'note', calendar: 'event' };
const NAME = { todo: 'To-do', notizbuch: 'Notizbuch', calendar: 'Calendar' };
const emit = defineEmits(['update']);

const text = ref('');
const busy = ref('');
const placeholder = computed(() => (props.task && props.note ? t('capture.placeholder') : props.task ? t('capture.placeholderTask') : props.note ? t('capture.placeholderNote') : t('capture.placeholderEvent')));

function added(app, answer) {
  if (app === 'calendar') {
    const a = answer.data.added || {};
    if (!a.start) return t('capture.addedEvent', { when: '' });
    const when = a.all_day ? relativeDay(a.start) : `${relativeDay(a.start.slice(0, 10))}, ${a.start.slice(11, 16)}`;
    return t('capture.addedEvent', { when });
  }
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
    const answer = await api(`/today/${app}/${ACTION[app]}`, { method: 'POST', body: { text: clean, mode: props.mode } });
    emit('update', app, answer.data);
    if (text.value.trim() === clean) text.value = '';
    showToast(added(app, answer));
  } catch (err) {
    showToast(err?.code === 'unreachable' ? t('errors.unreachableApp', { app: NAME[app] }) : errorText(err));
  } finally {
    busy.value = '';
  }
}

// Enter: a task if To-do is there, else a note, else an appointment
const primary = computed(() => (props.task ? 'todo' : props.note ? 'notizbuch' : 'calendar'));
</script>

<template>
  <form class="capture card" :aria-label="t('capture.label')" @submit.prevent="send(primary)">
    <input v-model="text" type="text" :placeholder="placeholder" :aria-label="t('capture.label')" maxlength="500" enterkeyhint="done" :disabled="Boolean(busy)" />
    <button v-if="task" type="submit" class="btn primary small" :disabled="!text.trim() || Boolean(busy)">
      <Icon name="check" />{{ t('capture.task') }}
    </button>
    <button v-if="note" type="button" class="btn small" :class="{ primary: primary === 'notizbuch' }" :disabled="!text.trim() || Boolean(busy)" @click="send('notizbuch')">
      <Icon name="note" />{{ t('capture.note') }}
    </button>
    <button v-if="event" type="button" class="btn small" :class="{ primary: primary === 'calendar' }" :title="t('capture.eventHint')" :disabled="!text.trim() || Boolean(busy)" @click="send('calendar')">
      <Icon name="calendar" />{{ t('capture.event') }}
    </button>
  </form>
  <p v-if="task && text.trim()" class="capture-hint muted small">{{ t('capture.hint') }}</p>
</template>
