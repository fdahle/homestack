<script setup>
import { computed, onBeforeUnmount, onMounted } from 'vue';
import { t } from '../i18n.js';
import { APPS } from '../kit/links.js';
import { colorOf, dayHeading, detailOf, hrefOf, sourceName, timeRange } from '../store.js';
import Icon from '../kit/components/Icon.vue';

// One event, over the page: when, where, from which calendar, the meeting link, the text.
// An app's entry links back to it. Escape or a tap beside it closes it.
const props = defineProps({ event: { type: Object, required: true } });
const emit = defineEmits(['close']);

const e = computed(() => props.event);
const when = computed(() => {
  const day = e.value.start.slice(0, 10);
  const last = e.value.end.slice(0, 10);
  if (e.value.all_day) return day === last ? `${dayHeading(day)} · ${t('cal.allDay')}` : timeRange(e.value);
  return `${dayHeading(day)} · ${timeRange(e.value, day)}`;
});
const kindLabel = computed(() => ({ task: t('cal.task'), birthday: t('cal.birthday'), trip: t('cal.trip'), place: t('cal.place'), plan: t('cal.plan') })[e.value.kind] || '');
// The meeting link is a button of its own; in the text it would only be noise
const text = computed(() => (e.value.meeting ? e.value.description.replaceAll(e.value.meeting, '').replace(/<\s*>/g, '') : e.value.description).trim());

const onKey = (ev) => ev.key === 'Escape' && emit('close');
onMounted(() => document.addEventListener('keydown', onKey));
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
        <dt><Icon name="calendar" /><span class="sr-only">{{ t('cal.from') }}</span></dt>
        <dd>{{ sourceName(e) }}</dd>
      </dl>
      <div class="sheet-actions">
        <a v-if="e.meeting" :href="e.meeting" target="_blank" rel="noopener" class="btn primary"><Icon name="video" />{{ t('cal.joinLong') }}</a>
        <a v-if="hrefOf(e)" :href="hrefOf(e)" target="_blank" rel="noopener" class="btn"><Icon name="external" />{{ t('cal.open', { app: APPS[e.source.id]?.name }) }}</a>
        <a v-if="e.url && e.url !== e.meeting" :href="e.url" target="_blank" rel="noopener" class="btn"><Icon name="external" />{{ t('cal.link') }}</a>
      </div>
      <p v-if="text" class="sheet-text">{{ text }}</p>
    </article>
  </div>
</template>
