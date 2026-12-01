<script setup>
import { online } from '../../api.js';
import TopBar from '../../kit/components/TopBar.vue';
import GarminCard from '../../components/GarminCard.vue';

// Garmin: connect, how the sync is going, disconnect (GarminCard)
</script>

<template>
  <TopBar title="Garmin" back="/settings" />
  <main>
    <GarminCard :online="online" />
  </main>
</template>
