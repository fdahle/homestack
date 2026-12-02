<script setup lang="ts">
// The search for a person: the field and its hits. On a phone it lies under the bar (AppBar.vue),
// opened by the search icon; on a computer it sits in the bar across the top (App.vue).
// `done` when the search is over — a hit opened, Escape, another page, a click elsewhere
// with nothing typed — so the phone's bar can fold the field away again.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue';
import { t } from '../i18n';
import type { Person } from '../parser/types';
import { lifespan, displayName } from '../ui/format';
import { caption, getFamily, openPerson, relationWords, state } from './store';

const emit = defineEmits<{ done: [] }>();

const words = computed(() => (state.version, t()));
/** Two of these can be on the page at once (one for each layout): ids of their own. */
const id = useId();

const query = ref('');
const hits = ref<Person[]>([]);
/** The hit Enter opens, moved with the arrow keys. */
const active = ref(0);
const resultsOpen = ref(false);
const root = ref<HTMLElement>();
const input = ref<HTMLInputElement>();
const results = ref<HTMLUListElement>();

function closeResults(): void {
  resultsOpen.value = false;
  hits.value = [];
}

function finish(): void {
  closeResults();
  query.value = '';
  emit('done');
}

/**
 * The hits for what is typed, as a listbox the field points into: the focus stays in the
 * field, the arrow keys move the active hit, and a click or a tap on a hit opens it.
 */
function search(keep = false): void {
  hits.value = getFamily().search(query.value, { extra: relationWords });
  if (hits.value.length === 0) {
    closeResults();
    return;
  }
  resultsOpen.value = true;
  markActive(keep ? Math.min(active.value, hits.value.length - 1) : 0);
}

function markActive(index: number): void {
  active.value = (index + hits.value.length) % hits.value.length;
  void nextTick(() => results.value?.children[active.value]?.scrollIntoView({ block: 'nearest' }));
}

function open(person: Person): void {
  finish();
  input.value?.blur();
  openPerson(person);
}

function onKey(event: KeyboardEvent): void {
  const shown = resultsOpen.value && hits.value.length > 0;
  if (shown && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
    event.preventDefault();
    markActive(active.value + (event.key === 'ArrowDown' ? 1 : -1));
  }
  const hit = hits.value[active.value];
  if (event.key === 'Enter' && shown && hit) open(hit);
  if (event.key === 'Escape') {
    finish();
    input.value?.blur();
  }
}

const detail = (person: Person) => [caption(person), lifespan(person)].filter(Boolean).join(' · ');

// Another page: the search starts over. The same page again (a save, someone else's): the
// hits again, from the family as it is now.
watch(() => state.hash, finish);
watch(
  () => state.version,
  () => {
    if (resultsOpen.value) search(true);
  },
);

function outside(event: PointerEvent): void {
  const target = event.target as Node | null;
  if (target && root.value?.contains(target)) return;
  if ((target as Element | null)?.closest?.('.search-toggle')) return;
  closeResults();
  if (query.value === '') emit('done');
}
onMounted(() => document.addEventListener('pointerdown', outside));
onBeforeUnmount(() => document.removeEventListener('pointerdown', outside));

defineExpose({ focus: () => input.value?.focus() });
</script>

<template>
  <div ref="root" class="search" role="search">
    <input
      ref="input"
      v-model="query"
      type="search"
      autocomplete="off"
      spellcheck="false"
      :placeholder="words.searchPlaceholder"
      :aria-label="words.search"
      role="combobox"
      :aria-controls="`${id}-results`"
      aria-autocomplete="list"
      :aria-expanded="resultsOpen"
      :aria-activedescendant="resultsOpen ? `${id}-result-${active}` : undefined"
      class="input search-input"
      @input="search()"
      @keydown="onKey"
    />
    <ul v-show="resultsOpen" :id="`${id}-results`" ref="results" class="results menu" role="listbox">
      <li
        v-for="(person, index) in hits"
        :id="`${id}-result-${index}`"
        :key="person.id"
        role="option"
        :aria-selected="index === active"
        @click="open(person)"
      >
        <div class="result flex w-full items-baseline justify-between gap-3" :class="{ 'is-active': index === active }">
          <span>{{ displayName(person) }}</span>
          <small class="opacity-60 tabular-nums text-right">{{ detail(person) }}</small>
        </div>
      </li>
    </ul>
  </div>
</template>
