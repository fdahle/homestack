<script setup lang="ts">
// How two people are related (#/r/<a>/<b>): the word for it in both directions, and the chain
// of parents, children and partners that connects them.
import { computed, ref } from 'vue';
import { lang, t } from '../i18n';
import { relation } from '../kinship';
import type { Person } from '../parser/types';
import { shortName } from '../ui/format';
import { readStored, writeStored } from '../ui/storage';
import { changeRelation, getFamily, relationRoute, state } from '../app/store';
import PersonTile from './PersonTile.vue';
import SIcon from '../app/SIcon.vue';

const props = defineProps<{ a: Person; b: Person }>();

const words = computed(() => (state.version, t()));
const same = computed(() => props.a.id === props.b.id);
/** "Jonas is to Klaus": the word, both ways round. */
const terms = computed(() => {
  void state.version;
  const { a, b } = props;
  return ([[a, b], [b, a]] as const).map(([from, to]) => ({
    key: `${from.id}>${to.id}`,
    line: t().isTo(shortName(from), shortName(to)),
    word: relation(getFamily(), from.id, to.id, lang()),
  }));
});
/** Each step, captioned with what it is to the step before. */
const steps = computed(() => {
  void state.version;
  const family = getFamily();
  const path = family.path(props.a.id, props.b.id);
  return path?.map((id, index) => {
    const previous = index > 0 ? path[index - 1] : undefined;
    return { person: family.person(id)!, caption: previous ? relation(family, previous, id, lang()) : undefined };
  });
});
const pathHref = computed(() => `#/path/${encodeURIComponent(props.a.id)}/${encodeURIComponent(props.b.id)}`);

// Folded unless asked for: next to the words above it often says the same again. Whether it
// was last left open is remembered.
const open = ref(readStored('stammbaum-path') === 'open');
function toggled(event: Event): void {
  open.value = (event.target as HTMLDetailsElement).open;
  writeStored('stammbaum-path', open.value ? 'open' : 'closed');
}
</script>

<template>
  <article class="relation-view">
    <section class="relation-pair">
      <div class="relation-end">
        <PersonTile :person="a" />
        <button type="button" class="btn btn-ghost btn-xs" @click="changeRelation('a', a, b)">{{ words.change }}</button>
      </div>
      <a class="btn btn-ghost btn-circle" :href="relationRoute(b, a)" :title="words.swap" :aria-label="words.swap"><SIcon name="swap" /></a>
      <div class="relation-end">
        <PersonTile :person="b" />
        <button type="button" class="btn btn-ghost btn-xs" @click="changeRelation('b', a, b)">{{ words.change }}</button>
      </div>
    </section>

    <p v-if="same" class="relation-note">{{ words.samePerson }}</p>
    <template v-else>
      <section class="relation-terms card bg-base-100 shadow-sm">
        <template v-for="term in terms" :key="term.key">
          <p class="relation-line">{{ term.line }}</p>
          <p :class="['relation-term', { 'is-missing': !term.word }]">{{ term.word ?? words.noTerm }}</p>
        </template>
      </section>

      <p v-if="!steps" class="relation-note">{{ words.notConnected }}</p>
      <details v-else class="relation-path-section" :open="open" @toggle="toggled">
        <summary class="relation-path-toggle">
          <SIcon name="next" class="relation-path-chevron" />
          <span class="tier-label">{{ words.path }}</span>
          <span class="relation-path-steps">{{ words.steps(steps.length - 1) }}</span>
        </summary>
        <div class="relation-path-body">
          <p class="relation-hint">{{ words.pathHint }}</p>
          <ol class="relation-path">
            <li v-for="(step, index) in steps" :key="step.person.id">
              <SIcon v-if="index > 0" name="arrow" class="relation-arrow" />
              <PersonTile :person="step.person" :relation="step.caption" />
            </li>
          </ol>
          <a class="btn btn-primary btn-sm" :href="pathHref"><SIcon name="tree" />{{ words.showInTree }}</a>
        </div>
      </details>
    </template>
  </article>
</template>
