<script setup>
// A character or term in the Lesehilfe: one row (name, chapters, the latest note as a preview),
// opened a short timeline. Many notes: the first (how they came in) and the latest three, the
// rest on request, so a main character isn't a wall of text.
import { computed, ref } from 'vue';
import { t } from '../i18n.js';
import Icon from '../kit/components/Icon.vue';

const props = defineProps({ entry: Object, person: Boolean });
const open = ref(false);
const showAll = ref(false);

const notes = computed(() => props.entry.notes || []);
const latest = computed(() => notes.value.at(-1));
const range = computed(() => {
  const first = props.entry.firstChapter + 1;
  const last = (latest.value?.chapter ?? props.entry.firstChapter) + 1;
  return t('reader.chapterShort', { n: first === last ? first : `${first}–${last}` });
});
const shown = computed(() => {
  const n = notes.value;
  if (showAll.value || n.length <= 5) return { head: n, hidden: 0, tail: [] };
  return { head: n.slice(0, 1), hidden: n.length - 4, tail: n.slice(-3) };
});
const initials = computed(() => props.entry.name.split(/\s+/).filter((w) => /\p{L}/u.test(w)).slice(0, 2).map((w) => w.match(/\p{L}/u)[0]).join('').toUpperCase());
// A colour of its own per name, the same every time
const hue = computed(() => [...props.entry.name].reduce((h, c) => (h * 31 + c.codePointAt(0)) % 360, 7));
</script>

<template>
  <li class="entry" :class="{ open, person }">
    <button type="button" class="entry-row" :aria-expanded="open" @click="open = !open">
      <span v-if="person" class="avatar" :style="{ '--h': hue }" aria-hidden="true">{{ initials }}</span>
      <span class="entry-main">
        <span class="entry-name">{{ entry.name }}<small v-if="entry.otherNames?.length" class="muted"> · {{ entry.otherNames.join(', ') }}</small></span>
        <span v-if="!open && latest" class="entry-preview">{{ latest.note }}</span>
      </span>
      <span class="entry-meta">{{ range }}</span>
      <Icon name="forward" class="entry-chevron" />
    </button>
    <div v-if="open" class="entry-detail">
      <div v-if="entry.relations?.length" class="tags relation-tags">
        <span v-for="r in entry.relations" :key="r.to" class="tag">{{ r.relation }} {{ r.to }}</span>
      </div>
      <ol class="timeline">
        <li v-for="(n, i) in shown.head" :key="`h${i}`"><span class="note-chapter">{{ t('reader.chapterShort', { n: n.chapter + 1 }) }}</span><span>{{ n.note }}</span></li>
        <li v-if="shown.hidden" class="timeline-gap">
          <button type="button" class="link-btn small" @click="showAll = true">{{ t('reader.moreNotes', { n: shown.hidden }) }}</button>
        </li>
        <li v-for="(n, i) in shown.tail" :key="`t${i}`"><span class="note-chapter">{{ t('reader.chapterShort', { n: n.chapter + 1 }) }}</span><span>{{ n.note }}</span></li>
      </ol>
    </div>
  </li>
</template>
