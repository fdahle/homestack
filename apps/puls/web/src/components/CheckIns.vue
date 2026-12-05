<script setup>
import { computed, nextTick, ref } from 'vue';
import { t } from '../i18n.js';
import { parseNumber } from '../lib/training.js';
import { habits, isDone, logWeight, streakOf, today, toggleHabit, weighIn } from '../store/puls.js';
import { formatNumber, relativeDay, showToast } from '../kit/util.js';
import Icon from '../kit/components/Icon.vue';

// Heute's quick check-ins: your habits as buttons (tap = done today, with the days in a row) and
// the weight (tap, type, Enter). Habits only show once you've set one up in the settings.
const editing = ref(false);
const input = ref(null);
let cancelled = false;

const weighedToday = computed(() => weighIn.value?.date === today.value);
const weightLabel = computed(() => {
  const w = weighIn.value;
  if (!w) return t('weight.add');
  const kg = `${formatNumber(w.value, 1)} kg`;
  return weighedToday.value ? kg : `${kg} · ${relativeDay(w.date, today.value)}`;
});

async function edit() {
  cancelled = false;
  editing.value = true;
  await nextTick();
  input.value?.focus();
}

function cancel() {
  cancelled = true;
  editing.value = false;
}

function save(event, { onBlur = false } = {}) {
  if (!editing.value) return;
  if (onBlur && cancelled) return;
  const raw = String(event?.target?.value ?? '').trim();
  if (!raw) {
    editing.value = false;
    return;
  }
  const value = parseNumber(raw, { min: 20, max: 400, digits: 1 });
  if (value === undefined) {
    showToast(t('settings.outOfRange', { min: 20, max: 400 }));
    if (onBlur) editing.value = false;
    return;
  }
  editing.value = false;
  if (value != null) {
    logWeight(value);
    showToast(t('weight.saved', { kg: formatNumber(value, 1) }));
  }
}
</script>

<template>
  <div class="check-ins">
    <button
      v-for="h in habits" :key="h.id" type="button" class="chip habit-chip" :class="{ done: isDone(h.id) }"
      :aria-pressed="isDone(h.id)" @click="toggleHabit(h.id)"
    >
      <span class="emoji" aria-hidden="true">{{ h.icon || '✅' }}</span>
      {{ h.name }}
      <span v-if="streakOf(h.id) > 1" class="streak" :title="t('habit.streak', { n: streakOf(h.id) })">{{ streakOf(h.id) }}</span>
      <Icon v-if="isDone(h.id)" name="check" />
    </button>

    <form v-if="editing" class="chip weight-edit" @submit.prevent="save({ target: input })">
      <Icon name="scale" />
      <input
        ref="input" type="text" inputmode="decimal" :placeholder="weighIn ? formatNumber(weighIn.value, 1) : t('settings.weightPlaceholder')"
        :aria-label="t('settings.weight')" enterkeyhint="done" @blur="save($event, { onBlur: true })" @keydown.esc="cancel"
        @keydown.enter.prevent="save($event)"
      />
      <span>kg</span>
      <button type="submit" class="icon-btn weight-ok" :aria-label="t('body.save')" @mousedown.prevent><Icon name="check" /></button>
    </form>
    <button v-else type="button" class="chip weight-chip" :class="{ done: weighedToday }" @click="edit">
      <Icon name="scale" />{{ weightLabel }}
    </button>
  </div>
</template>
