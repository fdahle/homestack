<script setup>
import { computed, ref } from 'vue';
import { t } from '../../i18n.js';
import { addHabit, deleteHabit, habits, streakOf, updateHabit } from '../../store/puls.js';
import { HABIT_EMOJIS, HABIT_IDEAS } from '../../lib/habits.js';
import TopBar from '../../kit/components/TopBar.vue';
import Icon from '../../kit/components/Icon.vue';

// The habits: a new one (or one of the ideas), emoji and name, delete
const habitName = ref('');
const habitIcon = ref(HABIT_EMOJIS[0]);
const habitIdeas = computed(() => {
  const have = new Set(habits.value.map((h) => h.name.toLowerCase()));
  return HABIT_IDEAS.filter(([n]) => !have.has(n.toLowerCase()));
});
function newHabit(name = habitName.value, icon = habitIcon.value) {
  if (!addHabit(name, icon)) return;
  habitName.value = '';
}
const habitEmojis = (h) => (h.icon && !HABIT_EMOJIS.includes(h.icon) ? [h.icon, ...HABIT_EMOJIS] : HABIT_EMOJIS);
function renameHabit(habit, value) {
  const name = value.trim().slice(0, 200);
  if (name && name !== habit.name) updateHabit(habit.id, { name });
}
</script>

<template>
  <TopBar :title="t('settings.habits')" back="/settings" />
  <main>
    <section class="card form">
      <p class="muted small">{{ t('settings.habitsHow') }}</p>
      <ul v-if="habits.length" class="sport-list">
        <li v-for="h in habits" :key="h.id">
          <select class="emoji-select" :value="h.icon" :aria-label="t('sport.icon')" @change="updateHabit(h.id, { icon: $event.target.value })">
            <option v-for="e in habitEmojis(h)" :key="e" :value="e">{{ e }}</option>
          </select>
          <input :value="h.name" :aria-label="t('habit.name')" maxlength="200" @change="renameHabit(h, $event.target.value)" />
          <span class="muted small sport-count">{{ streakOf(h.id) ? t('habit.streak', { n: streakOf(h.id) }) : '' }}</span>
          <button type="button" class="icon-btn small-btn" :aria-label="t('habit.delete')" @click="deleteHabit(h.id)"><Icon name="trash" /></button>
        </li>
      </ul>
      <form class="habit-new" @submit.prevent="newHabit()">
        <select v-model="habitIcon" class="emoji-select" :aria-label="t('sport.icon')">
          <option v-for="e in HABIT_EMOJIS" :key="e" :value="e">{{ e }}</option>
        </select>
        <input v-model="habitName" :placeholder="t('habit.placeholder')" :aria-label="t('habit.name')" maxlength="200" />
        <button class="btn small" :disabled="!habitName.trim()">{{ t('sport.add') }}</button>
      </form>
      <div v-if="habitIdeas.length && habits.length < 4" class="sport-chips">
        <button v-for="[n, i] in habitIdeas" :key="n" type="button" class="chip sport-chip idea" @click="newHabit(n, i)">
          <span class="emoji" aria-hidden="true">{{ i }}</span>{{ n }}
        </button>
      </div>
    </section>
  </main>
</template>
