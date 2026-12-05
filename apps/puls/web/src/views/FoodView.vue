<script setup>
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { lang, t } from '../i18n.js';
import { dayNutrients, dayTotals, SLOTS } from '../lib/food.js';
import { liveFoods, mealsOn, repeatMeals, store, targetOn, today } from '../store/puls.js';
import { isoDate, toDate } from '../kit/util.js';
import TopBar from '../kit/components/TopBar.vue';
import Icon from '../kit/components/Icon.vue';
import SplitView from '../kit/components/SplitView.vue';
import DayCard from '../components/DayCard.vue';
import MealInput from '../components/MealInput.vue';
import MealRow from '../components/MealRow.vue';
import SyncState from '../components/SyncState.vue';

// Essen: a day (today unless ?d= says another): what you ate against the target, the meals by
// time of day, and "Wie gestern" for a meal of the day not logged yet. Heute shows the short version.
const route = useRoute();
const router = useRouter();

const date = computed(() => (/^\d{4}-\d{2}-\d{2}$/.test(route.query.d || '') ? route.query.d : today.value));
const isToday = computed(() => date.value === today.value);
const shift = (iso, days) => {
  const d = toDate(iso);
  d.setDate(d.getDate() + days);
  return isoDate(d);
};
const yesterday = computed(() => shift(date.value, -1));

function go(days) {
  const next = shift(date.value, days);
  router.replace({ name: 'food', query: next === today.value ? {} : { d: next } });
}

const meals = computed(() => mealsOn(date.value));
const totals = computed(() => dayTotals(meals.value));
const nutrients = computed(() => dayNutrients(meals.value));
const before = computed(() => mealsOn(yesterday.value));

// The slots with meals, in the day's order, each with its kcal; empty ones only when
// yesterday had something there to repeat (and only on the day you're filling in)
const sections = computed(() => SLOTS.map((slot) => {
  const list = meals.value.filter((m) => m.slot === slot);
  const again = list.length ? [] : before.value.filter((m) => m.slot === slot);
  return { slot, list, again, kcal: list.reduce((s, m) => s + (m.kcal || 0), 0) };
}).filter((s) => s.list.length || (s.again.length && date.value >= shift(today.value, -1))));

const dateLine = computed(() => {
  const formatted = new Intl.DateTimeFormat(lang.value, { weekday: 'long', day: 'numeric', month: 'long' }).format(toDate(date.value));
  if (isToday.value) return formatted;
  if (date.value === shift(today.value, -1)) return `${t('day.yesterday')}, ${formatted}`;
  return formatted;
});
const link = (meal) => ({ name: 'meal', params: { id: meal.id }, query: route.query });
</script>

<template>
  <SplitView>
    <TopBar :title="t('nav.food')">
      <SyncState />
    </TopBar>
    <main>
      <div class="date-nav">
        <button class="icon-btn" :aria-label="t('day.before')" @click="go(-1)"><Icon name="chevron-left" /></button>
        <span class="date-line">{{ dateLine }}</span>
        <button class="icon-btn" :disabled="isToday" :aria-label="t('day.after')" @click="go(1)"><Icon name="chevron-right" /></button>
        <button v-if="!isToday" class="link-btn small" @click="router.replace({ name: 'food' })">{{ t('nav.today') }}</button>
      </div>

      <DayCard :totals="totals" :target="targetOn(date)" :is-today="isToday" :nutrients="nutrients" />
      <MealInput :date="date" />

      <p v-if="!store.ready" class="muted center">{{ t('day.loading') }}</p>
      <template v-else>
        <section v-for="s in sections" :key="s.slot" class="meal-section">
          <h2 class="section">
            {{ t(`slots.${s.slot}`) }}
            <span v-if="s.list.length" class="count">{{ t('meal.kcal', { n: s.kcal }) }}</span>
          </h2>
          <div v-if="s.list.length" class="meals">
            <MealRow v-for="m in s.list" :key="m.id" :meal="m" :to="link(m)" :selected="route.params.id === m.id" />
          </div>
          <button v-else class="again" @click="repeatMeals(s.again, date)">
            <Icon name="repeat" />
            <span class="grow">{{ t('meal.again', { meals: s.again.map((m) => m.text).join(', ') }) }}</span>
          </button>
        </section>
        <div v-if="!meals.length && !sections.length" class="empty small-empty">
          <img src="/icon.svg" alt="" width="56" height="56" />
          <p>{{ store.meals.size ? t('day.empty') : t('day.emptyFirst') }}</p>
        </div>
        <RouterLink v-if="liveFoods.length" to="/settings/foods" class="link-btn small foods-link"><Icon name="plate" />{{ t('food.all', { n: liveFoods.length }) }}</RouterLink>
      </template>
    </main>
  </SplitView>
</template>
