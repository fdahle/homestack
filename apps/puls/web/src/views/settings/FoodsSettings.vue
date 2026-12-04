<script setup>
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, errorText, online, showToast } from '../../api.js';
import { lang, t } from '../../i18n.js';
import { foodKey, foodLabel, per100Values, portionValues, readNumber } from '../../lib/food.js';
import { readPhoto } from '../../lib/image.js';
import { addFood, addScannedFood, liveFoods, store } from '../../store/puls.js';
import TopBar from '../../kit/components/TopBar.vue';
import Icon from '../../kit/components/Icon.vue';

// Your foods: a line to add one quickly (name, kcal, protein for a portion), then all of them,
// each opening its own page (brand, label, portion). Sorted by name, or to compare: kcal per
// 100 g, or protein per 100 kcal. A search comes in once the list gets long.
const route = useRoute();
const router = useRouter();
const name = ref('');
const kcal = ref('');
const protein = ref('');
const query = ref('');
const sort = ref('name');
const nameInput = ref(null);
const scanInput = ref(null);
const scanning = ref(false);

async function scanPhoto(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file || scanning.value) return;
  scanning.value = true;
  try {
    const img = await readPhoto(file);
    const scanned = await api('/scan-label', { method: 'POST', body: img });
    const created = addScannedFood(scanned, t('food.name'));
    showToast(t('food.scanned'));
    router.push(`/settings/foods/${created.id}`);
  } catch (err) {
    showToast(errorText(err));
  } finally {
    scanning.value = false;
  }
}

function add() {
  const k = readNumber(kcal.value, { max: 20_000, decimals: 0 });
  const p = readNumber(protein.value);
  if (k === undefined || p === undefined || !addFood(name.value, k, p)) return;
  name.value = '';
  kcal.value = '';
  protein.value = '';
  nameInput.value?.focus();
}

const fmt = (n) => new Intl.NumberFormat(lang.value, { maximumFractionDigits: 1 }).format(n);

// Each food with what the list shows and sorts by
const rows = computed(() => liveFoods.value.map((f) => {
  const portion = portionValues(f);
  const per100 = per100Values(f);
  const per = portion?.kcal ? (portion.protein ?? 0) / portion.kcal * 100 : per100?.kcal ? (per100.protein ?? 0) / per100.kcal * 100 : null;
  return {
    food: f,
    key: foodKey(foodLabel(f)),
    main: portion?.kcal != null ? t('meal.kcal', { n: fmt(portion.kcal) })
      : per100?.kcal != null ? `${t('meal.kcal', { n: fmt(per100.kcal) })} / 100 ${f.unit || 'g'}` : '–',
    hundred: portion?.kcal != null && per100?.kcal != null ? t('food.per100Short', { n: fmt(per100.kcal), unit: f.unit || 'g' }) : '',
    kcal100: per100?.kcal ?? null,
    protein100kcal: per,
  };
}));

const shown = computed(() => {
  const q = foodKey(query.value);
  const list = q ? rows.value.filter((r) => q.split(' ').every((w) => r.key.includes(w))) : [...rows.value];
  // Without the number sorted by: at the end
  const by = (k, dir) => (a, b) => (a[k] == null) - (b[k] == null) || dir * ((a[k] ?? 0) - (b[k] ?? 0)) || a.key.localeCompare(b.key);
  if (sort.value === 'kcal') list.sort(by('kcal100', 1));
  if (sort.value === 'protein') list.sort(by('protein100kcal', -1));
  return list;
});
</script>

<template>
  <TopBar :title="t('settings.foods')" back="/settings" />
  <main>
    <section class="card form">
      <p class="muted small">{{ t('settings.foodsHow') }}</p>
      <form class="food-row food-new" @submit.prevent="add">
        <input ref="nameInput" v-model="name" :placeholder="t('food.namePlaceholder')" :aria-label="t('food.name')" maxlength="120" enterkeyhint="done" />
        <input v-model="kcal" type="number" inputmode="numeric" min="0" max="20000" :placeholder="t('food.kcal')" :aria-label="t('food.kcal')" />
        <input v-model="protein" type="number" inputmode="decimal" min="0" max="2000" step="0.1" placeholder="g" :aria-label="t('food.protein')" />
        <button type="submit" class="icon-btn small-btn" :disabled="!name.trim()" :aria-label="t('food.add')" :title="t('food.add')"><Icon name="plus" /></button>
      </form>
      <div v-if="store.settings.ai && online" class="scan-row">
        <input ref="scanInput" type="file" accept="image/*" capture="environment" class="sr-only" @change="scanPhoto" />
        <button type="button" class="btn small" :disabled="scanning" @click="scanInput?.click()">
          <Icon :name="scanning ? 'sparkle' : 'camera'" />{{ scanning ? t('food.scanning') : t('food.scanLabel') }}
        </button>
      </div>
    </section>

    <section v-if="liveFoods.length" class="card form">
      <div class="food-tools">
        <input v-if="liveFoods.length > 8" v-model="query" type="search" class="food-search" :placeholder="t('food.search')" :aria-label="t('food.search')" />
        <select v-model="sort" class="food-sort" :aria-label="t('food.sortBy')">
          <option value="name">{{ t('food.sortName') }}</option>
          <option value="kcal">{{ t('food.sortKcal') }}</option>
          <option value="protein">{{ t('food.sortProtein') }}</option>
        </select>
      </div>
      <ul class="food-list">
        <li v-for="r in shown" :key="r.food.id">
          <RouterLink :to="`/settings/foods/${r.food.id}`" class="food-link" :class="{ selected: route.params.id === r.food.id }">
            <span class="q-dot" :class="`q-${r.food.quality || 'none'}`"></span>
            <span class="grow food-name">
              {{ r.food.name }}<small v-if="r.food.brand" class="muted"> · {{ r.food.brand }}</small>
            </span>
            <span class="food-numbers">
              <span>{{ r.main }}</span>
              <small v-if="sort === 'protein' && r.protein100kcal != null" class="muted">{{ fmt(r.protein100kcal) }} g / 100 kcal</small>
              <small v-else-if="r.hundred" class="muted">{{ r.hundred }}</small>
            </span>
            <Icon name="chevron-right" class="food-arrow" />
          </RouterLink>
        </li>
      </ul>
    </section>
    <p v-else class="muted small center">{{ t('settings.noFoods') }}</p>
  </main>
</template>
