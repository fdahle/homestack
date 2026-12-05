<!-- Copied from kit/web/components/SettingsGroup.vue by kit/sync.mjs. Change it there, not here. -->
<script setup>
// A group of settings (SettingsRow) under a small heading, in one card, with an optional note below.
defineProps({ title: String, note: String });
</script>

<template>
  <section class="set-group">
    <h2 v-if="title" class="set-title">{{ title }}</h2>
    <div class="set-list"><slot /></div>
    <p v-if="note" class="set-note">{{ note }}</p>
  </section>
</template>
