<script setup>
import { computed } from 'vue';
import { t } from './i18n.js';
import AppShell from './kit/components/AppShell.vue';

// One page, the calendar; the settings in the top bar (like Start)
const tabs = computed(() => [{ to: '/', name: 'calendar', icon: 'calendar', label: t('nav.calendar') }]);
const extras = computed(() => [{ to: '/settings', name: 'settings', icon: 'gear', label: t('nav.settings') }]);
</script>

<template>
  <AppShell name="Calendar" :tabs="tabs" :extras="extras" />
</template>
