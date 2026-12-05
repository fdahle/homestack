<script setup>
import { useRoute, useRouter } from 'vue-router';
import { t } from '../i18n.js';
import { store, waitingTasks } from '../store/tasks.js';
import { useShortcut } from '../util.js';
import TopBar from '../kit/components/TopBar.vue';
import Icon from '../kit/components/Icon.vue';
import SplitView from '../kit/components/SplitView.vue';
import TaskRow from '../components/TaskRow.vue';
import SyncState from '../components/SyncState.vue';

// Waiting: tasks you can't go on with yet (feedback, a delivery), the first to come back first.
// Until their day they're only here; then they're back on Today. A task waits from its page
// ("Warten"). In the area shown.
const route = useRoute();
const router = useRouter();
useShortcut('/', () => router.push({ name: 'lists', query: { search: '' } }));

const link = (task) => ({ name: 'waiting-task', params: { id: task.id } });
</script>

<template>
  <SplitView>
    <TopBar :title="t('wait.title')" back="/lists">
      <SyncState />
    </TopBar>
    <main>
      <p class="muted waiting-how">{{ t('wait.page') }}</p>
      <p v-if="!store.ready" class="muted center">{{ t('task.loading') }}</p>
      <div v-else-if="waitingTasks.length" class="tasks">
        <TaskRow v-for="task in waitingTasks" :key="task.id" :task="task" :to="link(task)" :selected="route.params.id === task.id" show-list />
      </div>
      <div v-else class="empty small-empty">
        <Icon name="hourglass" class="big-icon" />
        <p>{{ t('wait.empty') }}</p>
      </div>
    </main>
  </SplitView>
</template>
