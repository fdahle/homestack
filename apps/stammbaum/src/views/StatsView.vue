<script setup lang="ts">
// The family's records as tiles: how many, how old, how long (#/stats). A tile about one person
// opens them; one that counts people opens them on the people page (#/people/…, directory.ts),
// and a tile listing places, countries or names opens each on its own.
import { computed } from 'vue';
import { countryLabel } from '../countries';
import { t } from '../i18n';
import type { Person } from '../parser/types';
import { placeName } from '../places';
import { familyStats } from '../stats';
import { shortName, today, year } from '../ui/format';
import { getFamily, state } from '../app/store';

interface Tile {
  label: string;
  value: string;
  detail?: string | undefined;
  /** Where the tile leads: the person it names, or the people it counts. */
  href?: string | undefined;
  /** Several values, each its own link, in place of the detail (or of the value, with `inValue`). */
  links?: Array<{ text: string; href: string }> | undefined;
  inValue?: boolean;
}

const personHref = (person: Person | undefined) => (person ? `#/p/${encodeURIComponent(person.id)}` : undefined);
const peopleHref = (filter: string) => `#/people/${encodeURIComponent(filter)}`;

const words = computed(() => (state.version, t()));

const records = computed((): Tile[] => {
  void state.version;
  const stats = familyStats(getFamily(), today());
  const w = t();
  const list: Tile[] = [];
  const add = (label: string, value: string, detail?: string, person?: Person) => list.push({ label, value, detail, href: personHref(person) });
  const couple = (people: Person[]) => people.map(shortName).join(' & ');

  list.push({ label: w.statPeople, value: String(stats.people), detail: w.statPeopleDetail(stats.living, stats.deceased), href: '#/people' });
  add(w.statGenerations, String(stats.generations));
  add(w.statCouples, String(stats.couples));
  if (stats.oldestLiving) {
    const { person, years, approx } = stats.oldestLiving;
    add(w.statOldestLiving, w.years(years, approx), person.name, person);
  }
  if (stats.youngest) add(w.statYoungest, shortName(stats.youngest), `* ${year(stats.youngest.born)}`, stats.youngest);
  if (stats.oldestEver) {
    const { person, years, approx } = stats.oldestEver;
    add(w.statOldestEver, w.years(years, approx), person.name, person);
  }
  if (stats.longestMarriage) {
    const { people, years, lasting } = stats.longestMarriage;
    add(w.statLongestMarriage, w.years(years), [couple(people), lasting ? w.lasting : ''].filter(Boolean).join(' · '), people[0]);
  }
  if (stats.mostChildren) {
    const { couples, count } = stats.mostChildren;
    // One winner gets named; a tie only says how many share it.
    const [only] = couples;
    if (couples.length === 1 && only) add(w.statMostChildren, w.childCount(count), couple(only), only[0]);
    else add(w.statMostChildren, w.childCount(count), w.couplesTied(couples.length));
  }
  // A tie names every winner: "Bauer, Keller, Schmitt — 6-mal".
  const each = <T,>(values: T[], text: (value: T) => string, filter: (value: T) => string) =>
    values.map((value) => ({ text: text(value), href: peopleHref(filter(value)) }));
  if (stats.birthplace) {
    const { values, count } = stats.birthplace;
    list.push({ label: w.statBirthplace, value: '', detail: w.times(count), inValue: true, links: each(values, (p) => placeName(p), (p) => `birthplace:${p}`) });
  }
  if (stats.birthCountries) {
    list.push({ label: w.statBirthCountries, value: String(stats.birthCountries.length), links: each(stats.birthCountries, (c) => countryLabel(c), (c) => `birthcountry:${c}`) });
  }
  if (stats.homeCountries) {
    list.push({ label: w.statHomeCountries, value: String(stats.homeCountries.length), links: each(stats.homeCountries, (c) => countryLabel(c), (c) => `country:${c}`) });
  }
  if (stats.surname) {
    const { values, count } = stats.surname;
    list.push({ label: w.statSurname, value: '', detail: w.times(count), inValue: true, links: each(values, (name) => name, (name) => `surname:${name}`) });
  }
  if (stats.birthMonth) {
    const { values, count } = stats.birthMonth;
    list.push({ label: w.statBirthMonth, value: '', detail: w.times(count), inValue: true, links: each(values, (m) => w.months[m - 1] ?? String(m), (m) => `month:${m}`) });
  }
  return list;
});
</script>

<template>
  <article class="page-view">
    <h1 class="page-title">{{ words.stats }}</h1>
    <div class="records">
      <component :is="record.href ? 'a' : 'div'" v-for="record in records" :key="record.label" class="record" :href="record.href">
        <span class="record-label">{{ record.label }}</span>
        <span :class="['record-value', { 'record-links': record.inValue }]">
          <template v-if="record.inValue && record.links">
            <template v-for="(link, index) in record.links" :key="link.href">{{ index ? ', ' : '' }}<a :href="link.href">{{ link.text }}</a></template>
          </template>
          <template v-else>{{ record.value }}</template>
        </span>
        <span v-if="record.links && !record.inValue" class="record-detail record-links">
          <template v-for="(link, index) in record.links" :key="link.href">{{ index ? ', ' : '' }}<a :href="link.href">{{ link.text }}</a></template>
        </span>
        <span v-if="record.detail" class="record-detail">{{ record.detail }}</span>
      </component>
    </div>
  </article>
</template>
