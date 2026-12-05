<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { lang, t } from '../i18n.js';
import { relativeDay, showToast } from '../util.js';
import { addDays, nextWeekday } from '../lib/dates.js';
import { firstDue } from '../lib/repeat.js';
import { dayLabel } from '../lib/labels.js';
import { isBack, isOverdue, isWaiting } from '../lib/when.js';
import {
  addSubtask, deleteTask, lists, moveSubtask, remove, removeSubtask, reopenTask, store, tick, today, updateSubtask, updateTask, waitUntil,
} from '../store/tasks.js';
import { APPS, appOf, handOff, hasApp } from '../kit/links.js';
import { linksIn, taskToHandoff } from '../lib/handoff.js';
import { suggestPeople } from '../lib/people.js';
import { friendList, friendUrl } from '../store/people.js';
import PeopleMenu from '../components/PeopleMenu.vue';
import TopBar from '../kit/components/TopBar.vue';
import Icon from '../kit/components/Icon.vue';
import RepeatPicker from '../components/RepeatPicker.vue';

// One task, everything editable in place and saved as you go. Subtasks work like a
// checklist: Enter makes the next one, Backspace in an empty one removes it.
const props = defineProps({ id: { type: String, required: true } });
const route = useRoute();
const router = useRouter();

const task = computed(() => store.tasks.get(props.id));
const done = computed(() => Boolean(task.value?.done_at));
const gone = computed(() => store.ready && (!task.value || task.value.deleted_at));
const listPath = computed(() => route.path.replace(/\/task\/[^/]+$/, '') || '/');

// --- typing: title and note are saved a moment after you stop ---

const draft = reactive({ title: task.value?.title ?? '', note: task.value?.note ?? '' });
let timer = null;
function changed() {
  clearTimeout(timer);
  timer = setTimeout(flush, 350);
}
function flush(id = props.id) {
  clearTimeout(timer);
  timer = null;
  const x = store.tasks.get(id);
  if (!x) return;
  const patch = {};
  if (draft.title !== x.title) patch.title = draft.title;
  if (draft.note !== x.note) patch.note = draft.note;
  if (Object.keys(patch).length) updateTask(x.id, patch);
}
watch(() => props.id, (id, prev) => {
  if (prev && timer) flush(prev);
  draft.title = task.value?.title ?? '';
  draft.note = task.value?.note ?? '';
});
watch(() => task.value?.title, (v) => v !== undefined && !timer && (draft.title = v));
watch(() => task.value?.note, (v) => v !== undefined && !timer && (draft.note = v));
onBeforeUnmount(() => flush());

// --- subtasks ---

const subInputs = ref({});
const newSub = ref('');
const newSubInput = ref(null);

async function focusSub(id) {
  await nextTick();
  if (id) subInputs.value[id]?.focus();
  else newSubInput.value?.focus();
}

function addNewSub() {
  const title = newSub.value.trim();
  if (!title) return;
  addSubtask(props.id, title);
  newSub.value = '';
}

function onSubKey(event, sub, index) {
  if (event.key === 'Enter') {
    event.preventDefault();
    const next = addSubtask(props.id, '', sub.id);
    focusSub(next?.id);
  } else if (event.key === 'Backspace' && !event.target.value) {
    event.preventDefault();
    const prev = task.value.subtasks[index - 1];
    removeSubtask(props.id, sub.id);
    focusSub(prev?.id);
  }
}

// --- friends from Contacts on the task ---

const taskPeople = computed(() => (task.value?.people || []).map((p) => ({ ...p, name: friendList.value.find((f) => f.id === p.id)?.name || p.name })));
const showPeople = computed(() => friendList.value.length > 0 || taskPeople.value.length > 0);
const personQuery = ref('');
const personFocus = ref(false);
const personActive = ref(0);
const personSuggestions = computed(() => (personFocus.value
  ? suggestPeople(personQuery.value, friendList.value.filter((f) => !taskPeople.value.some((p) => p.id === f.id)))
  : []));
watch(personQuery, () => (personActive.value = 0));

function addPerson(person) {
  updateTask(props.id, { people: [...(task.value.people || []), { id: person.id, name: person.name }] });
  personQuery.value = '';
}
function removePerson(id) {
  updateTask(props.id, { people: (task.value.people || []).filter((p) => p.id !== id) });
}
function onPersonKey(event) {
  const n = personSuggestions.value.length;
  if (!n) return;
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    personActive.value = (personActive.value + (event.key === 'ArrowDown' ? 1 : n - 1)) % n;
  } else if (event.key === 'Enter') {
    event.preventDefault();
    addPerson(personSuggestions.value[personActive.value]);
  }
}

// A task from another app without a title (Contacts' "Aufgabe hinzufügen") starts in its title.
// Auto-size the title textarea on mount and whenever the loaded task or its title changes so
// multi-line titles never clip to 1 row.
const titleInput = ref(null);
function resizeTitle() {
  const el = titleInput.value;
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight}px`;
}
watch([() => props.id, () => draft.title, titleInput], () => nextTick(resizeTitle), { immediate: true });
onMounted(async () => {
  await nextTick();
  resizeTitle();
  if (route.query.new === undefined) return;
  router.replace({ query: {} });
  if (!task.value?.title) titleInput.value?.focus();
});

// --- the reminder (date, time), the deadline, waiting, repeat ---

function setDate(value) {
  const x = task.value;
  const patch = { due_date: value || null };
  if (!value) {
    patch.due_time = null;
    patch.repeat = null;
  } else if (x.repeat) {
    patch.repeat = x.repeat; // takes its day of the month from the new date
  }
  updateTask(x.id, patch);
}

function setRepeat(rule) {
  const x = task.value;
  const patch = { repeat: rule };
  if (rule && !x.due_date) patch.due_date = firstDue(rule, today.value);
  updateTask(x.id, patch);
}

// A time means a notification then
function setTime(value) {
  updateTask(task.value.id, { due_time: value || null, ...(value && { remind: true }) });
}

const QUICK_DATES = computed(() => [
  { key: 'today', date: today.value },
  { key: 'tomorrow', date: addDays(today.value, 1) },
  { key: 'weekend', date: nextWeekday(today.value, 6, true) },
  { key: 'nextWeek', date: nextWeekday(today.value, 1) },
]);

const overdue = computed(() => Boolean(task.value && isOverdue(task.value, today.value)));
const waiting = computed(() => Boolean(task.value && !done.value && isWaiting(task.value, today.value)));
const back = computed(() => Boolean(task.value && !done.value && isBack(task.value, today.value)));
// "Pop back up in …": a few days ahead
const WAITS = [3, 7, 14];
const waitDate = (days) => addDays(today.value, days);

// --- the rest ---

function toggleDone() {
  flush();
  if (done.value) reopenTask(props.id);
  else {
    const repeating = task.value.repeat && task.value.due_date;
    tick(props.id);
    if (!repeating) close();
  }
}

function del() {
  flush();
  remove(props.id);
  close();
}

// With Notizbuch or Calendar there (HOMESTACK_APPS): hand the task over.
// Notizbuch turns it into a note (and removes it here, with an undo); Calendar opens a new
// appointment on its due day (and time) with the task's text, the task stays here.
function handoffDueText(x) {
  let dueText = '';
  if (x.due_date) {
    const day = new Date(`${x.due_date}T12:00`).toLocaleDateString(lang.value, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
    dueText = t('task.due', { when: x.due_time ? `${day}, ${x.due_time}` : day });
  }
  if (taskPeople.value.length) dueText = [dueText, t('people.with', { names: taskPeople.value.map((p) => p.name).join(', ') })].filter(Boolean).join('\n');
  return dueText;
}

const canNote = computed(() => hasApp('notizbuch'));
function toNote() {
  flush();
  const x = task.value;
  const listName = x.list_id ? store.lists.get(x.list_id)?.name || '' : '';
  if (!handOff('notizbuch', '/new', taskToHandoff(x, { listName, dueText: handoffDueText(x), appNames: Object.values(APPS).map((a) => a.name) }))) return;
  const undo = deleteTask(x.id);
  showToast(t('task.toNoteDone'), { label: t('undo'), run: undo });
  close();
}

const canCalendar = computed(() => hasApp('calendar'));
function toCalendar() {
  flush();
  const x = task.value;
  const listName = x.list_id ? store.lists.get(x.list_id)?.name || '' : '';
  // Calendar opens a new appointment of its own with this (CalendarView: day, time, the text)
  const path = x.due_date ? `/?day=${x.due_date}${x.due_time ? `&time=${x.due_time}` : ''}` : '/';
  const url = `${window.location.origin}/task/${x.id}`;
  handOff('calendar', path, taskToHandoff(x, { listName, dueText: handoffDueText(x), appNames: Object.values(APPS).map((a) => a.name), url }));
}

// The addresses in the note, to open with a tap (the note itself is plain text). One of
// another homestack app is named after it: "In Notizbuch öffnen".
const noteLinks = computed(() => linksIn(draft.note).map((url) => {
  const app = appOf(url);
  let label = url;
  try {
    label = app ? t('task.openIn', { app: app.name }) : new URL(url).host;
  } catch {
    // keep the address
  }
  return { url, label, app: Boolean(app) };
}));

function close() {
  const previous = window.history.state?.back;
  if (previous && previous === listPath.value) router.back();
  else router.push(listPath.value);
}

const stamp = (iso) => {
  const d = new Date(iso);
  return `${relativeDay(iso)}, ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
};
</script>

<template>
  <TopBar :title="''" :back="listPath">
    <button v-if="task && !gone && canCalendar" class="icon-btn" :aria-label="t('task.toCalendar')" :title="t('task.toCalendar')" @click="toCalendar"><Icon name="calendar" /></button>
    <button v-if="task && !gone && canNote" class="icon-btn" :aria-label="t('task.toNote')" :title="t('task.toNote')" @click="toNote"><Icon name="note-slip" /></button>
    <button v-if="task && !gone" class="icon-btn danger" :aria-label="t('task.delete')" :title="t('task.delete')" @click="del"><Icon name="trash" /></button>
  </TopBar>

  <main class="task-page">
    <p v-if="!store.ready" class="muted center">{{ t('task.loading') }}</p>
    <div v-else-if="gone" class="empty">
      <p>{{ t('task.notFound') }}</p>
      <RouterLink :to="listPath" class="btn">{{ t('back') }}</RouterLink>
    </div>

    <template v-else>
      <div class="task-head" :class="[`p${task.priority}`, { done }]">
        <button class="check big" role="checkbox" :aria-checked="done" :aria-label="done ? t('task.reopen') : t('task.complete')" @click="toggleDone"><Icon name="check" /></button>
        <textarea
          ref="titleInput"
          v-model="draft.title"
          class="task-title-input"
          rows="1"
          :placeholder="t('task.title')"
          :aria-label="t('task.title')"
          maxlength="500"
          enterkeyhint="done"
          @input="changed(); resizeTitle()"
          @keydown.enter.prevent="flush(); focusSub(null)"
        ></textarea>
      </div>

      <!-- Subtasks -->
      <ul class="subtask-list">
        <li v-for="(s, i) in task.subtasks" :key="s.id" :class="{ done: s.done }">
          <input type="checkbox" :checked="s.done" :aria-label="s.title" @change="updateSubtask(task.id, s.id, { done: $event.target.checked })" />
          <input
            :ref="(el) => (subInputs[s.id] = el)"
            class="subtask-input"
            :value="s.title"
            maxlength="500"
            enterkeyhint="next"
            @change="updateSubtask(task.id, s.id, { title: $event.target.value })"
            @keydown="onSubKey($event, s, i)"
          />
          <span class="subtask-actions">
            <template v-if="task.subtasks.length > 1">
              <button type="button" class="icon-btn small-btn" :disabled="i === 0" :aria-label="t('task.moveUp')" :title="t('task.moveUp')" @click="moveSubtask(task.id, s.id, -1)"><Icon name="chevron-up" /></button>
              <button type="button" class="icon-btn small-btn" :disabled="i === task.subtasks.length - 1" :aria-label="t('task.moveDown')" :title="t('task.moveDown')" @click="moveSubtask(task.id, s.id, 1)"><Icon name="chevron-down" /></button>
            </template>
            <button type="button" class="icon-btn small-btn" :aria-label="t('task.removeSubtask')" @click="removeSubtask(task.id, s.id)"><Icon name="close" /></button>
          </span>
        </li>
        <li class="add-sub">
          <Icon name="plus" />
          <input ref="newSubInput" v-model="newSub" class="subtask-input" :placeholder="t('task.addSubtask')" :aria-label="t('task.addSubtask')" maxlength="500" enterkeyhint="next" @keydown.enter.prevent="addNewSub" @blur="addNewSub" />
        </li>
      </ul>

      <!-- Reminder, deadline, waiting, repeat, priority, list, note -->
      <div class="fields">
        <div class="field">
          <Icon name="bell" />
          <div class="field-body">
            <span class="field-label">{{ t('task.date') }}</span>
            <div class="date-chips">
              <button v-for="q in QUICK_DATES" :key="q.key" class="chip" :class="{ active: task.due_date === q.date }" @click="setDate(q.date)">{{ t(`when.${q.key}`) }}</button>
            </div>
            <div class="date-row">
              <input type="date" :value="task.due_date || ''" :aria-label="t('task.date')" @change="setDate($event.target.value)" />
              <input v-if="task.due_date" type="time" :value="task.due_time || ''" :aria-label="t('task.time')" @change="setTime($event.target.value)" />
              <button v-if="task.due_date" class="icon-btn" :aria-label="t('task.clear')" :title="t('when.none')" @click="setDate(null)"><Icon name="close" /></button>
            </div>
            <p v-if="!task.due_date" class="field-how muted small">{{ t('task.dateHow') }}</p>
          </div>
        </div>

        <div class="field">
          <Icon name="flag" :class="{ 'overdue-icon': overdue }" />
          <div class="field-body">
            <span class="field-label">{{ t('deadline.label') }}</span>
            <div class="date-row">
              <input type="date" :class="{ overdue }" :value="task.deadline || ''" :aria-label="t('deadline.label')" @change="updateTask(task.id, { deadline: $event.target.value || null })" />
              <button v-if="task.deadline" class="icon-btn" :aria-label="t('task.clear')" :title="t('task.clear')" @click="updateTask(task.id, { deadline: null })"><Icon name="close" /></button>
            </div>
            <p v-if="!task.deadline" class="field-how muted small">{{ t('deadline.how') }}</p>
          </div>
        </div>

        <div v-if="!done" class="field" :class="{ 'wait-on': waiting || back }">
          <Icon name="hourglass" />
          <div class="field-body">
            <span class="field-label">{{ t('wait.label') }}</span>
            <p v-if="waiting" class="wait-state">{{ t('wait.until', { day: dayLabel(task.wait_until, today) }) }}</p>
            <p v-else-if="back" class="wait-state">{{ t('wait.backSince', { day: dayLabel(task.wait_until, today) }) }}</p>
            <div class="date-chips">
              <button v-for="d in WAITS" :key="d" class="chip" :class="{ active: task.wait_until === waitDate(d) }" @click="waitUntil(task.id, waitDate(d))">{{ t(`wait.in${d}`) }}</button>
            </div>
            <div class="date-row">
              <input type="date" :min="waitDate(1)" :value="waiting ? task.wait_until : ''" :aria-label="t('wait.pick')" :title="t('wait.pick')" @change="$event.target.value && waitUntil(task.id, $event.target.value)" />
              <button v-if="waiting || back" class="btn small" @click="waitUntil(task.id, null)"><Icon name="check" />{{ waiting ? t('wait.stop') : t('wait.done') }}</button>
            </div>
            <p v-if="!waiting && !back" class="field-how muted small">{{ t('wait.how') }}</p>
          </div>
        </div>

        <div class="field">
          <Icon name="repeat" />
          <div class="field-body"><RepeatPicker :model-value="task.repeat" :due="task.due_date" @update:model-value="setRepeat" /></div>
        </div>

        <div class="field">
          <Icon name="priority" :class="`p${task.priority}`" />
          <div class="field-body">
            <div class="segmented wide priority-picker" role="radiogroup" :aria-label="t('quick.priority')">
              <button v-for="p in [0, 1, 2, 3]" :key="p" role="radio" :class="[`p${p}`, { active: task.priority === p }]" :aria-checked="task.priority === p" @click="updateTask(task.id, { priority: p })">
                {{ t(`priority.${p}`) }}
              </button>
            </div>
          </div>
        </div>

        <div class="field">
          <Icon name="lists" />
          <div class="field-body">
            <select :value="task.list_id || ''" :aria-label="t('task.list')" @change="updateTask(task.id, { list_id: $event.target.value || null })">
              <option value="">{{ t('lists.inbox') }}</option>
              <option v-for="l in lists" :key="l.id" :value="l.id">{{ l.name }}</option>
            </select>
          </div>
        </div>

        <div v-if="showPeople" class="field">
          <Icon name="person" />
          <div class="field-body">
            <div v-if="taskPeople.length" class="people-chips">
              <span v-for="p in taskPeople" :key="p.id" class="chip person-chip">
                <a v-if="friendUrl(p.id)" :href="friendUrl(p.id)" target="_blank" rel="noopener" :title="t('people.open')">{{ p.name }}</a>
                <span v-else>{{ p.name }}</span>
                <button type="button" class="chip-x" :aria-label="t('people.remove', { name: p.name })" :title="t('people.remove', { name: p.name })" @click="removePerson(p.id)"><Icon name="close" /></button>
              </span>
            </div>
            <div v-if="friendList.length" class="people-add">
              <input
                v-model="personQuery"
                :placeholder="t('people.add')"
                :aria-label="t('people.add')"
                autocomplete="off"
                maxlength="100"
                @focus="personFocus = true"
                @blur="personFocus = false"
                @keydown="onPersonKey"
              />
              <PeopleMenu :people="personSuggestions" :active="personActive" @pick="addPerson" />
            </div>
          </div>
        </div>

        <div class="field">
          <Icon name="note" />
          <div class="field-body">
            <textarea v-model="draft.note" class="note-input" rows="3" :placeholder="t('task.notePlaceholder')" :aria-label="t('task.note')" @input="changed" @blur="flush"></textarea>
            <div v-if="noteLinks.length" class="note-links" :aria-label="t('task.links')">
              <a v-for="l in noteLinks" :key="l.url" :href="l.url" target="_blank" rel="noopener" class="chip" :class="{ 'app-link': l.app }" :title="l.url"><Icon name="external" />{{ l.label }}</a>
            </div>
          </div>
        </div>
      </div>

      <p class="task-dates muted small">
        <span>{{ t('task.created', { when: stamp(task.created_at) }) }}</span>
        <span v-if="task.done_at">{{ t('task.doneAt', { when: stamp(task.done_at) }) }}</span>
      </p>
    </template>
  </main>
</template>
