<script setup>
import { computed } from 'vue';
import { api } from '../../api.js';
import { t } from '../../i18n.js';
import { errorText, online, showToast } from '../../util.js';
import { store } from '../../store/tasks.js';
import TopBar from '../../kit/components/TopBar.vue';
import Icon from '../../kit/components/Icon.vue';

// The calendar feed: a secret address calendar apps subscribe to, and a new one when it leaked
const icsUrl = computed(() => (store.settings?.icsPath ? `${location.origin}${store.settings.icsPath}` : ''));

async function copyIcs() {
  try {
    await navigator.clipboard.writeText(icsUrl.value);
    showToast(t('settings.copied'));
  } catch {
    showToast(errorText());
  }
}

async function newIcs() {
  if (!confirm(t('settings.newAddressConfirm'))) return;
  try {
    store.settings = await api('/settings/ics-token', { method: 'POST' });
  } catch (err) {
    showToast(errorText(err));
  }
}
</script>

<template>
  <TopBar :title="t('settings.calendar')" back="/settings" />
  <main>
    <section class="card form">
      <p class="muted small">{{ t('settings.calendarHow') }}</p>
      <template v-if="icsUrl && online">
        <input class="ics-url" :value="icsUrl" readonly @focus="$event.target.select()" />
        <div class="row-buttons">
          <button class="btn small" @click="copyIcs"><Icon name="copy" />{{ t('settings.copy') }}</button>
          <button class="btn small subtle" @click="newIcs"><Icon name="refresh" />{{ t('settings.newAddress') }}</button>
        </div>
      </template>
      <p v-else-if="!online" class="warn small">{{ t('settings.offlineOnly') }}</p>
    </section>
  </main>
</template>
