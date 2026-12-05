<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { lang, t } from '../i18n.js';
import { api } from '../kit/api.js';
import { APPS, handOff, hasApp } from '../kit/links.js';
import { errorText, showToast } from '../kit/util.js';
import { appUrl, colorOf, dayHeading, detailOf, hrefOf, load, sourceName, state, timeRange, today } from '../store.js';
import Icon from '../kit/components/Icon.vue';

// One event, over the page: when, where, from which calendar, the meeting link, the text.
// An app's entry links back to it. Escape or a tap beside it closes it.
const props = defineProps({ event: { type: Object, required: true } });
const emit = defineEmits(['close', 'edit']);

const e = computed(() => props.event);
const when = computed(() => {
  const day = e.value.start.slice(0, 10);
  const last = e.value.end.slice(0, 10);
  if (e.value.all_day) return day === last ? `${dayHeading(day)} · ${t('cal.allDay')}` : timeRange(e.value);
  return `${dayHeading(day)} · ${timeRange(e.value, day)}`;
});
const kindLabel = computed(() => ({ task: t('cal.task'), birthday: t('cal.birthday'), anniversary: t(e.value.partnership === 'married' ? 'cal.weddingDay' : 'cal.anniversaryDay'), trip: t('cal.trip'), place: t('cal.place'), plan: t('cal.plan') })[e.value.kind] || '');
// The meeting link is a button of its own; in the text it would only be noise
const text = computed(() => (e.value.meeting ? e.value.description.replaceAll(e.value.meeting, '').replace(/<\s*>/g, '') : e.value.description).trim());

// --- the meeting's note in Notizbuch (and last time's, for a repeating one) ---

// The note keeps the plain date ("Heute" would be wrong tomorrow): short in its title, in full in its text
const dateFmt = (opts) => new Intl.DateTimeFormat(lang.value, opts).format(new Date(`${e.value.start.slice(0, 10)}T12:00`));
const noteDate = computed(() => dateFmt({ day: 'numeric', month: 'short', year: 'numeric' }));
const noteWhen = computed(() => [dateFmt({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }), e.value.all_day ? '' : timeRange(e.value)].filter(Boolean).join(' · '));

const canNote = computed(() => state.notes && e.value.source.type !== 'app' && Boolean(appUrl('notizbuch')));
const note = ref(null);
const previous = ref(null);
const noteBusy = ref(false);
const noteUrl = (n) => (n && appUrl('notizbuch') ? `${appUrl('notizbuch')}${n.path}` : null);
async function loadNote() {
  if (!canNote.value) return;
  try {
    const answer = await api(`/notes?uid=${encodeURIComponent(e.value.uid)}`);
    note.value = answer.note;
    previous.value = answer.previous;
  } catch {
    // the button still works; it says why if Notizbuch is down
  }
}
// The note opens in a new tab at once: the tab is opened on the tap (or the browser would block
// it after waiting), and gets the address when Notizbuch has made the note
async function makeNote() {
  if (noteBusy.value) return;
  noteBusy.value = true;
  const tab = window.open('', '_blank');
  try {
    note.value = await api('/notes', {
      method: 'POST',
      body: { uid: e.value.uid, title: e.value.title, start: e.value.start, date: noteDate.value, when: noteWhen.value, location: e.value.location, feed: e.value.source.type === 'feed' ? e.value.source.id : null, lang: lang.value },
    });
    e.value.note = true;
    if (tab) tab.location.href = noteUrl(note.value);
  } catch (err) {
    tab?.close();
    showToast(errorText(err));
  } finally {
    noteBusy.value = false;
  }
}

// "Aufgabe in To-do": a follow-up task, due on the meeting's day (today for one that's past),
// with when and where it was and a link back here. To-do reads the day from ?due=.
const canTask = computed(() => hasApp('todo') && !(e.value.source.type === 'app' && e.value.source.id === 'todo'));
function makeTask() {
  const day = e.value.start.slice(0, 10);
  const backUrl = `${window.location.origin}/?day=${day}&event=${encodeURIComponent(e.value.uid)}`;
  const details = [when.value, e.value.location].filter(Boolean).join(' · ');
  handOff('todo', `/new?due=${day < today.value ? today.value : day}`, {
    title: e.value.title,
    due_date: day,
    text: details,
    from: { app: 'calendar', url: backUrl },
  });
}

// One occurrence of a repeating one of yours: changed on its own (the form), or left out
const repeating = computed(() => e.value.source.type === 'own' && Boolean(e.value.repeat));
async function skipOne() {
  if (!confirm(t('own.skipConfirm', { when: when.value }))) return;
  try {
    await api(`/own/${e.value.source.id}?only=${encodeURIComponent(e.value.uid)}`, { method: 'DELETE' });
    showToast(t('own.skipped'));
    emit('close');
    load();
  } catch (err) {
    showToast(errorText(err));
  }
}

const onKey = (ev) => ev.key === 'Escape' && emit('close');
onMounted(() => {
  document.addEventListener('keydown', onKey);
  loadNote();
});
onBeforeUnmount(() => document.removeEventListener('keydown', onKey));
</script>

<template>
  <div class="sheet-backdrop" @click.self="emit('close')">
    <article class="sheet card" role="dialog" aria-modal="true" :aria-label="e.title">
      <header class="sheet-head">
        <span class="sheet-dot" :style="{ background: colorOf(e) }" aria-hidden="true"></span>
        <h2>{{ e.title }}</h2>
        <button type="button" class="icon-btn" :aria-label="t('cal.close')" @click="emit('close')"><Icon name="close" /></button>
      </header>
      <p class="sheet-when">{{ when }}</p>
      <dl class="sheet-facts">
        <template v-if="e.location">
          <dt><Icon name="pin" /><span class="sr-only">{{ t('cal.where') }}</span></dt>
          <dd>{{ e.location }}</dd>
        </template>
        <template v-if="detailOf(e) && e.source.type === 'app'">
          <dt><Icon name="info" /></dt>
          <dd>{{ [kindLabel, detailOf(e)].filter(Boolean).join(' · ') }}</dd>
        </template>
        <template v-if="e.repeat">
          <dt><Icon name="refresh" /><span class="sr-only">{{ t('own.repeat') }}</span></dt>
          <dd>{{ t(`own.repeats.${e.repeat}`) }}</dd>
        </template>
        <dt><Icon name="calendar" /><span class="sr-only">{{ t('cal.from') }}</span></dt>
        <dd>{{ e.source.type === 'own' ? `${sourceName(e)} · ${t(`modes.${e.side}`)}` : sourceName(e) }}</dd>
      </dl>
      <div class="sheet-actions">
        <a v-if="e.meeting" :href="e.meeting" target="_blank" rel="noopener" class="btn primary"><Icon name="video" />{{ t('cal.joinLong') }}</a>
        <a v-if="hrefOf(e)" :href="hrefOf(e)" target="_blank" rel="noopener" class="btn"><Icon name="external" />{{ t('cal.open', { app: APPS[e.source.id]?.name }) }}</a>
        <a v-if="e.url && e.url !== e.meeting" :href="e.url" target="_blank" rel="noopener" class="btn"><Icon name="external" />{{ t('cal.link') }}</a>
        <button v-if="canTask" type="button" class="btn" @click="makeTask"><Icon name="check" />{{ t('cal.makeTask') }}</button>
        <button v-if="e.source.type === 'own'" type="button" class="btn" @click="emit('edit', e)"><Icon name="edit" />{{ t(repeating ? 'own.editAll' : 'own.edit') }}</button>
        <template v-if="repeating">
          <button type="button" class="btn" @click="emit('edit', e, { only: true })"><Icon name="edit" />{{ t('own.editOne') }}</button>
          <button type="button" class="btn subtle" @click="skipOne"><Icon name="close" />{{ t('own.skipOne') }}</button>
        </template>
      </div>
      <section v-if="canNote" class="sheet-note">
        <a v-if="note" :href="noteUrl(note)" target="_blank" rel="noopener" class="note-card">
          <Icon name="note" />
          <span class="note-body">
            <span class="note-title">{{ note.title || t('cal.noteUntitled') }}</span>
            <span v-if="note.snippet" class="note-snippet">{{ note.snippet }}</span>
          </span>
          <span v-if="note.checks" class="note-checks">{{ note.checks.done }}/{{ note.checks.total }}</span>
        </a>
        <button v-else type="button" class="btn" :disabled="noteBusy" @click="makeNote"><Icon name="note" />{{ t('cal.makeNote') }}</button>
        <a v-if="previous" :href="noteUrl(previous)" target="_blank" rel="noopener" class="note-previous">
          {{ t('cal.lastTime') }}: {{ previous.title || previous.snippet }}
        </a>
      </section>
      <p v-if="text" class="sheet-text">{{ text }}</p>
    </article>
  </div>
</template>
