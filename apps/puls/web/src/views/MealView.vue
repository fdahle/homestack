<script setup>
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { t } from '../i18n.js';
import { NUTRIENTS, QUALITY, readNumber, SLOTS } from '../lib/food.js';
import { correctMeal, deleteMeal, estimate, isEstimating, store, updateMeal } from '../store/puls.js';
import TopBar from '../kit/components/TopBar.vue';
import Icon from '../kit/components/Icon.vue';
import NutrientFields from '../components/NutrientFields.vue';

// One meal: what you wrote, Claude's estimate and its parts, and everything to correct by
// hand. Numbers you type win (estimate: manual). Changing the text asks Claude again,
// unless you put the numbers in yourself.
const props = defineProps({ id: String });
const route = useRoute();
const router = useRouter();

const meal = computed(() => {
  const m = store.meals.get(props.id);
  return m && !m.deleted_at ? m : null;
});
const back = computed(() => (route.query.d ? `/food?d=${route.query.d}` : '/food'));
const busy = computed(() => isEstimating(props.id));

function setText(value) {
  const text = value.trim();
  if (!text || text === meal.value.text) return;
  if (meal.value.estimate === 'manual') return updateMeal(props.id, { text });
  updateMeal(props.id, { text, estimate: 'pending' });
  estimate(props.id);
}

// A number field: empty is "unknown"
function setNumber(key, value) {
  const n = value === '' ? null : Math.max(0, Math.round(Number(value)));
  if (Number.isNaN(n) || n === meal.value[key]) return;
  correctMeal(props.id, { [key]: n });
}

// The rest of the label: grams with one decimal, empty is unknown
function setNutrient(key, text) {
  const n = readNumber(text);
  if (n !== undefined && n !== (meal.value[key] ?? null)) correctMeal(props.id, { [key]: n });
}
const MORE = NUTRIENTS.slice(2);

const setQuality = (q) => correctMeal(props.id, { quality: meal.value.quality === q ? null : q });

function remove() {
  deleteMeal(props.id);
  if (window.history.state?.back) router.back();
  else router.replace(back.value);
}

const source = computed(() => {
  const m = meal.value;
  if (busy.value) return t('meal.estimating');
  return { done: t('meal.byClaude'), manual: t('meal.byYou'), foods: t('meal.byFoods'), failed: t('meal.notEstimated'), pending: store.settings.ai ? t('meal.waiting') : t('meal.noNumbers') }[m.estimate];
});
</script>

<template>
  <TopBar :title="''" :back="back" />
  <main v-if="meal" class="meal-page">
    <textarea
      class="meal-title-input" rows="1" :value="meal.text" :aria-label="t('meal.text')" maxlength="1000"
      @change="setText($event.target.value)" @keydown.enter.prevent="$event.target.blur()"
    ></textarea>

    <section class="card meal-estimate">
      <div class="estimate-head">
        <span class="muted small"><Icon :name="{ manual: 'edit', foods: 'plate' }[meal.estimate] || 'sparkle'" />{{ source }}</span>
        <button v-if="store.settings.ai && !busy" class="link-btn small" @click="estimate(meal.id, { force: true })">
          <Icon name="refresh" />{{ t('meal.reestimate') }}
        </button>
      </div>
      <div class="estimate-numbers">
        <label>
          <span>{{ t('meal.kcalLabel') }}</span>
          <input type="number" inputmode="numeric" min="0" max="20000" step="10" :value="meal.kcal ?? ''" @change="setNumber('kcal', $event.target.value)" />
        </label>
        <label>
          <span>{{ t('meal.proteinLabel') }}</span>
          <input type="number" inputmode="numeric" min="0" max="2000" :value="meal.protein ?? ''" @change="setNumber('protein', $event.target.value)" />
        </label>
      </div>
      <div class="segmented wide quality-picker" role="radiogroup" :aria-label="t('meal.quality')">
        <button
          v-for="q in QUALITY" :key="q" type="button" role="radio" :aria-checked="meal.quality === q"
          :class="{ active: meal.quality === q }" @click="setQuality(q)"
        ><span class="q-dot" :class="`q-${q}`"></span>{{ t(`quality.${q}`) }}</button>
      </div>
      <p v-if="meal.quality_note" class="quality-note">{{ meal.quality_note }}</p>
      <details class="more-nutrients">
        <summary>{{ t('meal.more') }}</summary>
        <NutrientFields :values="meal" :keys="MORE" @set="setNutrient" />
      </details>
      <ul v-if="meal.items.length" class="meal-items">
        <li v-for="(it, i) in meal.items" :key="i">
          <span class="grow">{{ it.name }}</span>
          <span class="muted">{{ t('meal.kcal', { n: it.kcal ?? '–' }) }} · {{ it.protein ?? '–' }} g</span>
        </li>
      </ul>
    </section>

    <section class="card form">
      <div class="when-row">
        <label>
          <span>{{ t('meal.date') }}</span>
          <input type="date" :value="meal.date" required @change="$event.target.value && updateMeal(meal.id, { date: $event.target.value })" />
        </label>
        <label>
          <span>{{ t('meal.time') }}</span>
          <input type="time" :value="meal.time || ''" @change="updateMeal(meal.id, { time: $event.target.value || null })" />
        </label>
        <label>
          <span>{{ t('meal.slot') }}</span>
          <select :value="meal.slot" @change="updateMeal(meal.id, { slot: $event.target.value })">
            <option v-for="s in SLOTS" :key="s" :value="s">{{ t(`slots.${s}`) }}</option>
          </select>
        </label>
      </div>
    </section>

    <button class="btn subtle danger-text" @click="remove"><Icon name="trash" />{{ t('meal.delete') }}</button>
  </main>
  <main v-else>
    <p class="muted center">{{ t('meal.gone') }}</p>
  </main>
</template>
