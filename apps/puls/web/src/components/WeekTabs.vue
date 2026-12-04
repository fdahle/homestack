<script setup>
import { t } from '../i18n.js';

// The Woche tab's three pages: the week, the trends over months, the body measurements
const VIEWS = [
  { name: 'week', to: '/week' },
  { name: 'trends', to: '/trends' },
  { name: 'body', to: '/body' },
];
</script>

<template>
  <nav class="segmented wide week-tabs" :aria-label="t('nav.week')">
    <RouterLink v-for="v in VIEWS" :key="v.name" :to="v.to" :class="{ active: $route.name === v.name }" :aria-current="$route.name === v.name ? 'page' : null">
      {{ t(`views.${v.name}`) }}
    </RouterLink>
  </nav>
</template>
