<script setup>
import { computed } from 'vue';
import { t } from '../../i18n.js';
import { relativeDay, showToast } from '../../util.js';
import { dayLabel } from '../../lib/labels.js';
import { emptyTrash, restoreTask, store, today, trashedTasks } from '../../store/tasks.js';
import TopBar from '../../kit/components/TopBar.vue';
import Icon from '../../kit/components/Icon.vue';

// Recently deleted tasks: retained for TRASH_DAYS before being purged, so anything removed by
// mistake can be brought back here, or cleared for good.
const how = computed(() => {
  const days = store.settings?.trashDays ?? 7;
  return days > 0 ? t('trash.how', { days }) : t('trash.howForever');
});

const listOf = (task) => {
  if (!task.list_id) return null;
  const list = store.lists.get(task.list_id);
  return list && !list.deleted_at ? list : null;
};

function restore(task) {
  restoreTask(task.id);
  showToast(t('trash.restored'));
}

function clearAll() {
  const n = trashedTasks.value.length;
  if (!n) return;
  const prompt = n === 1 ? t('trash.emptyConfirmOne') : t('trash.emptyConfirm', { n });
  if (!confirm(prompt)) return;
  emptyTrash();
  showToast(t('trash.emptied'));
}
</script>

<template>
  <TopBar :title="t('trash.title')" back="/settings">
    <button v-if="trashedTasks.length" class="btn small danger" @click="clearAll"><Icon name="trash" />{{ t('trash.emptyTrash') }}</button>
  </TopBar>
  <main>
    <p class="muted small trash-how">{{ how }}</p>

    <p v-if="!store.ready" class="muted center">{{ t('task.loading') }}</p>
    <p v-else-if="!trashedTasks.length" class="empty">{{ t('trash.empty') }}</p>
    <div v-else class="tasks">
      <div v-for="task in trashedTasks" :key="task.id" class="trash-row">
        <div class="trash-main">
          <span class="task-title">{{ task.title || '…' }}</span>
          <span class="task-meta">
            <span>{{ t('trash.deletedAt', { when: relativeDay(task.deleted_at) }) }}</span>
            <span v-if="task.due_date"><Icon name="calendar" />{{ dayLabel(task.due_date, today) }}</span>
            <span v-if="listOf(task)" class="list-name" :class="listOf(task).color && `c-${listOf(task).color}`"><i class="dot"></i>{{ listOf(task).name }}</span>
          </span>
        </div>
        <button type="button" class="btn small" @click="restore(task)"><Icon name="refresh" />{{ t('trash.restore') }}</button>
      </div>
    </div>
  </main>
</template>
