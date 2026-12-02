<script setup>
import { t } from '../i18n.js';

// Number fields for values of a food label (lib/food.js NUTRIENTS), in two columns: kcal whole,
// the grams with one decimal. "davon …" (sat_fat, sugar) is set in under what it's part of.
// Emits set(key, value) with the field's text; empty means unknown.
defineProps({
  values: { type: Object, required: true },
  keys: { type: Array, required: true },
});
defineEmits(['set']);

const SUB = ['sat_fat', 'sugar'];
const label = (k) => (k === 'kcal' ? t('nutrients.kcal') : `${t(`nutrients.${k}`)} (g)`);
</script>

<template>
  <div class="nutrient-fields">
    <label v-for="k in keys" :key="k" :class="{ sub: SUB.includes(k) }">
      <span>{{ label(k) }}</span>
      <input
        type="number" inputmode="decimal" min="0" :max="k === 'kcal' ? 20000 : 2000" :step="k === 'kcal' ? 1 : 0.1"
        :value="values[k] ?? ''" @change="$emit('set', k, $event.target.value)"
      />
    </label>
  </div>
</template>
