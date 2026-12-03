<script setup>
import { computed, ref } from 'vue';
import { t } from '../i18n.js';
import { errorText, showToast } from '../kit/util.js';
import { arrange, move, moveTo, toggleHidden } from '../lib/modes.js';
import { layout, mode, saveLayout } from '../modes.js';
import Icon from '../kit/components/Icon.vue';

// "Anpassen": the order of the app tiles and of the cards under Heute, and which show, for the
// mode shown (each mode has its own). Arrows and the eye work everywhere (touch, keyboard);
// on a computer the rows can be dragged as well. Every change is saved at once.
// apps: [{ id, name, url, color }]; cards: [{ id, name }], both in their usual order.
const props = defineProps({ apps: { type: Array, required: true }, cards: { type: Array, required: true } });
defineEmits(['done']);

const modeName = computed(() => t(`mode.${mode.value}`));

const groups = computed(() => [
  { part: 'apps', title: t('layout.apps'), items: props.apps },
  { part: 'cards', title: t('layout.cards'), items: props.cards },
].map((g) => {
  const current = layout.value[g.part] || {};
  const hide = new Set(current.hidden || []);
  // Hidden ones keep their place in the list, greyed out, so they can come back where they were
  const all = arrange(g.items, { order: current.order }).shown;
  return { ...g, current, all, rows: all.map((x) => ({ ...x, hidden: hide.has(x.id) })) };
}));

async function save(part, value) {
  try {
    await saveLayout(part, value);
  } catch (err) {
    showToast(errorText(err));
  }
}
const step = (g, id, by) => save(g.part, move(g.all, g.current, id, by));
const flip = (g, id) => save(g.part, toggleHidden(g.current, id));
const reset = (g) => save(g.part, { ...g.current, order: [] });

// Dragging (mouse): one row onto another takes its place
const dragging = ref(null); // { part, id }
const over = ref(null);
function onDrop(g, target) {
  if (dragging.value?.part === g.part) save(g.part, moveTo(g.all, g.current, dragging.value.id, target));
  dragging.value = null;
  over.value = null;
}
</script>

<template>
  <section class="card layout-editor">
    <header class="layout-head">
      <h2>{{ t('layout.title', { mode: modeName }) }}</h2>
      <button type="button" class="btn primary small" @click="$emit('done')"><Icon name="check" />{{ t('layout.done') }}</button>
    </header>
    <p class="muted small">{{ t('layout.intro', { mode: modeName }) }}</p>

    <div v-for="g in groups" :key="g.part" class="layout-group">
      <div class="layout-group-head">
        <h3>{{ g.title }}</h3>
        <button v-if="g.current.order?.length" type="button" class="link-btn small" @click="reset(g)">{{ t('layout.reset') }}</button>
      </div>
      <p v-if="!g.rows.length" class="muted small">{{ t('layout.noCards') }}</p>
      <ul class="sort-list">
        <li
          v-for="(r, i) in g.rows"
          :key="r.id"
          :class="{ hidden: r.hidden, over: over === `${g.part}:${r.id}`, dragging: dragging?.id === r.id && dragging?.part === g.part }"
          draggable="true"
          @dragstart="(e) => { dragging = { part: g.part, id: r.id }; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', r.id); }"
          @dragend="dragging = null; over = null"
          @dragover.prevent="over = `${g.part}:${r.id}`"
          @dragleave="over === `${g.part}:${r.id}` && (over = null)"
          @drop.prevent="onDrop(g, r.id)"
        >
          <Icon name="grip" class="grip" aria-hidden="true" />
          <img v-if="r.url" :src="`${r.url}/icon.svg`" alt="" width="26" height="26" @error="(e) => (e.target.style.visibility = 'hidden')" />
          <span class="sort-name">{{ r.name }}<small v-if="r.hidden" class="muted"> · {{ t('layout.hidden') }}</small></span>
          <button type="button" class="icon-btn" :disabled="i === 0" :aria-label="t('layout.up', { name: r.name })" :title="t('layout.up', { name: r.name })" @click="step(g, r.id, -1)"><Icon name="up" /></button>
          <button type="button" class="icon-btn" :disabled="i === g.rows.length - 1" :aria-label="t('layout.down', { name: r.name })" :title="t('layout.down', { name: r.name })" @click="step(g, r.id, 1)"><Icon name="down" /></button>
          <button type="button" class="icon-btn" :aria-pressed="!r.hidden" :aria-label="t(r.hidden ? 'layout.show' : 'layout.hide', { name: r.name })" :title="t(r.hidden ? 'layout.show' : 'layout.hide', { name: r.name })" @click="flip(g, r.id)">
            <Icon :name="r.hidden ? 'eye-off' : 'eye'" />
          </button>
        </li>
      </ul>
    </div>
  </section>
</template>
