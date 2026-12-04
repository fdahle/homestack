<script setup>
import { computed, ref } from 'vue';
import { api } from '../kit/api.js';
import { errorText, formatNumber, showToast } from '../kit/util.js';
import { t } from '../i18n.js';

// Puls on Start: today's food against the target with a line to log a meal (and your usual ones
// for one tap), the habits to tick, the weight when it's due, and the training of the week.
// Every change goes to Puls (POST /api/today/puls/…, passed on by Start's server); Puls answers
// with the card again, which replaces this one (emit update).
const props = defineProps({ data: { type: Object, required: true }, url: { type: String, default: null } });
const emit = defineEmits(['update']);

const food = computed(() => props.data.food || {});
const goal = computed(() => food.value.target || {});
const training = computed(() => props.data.training || { week: { count: 0, minutes: 0 }, today: [] });
const habits = computed(() => (Array.isArray(props.data.habits) ? props.data.habits : []));
const link = (path) => (props.url && typeof path === 'string' && path.startsWith('/') ? `${props.url}${path}` : null);

// The kcal bar: the target range as a band, the day's kcal as the fill
const scale = computed(() => Math.max(goal.value.high || 0, food.value.kcal || 0) * 1.1 || 1);
const pct = (n) => `${Math.min(100, ((n || 0) / scale.value) * 100)}%`;

const minutes = (m) => {
  if (!m) return '';
  const h = Math.floor(m / 60);
  return h ? (m % 60 ? `${h} h ${m % 60} min` : `${h} h`) : `${m} min`;
};
const week = computed(() => {
  const { count, minutes: total } = training.value.week || {};
  if (!count) return t('puls.weekNone');
  const n = count === 1 ? t('puls.one') : t('puls.many', { n: count });
  return total ? t('puls.week', { n, time: minutes(total) }) : t('puls.weekCount', { n });
});

// --- writing ---

const busy = ref('');
async function act(action, body, key = action) {
  if (busy.value) return false;
  busy.value = key;
  try {
    const answer = await api(`/today/puls/${action}`, { method: 'POST', body });
    emit('update', answer.data);
    return true;
  } catch (err) {
    showToast(errorText(err));
    return false;
  } finally {
    busy.value = '';
  }
}

const mealText = ref('');
async function logMeal(text = mealText.value) {
  const clean = text.trim();
  if (!clean) return;
  if (await act('meal', { text: clean }, `meal:${clean}`)) {
    if (text === mealText.value) mealText.value = '';
    showToast(t('puls.logged'));
  }
}

const toggle = (h) => act('habit', { habit_id: h.id, done: !h.done }, `habit:${h.id}`);

const weightText = ref('');
async function logWeight() {
  const value = Number(weightText.value.replace(',', '.'));
  if (!weightText.value.trim() || !Number.isFinite(value)) return;
  if (await act('weight', { value }, 'weight')) {
    weightText.value = '';
    showToast(t('puls.weighed'));
  }
}
</script>

<template>
  <div class="puls-card">
    <component :is="link(food.path) ? 'a' : 'div'" v-bind="link(food.path) ? { href: link(food.path), target: '_blank', rel: 'noopener' } : {}" class="puls-food">
      <span class="puls-kcal"><strong>{{ food.kcal ?? 0 }}</strong> kcal</span>
      <span class="muted small">{{ t('puls.range', { low: goal.low, high: goal.high }) }}</span>
    </component>
    <div class="puls-bar" :class="`state-${food.state}`" role="img" :aria-label="t('puls.barLabel', { kcal: food.kcal ?? 0, low: goal.low, high: goal.high })">
      <span class="puls-range" :style="{ left: pct(goal.low), width: `calc(${pct(goal.high)} - ${pct(goal.low)})` }"></span>
      <span class="puls-fill" :style="{ width: pct(food.kcal) }"></span>
    </div>
    <p class="puls-facts small">
      <span>{{ goal.protein ? t('puls.proteinOf', { n: food.protein ?? 0, target: goal.protein }) : t('puls.protein', { n: food.protein ?? 0 }) }}</span>
      <span v-if="food.quality"><span class="q-dot" :class="`q-${food.quality}`"></span>{{ t(`puls.quality.${food.quality}`) }}</span>
      <span v-if="food.pending" class="muted">{{ t('puls.pending', { n: food.pending }) }}</span>
    </p>

    <form class="puls-meal" @submit.prevent="logMeal()">
      <input v-model="mealText" :placeholder="t('puls.mealPlaceholder')" :aria-label="t('puls.mealPlaceholder')" maxlength="1000" enterkeyhint="send" :disabled="busy.startsWith('meal')" />
      <button class="btn small" :disabled="!mealText.trim() || !!busy">{{ busy === `meal:${mealText.trim()}` ? t('puls.estimating') : t('puls.log') }}</button>
    </form>
    <div v-if="food.usual?.length" class="puls-chips">
      <button
        v-for="text in food.usual" :key="text" type="button" class="chip" :disabled="!!busy"
        :title="t('puls.usualHint')" @click="logMeal(text)"
      >+ {{ text }}</button>
    </div>

    <div v-if="habits.length || data.weigh_in" class="puls-chips puls-checks">
      <button
        v-for="h in habits" :key="h.id" type="button" class="chip habit" :class="{ done: h.done }" :aria-pressed="h.done"
        :disabled="busy === `habit:${h.id}`" @click="toggle(h)"
      >
        <span aria-hidden="true">{{ h.icon || '✅' }}</span>{{ h.name }}
        <span v-if="h.streak > 1" class="streak">{{ h.streak }}</span>
      </button>
      <form v-if="data.weigh_in" class="chip puls-weight" @submit.prevent="logWeight">
        <span aria-hidden="true">⚖️</span>
        <input v-model="weightText" type="text" inputmode="decimal" :placeholder="data.weight ? formatNumber(data.weight.value, 1) : t('puls.weight')" :aria-label="t('puls.weightLabel')" enterkeyhint="done" />
        <span>kg</span>
      </form>
    </div>

    <div class="puls-training">
      <component :is="link(training.path) ? 'a' : 'span'" v-bind="link(training.path) ? { href: link(training.path), target: '_blank', rel: 'noopener' } : {}" class="muted small">{{ week }}</component>
      <a
        v-for="s in training.today" :key="s.id" :href="link(s.path) || undefined" target="_blank" rel="noopener" class="puls-session"
      ><span aria-hidden="true">{{ s.icon || '🏅' }}</span>{{ s.sport || t('puls.sport') }}<span v-if="s.minutes" class="muted"> · {{ minutes(s.minutes) }}</span></a>
    </div>
    <a v-if="data.summary?.text" :href="link(data.summary.path) || undefined" target="_blank" rel="noopener" class="puls-summary">
      <strong v-if="data.summary.kw">{{ t('puls.summaryWeek', { n: data.summary.kw }) }}:</strong> {{ data.summary.text }}
    </a>
    <a v-if="data.garmin?.paused" :href="link(data.garmin.path) || undefined" target="_blank" rel="noopener" class="puls-warn small">
      {{ data.garmin.needsLogin ? t('puls.garminLogin') : t('puls.garminPaused') }}
    </a>
  </div>
</template>
