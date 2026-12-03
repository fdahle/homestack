<script setup lang="ts">
// Who has a birthday or an anniversary soon — the list to check before walking into a family
// gathering (#/dates).
import { computed } from 'vue';
import { upcoming, type Occasion } from '../calendar';
import { t } from '../i18n';
import { shortName, today } from '../ui/format';
import { caption, DATES_SPAN, getFamily, state } from '../app/store';
import PersonBubble from './PersonBubble.vue';

const words = computed(() => (state.version, t()));
// Only the ones with someone to link to; a couple links to the first of the two.
const occasions = computed(() => (state.version, upcoming(getFamily(), today(), DATES_SPAN).filter((occasion) => occasion.people.length > 0)));
const weekday = computed(() => new Intl.DateTimeFormat(words.value.locale, { weekday: 'short', day: 'numeric', month: 'long', timeZone: 'UTC' }));

const key = (occasion: Occasion) => `${occasion.kind}|${occasion.people.map((person) => person.id).join('+')}`;
const href = (occasion: Occasion) => `#/p/${encodeURIComponent(occasion.people[0]!.id)}`;
const names = (occasion: Occasion) => occasion.people.map(shortName).join(' & ');
function what(occasion: Occasion): string {
  const relation = occasion.kind === 'birthday' ? caption(occasion.people[0]!) : undefined;
  const turns = occasion.kind === 'birthday' ? words.value.turns(occasion.years) : words.value.anniversary(occasion.kind, occasion.years);
  return [turns, relation].filter(Boolean).join(' · ');
}
const day = (occasion: Occasion) => weekday.value.format(new Date(Date.UTC(occasion.date.y, occasion.date.m - 1, occasion.date.d)));
</script>

<template>
  <article class="page-view">
    <h1 class="page-title">{{ words.datesTitle }}</h1>
    <p class="page-hint">{{ words.datesSpan(DATES_SPAN) }}</p>
    <p v-if="occasions.length === 0" class="page-hint">{{ words.datesNone }}</p>
    <ul v-else class="dates-list">
      <li v-for="occasion in occasions" :key="key(occasion)">
        <a :class="['dates-row', { 'is-today': occasion.days === 0 }]" :href="href(occasion)">
          <span class="dates-bubbles">
            <PersonBubble v-for="person in occasion.people" :key="person.id" :person="person" />
          </span>
          <span class="dates-text">
            <span class="dates-name">{{ names(occasion) }}</span>
            <span class="dates-what">{{ what(occasion) }}</span>
          </span>
          <span class="dates-when">
            <strong>{{ words.inDays(occasion.days) }}</strong>
            <small>{{ day(occasion) }}</small>
          </span>
        </a>
      </li>
    </ul>
  </article>
</template>
