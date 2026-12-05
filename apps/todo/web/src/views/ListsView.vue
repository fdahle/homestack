<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { t } from '../i18n.js';
import { useShortcut, wide } from '../util.js';
import { matchesQuery } from '../lib/search.js';
import { addList, areaLists as lists, areas, areaTasks, byUrgency, moveList, openCount, store, waitingTasks } from '../store/tasks.js';
import TopBar from '../kit/components/TopBar.vue';
import AreaSwitch from '../kit/components/AreaSwitch.vue';
import Icon from '../kit/components/Icon.vue';
import SplitView from '../kit/components/SplitView.vue';
import TaskRow from '../components/TaskRow.vue';
import SyncState from '../components/SyncState.vue';

// The inbox, what's waiting and your lists, a field for a new list, and a search across every task.
// With an area shown: its lists and tasks (a new list joins it).
const route = useRoute();
const router = useRouter();
const q = ref('');
const newName = ref('');
const search = ref(null);
const reordering = ref(false);
useShortcut('/', () => search.value?.focus());

async function focusSearchFromQuery() {
  if (route.query.search === undefined) return;
  router.replace({ query: {} });
  await nextTick();
  search.value?.focus();
}
onMounted(focusSearchFromQuery);
watch(() => route.query.search, focusSearchFromQuery);
watch(() => lists.value.length, (n) => {
  if (n <= 1) reordering.value = false;
});

const results = computed(() => {
  if (!q.value.trim()) return [];
  return areaTasks.value
    .filter((x) => matchesQuery(x, q.value))
    .sort((a, b) => Boolean(a.done_at) - Boolean(b.done_at) || byUrgency(a, b))
    .slice(0, 100);
});

function create() {
  const name = newName.value.trim();
  if (!name) return;
  const list = addList(name);
  const area = areas.current.value;
  if (area) areas.update(area.id, { members: [...area.members, list.id] });
  newName.value = '';
  router.push(`/list/${list.id}`);
}

const link = (task) => ({ name: 'lists-task', params: { id: task.id } });
</script>

<template>
  <SplitView>
    <TopBar :title="t('lists.title')">
      <SyncState />
      <button v-if="!q.trim() && lists.length > 1" class="icon-btn" :class="{ on: reordering }" :aria-label="t('lists.reorder')" :title="t('lists.reorder')" :aria-pressed="reordering" @click="reordering = !reordering"><Icon name="sort" /></button>
    </TopBar>
    <main>
      <AreaSwitch v-if="!wide" class="page-areas" :areas="areas" />
      <div class="search-box">
        <Icon name="search" />
        <input ref="search" v-model="q" type="search" :placeholder="t('lists.search')" :aria-label="t('lists.search')" @keydown.esc="q = ''; $event.target.blur()" />
        <kbd v-if="!q" class="desktop-only">/</kbd>
      </div>

      <template v-if="q.trim()">
        <div v-if="results.length" class="tasks">
          <TaskRow v-for="task in results" :key="task.id" :task="task" :to="link(task)" :selected="route.params.id === task.id" show-list />
        </div>
        <p v-else class="empty">{{ t('lists.noMatch') }}</p>
      </template>

      <template v-else-if="store.ready">
        <nav class="list-cards">
          <RouterLink to="/list/inbox" class="list-card">
            <Icon name="inbox" />
            <span class="grow"><strong>{{ t('lists.inbox') }}</strong><small class="muted">{{ t('lists.inboxHint') }}</small></span>
            <span class="count">{{ openCount.get(null) || '' }}</span>
            <Icon name="forward" class="muted" />
          </RouterLink>
          <RouterLink to="/waiting" class="list-card">
            <Icon name="hourglass" />
            <span class="grow"><strong>{{ t('wait.title') }}</strong><small class="muted">{{ t('wait.short') }}</small></span>
            <span class="count">{{ waitingTasks.length || '' }}</span>
            <Icon name="forward" class="muted" />
          </RouterLink>
          <template v-for="(l, i) in lists" :key="l.id">
            <div v-if="reordering" class="list-card list-card-reorder" :class="l.color && `c-${l.color}`">
              <i class="dot big"></i>
              <span class="grow"><strong>{{ l.name }}</strong></span>
              <span class="reorder-btns">
                <button type="button" class="icon-btn small-btn" :disabled="i === 0" :aria-label="t('lists.moveUp')" :title="t('lists.moveUp')" @click="moveList(l.id, -1, lists)"><Icon name="chevron-up" /></button>
                <button type="button" class="icon-btn small-btn" :disabled="i === lists.length - 1" :aria-label="t('lists.moveDown')" :title="t('lists.moveDown')" @click="moveList(l.id, 1, lists)"><Icon name="chevron-down" /></button>
              </span>
            </div>
            <RouterLink v-else :to="`/list/${l.id}`" class="list-card" :class="l.color && `c-${l.color}`">
              <i class="dot big"></i>
              <span class="grow"><strong>{{ l.name }}</strong></span>
              <span class="count">{{ openCount.get(l.id) || '' }}</span>
              <Icon name="forward" class="muted" />
            </RouterLink>
          </template>
        </nav>
        <form class="new-list" @submit.prevent="create">
          <Icon name="plus" />
          <input v-model="newName" :placeholder="t('lists.newList')" :aria-label="t('lists.newListName')" maxlength="60" enterkeyhint="done" />
          <button v-if="newName.trim()" class="btn small primary">{{ t('save') }}</button>
        </form>
      </template>
    </main>
  </SplitView>
</template>
