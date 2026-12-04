<script setup>
import { computed, ref } from 'vue';
import { api, errorText, online, showToast } from '../api.js';
import { lang, t } from '../i18n.js';
import { foodLabel, fromFoods, portionValues, SLOTS, slotFor, suggest, suggestFoods, usual, withFood } from '../lib/food.js';
import { readPhoto } from '../lib/image.js';
import { addMeal, addScannedMeal, library, liveFoods, nowTime, store, today } from '../store/puls.js';
import Icon from '../kit/components/Icon.vue';

// One line for a meal: type what you ate and press Enter. While typing, the meals you logged
// before come up (one tap copies their numbers), and your foods for the part you're on (one tap
// puts it in, then the next part: "Brötchen, Gouda, …"). Made only of your foods, the meal shows
// its numbers before you save it. With the field empty, your usual meals for this time of day.
// The slot follows the clock unless you pick one.
const props = defineProps({ date: { type: String, required: true } });

const text = ref('');
const slot = ref(null);
const active = ref(-1);
const input = ref(null);
const photoInput = ref(null);
const scanning = ref(false);

const autoSlot = computed(() => slotFor(props.date === today.value ? nowTime() : '12:00'));
const chosenSlot = computed(() => slot.value || autoSlot.value);
const usualMeals = computed(() => usual(library.value, chosenSlot.value));
const preview = computed(() => fromFoods(text.value, liveFoods.value));

// Meals first (a whole meal you had), then foods (a part of this one); one list for the keys
const options = computed(() => [
  ...suggest(library.value, text.value, 4).map((e) => ({ key: `m:${e.key}`, meal: e })),
  ...suggestFoods(liveFoods.value, text.value, 5).map((f) => ({ key: `f:${f.id}`, food: f })),
]);

function log(value) {
  if (!addMeal(value, { date: props.date, slot: slot.value })) return;
  text.value = '';
  active.value = -1;
  slot.value = null;
  input.value?.focus();
}

function pick(option) {
  if (option.meal) return log(option.meal.text);
  text.value = withFood(text.value, option.food);
  active.value = -1;
  input.value?.focus();
}

function submit() {
  const picked = options.value[active.value];
  if (picked) pick(picked);
  else log(text.value.replace(/[\s,;+]+$/, ''));
}

function key(event) {
  const n = options.value.length;
  if (!n) return;
  if (event.key === 'ArrowDown') active.value = (active.value + 1) % n;
  else if (event.key === 'ArrowUp') active.value = (active.value - 1 + n) % n;
  else if (event.key === 'Escape') active.value = -1;
  else return;
  event.preventDefault();
}

async function onPhoto(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file || scanning.value) return;
  scanning.value = true;
  try {
    const img = await readPhoto(file);
    const scanned = await api('/scan-meal', { method: 'POST', body: { ...img, slot: chosenSlot.value, lang: lang.value } });
    addScannedMeal(scanned, { date: props.date, slot: slot.value });
    slot.value = null;
    showToast(t('meal.photoLogged', { text: scanned.text }));
  } catch (err) {
    showToast(errorText(err));
  } finally {
    scanning.value = false;
  }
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
      <template v-if="store.settings.ai && online">
        <input ref="photoInput" type="file" accept="image/*" capture="environment" class="sr-only" @change="onPhoto" />
        <button
          type="button" class="icon-btn small-btn meal-camera" :class="{ busy: scanning }" :disabled="scanning"
          :aria-label="t('meal.photo')" :title="t('meal.photo')" @click="photoInput?.click()"
        ><Icon :name="scanning ? 'sparkle' : 'camera'" /></button>
      </template>
    </div>
    <ul v-if="options.length" class="meal-suggest" role="listbox" :aria-label="t('meal.fromLibrary')">
      <li v-for="(o, i) in options" :key="o.key">
        <button type="button" :class="{ active: i === active }" role="option" :aria-selected="i === active" @mousedown.prevent @click="pick(o)">
          <template v-if="o.meal">
            <span class="q-dot" :class="`q-${o.meal.quality || 'none'}`"></span>
            <span class="grow">{{ o.meal.text }}</span>
            <small class="muted">{{ t('meal.kcal', { n: o.meal.kcal }) }}</small>
          </template>
          <template v-else>
            <Icon name="plus" class="food-plus" />
            <span class="grow">{{ foodLabel(o.food) }}</span>
            <small class="muted">{{ portionValues(o.food)?.kcal != null ? t('meal.kcal', { n: portionValues(o.food).kcal }) : `${t('meal.kcal', { n: o.food.kcal })} / 100 ${o.food.unit || 'g'}` }}</small>
          </template>
        </button>
      </li>
    </ul>
    <div v-else-if="!text && usualMeals.length" class="usual-meals">
      <button v-for="e in usualMeals" :key="e.key" type="button" class="chip" @click="log(e.text)">
        <span class="q-dot" :class="`q-${e.quality || 'none'}`"></span>{{ e.text }}
      </button>
    </div>
    <p v-if="preview" class="muted small meal-preview">{{ t('meal.preview', { kcal: preview.kcal, protein: preview.protein ?? '–' }) }}</p>
    <p v-else-if="store.ready && !store.settings.ai" class="muted small meal-hint">{{ t('meal.noAi') }}</p>
  </form>
</template>
