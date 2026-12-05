<script setup>
import { computed, ref } from 'vue';
import { t } from '../i18n.js';
import { dayLabel, repeatLabel, timeLabel } from '../lib/labels.js';
import { isBack, isOverdue, isWaiting } from '../lib/when.js';
import { reopenTask, store, tick, today, updateSubtask } from '../store/tasks.js';
import Icon from '../kit/components/Icon.vue';

// One task in a list: the circle to tick it off (its colour is the priority), the title,
// and a line with what else there is: the reminder (bell), the deadline (flag, red once it
// has passed), waiting (hourglass). Subtasks fold open right here.
// day: the day the section is about (Today's, a day in Upcoming); a reminder on that day shows
// only its time.
const props = defineProps({
  task: { type: Object, required: true },
  to: { type: [String, Object], required: true },
  selected: Boolean,
  showList: Boolean,
  day: { type: String, default: null },
});

const done = computed(() => Boolean(props.task.done_at));
const subtasksDone = computed(() => props.task.subtasks.filter((s) => s.done).length);
const remindDay = computed(() => (props.task.due_date && props.task.due_date !== props.day ? dayLabel(props.task.due_date, today.value) : ''));
const overdue = computed(() => isOverdue(props.task, today.value));
const deadlineToday = computed(() => !done.value && props.task.deadline === today.value);
const waiting = computed(() => !done.value && isWaiting(props.task, today.value));
const back = computed(() => !done.value && isBack(props.task, today.value));
const list = computed(() => (props.showList && props.task.list_id ? store.lists.get(props.task.list_id) : null));
// Friends from Contacts: their first names
const people = computed(() => (props.task.people || []).map((p) => p.name.split(/\s+/)[0]).join(', '));
const hasMeta = computed(() => remindDay.value || props.task.due_time || props.task.deadline || waiting.value || back.value || props.task.repeat || props.task.note || list.value || people.value);
const open = ref(false);

function toggle() {
  if (done.value) reopenTask(props.task.id);
  else tick(props.task.id);
}
</script>

<template>
  <div class="task-row" :class="[`p${task.priority}`, { done, selected }]">
    <button
      class="check"
      role="checkbox"
      :aria-checked="done"
      :aria-label="done ? t('task.reopen') : t('task.complete')"
      :title="done ? t('task.reopen') : t('task.complete')"
      @click="toggle"
    >
      <Icon name="check" />
    </button>
    <RouterLink :to="to" class="task-main" :aria-current="selected ? 'page' : undefined">
      <span class="task-title">{{ task.title || '…' }}</span>
      <span v-if="hasMeta" class="task-meta">
        <span v-if="back" class="back"><Icon name="hourglass" />{{ t('wait.back') }}</span>
        <span v-else-if="waiting" :title="t('wait.until', { day: dayLabel(task.wait_until, today) })"><Icon name="hourglass" />{{ t('wait.untilShort', { day: dayLabel(task.wait_until, today) }) }}</span>
        <span v-if="remindDay || task.due_time" :title="t('task.date')"><Icon name="bell" />{{ [remindDay, timeLabel(task.due_time)].filter(Boolean).join(' ') }}</span>
        <span v-if="task.deadline" :class="{ overdue, soon: deadlineToday }" :title="t('deadline.label')"><Icon name="flag" />{{ t('deadline.by', { day: dayLabel(task.deadline, today) }) }}</span>
        <span v-if="task.repeat" :title="repeatLabel(task.repeat)"><Icon name="repeat" /><span class="desktop-only">{{ repeatLabel(task.repeat) }}</span></span>
        <span v-if="task.note" :title="t('task.hasNote')"><Icon name="note" /></span>
        <span v-if="people" class="people-names"><Icon name="person" />{{ people }}</span>
        <span v-if="list" class="list-name" :class="list.color && `c-${list.color}`"><i class="dot"></i>{{ list.name }}</span>
      </span>
    </RouterLink>
    <button
      v-if="task.subtasks.length"
      class="sub-toggle"
      :class="{ open, complete: subtasksDone === task.subtasks.length }"
      :aria-expanded="open"
      :aria-label="t('task.showSubtasks')"
      @click="open = !open"
    >
      {{ subtasksDone }}/{{ task.subtasks.length }}<Icon name="chevron-down" />
    </button>
  </div>
  <ul v-if="open && task.subtasks.length" class="subtasks-inline">
    <li v-for="s in task.subtasks" :key="s.id" :class="{ done: s.done }">
      <label>
        <input type="checkbox" :checked="s.done" @change="updateSubtask(task.id, s.id, { done: $event.target.checked })" />
        <span>{{ s.title }}</span>
      </label>
    </li>
  </ul>
</template>
