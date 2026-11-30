<script setup>
import { computed, ref } from 'vue';
import { t } from '../i18n.js';
import { SLOTS, slotFor, suggest, usual } from '../lib/food.js';
import { addMeal, library, nowTime, store, today } from '../store/puls.js';
import Icon from '../kit/components/Icon.vue';

// One line for a meal: type what you ate and press Enter. While typing, the meals you logged
// before come up (one tap copies their numbers); with the field empty, your usual meals for
// this time of day. The slot follows the clock unless you pick one.
const props = defineProps({ date: { type: String, required: true } });

const text = ref('');
const slot = ref(null);
const active = ref(-1);
const input = ref(null);

const autoSlot = computed(() => slotFor(props.date === today.value ? nowTime() : '12:00'));
const chosenSlot = computed(() => slot.value || autoSlot.value);
const suggestions = computed(() => suggest(library.value, text.value));
const usualMeals = computed(() => usual(library.value, chosenSlot.value));

function log(value) {
  if (!addMeal(value, { date: props.date, slot: slot.value })) return;
  text.value = '';
  active.value = -1;
  slot.value = null;
  input.value?.focus();
}

function submit() {
  const picked = suggestions.value[active.value];
  log(picked ? picked.text : text.value);
}

function key(event) {
  const n = suggestions.value.length;
  if (!n) return;
  if (event.key === 'ArrowDown') active.value = (active.value + 1) % n;
  else if (event.key === 'ArrowUp') active.value = (active.value - 1 + n) % n;
  else if (event.key === 'Escape') active.value = -1;
  else return;
  event.preventDefault();
}
</script>

<template>
  <form class="meal-input" @submit.prevent="submit">
    <div class="meal-line">
      <Icon name="plus" class="meal-plus" />
      <input
        ref="input" v-model="text" :placeholder="t('meal.placeholder')" :aria-label="t('meal.placeholder')"
        autocomplete="off" enterkeyhint="done" maxlength="1000" @keydown="key" @input="active = -1"
      />
      <select v-model="slot" class="slot-select" :aria-label="t('meal.slot')">
        <option :value="null">{{ t(`slots.${autoSlot}`) }}</option>
        <option v-for="s in SLOTS.filter((x) => x !== autoSlot)" :key="s" :value="s">{{ t(`slots.${s}`) }}</option>
      </select>
    </div>
    <ul v-if="suggestions.length" class="meal-suggest" role="listbox" :aria-label="t('meal.fromLibrary')">
      <li v-for="(e, i) in suggestions" :key="e.key">
        <button type="button" :class="{ active: i === active }" role="option" :aria-selected="i === active" @click="log(e.text)">
          <span class="q-dot" :class="`q-${e.quality || 'none'}`"></span>
          <span class="grow">{{ e.text }}</span>
          <small class="muted">{{ t('meal.kcal', { n: e.kcal }) }}</small>
        </button>
      </li>
    </ul>
    <div v-else-if="!text && usualMeals.length" class="usual-meals">
      <button v-for="e in usualMeals" :key="e.key" type="button" class="chip" @click="log(e.text)">
        <span class="q-dot" :class="`q-${e.quality || 'none'}`"></span>{{ e.text }}
      </button>
    </div>
    <p v-if="store.ready && !store.settings.ai" class="muted small meal-hint">{{ t('meal.noAi') }}</p>
  </form>
</template>
