<script setup>
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { lang, t } from '../i18n.js';
import { isoDate, toDate } from '../lib/dates.js';
import { byToday, byUrgency, isAnytime, isOverdue, onToday } from '../lib/when.js';
import { areaOpenTasks, areas, areaTasks, byDone, inArea, store, today, waitingTasks } from '../store/tasks.js';
import { useShortcut, wide } from '../util.js';
import TopBar from '../kit/components/TopBar.vue';
import AreaSwitch from '../kit/components/AreaSwitch.vue';
import Icon from '../kit/components/Icon.vue';
import SplitView from '../kit/components/SplitView.vue';
import QuickAdd from '../components/QuickAdd.vue';
import TaskRow from '../components/TaskRow.vue';
import SyncState from '../components/SyncState.vue';

// Today: what's past its deadline, what's for today (reminders and deadlines up to today, and
// what's back from waiting), then everything without a date ("Irgendwann"), and what you did
// today. A new task gets no date: it lands under "Irgendwann" unless you give it one. What's
// waiting is behind the link at the bottom. In the area shown. (Which task goes where: lib/when.js)
const route = useRoute();
const router = useRouter();
useShortcut('/', () => router.push({ name: 'lists', query: { search: '' } }));

const forToday = computed(() => areaOpenTasks.value.filter((x) => onToday(x, today.value)).sort(byToday(today.value)));
const overdue = computed(() => forToday.value.filter((x) => isOverdue(x, today.value)));
const todays = computed(() => forToday.value.filter((x) => !isOverdue(x, today.value)));
const anytime = computed(() => areaOpenTasks.value.filter((x) => isAnytime(x, today.value)).sort(byUrgency));
const doneToday = computed(() => areaTasks.value.filter((x) => x.done_at && isoDate(new Date(x.done_at)) === today.value).sort(byDone));
const showDone = ref(false);

// "Irgendwann" folds away; each device remembers it
const remembered = (() => {
  try {
    return localStorage.getItem('todo-anytime') !== 'closed';
  } catch {
    return true;
  }
})();
const showAnytime = ref(remembered);
watch(showAnytime, (value) => {
  try {
    localStorage.setItem('todo-anytime', value ? 'open' : 'closed');
  } catch {
    // remembered for this visit only
  }
});

const dateLine = computed(() => new Intl.DateTimeFormat(lang.value, { weekday: 'long', day: 'numeric', month: 'long' }).format(toDate(today.value)));
const link = (task) => ({ name: 'today-task', params: { id: task.id } });
const visible = (task) => inArea(task) && (onToday(task, today.value) || isAnytime(task, today.value));
const empty = computed(() => !forToday.value.length && !anytime.value.length);
</script>

<template>
  <SplitView>
    <TopBar :title="t('today.title')">
      <SyncState />
      <button class="icon-btn" :aria-label="t('lists.search')" :title="`${t('lists.search')} (/)`" @click="router.push({ name: 'lists', query: { search: '' } })"><Icon name="search" /></button>
    </TopBar>
    <main>
      <AreaSwitch v-if="!wide" class="page-areas" :areas="areas" />
      <p class="date-line muted">{{ dateLine }}</p>
      <QuickAdd :visible="visible" />

      <p v-if="!store.ready" class="muted center">{{ t('task.loading') }}</p>
      <template v-else>
        <section v-if="overdue.length" class="task-section">
          <h2 class="section overdue-title">{{ t('today.overdue') }} <span class="count">{{ overdue.length }}</span></h2>
          <div class="tasks">
            <TaskRow v-for="task in overdue" :key="task.id" :task="task" :to="link(task)" :selected="route.params.id === task.id" :day="today" show-list />
          </div>
        </section>

        <section class="task-section">
          <h2 v-if="overdue.length || todays.length" class="section">{{ t('when.today') }} <span class="count">{{ todays.length }}</span></h2>
          <div v-if="todays.length" class="tasks">
            <TaskRow v-for="task in todays" :key="task.id" :task="task" :to="link(task)" :selected="route.params.id === task.id" :day="today" show-list />
          </div>
          <div v-else-if="empty" class="empty small-empty">
            <img src="/icon.svg" alt="" width="56" height="56" />
            <p>{{ store.tasks.size ? t('today.empty') : wide ? t('today.emptyFirst') : t('today.emptyFirstPhone') }}</p>
          </div>
        </section>

        <section v-if="anytime.length" class="task-section">
          <button class="section done-toggle" :aria-expanded="showAnytime" @click="showAnytime = !showAnytime">
            <Icon :name="showAnytime ? 'chevron-down' : 'chevron-right'" />{{ t('today.anytime') }} <span class="count">{{ anytime.length }}</span>
          </button>
          <div v-if="showAnytime" class="tasks">
            <TaskRow v-for="task in anytime" :key="task.id" :task="task" :to="link(task)" :selected="route.params.id === task.id" show-list />
          </div>
        </section>

        <section v-if="doneToday.length" class="task-section">
          <button class="section done-toggle" :aria-expanded="showDone" @click="showDone = !showDone">
            <Icon :name="showDone ? 'chevron-down' : 'chevron-right'" />{{ t('today.doneToday', { n: doneToday.length }) }}
          </button>
          <div v-if="showDone" class="tasks">
            <TaskRow v-for="task in doneToday" :key="task.id" :task="task" :to="link(task)" :selected="route.params.id === task.id" :day="today" />
          </div>
        </section>

        <RouterLink v-if="waitingTasks.length" to="/waiting" class="section done-toggle waiting-link">
          <Icon name="hourglass" />{{ t('today.waiting', { n: waitingTasks.length }) }}<Icon name="chevron-right" />
        </RouterLink>
      </template>
    </main>
  </SplitView>
</template>
