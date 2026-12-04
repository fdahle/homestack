<script setup>
import { onBeforeUnmount, ref, watch } from 'vue';
import { t } from '../i18n.js';
import { showToast } from '../util.js';
import { readWithAi, updateNote } from '../store/notes.js';
import Icon from '../kit/components/Icon.vue';

// The ✨ button on a picture or PDF: Claude writes out its text, or sums it up, under the
// note's text (server/read.js). Only shown when the server has a key and the device is online.
const props = defineProps({ file: { type: Object, required: true } });
const open = ref(false);
const busy = ref(false);
const root = ref(null);

const onOutside = (event) => !root.value?.contains(event.target) && (open.value = false);
watch(open, (value) => {
  if (value) document.addEventListener('pointerdown', onOutside);
  else document.removeEventListener('pointerdown', onOutside);
});
onBeforeUnmount(() => document.removeEventListener('pointerdown', onOutside));

async function run(mode) {
  open.value = false;
  busy.value = true;
  try {
    const before = await readWithAi(props.file, mode);
    if (before === null) return;
    const noteId = props.file.note_id;
    showToast(t('read.done'), { label: t('note.undo'), run: () => updateNote(noteId, { body: before }) });
  } catch (err) {
    const code = err?.data?.error;
    showToast(t(code === 'ai_declined' ? 'read.declined' : code === 'too_large' ? 'read.tooLarge' : 'read.failed'));
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div ref="root" class="more-menu read-file" @keydown.esc="open = false">
    <button
      type="button"
      class="icon-btn read-btn"
      :class="{ busy }"
      :disabled="busy"
      :aria-label="busy ? t('read.busy') : t('read.title', { name: file.name })"
      :title="busy ? t('read.busy') : t('read.title', { name: file.name })"
      aria-haspopup="menu"
      :aria-expanded="open"
      @click.prevent.stop="open = !open"
    >
      <Icon name="sparkle" />
    </button>
    <div v-if="open" class="menu-pop" role="menu">
      <button type="button" role="menuitem" @click="run('text')"><Icon name="file" />{{ t('read.text') }}</button>
      <button type="button" role="menuitem" @click="run('summary')"><Icon name="list" />{{ t('read.summary') }}</button>
    </div>
  </div>
</template>
