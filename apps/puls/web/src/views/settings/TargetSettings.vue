<script setup>
import { computed } from 'vue';
import { t } from '../../i18n.js';
import { errorText, online, showToast } from '../../api.js';
import { logWeight, saveTarget, store, target, weight } from '../../store/puls.js';
import TopBar from '../../kit/components/TopBar.vue';

// The target: lose, hold or gain, the base burn and the offset, protein per kilo, today's weight
const goal = computed(() => store.settings.target);
// Switching the goal suggests an offset; you can change it after
const OFFSETS = { hold: 0, lose: -300, gain: 250 };

async function save(changes) {
  try {
    await saveTarget(changes);
    showToast(t('saved'));
  } catch (err) {
    showToast(errorText(err));
  }
}

const setGoal = (value) => save({ goal: value, offsetKcal: OFFSETS[value] });

function setNumber(key, value, min, max) {
  const n = Number(value);
  if (value === '' || !Number.isFinite(n) || n < min || n > max) return showToast(t('settings.outOfRange', { min, max }));
  if (n !== goal.value[key]) save({ [key]: n });
}

function setWeight(value) {
  const n = Math.round(Number(String(value).replace(',', '.')) * 10) / 10;
  if (!Number.isFinite(n) || n < 20 || n > 400) return showToast(t('settings.outOfRange', { min: 20, max: 400 }));
  logWeight(n);
  showToast(t('saved'));
}
</script>

<template>
  <TopBar :title="t('settings.target')" back="/settings" />
  <main>
    <section class="card form">
      <p class="muted small">{{ t('settings.targetHow') }}</p>
      <p v-if="!online" class="warn small">{{ t('settings.offlineOnly') }}</p>
      <div class="segmented wide" role="radiogroup" :aria-label="t('settings.goal')">
        <button
          v-for="g in ['lose', 'hold', 'gain']" :key="g" type="button" role="radio" :aria-checked="goal.goal === g"
          :class="{ active: goal.goal === g }" :disabled="!online" @click="setGoal(g)"
        >{{ t(`goals.${g}`) }}</button>
      </div>
      <div class="setting-grid">
        <label>
          <span>{{ t('settings.baseKcal') }}</span>
          <input type="number" inputmode="numeric" min="1000" max="6000" step="50" :value="goal.baseKcal" :disabled="!online" @change="setNumber('baseKcal', $event.target.value, 1000, 6000)" />
        </label>
        <label>
          <span>{{ t('settings.offsetKcal') }}</span>
          <input type="number" inputmode="numeric" min="-1500" max="1500" step="50" :value="goal.offsetKcal" :disabled="!online" @change="setNumber('offsetKcal', $event.target.value, -1500, 1500)" />
        </label>
        <label>
          <span>{{ t('settings.proteinPerKg') }}</span>
          <input type="number" inputmode="decimal" min="0.5" max="3" step="0.1" :value="goal.proteinPerKg" :disabled="!online" @change="setNumber('proteinPerKg', $event.target.value, 0.5, 3)" />
        </label>
        <label>
          <span>{{ t('settings.weight') }}</span>
          <input type="text" inputmode="decimal" :value="weight ?? ''" :placeholder="t('settings.weightPlaceholder')" @change="setWeight($event.target.value)" />
        </label>
        <label>
          <span>{{ t('settings.streakSessions') }}</span>
          <input type="number" inputmode="numeric" min="1" max="14" step="1" :value="goal.streakSessionsPerWeek ?? 2" :disabled="!online" @change="setNumber('streakSessionsPerWeek', Math.round(Number($event.target.value)), 1, 14)" />
        </label>
      </div>
      <p class="target-summary">
        {{ t('settings.targetSummary', { low: target.low, high: target.high }) }}
        <template v-if="target.protein">{{ t('settings.proteinSummary', { n: target.protein }) }}</template>
        <span v-else class="muted">{{ t('settings.noWeight') }}</span>
      </p>
      <p v-if="target.burn" class="muted small">{{ t('settings.garminNow', { resting: target.burn.resting, active: target.burn.active }) }}</p>
      <p v-else class="muted small">{{ t('settings.garminLater') }}</p>
    </section>
  </main>
</template>
