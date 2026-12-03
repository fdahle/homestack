<script setup lang="ts">
// family.md as it is, to read along — numbered, so the line a warning names is easy to find —
// and to take away as a file (#/file). Whoever may edit can also put it in order.
import { computed, ref } from 'vue';
import { t } from '../i18n';
import { editable, getSource, state, tidyFile } from '../app/store';
import SIcon from '../app/SIcon.vue';

const words = computed(() => (state.version, t()));
const markdown = computed(() => (state.version, getSource().markdown));
const empty = computed(() => markdown.value.trim() === '');
const lines = computed(() => markdown.value.replace(/\r?\n$/, '').split(/\r?\n/));
const canTidy = computed(() => (state.version, editable()) && !empty.value);
// The clipboard is only there on https and localhost.
const canCopy = Boolean(navigator.clipboard);
const copied = ref(false);

// Made on the click, and let go of again soon after.
function download(event: MouseEvent): void {
  const link = event.currentTarget as HTMLAnchorElement;
  link.href = URL.createObjectURL(new Blob([markdown.value], { type: 'text/markdown;charset=utf-8' }));
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

function copy(): void {
  navigator.clipboard.writeText(markdown.value).then(
    () => (copied.value = true),
    () => undefined,
  );
}
</script>

<template>
  <article class="page-view source-view">
    <h1 class="page-title">family.md</h1>
    <p class="page-hint">{{ empty ? words.fileEmpty : words.fileHint }}</p>
    <div class="focus-actions">
      <a class="btn btn-sm btn-soft btn-primary" download="family.md" href="#" @click="download"><SIcon name="download" />{{ words.download }}</a>
      <button v-if="canCopy" type="button" class="btn btn-sm btn-soft btn-primary" @click="copy"><SIcon name="copy" />{{ copied ? words.copied : words.copy }}</button>
      <!-- Put in order: generations, households, aligned -->
      <button v-if="canTidy" type="button" class="btn btn-sm btn-soft btn-primary" :title="words.tidyHint" @click="tidyFile"><SIcon name="checklist" />{{ words.tidy }}</button>
    </div>
    <pre v-if="!empty" class="source-code"><span v-for="(text, index) in lines" :key="index" class="source-line">{{ text }}</span></pre>
  </article>
</template>
