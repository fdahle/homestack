<script setup>
import { onMounted, ref } from 'vue';
import { api, refreshFriends } from '../../api.js';
import { t } from '../../i18n.js';
import { errorText, showToast } from '../../util.js';
import TopBar from '../../kit/components/TopBar.vue';
import Icon from '../../kit/components/Icon.vue';

// Rename or delete circles; deleting a circle keeps every person in it
const circles = ref(null);
const editing = ref(null); // { id, name }

async function load() {
  circles.value = await api('/circles');
}
onMounted(load);

async function save() {
  const c = editing.value;
  if (!c || !c.name.trim()) return;
  try {
    circles.value = await api(`/circles/${c.id}`, { method: 'PATCH', body: { name: c.name } });
    editing.value = null;
    refreshFriends();
    showToast(t('saved'));
  } catch (err) {
    showToast(errorText(err));
  }
}

async function remove(c) {
  if (!confirm(t('settings.circleDeleteConfirm', { name: c.name }))) return;
  try {
    circles.value = await api(`/circles/${c.id}`, { method: 'DELETE' });
    if (editing.value?.id === c.id) editing.value = null;
    refreshFriends();
  } catch (err) {
    showToast(errorText(err));
  }
}
</script>

<template>
  <TopBar :title="t('settings.circles')" back="/settings" />
  <main>
    <section v-if="circles" class="card form">
      <p class="muted small">{{ t('settings.circlesHint') }}</p>
      <ul v-if="circles.length" class="plain-list circle-list">
        <li v-for="c in circles" :key="c.id">
          <form v-if="editing?.id === c.id" class="fact-edit" @submit.prevent="save">
            <input v-model="editing.name" required autofocus />
            <button class="icon-btn" :aria-label="t('save')"><Icon name="check" /></button>
            <button type="button" class="icon-btn" :aria-label="t('cancel')" @click="editing = null"><Icon name="close" /></button>
          </form>
          <template v-else>
            <span class="grow">{{ c.name }} <small class="muted">· {{ c.friends }}</small></span>
            <button class="icon-btn" :aria-label="t('friend.edit')" @click="editing = { id: c.id, name: c.name }"><Icon name="edit" /></button>
            <button class="icon-btn danger" :aria-label="t('delete')" @click="remove(c)"><Icon name="trash" /></button>
          </template>
        </li>
      </ul>
      <p v-else class="muted small">{{ t('settings.circlesEmpty') }}</p>
    </section>
  </main>
</template>
