<script setup lang="ts">
// Everyone in the family, as a list to look through (#/people): by surname, narrowed by a word
// typed, by the living or the dead, or by what a tile on the numbers page counted
// (#/people/surname:Bauer — directory.ts). Two columns on a computer, one on a phone.
import { computed, ref } from 'vue';
import { countryLabel } from '../countries';
import { directory, knownFilter } from '../directory';
import { t } from '../i18n';
import { placeName } from '../places';
import type { Person } from '../parser/types';
import { displayName, lifespan } from '../ui/format';
import { caption, getFamily, relationWords, state } from '../app/store';
import PersonBubble from './PersonBubble.vue';

const props = defineProps<{ filter: string }>();

const words = computed(() => (state.version, t()));
const query = ref('');

/** The filter in the address, said in words: "Nachname Bauer". */
const filterLabel = computed(() => {
  void state.version;
  if (!knownFilter(props.filter) || props.filter === 'living' || props.filter === 'deceased') return undefined;
  const [kind, ...rest] = props.filter.split(':');
  const value = rest.join(':');
  const w = t();
  switch (kind) {
    case 'surname':
      return w.filterSurname(value);
    case 'birthplace':
      return w.filterBirthplace(placeName(value));
    case 'birthcountry':
      return w.filterBirthcountry(countryLabel(value));
    case 'country':
      return w.filterCountry(countryLabel(value));
    case 'month':
      return w.filterMonth(w.months[Number(value) - 1] ?? value);
    default:
      return undefined;
  }
});

const people = computed(() => {
  void state.version;
  const family = getFamily();
  const listed = directory(family, props.filter);
  if (!query.value.trim()) return listed;
  // Typed words: the app's own search — name, place, job, year, what they are to you.
  const found = new Set(family.search(query.value, { extra: relationWords, limit: 10_000 }).map((person) => person.id));
  return listed.filter((person) => found.has(person.id));
});

const href = (person: Person) => `#/p/${encodeURIComponent(person.id)}`;
const detail = (person: Person) => [caption(person), lifespan(person), person.lives && placeName(person.lives)].filter(Boolean).join(' · ');
const chips = computed(() => [
  { filter: '', label: words.value.everyoneShort },
  { filter: 'living', label: words.value.living },
  { filter: 'deceased', label: words.value.deceased },
]);
</script>

<template>
  <article class="page-view people-view">
    <h1 class="page-title">{{ words.everyone }}</h1>
    <div class="people-filters">
      <input v-model="query" type="search" class="input input-sm people-search" :placeholder="words.pickerPlaceholder" :aria-label="words.search" />
      <div class="people-chips" role="group" :aria-label="words.everyone">
        <a v-for="chip in chips" :key="chip.filter" :href="chip.filter ? `#/people/${chip.filter}` : '#/people'" :class="['btn btn-xs', filter === chip.filter ? 'btn-primary' : 'btn-soft']" :aria-current="filter === chip.filter ? 'page' : undefined">{{ chip.label }}</a>
        <a v-if="filterLabel" href="#/people" class="btn btn-xs btn-primary" :title="words.close">{{ filterLabel }} ×</a>
      </div>
    </div>
    <p class="page-hint">{{ words.peopleCount(people.length) }}</p>
    <ul class="gap-list people-list">
      <li v-for="person in people" :key="person.id">
        <a class="gap-row" :href="href(person)">
          <PersonBubble :person="person" />
          <span class="gap-name">{{ displayName(person) }}</span>
          <span class="gap-detail">{{ detail(person) }}</span>
        </a>
      </li>
    </ul>
  </article>
</template>
