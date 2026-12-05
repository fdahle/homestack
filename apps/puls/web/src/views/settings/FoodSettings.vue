<script setup>
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, errorText, online, showToast } from '../../api.js';
import { lang, t } from '../../i18n.js';
import { NUTRIENTS, per100Values, portionValues, QUALITY, readNumber } from '../../lib/food.js';
import { readPhoto } from '../../lib/image.js';
import { deleteFood, liveFoods, store, updateFood } from '../../store/puls.js';
import TopBar from '../../kit/components/TopBar.vue';
import Icon from '../../kit/components/Icon.vue';
import NutrientFields from '../../components/NutrientFields.vue';

// One food: name, brand or shop, how good it is, and its values as on the package: for one
// portion or for 100 g / 100 ml, kcal and protein up front, the rest of the label folded away.
// With a portion size the other view is worked out and shown underneath.
const props = defineProps({ id: String });
const router = useRouter();

const food = computed(() => {
  const f = store.foods.get(props.id);
  return f && !f.deleted_at ? f : null;
});
const brands = computed(() => [...new Set(liveFoods.value.map((f) => f.brand).filter(Boolean))].sort((a, b) => a.localeCompare(b)));
const unit = computed(() => food.value?.unit || 'g');
const basis = computed(() => (food.value?.basis === '100' ? `100${unit.value}` : 'portion'));
const BASES = [['portion', 'food.perPortion'], ['100g', 'food.per100g'], ['100ml', 'food.per100ml']];
const MORE = NUTRIENTS.slice(2);

function setText(key, value, max) {
  const clean = value.trim().slice(0, max);
  if (key === 'name' && !clean) return;
  if (clean !== (food.value[key] || '')) updateFood(props.id, { [key]: clean });
}

function setValue(key, text) {
  const value = readNumber(text, key === 'kcal' ? { max: 20_000, decimals: 0 } : {});
  if (value !== undefined && value !== (food.value[key] ?? null)) updateFood(props.id, { [key]: value });
}

function setAmount(text) {
  const value = readNumber(text, { max: 5000 });
  if (value === undefined || value === 0) return;
  if (value !== (food.value.portion_amount ?? null)) updateFood(props.id, { portion_amount: value });
}

const setBasis = (choice) => updateFood(props.id, choice === 'portion' ? { basis: 'portion' } : { basis: '100', unit: choice === '100ml' ? 'ml' : 'g' });
const setQuality = (q) => updateFood(props.id, { quality: food.value.quality === q ? null : q });

const fmt = (n) => new Intl.NumberFormat(lang.value, { maximumFractionDigits: 1 }).format(n);
// The values both ways, as far as they're known: one portion, and 100 g / ml
const lines = computed(() => {
  const f = food.value;
  const size = f.portion_amount > 0 ? ` (${fmt(f.portion_amount)} ${unit.value})` : '';
  const line = (what, v) => (v?.kcal != null ? t('food.line', { what, kcal: fmt(v.kcal), protein: v.protein == null ? '–' : fmt(v.protein) }) : null);
  return [
    line(`1 ${f.portion_name || t('food.portionWord')}${size}`, portionValues(f)),
    line(`100 ${unit.value}`, per100Values(f)),
  ].filter(Boolean);
});

const scanInput = ref(null);
const scanning = ref(false);
async function scanPhoto(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file || scanning.value || !food.value) return;
  scanning.value = true;
  try {
    const img = await readPhoto(file);
    const scanned = await api('/scan-label', { method: 'POST', body: img });
    const patch = {
      basis: scanned.basis,
      unit: scanned.unit,
      ...Object.fromEntries(NUTRIENTS.filter((k) => scanned[k] != null).map((k) => [k, scanned[k]])),
    };
    if (scanned.brand && !food.value.brand) patch.brand = scanned.brand;
    if (scanned.portion_name && !food.value.portion_name) patch.portion_name = scanned.portion_name;
    if (scanned.portion_amount && !food.value.portion_amount) patch.portion_amount = scanned.portion_amount;
    if (scanned.quality && !food.value.quality) patch.quality = scanned.quality;
    updateFood(props.id, patch);
    showToast(t('food.scanned'));
  } catch (err) {
    showToast(errorText(err));
  } finally {
    scanning.value = false;
  }
}

function remove() {
  deleteFood(props.id);
  router.replace('/settings/foods');
}
</script>

<template>
  <TopBar :title="food ? food.name : ''" back="/settings/foods" />
  <main v-if="food" class="food-page">
    <section class="card form">
      <label class="field">
        <span>{{ t('food.name') }}</span>
        <input :value="food.name" maxlength="120" @change="setText('name', $event.target.value, 120)" />
      </label>
      <label class="field">
        <span>{{ t('food.brand') }}</span>
        <input :value="food.brand || ''" list="food-brands" :placeholder="t('food.brandPlaceholder')" maxlength="80" @change="setText('brand', $event.target.value, 80)" />
        <datalist id="food-brands"><option v-for="b in brands" :key="b" :value="b"></option></datalist>
      </label>
      <div class="field">
        <span>{{ t('food.quality') }}</span>
        <div class="segmented wide quality-picker" role="radiogroup" :aria-label="t('food.quality')">
          <button
            v-for="q in QUALITY" :key="q" type="button" role="radio" :aria-checked="food.quality === q"
            :class="{ active: food.quality === q }" @click="setQuality(q)"
          ><span class="q-dot" :class="`q-${q}`"></span>{{ t(`quality.${q}`) }}</button>
        </div>
      </div>
    </section>

    <section class="card form">
      <div v-if="store.settings.ai && online" class="scan-row">
        <input ref="scanInput" type="file" accept="image/*" capture="environment" class="sr-only" @change="scanPhoto" />
        <button type="button" class="btn small" :disabled="scanning" @click="scanInput?.click()">
          <Icon :name="scanning ? 'sparkle' : 'camera'" />{{ scanning ? t('food.scanning') : t('food.scanLabel') }}
        </button>
      </div>
      <div class="field">
        <span>{{ t('food.valuesFor') }}</span>
        <div class="segmented wide" role="radiogroup" :aria-label="t('food.valuesFor')">
          <button
            v-for="[b, label] in BASES" :key="b" type="button" role="radio" :aria-checked="basis === b"
            :class="{ active: basis === b }" @click="setBasis(b)"
          >{{ t(label) }}</button>
        </div>
      </div>
      <NutrientFields :values="food" :keys="['kcal', 'protein']" @set="setValue" />
      <details class="more-nutrients">
        <summary>{{ t('food.more') }}</summary>
        <NutrientFields :values="food" :keys="MORE" @set="setValue" />
      </details>

      <div class="field">
        <span>{{ t('food.portion') }}</span>
        <div class="portion-row">
          <input :value="food.portion_name || ''" :placeholder="t('food.portionNamePlaceholder')" :aria-label="t('food.portionName')" maxlength="40" @change="setText('portion_name', $event.target.value, 40)" />
          <input
            type="number" inputmode="decimal" min="0" max="5000" step="0.1" :value="food.portion_amount ?? ''"
            :aria-label="t('food.portionAmount')" @change="setAmount($event.target.value)"
          />
          <select v-if="food.basis !== '100'" :value="unit" :aria-label="t('food.portionAmount')" @change="updateFood(food.id, { unit: $event.target.value })">
            <option value="g">g</option>
            <option value="ml">ml</option>
          </select>
          <span v-else class="muted portion-unit">{{ unit }}</span>
        </div>
      </div>
      <p v-for="l in lines" :key="l" class="muted small food-line">{{ l }}</p>
    </section>

    <button class="btn subtle danger-text" @click="remove"><Icon name="trash" />{{ t('food.delete') }}</button>
  </main>
  <main v-else>
    <p class="muted center">{{ t('food.gone') }}</p>
  </main>
</template>
