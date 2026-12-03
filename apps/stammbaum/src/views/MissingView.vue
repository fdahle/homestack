<script setup lang="ts">
// A checklist for whoever keeps family.md (#/missing): people who look entered twice, the
// file's own warnings, then everyone the file knows too little about, each with the line to edit.
import { computed } from 'vue';
import { photoUrl } from '../data';
import { confirmMerge } from '../edit/editor';
import { t, warningText } from '../i18n';
import { duplicates, gaps } from '../missing';
import type { Person } from '../parser/types';
import { displayName, lifespan, today } from '../ui/format';
import { editable, editorContext, getFamily, state } from '../app/store';
import PersonBubble from './PersonBubble.vue';
import MissingSection from './MissingSection.vue';

const words = computed(() => (state.version, t()));
const found = computed(() => {
  void state.version;
  const family = getFamily();
  return {
    gaps: gaps(family, (p) => !!photoUrl(p), today()),
    warnings: family.graph.warnings,
    doubles: duplicates(family),
  };
});
const nothing = computed(() => found.value.gaps.length === 0 && found.value.warnings.length === 0 && found.value.doubles.length === 0);
const canMerge = computed(() => (state.version, editable()));

const href = (person: Person) => `#/p/${encodeURIComponent(person.id)}`;
const where = (...parts: Array<string | undefined>) => parts.filter(Boolean).join(' · ');
const line = (person: Person) => (person.line ? words.value.line(person.line) : undefined);
const merge = (a: Person, b: Person) => confirmMerge(a, b, editorContext());
</script>

<template>
  <article class="page-view">
    <h1 class="page-title">{{ words.missing }}</h1>
    <p class="page-hint">{{ nothing ? words.missingNone : words.missingIntro }}</p>

    <!-- Most likely one person entered twice: both, side by side, and a way to make them one -->
    <MissingSection v-if="found.doubles.length" :title="words.doubles" :count="found.doubles.length">
      <ul class="gap-list">
        <li v-for="pair in found.doubles" :key="`${pair[0].id}|${pair[1].id}`" class="gap-double">
          <a v-for="person in pair" :key="person.id" class="gap-row" :href="href(person)">
            <PersonBubble :person="person" />
            <span class="gap-name">{{ displayName(person) }}</span>
            <span class="gap-detail">{{ where(lifespan(person), line(person)) }}</span>
          </a>
          <button v-if="canMerge" type="button" class="btn btn-xs btn-soft btn-primary" @click="merge(pair[0], pair[1])">{{ words.merge }}</button>
        </li>
      </ul>
    </MissingSection>

    <MissingSection v-if="found.warnings.length" :title="words.fileNotes" :count="found.warnings.length">
      <ul class="gap-notes">
        <li v-for="warning in found.warnings" :key="`${warning.line}|${warning.message}`">{{ warningText(warning) }}</li>
      </ul>
    </MissingSection>

    <MissingSection v-for="gap in found.gaps" :key="gap.kind" :title="words.gaps[gap.kind]" :count="gap.people.length">
      <ul class="gap-list">
        <li v-for="{ person, detail } in gap.people" :key="person.id">
          <a class="gap-row" :href="href(person)">
            <PersonBubble :person="person" />
            <span class="gap-name">{{ person.name }}</span>
            <span class="gap-detail">{{ where(detail, line(person)) }}</span>
          </a>
        </li>
      </ul>
    </MissingSection>
  </article>
</template>
