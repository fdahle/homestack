<script setup>
// The facts about a title: [label, value], the value plain text or a list of { text, to } (facts.js)
defineProps({ facts: { type: Array, required: true } });
</script>

<template>
  <dl class="facts">
    <template v-for="[label, value] in facts" :key="label">
      <dt>{{ label }}</dt>
      <dd v-if="Array.isArray(value)">
        <template v-for="(item, i) in value" :key="i"><RouterLink v-if="item.to" :to="item.to" class="fact-link">{{ item.text }}</RouterLink><template v-else>{{ item.text }}</template><template v-if="i < value.length - 1">, </template></template>
      </dd>
      <dd v-else>{{ value }}</dd>
    </template>
  </dl>
</template>
