<script setup>
import { computed } from 'vue';
import { t } from '../i18n.js';
import { estimate, isEstimating, store } from '../store/puls.js';
import Icon from '../kit/components/Icon.vue';

// One meal in the day: its quality as a dot, what you wrote, the numbers (or where the
// estimate stands). Opens the meal.
const props = defineProps({ meal: Object, to: Object, selected: Boolean });

const status = computed(() => {
  const m = props.meal;
  if (isEstimating(m.id)) return { text: t('meal.estimating'), cls: 'busy' };
  if (m.kcal != null) return null;
  if (m.estimate === 'failed') return { text: t('meal.notEstimated'), cls: 'warn', retry: true };
  if (!store.settings.ai) return { text: t('meal.noNumbers'), cls: 'muted' };
  return { text: t('meal.waiting'), cls: 'muted' };
});
</script>

<template>
  <div class="meal-row" :class="{ selected }">
    <RouterLink :to="to" class="meal-main">
      <span class="q-dot" :class="`q-${meal.quality || 'none'}`" :title="meal.quality ? t(`quality.${meal.quality}`) : ''"></span>
      <span class="meal-text">{{ meal.text }}</span>
      <span v-if="!status" class="meal-numbers">
        <strong>{{ meal.kcal }}</strong> kcal<span class="sep">·</span>{{ meal.protein ?? '–' }} g
      </span>
      <span v-else class="meal-status" :class="status.cls">
        <Icon v-if="status.cls === 'busy'" name="sparkle" />{{ status.text }}
      </span>
    </RouterLink>
    <button v-if="status?.retry" class="icon-btn small-btn" :aria-label="t('meal.retry')" :title="t('meal.retry')" @click="estimate(meal.id, { force: true })">
      <Icon name="refresh" />
    </button>
  </div>
</template>
