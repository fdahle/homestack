<script setup>
import { computed } from 'vue';
import { t } from './i18n.js';
import AppShell from './kit/components/AppShell.vue';

// Heute (the day at a glance), Essen, Training and Woche (the week, the trends, the body) as tabs; the
// settings at the end of the bar on a computer, behind the gear on Heute on the phone.
const tabs = computed(() => [
  { to: '/', name: 'today', icon: 'sun', label: t('nav.today') },
  { to: '/food', name: 'food', icon: 'plate', label: t('nav.food'), also: ['meal'] },
  { to: '/training', name: 'training', icon: 'dumbbell', label: t('nav.training'), also: ['session'] },
  { to: '/week', name: 'week', icon: 'chart', label: t('nav.week'), also: ['trends', 'body'] },
]);
const extras = computed(() => [{ to: '/settings', name: 'settings', icon: 'gear', label: t('nav.settings') }]);
</script>

<template>
  <AppShell name="Puls" :tabs="tabs" :extras="extras" />
</template>
