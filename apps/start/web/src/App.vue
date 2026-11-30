<script setup>
import { computed } from 'vue';
import { t } from './i18n.js';
import AppShell from './kit/components/AppShell.vue';

// One page, so no tabs to choose between: on the phone the bar at the bottom stays hidden
// (style.css) and the settings sit in the page's top bar; on a computer the bar at the top
// has the name, the other apps and the settings.
const tabs = computed(() => [{ to: '/', name: 'home', icon: 'home', label: t('nav.home') }]);
const extras = computed(() => [{ to: '/settings', name: 'settings', icon: 'gear', label: t('nav.settings') }]);
</script>

<template>
  <AppShell name="Start" :tabs="tabs" :extras="extras" />
</template>
