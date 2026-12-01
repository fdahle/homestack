<script setup>
import { t } from '../../i18n.js';
import { store } from '../../store/puls.js';
import TopBar from '../../kit/components/TopBar.vue';
import Icon from '../../kit/components/Icon.vue';

// The estimate of a meal by Claude: what goes to Anthropic, and whether it's on
</script>

<template>
  <TopBar :title="t('settings.ai')" back="/settings" />
  <main>
    <section class="card form">
      <p class="muted small">{{ t('settings.aiHow') }}</p>
      <p v-if="store.settings.ai" class="ok small"><Icon name="check" /> {{ t('settings.aiOn') }}</p>
      <p v-else class="warn small">{{ t('settings.aiOff') }}</p>
    </section>
  </main>
</template>
