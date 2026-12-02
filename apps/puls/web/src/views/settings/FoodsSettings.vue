<script setup>
import { computed, ref } from 'vue';
import { t } from '../../i18n.js';
import { foodKey } from '../../lib/food.js';
import { addFood, deleteFood, liveFoods, updateFood } from '../../store/puls.js';
import TopBar from '../../kit/components/TopBar.vue';
import Icon from '../../kit/components/Icon.vue';

// Your foods, one portion each: a line to add one, then all of them to change or delete.
// A search comes in once the list gets long.
const name = ref('');
const kcal = ref('');
const protein = ref('');
const query = ref('');
const nameInput = ref(null);

// A number field: empty is "unknown"; out of range or not a number is no change (undefined)
function toNumber(value, max) {
  if (value === '' || value == null) return null;
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n >= 0 && n <= max ? n : undefined;
}

function add() {
  const k = toNumber(kcal.value, 20_000);
  const p = toNumber(protein.value, 2000);
  if (k === undefined || p === undefined || !addFood(name.value, k, p)) return;
  name.value = '';
  kcal.value = '';
  protein.value = '';
  nameInput.value?.focus();
}

const shown = computed(() => {
  const q = foodKey(query.value);
  return q ? liveFoods.value.filter((f) => foodKey(f.name).includes(q)) : liveFoods.value;
});

function rename(food, value) {
  const clean = value.trim().slice(0, 120);
  if (clean && clean !== food.name) updateFood(food.id, { name: clean });
}

function setNumber(food, key, value, max) {
  const n = toNumber(value, max);
  if (n !== undefined && n !== food[key]) updateFood(food.id, { [key]: n });
}
</script>

<template>
  <TopBar :title="t('settings.foods')" back="/settings" />
  <main>
    <section class="card form">
      <p class="muted small">{{ t('settings.foodsHow') }}</p>
      <form class="food-row food-new" @submit.prevent="add">
        <input ref="nameInput" v-model="name" :placeholder="t('food.namePlaceholder')" :aria-label="t('food.name')" maxlength="120" enterkeyhint="done" />
        <input v-model="kcal" type="number" inputmode="numeric" min="0" max="20000" :placeholder="t('food.kcal')" :aria-label="t('food.kcal')" />
        <input v-model="protein" type="number" inputmode="numeric" min="0" max="2000" placeholder="g" :aria-label="t('food.protein')" />
        <button type="submit" class="icon-btn small-btn" :disabled="!name.trim()" :aria-label="t('food.add')" :title="t('food.add')"><Icon name="plus" /></button>
      </form>
    </section>

    <section v-if="liveFoods.length" class="card form">
      <input v-if="liveFoods.length > 8" v-model="query" type="search" class="food-search" :placeholder="t('food.search')" :aria-label="t('food.search')" />
      <div class="food-row food-head muted small" aria-hidden="true">
        <span>{{ t('food.name') }}</span><span>{{ t('food.kcal') }}</span><span>{{ t('food.protein') }}</span><span></span>
      </div>
      <ul class="food-list">
        <li v-for="f in shown" :key="f.id" class="food-row">
          <input :value="f.name" :aria-label="t('food.name')" maxlength="120" @change="rename(f, $event.target.value)" />
          <input type="number" inputmode="numeric" min="0" max="20000" :value="f.kcal ?? ''" :aria-label="t('food.kcal')" @change="setNumber(f, 'kcal', $event.target.value, 20000)" />
          <input type="number" inputmode="numeric" min="0" max="2000" :value="f.protein ?? ''" :aria-label="t('food.protein')" @change="setNumber(f, 'protein', $event.target.value, 2000)" />
          <button type="button" class="icon-btn small-btn" :aria-label="t('food.delete')" :title="t('food.delete')" @click="deleteFood(f.id)"><Icon name="trash" /></button>
        </li>
      </ul>
    </section>
    <p v-else class="muted small center">{{ t('settings.noFoods') }}</p>
  </main>
</template>
