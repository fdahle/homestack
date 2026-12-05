<script setup>
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { t } from '../i18n.js';
import { dayHeading } from '../lib/labels.js';
import { byToday, byUrgency, onToday, planDay, upcomingDay } from '../lib/when.js';
import { areaOpenTasks, areas, inArea, store, today } from '../store/tasks.js';
import { useShortcut, wide } from '../util.js';
import TopBar from '../kit/components/TopBar.vue';
import AreaSwitch from '../kit/components/AreaSwitch.vue';
import Icon from '../kit/components/Icon.vue';
import SplitView from '../kit/components/SplitView.vue';
import QuickAdd from '../components/QuickAdd.vue';
import TaskRow from '../components/TaskRow.vue';
import MonthView from '../components/MonthView.vue';
import SyncState from '../components/SyncState.vue';

// What's coming: day by day, or a month to look ahead, each task on the first day it's about
// (its reminder or its deadline, lib/when.js); waiting ones are in "Wartet". In the month, the
// day you pick is the reminder of a new task; in the list a new one gets no date. In the area shown.
const route = useRoute();
const router = useRouter();
useShortcut('/', () => router.push({ name: 'lists', query: { search: '' } }));

const stored = (() => {
  try {
    return localStorage.getItem('todo-upcoming') || 'list';
  } catch {
    return 'list';
  }
})();
const mode = ref(stored);
watch(mode, (value) => {
  try {
    localStorage.setItem('todo-upcoming', value);
  } catch {
    // remembered for this visit only
  }
});

const days = computed(() => {
  const map = new Map();
  for (const task of areaOpenTasks.value) {
    const day = upcomingDay(task, today.value);
    if (!day) continue;
    if (!map.has(day)) map.set(day, []);
    map.get(day).push(task);
  }
  return [...map].sort((a, b) => a[0].localeCompare(b[0])).map(([date, tasks]) => ({ date, tasks: tasks.sort(byUrgency) }));
});

const month = ref(`${today.value.slice(0, 7)}-01`);
const selected = ref(today.value);
// The day picked: its tasks; today's are all of Today's
const dayTasks = computed(() => (selected.value === today.value
  ? areaOpenTasks.value.filter((x) => onToday(x, today.value)).sort(byToday(today.value))
  : areaOpenTasks.value.filter((x) => upcomingDay(x, today.value) === selected.value).sort(byUrgency)));

const defaults = computed(() => (mode.value === 'month' ? { due_date: selected.value } : {}));
const visible = (task) => inArea(task) && (mode.value === 'month' ? planDay(task) === selected.value : Boolean(upcomingDay(task, today.value)));
const link = (task) => ({ name: 'upcoming-task', params: { id: task.id } });
</script>

<template>
  <SplitView>
    <TopBar :title="t('upcoming.title')">
      <SyncState />
      <button class="icon-btn" :aria-label="t('lists.search')" :title="`${t('lists.search')} (/)`" @click="router.push({ name: 'lists', query: { search: '' } })"><Icon name="search" /></button>
    </TopBar>
    <main>
      <AreaSwitch v-if="!wide" class="page-areas" :areas="areas" />
      <div class="segmented wide view-switch" role="tablist">
        <button role="tab" :class="{ active: mode === 'list' }" :aria-selected="mode === 'list'" @click="mode = 'list'">{{ t('upcoming.asList') }}</button>
        <button role="tab" :class="{ active: mode === 'month' }" :aria-selected="mode === 'month'" @click="mode = 'month'">{{ t('upcoming.asMonth') }}</button>
      </div>

      <template v-if="mode === 'month'">
        <MonthView v-model:month="month" :selected="selected" @select="selected = $event" />
        <h2 class="section">{{ dayHeading(selected, today) }}</h2>
      </template>

      <QuickAdd :defaults="defaults" :visible="visible" />

      <p v-if="!store.ready" class="muted center">{{ t('task.loading') }}</p>
      <template v-else-if="mode === 'month'">
        <div v-if="dayTasks.length" class="tasks">
          <TaskRow v-for="task in dayTasks" :key="task.id" :task="task" :to="link(task)" :selected="route.params.id === task.id" :day="selected" show-list />
        </div>
        <p v-else class="muted center">{{ t('upcoming.nothingThatDay') }}</p>
      </template>
      <template v-else>
        <p v-if="!days.length" class="empty">{{ t('upcoming.empty') }}</p>
        <section v-for="day in days" :key="day.date" class="task-section">
          <h2 class="section">{{ dayHeading(day.date, today) }} <span class="count">{{ day.tasks.length }}</span></h2>
          <div class="tasks">
            <TaskRow v-for="task in day.tasks" :key="task.id" :task="task" :to="link(task)" :selected="route.params.id === task.id" :day="day.date" show-list />
          </div>
        </section>
      </template>
    </main>
  </SplitView>
</template>
