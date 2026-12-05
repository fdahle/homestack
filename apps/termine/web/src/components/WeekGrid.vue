<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { t } from '../i18n.js';
import { byDay, layoutDay } from '../lib/calendar.js';
import { colorOf, range, timeRange, today, visibleEvents, weekdayShort } from '../store.js';

// The week: an hour grid from Monday to Sunday, the all-day events above it. Meetings that
// overlap stand side by side. Opens scrolled to the morning; a line marks now. A tap on a free
// time asks for a new appointment from that half hour.
const emit = defineEmits(['open', 'day', 'new']);
const HOUR = 48; // px per hour
const hours = Array.from({ length: 24 }, (_, h) => h);

const allDay = computed(() => {
  const map = byDay(visibleEvents.value.filter((e) => e.all_day), range.value.days);
  return range.value.days.map((d) => ({ day: d, events: map.get(d) }));
});
const columns = computed(() => range.value.days.map((d) => ({ day: d, boxes: layoutDay(visibleEvents.value, d, { minHeight: 22 }) })));

const nowMinutes = ref(0);
const tick = () => {
  const n = new Date();
  nowMinutes.value = n.getHours() * 60 + n.getMinutes();
};
let timer;
const scroller = ref(null);
// The morning (7:00), or an hour before the first event of the week if that's earlier
function scrollToMorning() {
  const first = Math.min(...columns.value.flatMap((c) => c.boxes.map((b) => b.top)), 7 * 60);
  if (scroller.value) scroller.value.scrollTop = Math.max(0, first - 60) * (HOUR / 60);
}
onMounted(() => {
  tick();
  timer = setInterval(tick, 60_000);
  nextTick(scrollToMorning);
});
onBeforeUnmount(() => clearInterval(timer));
watch(() => range.value.from, () => nextTick(scrollToMorning));

const px = (minutes) => `${(minutes * HOUR) / 60}px`;
function freeTap(day, ev) {
  if (ev.target.closest('.week-event')) return;
  const y = ev.clientY - ev.currentTarget.getBoundingClientRect().top;
  const minutes = Math.min(23 * 60 + 30, Math.max(0, Math.floor((y * 60) / HOUR / 30) * 30));
  emit('new', { day, minutes });
}
const dayNumber = (d) => Number(d.slice(8, 10));
</script>

<template>
  <div class="week">
    <div class="week-head">
      <span class="week-gutter"></span>
      <button v-for="d in range.days" :key="d" type="button" class="week-day" :class="{ today: d === today }" @click="$emit('day', d)">
        <span class="week-dayname">{{ weekdayShort(d) }}</span>
        <span class="week-daynum">{{ dayNumber(d) }}</span>
      </button>
    </div>
    <div class="week-allday">
      <span class="week-gutter muted">{{ t('cal.allDay') }}</span>
      <div v-for="c in allDay" :key="c.day" class="week-allday-cell">
        <button v-for="e in c.events" :key="e.uid" type="button" class="chip-event" :class="{ app: e.source.type === 'app' }" :style="{ '--ev': colorOf(e) }" :title="e.title" @click="$emit('open', e)">{{ e.title }}</button>
      </div>
    </div>
    <div ref="scroller" class="week-scroll">
      <div class="week-grid" :style="{ height: px(24 * 60) }">
        <div class="week-hours">
          <span v-for="h in hours" :key="h" class="week-hour" :style="{ top: px(h * 60) }">{{ h ? `${String(h).padStart(2, '0')}:00` : '' }}</span>
        </div>
        <div v-for="c in columns" :key="c.day" class="week-col" :class="{ today: c.day === today }" @click="freeTap(c.day, $event)">
          <span v-for="h in hours" :key="h" class="week-line" :style="{ top: px(h * 60) }"></span>
          <button
            v-for="b in c.boxes"
            :key="b.event.uid"
            type="button"
            class="week-event"
            :class="{ short: b.height < 40 }"
            :style="{ top: px(b.top), height: px(b.height), left: `calc(${b.left * 100}% + 1px)`, width: `calc(${b.width * 100}% - 3px)`, '--ev': colorOf(b.event) }"
            :title="`${timeRange(b.event, c.day)} ${b.event.title}`"
            @click="emit('open', b.event)"
          >
            <span class="week-event-title">{{ b.event.title }}</span>
            <span class="week-event-time">{{ timeRange(b.event, c.day) }}</span>
          </button>
          <span v-if="c.day === today" class="week-now" :style="{ top: px(nowMinutes) }" aria-hidden="true"></span>
        </div>
      </div>
    </div>
  </div>
</template>
