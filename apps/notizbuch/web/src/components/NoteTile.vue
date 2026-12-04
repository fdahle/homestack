<script setup>
import { computed, ref } from 'vue';
import { t } from '../i18n.js';
import NoteCard from './NoteCard.vue';
import Icon from '../kit/components/Icon.vue';

// A note card in the list with Keep's quick ways around it:
// - on a computer, hovering shows a circle to pick it (top left) and pin, archive and trash
//   (bottom right);
// - on the phone, a long press picks it, and swiping it sideways archives it (or brings it back
//   out of the archive);
// - while notes are picked, a tap or click picks or unpicks instead of opening.
// What to do is up to NotesView: @toggle (pick), @act('pin' | 'archive' | 'trash' | 'restore' | 'purge').
const props = defineProps({
  note: { type: Object, required: true },
  to: { type: [String, Object], required: true },
  mode: { type: String, required: true }, // notes | archive | trash
  selected: Boolean, // open beside the list
  picking: Boolean, // some notes are picked
  picked: Boolean,
});
const emit = defineEmits(['toggle', 'act']);

const actions = computed(() => {
  if (props.mode === 'trash') return [
    { act: 'restore', icon: 'restore', label: t('note.restore') },
    { act: 'purge', icon: 'trash', label: t('note.purge'), danger: true },
  ];
  return [
    ...(props.mode === 'notes' ? [{ act: 'pin', icon: 'pin', label: props.note.pinned ? t('note.unpin') : t('note.pin'), on: props.note.pinned }] : []),
    { act: 'archive', icon: props.note.archived_at ? 'unarchive' : 'archive', label: props.note.archived_at ? t('note.unarchive') : t('note.archive') },
    { act: 'trash', icon: 'trash', label: t('note.trash') },
  ];
});

// --- touch: long press and swipe ---

const LONG_PRESS_MS = 480;
const dx = ref(0);
const leaving = ref(0); // -1 or 1 while it flies out
let start = null; // { x, y, id, width }
let swiping = false;
let pressTimer = null;
let swallowClick = false;
const canSwipe = computed(() => props.mode !== 'trash' && !props.picking);

function down(event) {
  swallowClick = false;
  if (event.pointerType === 'mouse' || leaving.value) return;
  start = { x: event.clientX, y: event.clientY, id: event.pointerId, width: event.currentTarget.offsetWidth };
  swiping = false;
  clearTimeout(pressTimer);
  pressTimer = setTimeout(() => {
    pressTimer = null;
    start = null;
    swallowClick = true;
    navigator.vibrate?.(15);
    emit('toggle');
  }, LONG_PRESS_MS);
}

function move(event) {
  if (!start || event.pointerId !== start.id) return;
  const mx = event.clientX - start.x;
  const my = event.clientY - start.y;
  if (Math.hypot(mx, my) > 8) {
    clearTimeout(pressTimer);
    pressTimer = null;
  }
  if (!swiping) {
    // Mostly sideways: a swipe; mostly up or down: the page scrolls, leave it
    if (Math.abs(my) > 10 && Math.abs(my) > Math.abs(mx)) return (start = null);
    if (!canSwipe.value || Math.abs(mx) < 12 || Math.abs(mx) < Math.abs(my) * 1.5) return;
    swiping = true;
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }
  dx.value = mx;
}

function up(event) {
  clearTimeout(pressTimer);
  pressTimer = null;
  if (!start || event.pointerId !== start.id) return;
  const { width } = start;
  start = null;
  if (!swiping) return;
  swiping = false;
  swallowClick = true;
  if (Math.abs(dx.value) > width * 0.35) {
    leaving.value = Math.sign(dx.value);
    setTimeout(() => {
      emit('act', 'archive');
      leaving.value = 0;
      dx.value = 0;
    }, 160);
  } else {
    dx.value = 0;
  }
}

function cancel() {
  clearTimeout(pressTimer);
  pressTimer = null;
  start = null;
  swiping = false;
  dx.value = 0;
}

// Before the card's own link: picking instead of opening, and no opening after a swipe or long press
function click(event) {
  if (swallowClick || props.picking) {
    event.preventDefault();
    event.stopPropagation();
  }
  if (!swallowClick && props.picking) emit('toggle');
  swallowClick = false;
}

// The phone's own long-press menu (open link, copy, …) would come up over a picked note
function noMenu(event) {
  if (pressTimer || swallowClick) event.preventDefault();
}

const style = computed(() => {
  if (leaving.value) return { transform: `translateX(${leaving.value * 110}%)`, opacity: 0, transition: 'transform 0.16s ease-in, opacity 0.16s ease-in' };
  if (!dx.value) return null;
  return { transform: `translateX(${dx.value}px)`, opacity: Math.max(0.35, 1 - Math.abs(dx.value) / 400), transition: 'none' };
});
</script>

<template>
  <div
    class="note-tile"
    :class="{ picked, picking }"
    :style="style"
    @pointerdown="down"
    @pointermove="move"
    @pointerup="up"
    @pointercancel="cancel"
    @click.capture="click"
    @contextmenu="noMenu"
  >
    <NoteCard :note="note" :to="to" :selected="selected" />
    <button
      type="button"
      class="tile-pick"
      :aria-pressed="picked"
      :aria-label="t('select.pick')"
      :title="t('select.pick')"
      @click.stop.prevent="emit('toggle')"
    >
      <Icon name="check-circle" />
    </button>
    <div v-if="!picking" class="tile-actions">
      <button
        v-for="a in actions"
        :key="a.act"
        type="button"
        class="icon-btn"
        :class="{ on: a.on, danger: a.danger }"
        :aria-label="a.label"
        :title="a.label"
        @click.stop.prevent="emit('act', a.act)"
      >
        <Icon :name="a.icon" />
      </button>
    </div>
  </div>
</template>
