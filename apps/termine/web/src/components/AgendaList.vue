<script setup>
import { computed } from 'vue';
import { t } from '../i18n.js';
import { byDay, MAX_AGENDA_DAYS } from '../lib/calendar.js';
import { agendaDays, colorOf, dayHeading, detailOf, iconOf, moreAgendaDays, range, sourceName, state, timeRange, today, visibleEvents } from '../store.js';
import Icon from '../kit/components/Icon.vue';

// The list: day by day, only the days with something on, the time on the left. A tap opens it.
defineEmits(['open']);
const groups = computed(() => [...byDay(visibleEvents.value, range.value.days)].filter(([, list]) => list.length));
</script>

<template>
  <div class="agenda">
    <p v-if="!groups.length && !state.loading" class="muted agenda-empty">{{ t('cal.nothing') }}</p>
    <section v-for="[day, list] in groups" :key="day" class="agenda-day" :class="{ today: day === today }">
      <h2 class="agenda-heading">{{ dayHeading(day) }}</h2>
      <ul class="agenda-list">
        <li v-for="e in list" :key="e.uid">
          <button type="button" class="agenda-row" @click="$emit('open', e)">
            <span class="agenda-time">{{ timeRange(e, day) }}</span>
            <span class="agenda-bar" :style="{ background: colorOf(e) }" aria-hidden="true"></span>
            <span class="agenda-body">
              <span class="agenda-title"><Icon v-if="iconOf(e)" :name="iconOf(e)" class="kind-icon" />{{ e.title }}<Icon v-if="e.note" name="note" class="note-mark" :aria-label="t('cal.hasNote')" /></span>
              <span class="agenda-detail">{{ [detailOf(e), sourceName(e)].filter(Boolean).join(' · ') }}</span>
            </span>
            <a v-if="e.meeting" :href="e.meeting" target="_blank" rel="noopener" class="btn small join" :title="t('cal.joinLong')" @click.stop>
              <Icon name="video" /><span>{{ t('cal.join') }}</span>
            </a>
          </button>
        </li>
      </ul>
    </section>
    <button v-if="(groups.length || !state.loading) && agendaDays < MAX_AGENDA_DAYS" type="button" class="btn subtle agenda-more" @click="moreAgendaDays">{{ t('cal.more') }}</button>
  </div>
</template>
