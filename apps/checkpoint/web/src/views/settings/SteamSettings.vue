<script setup>
import { computed } from 'vue';
import { t } from '../../i18n.js';
import { hasText, relativeDay } from '../../util.js';
import { settings } from '../../settings.js';
import TopBar from '../../kit/components/TopBar.vue';
import Icon from '../../kit/components/Icon.vue';

// Steam: the last sync, how often, and the way to the games waiting to come in
const steam = computed(() => settings.value?.steam);
</script>

<template>
  <TopBar :title="t('steam.title')" back="/settings" />
  <main>
    <section v-if="steam" class="card form">
      <template v-if="steam.configured">
        <p v-if="steam.last?.ok" class="ok"><Icon name="check" />{{ t('steam.lastSync', { when: relativeDay(steam.last.at), total: steam.last.total }) }}</p>
        <p v-else-if="steam.last" class="info warn-box">{{ hasText(`errors.${steam.last.error}`) ? t(`errors.${steam.last.error}`) : steam.last.message }}</p>
        <p class="muted small">{{ steam.syncHours ? t('steam.howOften', { hours: steam.syncHours }) : t('steam.howManual') }}</p>
        <div class="row-buttons"><RouterLink to="/steam" class="btn"><Icon name="download" />{{ steam.waiting ? t('steam.waiting', { n: steam.waiting }) : t('steam.open') }}</RouterLink></div>
      </template>
      <p v-else class="muted small">{{ t('steam.notConfigured') }}</p>
    </section>
  </main>
</template>
