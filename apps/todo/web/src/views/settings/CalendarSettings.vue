<script setup>
import { computed } from 'vue';
import { api } from '../../api.js';
import { t } from '../../i18n.js';
import { errorText, online, showToast } from '../../util.js';
import { areas, store } from '../../store/tasks.js';
import TopBar from '../../kit/components/TopBar.vue';
import Icon from '../../kit/components/Icon.vue';

// The calendar feed: a secret address calendar apps subscribe to (webcal:// opens the phone's
// calendar app at once), all tasks or one area's, a new address when it leaked, or off.
const icsUrl = computed(() => (store.settings?.icsPath ? `${location.origin}${store.settings.icsPath}` : ''));
const webcal = computed(() => icsUrl.value.replace(/^https?:/, 'webcal:'));

async function copyIcs() {
  try {
    await navigator.clipboard.writeText(icsUrl.value);
    showToast(t('settings.copied'));
  } catch {
    showToast(errorText());
  }
}

async function call(path, init) {
  try {
    store.settings = await api(path, init);
  } catch (err) {
    showToast(errorText(err));
  }
}
function newIcs() {
  if (icsUrl.value && !confirm(t('settings.newAddressConfirm'))) return;
  call('/settings/ics-token', { method: 'POST' });
}
function icsOff() {
  if (confirm(t('settings.icsOffConfirm'))) call('/settings/ics-token', { method: 'DELETE' });
}
const setArea = (id) => call('/settings', { method: 'PATCH', body: { icsArea: id || null } });
</script>

<template>
  <TopBar :title="t('settings.calendar')" back="/settings" />
  <main>
    <section class="card form">
      <p class="muted small">{{ t('settings.calendarHow') }}</p>
      <p v-if="!online" class="warn small">{{ t('settings.offlineOnly') }}</p>
      <template v-else-if="store.settings">
        <template v-if="icsUrl">
          <input class="ics-url" :value="icsUrl" readonly @focus="$event.target.select()" />
          <div class="row-buttons">
            <a class="btn small primary" :href="webcal"><Icon name="calendar" />{{ t('settings.subscribe') }}</a>
            <button class="btn small" @click="copyIcs"><Icon name="copy" />{{ t('settings.copy') }}</button>
            <button class="btn small subtle" @click="newIcs"><Icon name="refresh" />{{ t('settings.newAddress') }}</button>
            <button class="btn small subtle danger" @click="icsOff">{{ t('settings.icsOff') }}</button>
          </div>
          <label v-if="areas.list.value.length">
            <span class="field-label">{{ t('settings.icsArea') }}</span>
            <select :value="store.settings.icsArea || ''" @change="setArea($event.target.value)">
              <option value="">{{ t('settings.icsAreaAll') }}</option>
              <option v-for="a in areas.list.value" :key="a.id" :value="a.id">{{ a.name }}</option>
            </select>
          </label>
        </template>
        <template v-else>
          <p class="muted small">{{ t('settings.icsIsOff') }}</p>
          <div class="row-buttons">
            <button class="btn small primary" @click="newIcs"><Icon name="calendar" />{{ t('settings.icsOn') }}</button>
          </div>
        </template>
      </template>
    </section>
  </main>
</template>
