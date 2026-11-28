<script setup>
import { t } from '../i18n.js';
import Icon from '../kit/components/Icon.vue';

// The friends to pick from under a field ("@An…" in the quick add, "Person" on a task).
// `active`: the one Enter takes (arrow keys move it, in the field's own key handler).
defineProps({ people: { type: Array, required: true }, active: { type: Number, default: 0 } });
const emit = defineEmits(['pick']);
</script>

<template>
  <ul v-if="people.length" class="people-menu" role="listbox" :aria-label="t('people.pick')">
    <li v-for="(p, i) in people" :key="p.id" role="option" :aria-selected="i === active">
      <button type="button" :class="{ active: i === active }" @mousedown.prevent @click="emit('pick', p)">
        <Icon name="person" /><span class="grow">{{ p.name }}</span><span v-if="p.nickname" class="muted small">{{ p.nickname }}</span>
      </button>
    </li>
  </ul>
</template>
