<script setup>
import { computed } from 'vue';
import { api } from '../../api.js';
import { t } from '../../i18n.js';
import { errorText, showToast } from '../../util.js';
import { settings } from '../../settings.js';
import TopBar from '../../kit/components/TopBar.vue';
import Icon from '../../kit/components/Icon.vue';

// The calendar feed: plans and birthdays at a secret address, subscribe, a new address
const icsUrl = computed(() => (settings.value ? `${location.origin}${settings.value.icsPath}` : ''));
const webcalUrl = computed(() => icsUrl.value.replace(/^https?:/, 'webcal:'));

async function copyIcs() {
  try {
    await navigator.clipboard.writeText(icsUrl.value);
    showToast(t('settings.copied'));
  } catch {
    showToast(errorText(null));
  }
}

async function newIcsUrl() {
  if (!confirm(t('settings.icsRenewConfirm'))) return;
  settings.value = await api('/settings/ics-token', { method: 'POST' });
}
</script>

<template>
  <TopBar :title="t('settings.calendar')" back="/settings" />
  <main>
    <section v-if="settings" class="card form">
      <p class="muted small">{{ t('settings.calendarHint') }}</p>
      <input :value="icsUrl" readonly @focus="$event.target.select()" />
      <div class="row-buttons">
        <button class="btn small" @click="copyIcs"><Icon name="copy" /> {{ t('settings.copy') }}</button>
        <a class="btn small" :href="webcalUrl"><Icon name="calendar" /> {{ t('settings.subscribe') }}</a>
        <button class="btn small subtle" @click="newIcsUrl"><Icon name="refresh" /> {{ t('settings.icsRenew') }}</button>
      </div>
    </section>
  </main>
</template>
