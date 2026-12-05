<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { t } from '../i18n.js';
import { api } from '../kit/api.js';
import { errorText, showToast } from '../kit/util.js';
import { addDays, daysBetween, plusHour } from '../lib/calendar.js';
import { load } from '../store.js';
import Icon from '../kit/components/Icon.vue';

// A new appointment of your own, or one to change (id): the title, all day or from–to, where,
// private or work, how it repeats and until when, notes. A repeating one changes as a whole,
// or with `only` ({ uid, start, end } of one occurrence) just that one: it becomes an appointment
// of its own, and "Entfernen" leaves it out of the series.
// preset (new ones): { day, time?, kind, title?, notes? } from where you tapped (or To-do handed over).
const props = defineProps({ id: { type: Number, default: null }, preset: { type: Object, default: () => ({}) }, only: { type: Object, default: null } });
const emit = defineEmits(['close', 'saved']);

const REPEATS = ['', 'daily', 'weekly', 'biweekly', 'monthly', 'yearly'];
const pad = (n) => String(n).padStart(2, '0');

const startTime = props.preset.time || '09:00';
const form = reactive({
  title: props.preset.title || '',
  all_day: Boolean(props.preset.allDay),
  startDay: props.preset.day,
  startTime,
  endDay: props.preset.day,
  endTime: plusHour(startTime),
  location: '',
  notes: props.preset.notes || '',
  kind: props.preset.kind === 'work' ? 'work' : 'private',
  repeat: '',
  until: '',
});
const loaded = ref(!props.id);
const busy = ref(false);
const titleInput = ref(null);

onMounted(async () => {
  if (props.id) {
    try {
      const row = await api(`/own/${props.id}`);
      Object.assign(form, {
        title: row.title,
        all_day: row.all_day,
        startDay: row.start.slice(0, 10),
        startTime: row.all_day ? '09:00' : row.start.slice(11, 16),
        endDay: row.end.slice(0, 10),
        endTime: row.all_day ? '10:00' : row.end.slice(11, 16),
        location: row.location,
        notes: row.notes,
        kind: row.kind,
        repeat: row.repeat,
        until: row.repeat_until || '',
      });
      if (props.only) {
        // This occurrence's days and times, not the series' first
        const { start, end } = props.only;
        Object.assign(form, {
          startDay: start.slice(0, 10),
          startTime: row.all_day ? '09:00' : start.slice(11, 16),
          endDay: end.slice(0, 10),
          endTime: row.all_day ? '10:00' : end.slice(11, 16),
          repeat: '',
          until: '',
        });
      }
      last = { day: form.startDay, time: form.startTime };
      loaded.value = true;
    } catch (err) {
      showToast(errorText(err));
      emit('close');
      return;
    }
  }
  await nextTick();
  titleInput.value?.focus();
});

// Moving the start moves the end with it, so the length stays
let last = { day: form.startDay, time: form.startTime };
watch(() => [form.startDay, form.startTime], ([day, time]) => {
  if (!loaded.value || !day) return;
  const shiftDays = last.day ? daysBetween(last.day, day) : 0;
  if (form.endDay) form.endDay = addDays(form.endDay, shiftDays);
  if (time && last.time && form.endDay === day) {
    const minutes = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
    const length = minutes(form.endTime) - minutes(last.time);
    const end = Math.min(23 * 60 + 59, minutes(time) + Math.max(0, length));
    form.endTime = `${pad(Math.floor(end / 60))}:${pad(end % 60)}`;
  }
  last = { day, time };
});

const endBeforeStart = computed(() => {
  if (!form.startDay || !form.endDay) return false;
  if (form.endDay !== form.startDay) return form.endDay < form.startDay;
  return !form.all_day && form.endTime < form.startTime;
});
const canSave = computed(() => loaded.value && form.title.trim() && form.startDay && !endBeforeStart.value && (form.all_day || (form.startTime && form.endTime)));

async function save() {
  if (!canSave.value || busy.value) return;
  busy.value = true;
  const body = {
    title: form.title,
    all_day: form.all_day,
    start: form.all_day ? form.startDay : `${form.startDay}T${form.startTime}`,
    end: form.all_day ? form.endDay || form.startDay : `${form.endDay || form.startDay}T${form.endTime}`,
    location: form.location,
    notes: form.notes,
    kind: form.kind,
    repeat: form.repeat,
    repeat_until: form.repeat && form.until ? form.until : null,
  };
  try {
    const only = props.only ? `?only=${encodeURIComponent(props.only.uid)}` : '';
    const row = await api(props.id ? `/own/${props.id}${only}` : '/own', { method: props.id ? 'PUT' : 'POST', body });
    showToast(t(props.id ? 'own.saved' : 'own.added'));
    await load();
    emit('saved', row);
  } catch (err) {
    showToast(errorText(err));
  } finally {
    busy.value = false;
  }
}

async function remove() {
  if (!confirm(t(props.only ? 'own.skipConfirm' : form.repeat ? 'own.removeAllConfirm' : 'own.removeConfirm', { title: form.title, when: form.startDay }))) return;
  busy.value = true;
  try {
    await api(`/own/${props.id}${props.only ? `?only=${encodeURIComponent(props.only.uid)}` : ''}`, { method: 'DELETE' });
    showToast(t(props.only ? 'own.skipped' : 'own.removed'));
    await load();
    emit('saved', null);
  } catch (err) {
    showToast(errorText(err));
  } finally {
    busy.value = false;
  }
}

const onKey = (ev) => ev.key === 'Escape' && emit('close');
onMounted(() => document.addEventListener('keydown', onKey));
onBeforeUnmount(() => document.removeEventListener('keydown', onKey));
</script>

<template>
  <div class="sheet-backdrop" @click.self="emit('close')">
    <article class="sheet card own-form" role="dialog" aria-modal="true" :aria-label="t(only ? 'own.editOne' : id ? 'own.edit' : 'own.new')">
      <header class="sheet-head">
        <h2>{{ t(only ? 'own.editOne' : id ? 'own.edit' : 'own.new') }}</h2>
        <button type="button" class="icon-btn" :aria-label="t('cal.close')" @click="emit('close')"><Icon name="close" /></button>
      </header>
      <form class="form" @submit.prevent="save">
        <input ref="titleInput" v-model="form.title" type="text" maxlength="200" class="own-title" :placeholder="t('own.titlePlaceholder')" :aria-label="t('own.title')" required />

        <label class="check-label"><input v-model="form.all_day" type="checkbox" />{{ t('cal.allDay') }}</label>
        <div class="own-when">
          <label>
            <span class="field-label">{{ t('own.start') }}</span>
            <span class="own-pair">
              <input v-model="form.startDay" type="date" required />
              <input v-if="!form.all_day" v-model="form.startTime" type="time" required />
            </span>
          </label>
          <label>
            <span class="field-label">{{ t('own.end') }}</span>
            <span class="own-pair">
              <input v-model="form.endDay" type="date" :min="form.startDay" required />
              <input v-if="!form.all_day" v-model="form.endTime" type="time" required />
            </span>
          </label>
        </div>
        <p v-if="endBeforeStart" class="error small">{{ t('own.endBeforeStart') }}</p>

        <label>
          <span class="field-label">{{ t('cal.where') }}</span>
          <input v-model="form.location" type="text" maxlength="300" :placeholder="t('own.locationPlaceholder')" />
        </label>

        <div>
          <span class="field-label">{{ t('settings.kind') }}</span>
          <span class="segmented" role="radiogroup" :aria-label="t('settings.kind')">
            <button v-for="k in ['private', 'work']" :key="k" type="button" role="radio" :class="{ active: form.kind === k }" :aria-checked="form.kind === k" @click="form.kind = k">{{ t(`modes.${k}`) }}</button>
          </span>
        </div>

        <div v-if="!only" class="own-when">
          <label>
            <span class="field-label">{{ t('own.repeat') }}</span>
            <select v-model="form.repeat">
              <option v-for="r in REPEATS" :key="r" :value="r">{{ t(`own.repeats.${r || 'none'}`) }}</option>
            </select>
          </label>
          <label v-if="form.repeat">
            <span class="field-label">{{ t('own.until') }}</span>
            <input v-model="form.until" type="date" :min="form.startDay" />
          </label>
        </div>

        <label>
          <span class="field-label">{{ t('own.notes') }}</span>
          <textarea v-model="form.notes" rows="3" maxlength="4000"></textarea>
        </label>

        <div class="row-buttons">
          <button type="submit" class="btn primary" :disabled="!canSave || busy">{{ t('own.save') }}</button>
          <button type="button" class="btn subtle" @click="emit('close')">{{ t('own.cancel') }}</button>
          <button v-if="id" type="button" class="btn subtle danger own-remove" :disabled="busy" @click="remove"><Icon name="trash" />{{ t(only ? 'own.skipOne' : 'own.remove') }}</button>
        </div>
      </form>
    </article>
  </div>
</template>
