<script setup>
import { ref } from 'vue';
import { t } from '../../i18n.js';
import { labelCounts, renameLabel } from '../../store/notes.js';
import TopBar from '../../kit/components/TopBar.vue';
import Icon from '../../kit/components/Icon.vue';

// The labels on notes, each with how many: rename one (on all its notes) or take it off them
const editing = ref('');
const newName = ref('');

function startRename(label) {
  editing.value = label;
  newName.value = label;
}

function saveRename() {
  const to = newName.value.trim().replace(/\s+/g, ' ').slice(0, 60);
  if (to && to !== editing.value) renameLabel(editing.value, to);
  editing.value = '';
}

function remove(label, n) {
  if (confirm(t('settings.removeLabelConfirm', { label, n }))) renameLabel(label, '');
}
</script>

<template>
  <TopBar :title="t('settings.labels')" back="/settings" />
  <main>
    <section class="card form">
      <p v-if="!labelCounts.length" class="muted small">{{ t('settings.noLabels') }}</p>
      <ul v-else class="card-list label-list">
        <li v-for="[label, n] in labelCounts" :key="label">
          <form v-if="editing === label" class="label-rename" @submit.prevent="saveRename">
            <input v-model="newName" :aria-label="t('settings.renameTo', { label })" maxlength="60" autofocus @keydown.esc="editing = ''" />
            <button class="btn small primary">{{ t('save') }}</button>
            <button type="button" class="btn small subtle" @click="editing = ''">{{ t('cancel') }}</button>
          </form>
          <template v-else>
            <span class="grow">{{ label }} <small class="muted">{{ n }}</small></span>
            <button class="link-btn small" @click="startRename(label)"><Icon name="edit" />{{ t('settings.rename') }}</button>
            <button class="link-btn small danger" @click="remove(label, n)"><Icon name="close" />{{ t('settings.removeLabel') }}</button>
          </template>
        </li>
      </ul>
    </section>
  </main>
</template>
