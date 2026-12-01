<script setup>
import { ref, watch } from 'vue';
import { api } from '../../api.js';
import { t } from '../../i18n.js';
import { showToast } from '../../util.js';
import { settings } from '../../settings.js';
import TopBar from '../../kit/components/TopBar.vue';

// WhatsApp: the names you have in chats, so a shared chat knows which messages are yours
const myNames = ref('');
watch(settings, (s) => s && (myNames.value = s.whatsappMe.join(', ')), { immediate: true });

async function saveMyNames() {
  settings.value = await api('/settings', { method: 'PATCH', body: { whatsappMe: myNames.value.split(',').map((n) => n.trim()).filter(Boolean) } });
  showToast(t('saved'));
}
</script>

<template>
  <TopBar title="WhatsApp" back="/settings" />
  <main>
    <section v-if="settings" class="card form">
      <form @submit.prevent="saveMyNames">
        <label>
          <span>{{ t('settings.myNames') }}</span>
          <input v-model="myNames" :placeholder="t('settings.myNamesPlaceholder')" />
        </label>
        <p class="muted small">{{ t('settings.myNamesHint') }}</p>
        <button class="btn small">{{ t('save') }}</button>
      </form>
    </section>
  </main>
</template>
