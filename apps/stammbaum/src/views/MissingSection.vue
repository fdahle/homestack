<script setup lang="ts">
// One list on the "Was fehlt noch?" page. Short lists stay open; the long ones — often
// everyone without a photo — start folded.
const OPEN_UP_TO = 8;

defineProps<{ title: string; count: number }>();
</script>

<template>
  <details class="gap" :open="count <= OPEN_UP_TO">
    <summary>
      <span>{{ title }}</span>
      <span class="badge badge-sm badge-soft badge-primary">{{ count }}</span>
    </summary>
    <slot />
  </details>
</template>
