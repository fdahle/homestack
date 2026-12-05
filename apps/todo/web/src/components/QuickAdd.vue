<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { t } from '../i18n.js';
import { showToast, useShortcut, wide } from '../util.js';
import { addDays, nextWeekday } from '../lib/dates.js';
import { dayLabel, repeatLabel, timeLabel } from '../lib/labels.js';
import { parseQuick } from '../lib/quick.js';
import { addTask, areaListId, lists, today } from '../store/tasks.js';
import { friendList, handles } from '../store/people.js';
import { mentionAt, suggestPeople } from '../lib/people.js';
import Icon from '../kit/components/Icon.vue';
import DropMenu from './DropMenu.vue';
import PeopleMenu from './PeopleMenu.vue';

// The one field to add a task: type, Enter, done, and the field is ready for the next one.
// Dates, times, deadlines, priority, list, repeats and friends can be typed into the text
// ("morgen 9 Uhr bis Freitag !! #Haushalt @Anna"; "@" offers your friends from Contacts, when
// it's linked) or set with the buttons. A task gets no date unless you give it one.
// `defaults` come from the page (a list: that list; a day picked in the month: that day);
// with an area shown, a task goes to the area's first list unless the page names one.
// `visible(task)`: whether the page shows the new task; if not, a toast says where it went.
// On a computer the field sits at the top of the page. On the phone it's a + at the bottom
// right that opens the field as a sheet on top of the keyboard; it stays open for the next
// task until you close it (outside, Escape, or Enter on an empty field).
const props = defineProps({
  defaults: { type: Object, default: () => ({}) },
  visible: { type: Function, default: () => true },
});
const emit = defineEmits(['added']);

const text = ref('');
const skip = ref([]);
const manual = ref({}); // set with the buttons; wins over the text
const form = ref(null);
const input = ref(null);

const parsed = computed(() => parseQuick(text.value, { today: today.value, lists: lists.value, skip: skip.value, people: friendList.value }));
const fields = computed(() => ({ ...(areaListId.value && { list_id: areaListId.value }), ...props.defaults, ...parsed.value.fields, ...manual.value }));

watch(text, (value) => {
  if (!value.trim()) skip.value = [];
});

// --- the sheet on the phone ---

const sheet = computed(() => !wide.value);
const sheetOpen = ref(false);

// Where the keyboard starts, from the bottom of the window (0 without one)
function placeSheet() {
  const vv = window.visualViewport;
  if (!vv || !form.value) return;
  const covered = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
  form.value.style.setProperty('--keyboard', `${covered}px`);
}

function openSheet() {
  sheetOpen.value = true;
  // Right away, inside the tap: a phone only brings up the keyboard for a focus it can tie to
  // the tap (the sheet waits below the screen, so the field can take it before Vue shows it)
  if (form.value) form.value.inert = false;
  input.value?.focus();
}

function closeSheet() {
  sheetOpen.value = false;
  input.value?.blur();
}

watch(sheetOpen, (value) => {
  const vv = window.visualViewport;
  if (!vv) return;
  const method = value ? 'addEventListener' : 'removeEventListener';
  vv[method]('resize', placeSheet);
  vv[method]('scroll', placeSheet);
  if (value) placeSheet();
});
watch(sheet, (value) => {
  if (!value) sheetOpen.value = false;
});
onBeforeUnmount(() => (sheetOpen.value = false));

// --- "@An…": the friends to pick from, under the field ---

const caret = ref(0);
const active = ref(0);
const mention = computed(() => (friendList.value.length && caret.value >= 0 ? mentionAt(text.value, caret.value) : null));
const suggestions = computed(() => (mention.value ? suggestPeople(mention.value.word, friendList.value) : []));
watch(() => mention.value?.word, () => (active.value = 0));
const trackCaret = () => (caret.value = input.value?.selectionStart ?? text.value.length);

function pickPerson(person) {
  const m = mention.value;
  if (!m) return;
  const handle = handles.value.get(person.id) || person.name.replace(/\s+/g, '');
  const after = text.value.slice(caret.value).replace(/^[\p{L}\p{N}_.-]*/u, '');
  const before = `${text.value.slice(0, m.start)}@${handle} `;
  text.value = before + after.replace(/^\s+/, '');
  caret.value = before.length;
  requestAnimationFrame(() => input.value?.setSelectionRange(before.length, before.length));
  input.value?.focus();
}

function onKey(event) {
  if (!suggestions.value.length) return;
  const n = suggestions.value.length;
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    active.value = (active.value + (event.key === 'ArrowDown' ? 1 : n - 1)) % n;
  } else if (event.key === 'Enter' || event.key === 'Tab') {
    event.preventDefault();
    pickPerson(suggestions.value[active.value]);
  }
}

function onEscape(event) {
  text.value = '';
  if (sheet.value) closeSheet();
  else event.target.blur();
}

function add() {
  const title = parsed.value.title;
  if (!title) {
    // Enter on an empty field closes the sheet
    if (sheet.value && !text.value.trim()) closeSheet();
    return;
  }
  const task = addTask({ ...fields.value, title });
  emit('added', task);
  if (!props.visible(task)) {
    const when = task.due_date ? dayLabel(task.due_date, today.value) : lists.value.find((l) => l.id === task.list_id)?.name || t('lists.inbox');
    showToast(t('quick.addedFor', { when }));
  }
  text.value = '';
  manual.value = {};
  skip.value = [];
  input.value?.focus();
}

function set(key, value, close) {
  manual.value = { ...manual.value, [key]: value };
  close?.();
  input.value?.focus();
}

function pickDate(event, key, close) {
  if (event.target.value) set(key, event.target.value, close);
}

function dismissChip(chip) {
  const key = chip.kind === 'person' ? `person:${chip.person.id}` : chip.kind;
  if (!skip.value.includes(key)) skip.value = [...skip.value, key];
}

// The chips: what the text says, plus what the buttons set
const dateText = computed(() => {
  const f = fields.value;
  if (!f.due_date) return '';
  return [dayLabel(f.due_date, today.value), f.due_time && timeLabel(f.due_time)].filter(Boolean).join(' ');
});
const listName = computed(() => lists.value.find((l) => l.id === fields.value.list_id)?.name);
const hasChip = (kind) => parsed.value.chips.some((c) => c.kind === kind);

const CHIP_TEXT = {
  date: (c) => dayLabel(c.due_date, today.value),
  time: (c) => timeLabel(c.due_time),
  deadline: (c) => t('deadline.by', { day: dayLabel(c.deadline, today.value) }),
  priority: (c) => t(`priority.${c.priority}`),
  list: (c) => c.listName,
  repeat: (c) => repeatLabel(c.repeat),
  person: (c) => c.person.name,
};
const CHIP_ICON = { date: 'bell', time: 'clock', deadline: 'flag', priority: 'priority', list: 'lists', repeat: 'repeat', person: 'person' };

const QUICK_DAYS = computed(() => [
  { key: 'today', icon: 'sun', date: today.value },
  { key: 'tomorrow', icon: 'forward', date: addDays(today.value, 1) },
  { key: 'weekend', icon: 'calendar', date: nextWeekday(today.value, 6, true) },
  { key: 'nextWeek', icon: 'calendar', date: nextWeekday(today.value, 1) },
]);

useShortcut('n', () => (sheet.value ? openSheet() : input.value?.focus()));
defineExpose({ focus: () => (sheet.value ? openSheet() : input.value?.focus()) });
</script>

<template>
  <button v-if="sheet && !sheetOpen" type="button" class="fab" :aria-label="t('quick.open')" :title="t('quick.open')" @click="openSheet"><Icon name="plus" /></button>
  <div v-if="sheet && sheetOpen" class="sheet-backdrop" @click="closeSheet"></div>

  <form
    ref="form"
    class="quick-add"
    :class="{ typing: text, sheet, open: sheetOpen }"
    :inert="sheet && !sheetOpen"
    @submit.prevent="add"
  >
    <div class="quick-line">
      <Icon name="plus" class="quick-plus" />
      <input
        ref="input"
        v-model="text"
        :placeholder="t('quick.placeholder')"
        :aria-label="t('quick.placeholder')"
        enterkeyhint="done"
        autocomplete="off"
        maxlength="500"
        @keydown="onKey"
        @keydown.esc="onEscape"
        @input="trackCaret"
        @keyup="trackCaret"
        @click="trackCaret"
        @blur="caret = -1"
        @focus="trackCaret"
      />
      <kbd v-if="!text && !sheet" class="desktop-only">N</kbd>
      <button v-if="text" class="btn small primary">{{ t('quick.add') }}</button>
      <button v-else-if="sheet" type="button" class="icon-btn" :aria-label="t('quick.close')" :title="t('quick.close')" @mousedown.prevent @click="closeSheet"><Icon name="close" /></button>
    </div>

    <PeopleMenu :people="suggestions" :active="active" @pick="pickPerson" />

    <div v-if="text" class="quick-tools">
      <button
        v-for="chip in parsed.chips"
        :key="chip.kind + (chip.person?.id ?? '')"
        type="button"
        class="chip parsed"
        :class="chip.kind === 'priority' && `p${chip.priority}`"
        :title="t('quick.keepText', { text: chip.text })"
        @mousedown.prevent
        @click="dismissChip(chip)"
      >
        <Icon :name="CHIP_ICON[chip.kind]" />{{ CHIP_TEXT[chip.kind](chip) }}<Icon name="close" class="x" />
      </button>

      <DropMenu v-if="!hasChip('date')" :label="t('quick.date')" :active="Boolean(fields.due_date)">
        <template #button><Icon name="bell" />{{ dateText || t('quick.date') }}</template>
        <template #default="{ close }">
          <button v-for="q in QUICK_DAYS" :key="q.key" type="button" @click="set('due_date', q.date, close)"><Icon :name="q.icon" />{{ t(`when.${q.key}`) }}</button>
          <label class="menu-date"><span>{{ t('when.pick') }}</span><input type="date" :value="fields.due_date || ''" @change="pickDate($event, 'due_date', close)" /></label>
          <button type="button" @click="set('due_date', null, close)"><Icon name="close" />{{ t('when.none') }}</button>
        </template>
      </DropMenu>

      <DropMenu v-if="!hasChip('deadline')" :label="t('quick.deadline')" :active="Boolean(fields.deadline)">
        <template #button><Icon name="flag" />{{ fields.deadline ? t('deadline.by', { day: dayLabel(fields.deadline, today) }) : t('quick.deadline') }}</template>
        <template #default="{ close }">
          <button v-for="q in QUICK_DAYS" :key="q.key" type="button" @click="set('deadline', q.date, close)"><Icon :name="q.icon" />{{ t(`when.${q.key}`) }}</button>
          <label class="menu-date"><span>{{ t('when.pick') }}</span><input type="date" :value="fields.deadline || ''" @change="pickDate($event, 'deadline', close)" /></label>
          <button type="button" @click="set('deadline', null, close)"><Icon name="close" />{{ t('when.none') }}</button>
        </template>
      </DropMenu>

      <DropMenu v-if="!hasChip('priority')" :label="t('quick.priority')" :active="Boolean(fields.priority)">
        <template #button><Icon name="priority" :class="`p${fields.priority || 0}`" />{{ fields.priority ? t(`priority.${fields.priority}`) : t('quick.priority') }}</template>
        <template #default="{ close }">
          <button v-for="p in [3, 2, 1, 0]" :key="p" type="button" @click="set('priority', p, close)"><Icon name="priority" :class="`p${p}`" />{{ t(`priority.${p}`) }}</button>
        </template>
      </DropMenu>

      <DropMenu v-if="!hasChip('list')" :label="t('quick.list')" :active="Boolean(fields.list_id)">
        <template #button><Icon name="lists" />{{ listName || t('lists.inbox') }}</template>
        <template #default="{ close }">
          <button type="button" @click="set('list_id', null, close)"><Icon name="inbox" />{{ t('lists.inbox') }}</button>
          <button v-for="l in lists" :key="l.id" type="button" :class="l.color && `c-${l.color}`" @click="set('list_id', l.id, close)"><i class="dot"></i>{{ l.name }}</button>
        </template>
      </DropMenu>
    </div>
  </form>
</template>
