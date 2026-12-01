<script setup>
import { t } from '../../i18n.js';
import { settings } from '../../settings.js';
import TopBar from '../../kit/components/TopBar.vue';
import Icon from '../../kit/components/Icon.vue';

// Where book data and covers come from: Open Library always, Google Books with or without a key
</script>

<template>
  <TopBar :title="t('settings.catalogs')" back="/settings" />
  <main>
    <section v-if="settings" class="card form">
      <p class="ok"><Icon name="check" />{{ t('settings.openLibrary') }}</p>
      <p v-if="settings.google" class="ok"><Icon name="check" />{{ t('settings.googleOn') }}</p>
      <p v-else class="muted small">{{ t('settings.googleOff') }}</p>
      <p class="muted small">{{ t('settings.credit') }}</p>
    </section>
  </main>
</template>
