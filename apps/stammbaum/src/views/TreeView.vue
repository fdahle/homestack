<script setup lang="ts">
// The trees (#/, #/up/<id>, #/down/<id>, #/path/<a>/<b>): the whole family as a map to drag and
// pinch, drawn and driven by tree/overview.ts. Each tree is built once and kept, so coming back
// lands where one left it; this page puts the one the store chose (`treePage`) on screen, with
// the chip on top, the "only my family" switch and, the very first time, a hint at the gestures.
// The chip, the switch and the hint sit inside the tree's own element, where its CSS expects them.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { t } from '../i18n';
import { readStored, writeStored } from '../ui/storage';
import { editable, getFamily, setScope, startFamily, state, treePage, viewer, type TreeShown } from '../app/store';
import SIcon from '../app/SIcon.vue';

const words = computed(() => (state.version, t()));
const empty = computed(() => (state.version, getFamily().people().length === 0));
const canEdit = computed(() => (state.version, editable()));
const kin = computed(() => state.scope === 'kin');

const host = ref<HTMLElement>();
/** The tree put on screen last, so the same one is not put there twice. */
let attached: TreeShown | undefined;

function attach(): void {
  const shown = treePage.value;
  if (!shown || shown === attached || !host.value) return;
  attached = shown;
  const { overview } = shown;
  host.value.replaceChildren(overview.element);
  overview.markViewer(viewer());
  overview.activate(shown.focus);
  if (shown.emphasize) overview.emphasize(shown.emphasize.ids);
  offerHint(overview.element);
}

watch(treePage, attach, { flush: 'post' });
onMounted(attach);

// ---- the one-off gesture hint on the first tree ----

const hint = ref<'shown' | 'leaving'>();
const touch = matchMedia('(pointer: coarse)').matches;
let timers: number[] = [];

function offerHint(element: HTMLElement): void {
  if (readStored('stammbaum-hint') === 'seen') return;
  // Not behind the "who are you?" sheet, where it would time out unread.
  if (document.querySelector('dialog[open]')) return;
  writeStored('stammbaum-hint', 'seen');
  hint.value = 'shown';
  timers.push(window.setTimeout(dismissHint, 6000));
  element.addEventListener('pointerdown', dismissHint, { once: true });
}

function dismissHint(): void {
  if (hint.value !== 'shown') return;
  hint.value = 'leaving';
  timers.push(window.setTimeout(() => (hint.value = undefined), 400));
}

onBeforeUnmount(() => {
  for (const timer of timers) clearTimeout(timer);
  timers = [];
  hint.value = undefined;
});
</script>

<template>
  <!-- The tree before there is anyone in it -->
  <article v-if="empty" class="empty-view">
    <SIcon name="tree" />
    <h1 class="page-title">{{ words.emptyTitle }}</h1>
    <p class="page-hint">{{ canEdit ? words.emptyText : words.emptyReadOnly }}</p>
    <button v-if="canEdit" type="button" class="btn btn-primary" @click="startFamily"><SIcon name="plus" />{{ words.emptyStart }}</button>
  </article>
  <div v-else ref="host" class="tree-page"></div>

  <Teleport v-if="!empty && treePage" :to="treePage.overview.element">
    <div v-if="treePage.label" class="tree-chip badge badge-lg bg-base-100 shadow-md">
      <span>{{ treePage.label }}</span>
      <a class="tree-chip-close" :href="treePage.closeTo" :title="words.close" :aria-label="words.close"><SIcon name="close" /></a>
    </div>
    <!-- Bottom left of the overview: the whole family, or only one's own -->
    <button
      v-if="treePage.scope"
      type="button"
      :class="['scope-toggle btn btn-sm shadow-md', kin ? 'btn-primary' : 'bg-base-100']"
      :aria-pressed="kin ? 'true' : 'false'"
      :title="words.onlyMyFamilyHint"
      @click="setScope(kin ? 'all' : 'kin')"
    ><SIcon name="family" />{{ words.onlyMyFamily }}</button>
    <div v-if="hint" :class="['hint alert border-0 bg-neutral text-neutral-content shadow-lg', { 'is-leaving': hint === 'leaving' }]">{{ touch ? words.hintTouch : words.hintMouse }}</div>
  </Teleport>
</template>

<style>
/* The tree's own element is drawn as if it sat in <main> itself */
.tree-page {
  display: contents;
}
</style>
