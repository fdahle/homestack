<script setup>
import { t } from '../../i18n.js';
import { settings } from '../../settings.js';
import TopBar from '../../kit/components/TopBar.vue';
import Icon from '../../kit/components/Icon.vue';

// Where game data and covers come from: IGDB, when its keys are set
</script>

<template>
  <TopBar :title="t('settings.igdb')" back="/settings" />
  <main>
    <section class="card form">
      <p v-if="settings?.igdb" class="ok"><Icon name="check" />{{ t('settings.igdbOn') }}</p>
      <p v-else-if="settings?.igdb === false" class="info warn-box">{{ t('settings.igdbOff') }}</p>
      <p class="muted small">{{ t('settings.igdbCredit') }}</p>
    </section>
  </main>
</template>
