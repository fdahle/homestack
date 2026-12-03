<script setup lang="ts">
// The family's records as tiles: how many, how old, how long (#/stats).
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
  /** The tile links to them. */
  person?: Person | undefined;
}

const words = computed(() => (state.version, t()));

const records = computed((): Tile[] => {
  void state.version;
  const stats = familyStats(getFamily(), today());
  const w = t();
  const list: Tile[] = [];
  const add = (label: string, value: string, detail?: string, person?: Person) => list.push({ label, value, detail, person });
  const couple = (people: Person[]) => people.map(shortName).join(' & ');

  add(w.statPeople, String(stats.people), w.statPeopleDetail(stats.living, stats.deceased));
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
  if (stats.birthplace) add(w.statBirthplace, stats.birthplace.values.map((p) => placeName(p)).join(', '), w.times(stats.birthplace.count));
  if (stats.birthCountries) add(w.statBirthCountries, String(stats.birthCountries.length), stats.birthCountries.map((c) => countryLabel(c)).join(', '));
  if (stats.homeCountries) add(w.statHomeCountries, String(stats.homeCountries.length), stats.homeCountries.map((c) => countryLabel(c)).join(', '));
  if (stats.surname) add(w.statSurname, stats.surname.values.join(', '), w.times(stats.surname.count));
  if (stats.birthMonth) {
    const months = stats.birthMonth.values.map((m) => w.months[m - 1] ?? String(m));
    add(w.statBirthMonth, months.join(', '), w.times(stats.birthMonth.count));
  }
  return list;
});
</script>

<template>
  <article class="page-view">
    <h1 class="page-title">{{ words.stats }}</h1>
    <div class="records">
      <component
        :is="record.person ? 'a' : 'div'"
        v-for="record in records"
        :key="record.label"
        class="record"
        :href="record.person ? `#/p/${encodeURIComponent(record.person.id)}` : undefined"
      >
        <span class="record-label">{{ record.label }}</span>
        <span class="record-value">{{ record.value }}</span>
        <span v-if="record.detail" class="record-detail">{{ record.detail }}</span>
      </component>
    </div>
  </article>
</template>
