<script setup>
import { onMounted, ref } from 'vue';
import { t } from '../../i18n.js';
import { serverSettings } from '../../util.js';
import TopBar from '../../kit/components/TopBar.vue';
import Icon from '../../kit/components/Icon.vue';

// Where film and series data come from: TMDB (with JustWatch's streaming offers), and the credits
const settings = ref(null);
onMounted(async () => {
  try {
    settings.value = await serverSettings();
  } catch {
    // shown as unknown
  }
});
</script>

<template>
  <TopBar :title="t('settings.tmdb')" back="/einstellungen" />
  <main>
    <section class="card form">
      <p v-if="settings?.tmdb" class="ok"><Icon name="check" />{{ t('settings.tmdbOn', { language: settings.language }) }}</p>
      <p v-else-if="settings && !settings.tmdb" class="info warn-box">{{ t('settings.tmdbOff') }}</p>
      <p class="muted small">
        {{ t('settings.tmdbCredit') }}
        <a href="https://www.themoviedb.org" target="_blank" rel="noopener noreferrer">themoviedb.org</a>
      </p>
      <p class="muted small">{{ t('settings.justwatchCredit') }}</p>
    </section>
  </main>
</template>
