<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { lang, t } from '../i18n.js';
import { errorText, relativeDay, showToast } from '../api.js';
import { addHabit, deleteHabit, deleteSport, habits, liveMeals, liveSessions, loadSettings, logWeight, saveTarget, sessionCount, sports, store, streakOf, sync, target, updateHabit, updateSport, weight } from '../store/puls.js';
import { HABIT_EMOJIS, HABIT_IDEAS } from '../lib/habits.js';
import { SPORT_EMOJIS } from '../lib/training.js';
import TopBar from '../kit/components/TopBar.vue';
import Icon from '../kit/components/Icon.vue';
import AccountCards from '../kit/components/AccountCards.vue';
import SyncState from '../components/SyncState.vue';
import GarminCard from '../components/GarminCard.vue';

const online = ref(navigator.onLine);
const onLine = () => (online.value = navigator.onLine);
onMounted(() => {
  ['online', 'offline'].forEach((e) => window.addEventListener(e, onLine));
  loadSettings();
});
onBeforeUnmount(() => ['online', 'offline'].forEach((e) => window.removeEventListener(e, onLine)));

// --- the target ---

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

// --- sports ---

// The emoji choices, with a sport's own one first if it isn't among them
const emojisFor = (sport) => (sport.icon && !SPORT_EMOJIS.includes(sport.icon) ? [sport.icon, ...SPORT_EMOJIS] : SPORT_EMOJIS);

function renameSport(sport, value) {
  const name = value.trim().slice(0, 200);
  if (name && name !== sport.name) updateSport(sport.id, { name });
}

// --- habits ---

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

// --- this device ---

const lastSync = computed(() => {
  if (!store.lastSync) return t('settings.never');
  const time = new Date(store.lastSync).toLocaleTimeString(lang.value, { hour: '2-digit', minute: '2-digit' });
  return t('settings.lastSync', { when: `${relativeDay(store.lastSync)}, ${time}` });
});
</script>

<template>
  <TopBar :title="t('nav.settings')" sidebar-page back="/" />
  <main>
    <AccountCards>
      <section class="card form">
        <h2><Icon name="target" />{{ t('settings.target') }}</h2>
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
        </div>
        <p class="target-summary">
          {{ t('settings.targetSummary', { low: target.low, high: target.high }) }}
          <template v-if="target.protein">{{ t('settings.proteinSummary', { n: target.protein }) }}</template>
          <span v-else class="muted">{{ t('settings.noWeight') }}</span>
        </p>
        <p v-if="target.burn" class="muted small">{{ t('settings.garminNow', { resting: target.burn.resting, active: target.burn.active }) }}</p>
        <p v-else class="muted small">{{ t('settings.garminLater') }}</p>
      </section>

      <GarminCard :online="online" />

      <section class="card form">
        <h2><Icon name="dumbbell" />{{ t('settings.sports') }}</h2>
        <p class="muted small">{{ t('settings.sportsHow') }}</p>
        <ul v-if="sports.length" class="sport-list">
          <li v-for="s in sports" :key="s.id">
            <select class="emoji-select" :value="s.icon" :aria-label="t('sport.icon')" @change="updateSport(s.id, { icon: $event.target.value })">
              <option v-for="e in emojisFor(s)" :key="e" :value="e">{{ e }}</option>
            </select>
            <input :value="s.name" :aria-label="t('sport.name')" maxlength="200" @change="renameSport(s, $event.target.value)" />
            <span class="muted small sport-count">{{ sessionCount(s.id) === 1 ? t('training.one') : t('training.many', { n: sessionCount(s.id) }) }}</span>
            <button
              type="button" class="icon-btn small-btn" :disabled="sessionCount(s.id) > 0"
              :aria-label="t('sport.delete')" :title="sessionCount(s.id) ? t('sport.inUse') : t('sport.delete')" @click="deleteSport(s.id)"
            ><Icon name="trash" /></button>
          </li>
        </ul>
        <p v-else class="muted small">{{ t('settings.noSports') }}</p>
      </section>

      <section class="card form">
        <h2><Icon name="check" />{{ t('settings.habits') }}</h2>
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

      <section class="card form">
        <h2><Icon name="sparkle" />{{ t('settings.ai') }}</h2>
        <p class="muted small">{{ t('settings.aiHow') }}</p>
        <p v-if="store.settings.ai" class="ok small"><Icon name="check" /> {{ t('settings.aiOn') }}</p>
        <p v-else class="warn small">{{ t('settings.aiOff') }}</p>
      </section>

      <section class="card form">
        <h2><Icon name="sync" />{{ t('settings.device') }}<span class="grow"></span><SyncState /></h2>
        <p class="muted small">{{ t('settings.deviceHow') }}</p>
        <div class="sync-facts">
          <span>{{ t('settings.stored', { n: liveMeals.length, sessions: liveSessions.length }) }}</span>
          <span v-if="store.pending" class="warn">{{ t('settings.pending', { n: store.pending }) }}</span>
          <span class="muted">{{ lastSync }}</span>
          <span v-if="store.status === 'offline'" class="warn">{{ t('sync.offline') }}</span>
        </div>
        <button class="btn" :disabled="store.status === 'syncing'" @click="sync()"><Icon name="sync" />{{ t('settings.syncNow') }}</button>
      </section>
    </AccountCards>
  </main>
</template>
