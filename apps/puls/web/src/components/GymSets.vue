<script setup>
import { computed, ref } from 'vue';
import { lang, t } from '../i18n.js';
import { addSet, exerciseKey, exerciseNames, formatSets, lastTime, parseNumber, setsByExercise } from '../lib/training.js';
import { liveSessions, updateSession } from '../store/puls.js';
import { formatNumber, showToast, toDate } from '../kit/util.js';
import Icon from '../kit/components/Icon.vue';

// The exercises of a session, each with its sets (reps × kg) and what you did last time.
// A new exercise starts with last time's sets, so a usual workout is mostly checking numbers.
const props = defineProps({ session: Object });

const sets = computed(() => props.session.sets || []);
const blocks = computed(() => setsByExercise(sets.value).map((b) => ({ ...b, last: lastTime(liveSessions.value, b.exercise, props.session) })));
const names = computed(() => exerciseNames(liveSessions.value));
const save = (next) => updateSession(props.session.id, { sets: next });

const newName = ref('');
function addExercise() {
  const name = newName.value.trim().slice(0, 80);
  if (!name) return;
  newName.value = '';
  if (sets.value.some((s) => exerciseKey(s.exercise) === exerciseKey(name))) return;
  const last = lastTime(liveSessions.value, name, props.session);
  const start = last ? last.sets.map((s) => ({ exercise: name, reps: s.reps, weight: s.weight })) : [{ exercise: name, reps: null, weight: null }];
  save([...sets.value, ...start]);
}

// One more set, like the one before it
function moreSets(block) {
  const prev = block.sets.at(-1);
  save(addSet(sets.value, block.exercise, { reps: prev?.reps, weight: prev?.weight }));
}

function setValue(index, key, value) {
  const n = key === 'reps' ? parseNumber(value, { max: 10_000, digits: 0 }) : parseNumber(value, { max: 2000, digits: 2 });
  if (n === undefined) return showToast(t('session.badNumber'));
  if (sets.value[index][key] === n) return;
  save(sets.value.map((s, i) => (i === index ? { ...s, [key]: n } : s)));
}

const removeSet = (index) => save(sets.value.filter((_, i) => i !== index));

function removeExercise(block) {
  const before = sets.value;
  save(before.filter((s) => exerciseKey(s.exercise) !== exerciseKey(block.exercise)));
  showToast(t('session.exerciseRemoved', { name: block.exercise }), { label: t('undo'), run: () => save(before) });
}

function rename(block, value) {
  const name = value.trim().slice(0, 80);
  if (!name || name === block.exercise) return;
  save(sets.value.map((s) => (exerciseKey(s.exercise) === exerciseKey(block.exercise) ? { ...s, exercise: name } : s)));
}

const kg = (n) => formatNumber(n, 2);
const lastLine = (last) => t('session.lastTime', {
  date: new Intl.DateTimeFormat(lang.value, { day: 'numeric', month: 'short' }).format(toDate(last.date)),
  sets: formatSets(last.sets, kg),
});
</script>

<template>
  <div class="gym-sets">
    <div v-for="b in blocks" :key="exerciseKey(b.exercise)" class="exercise">
      <div class="exercise-head">
        <input class="exercise-name" :value="b.exercise" :aria-label="t('session.exercise')" maxlength="80" @change="rename(b, $event.target.value)" />
        <button type="button" class="icon-btn small-btn" :aria-label="t('session.removeExercise')" @click="removeExercise(b)"><Icon name="trash" /></button>
      </div>
      <p class="muted small last-time">{{ b.last ? lastLine(b.last) : t('session.firstTime') }}</p>
      <ol class="set-list">
        <li v-for="(s, i) in b.sets" :key="s.index">
          <span class="set-no">{{ i + 1 }}</span>
          <label>
            <input type="text" inputmode="numeric" :value="s.reps ?? ''" placeholder="–" @change="setValue(s.index, 'reps', $event.target.value)" />
            <span>{{ t('session.reps') }}</span>
          </label>
          <span class="muted">×</span>
          <label>
            <input type="text" inputmode="decimal" :value="s.weight != null ? kg(s.weight) : ''" placeholder="–" @change="setValue(s.index, 'weight', $event.target.value)" />
            <span>kg</span>
          </label>
          <button type="button" class="icon-btn small-btn" :aria-label="t('session.removeSet')" @click="removeSet(s.index)"><Icon name="minus" /></button>
        </li>
      </ol>
      <button type="button" class="link-btn small" @click="moreSets(b)"><Icon name="plus" />{{ t('session.addSet') }}</button>
    </div>

    <form class="exercise-add" @submit.prevent="addExercise">
      <Icon name="plus" />
      <input v-model="newName" list="exercise-names" :placeholder="t('session.exercisePlaceholder')" :aria-label="t('session.exercise')" maxlength="80" enterkeyhint="done" />
      <datalist id="exercise-names">
        <option v-for="n in names" :key="n" :value="n"></option>
      </datalist>
      <button v-if="newName.trim()" class="btn small">{{ t('sport.add') }}</button>
    </form>
  </div>
</template>
