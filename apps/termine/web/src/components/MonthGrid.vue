<script setup>
import { computed } from 'vue';
import { t } from '../i18n.js';
import { byDay, timeOf } from '../lib/calendar.js';
import { anchor, colorOf, range, today, visibleEvents, weekdayShort } from '../store.js';

// The month: six weeks, up to three events a day (dots on the phone). A day opens in the list.
defineEmits(['open', 'day']);
const SHOWN = 3;
const map = computed(() => byDay(visibleEvents.value, range.value.days));
const weeks = computed(() => Array.from({ length: 6 }, (_, w) => range.value.days.slice(w * 7, w * 7 + 7)));
const inMonth = (d) => d.slice(0, 7) === anchor.value.slice(0, 7);
</script>

<template>
  <div class="month">
    <div class="month-head">
      <span v-for="d in weeks[0]" :key="d">{{ weekdayShort(d) }}</span>
    </div>
    <div v-for="(week, w) in weeks" :key="w" class="month-week">
      <div v-for="d in week" :key="d" class="month-cell" :class="{ out: !inMonth(d), today: d === today }">
        <button type="button" class="month-num" @click="$emit('day', d)">{{ Number(d.slice(8, 10)) }}</button>
        <div class="month-events">
          <button v-for="e in map.get(d).slice(0, SHOWN)" :key="e.uid" type="button" class="month-event" :class="{ 'all-day': e.all_day, app: e.source.type === 'app' }" :style="{ '--ev': colorOf(e) }" :title="e.title" @click="$emit('open', e)">
            <span v-if="!e.all_day && e.start.slice(0, 10) === d" class="month-time">{{ timeOf(e.start) }}</span>{{ e.title }}
          </button>
          <button v-if="map.get(d).length > SHOWN" type="button" class="month-more" @click="$emit('day', d)">{{ t('cal.moreInDay', { n: map.get(d).length - SHOWN }) }}</button>
        </div>
        <span class="month-dots" aria-hidden="true">
          <i v-for="e in map.get(d).slice(0, 4)" :key="e.uid" :style="{ background: colorOf(e) }"></i>
        </span>
      </div>
    </div>
  </div>
</template>
