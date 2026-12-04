<script setup>
import { ref } from 'vue';
import { api } from '../../api.js';
import { t } from '../../i18n.js';
import { errorText } from '../../util.js';
import TopBar from '../../kit/components/TopBar.vue';
import Icon from '../../kit/components/Icon.vue';

// Your books from Goodreads or The StoryGraph: their CSV export, read by the server (imports.js).
// Books already here are left out, so the same file can be imported again.
const fileInput = ref(null);
const busy = ref(false);
const result = ref(null);
const error = ref('');

async function upload(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) return;
  busy.value = true;
  error.value = '';
  result.value = null;
  try {
    result.value = await api('/import', { method: 'POST', body: { text: await file.text() } });
  } catch (err) {
    error.value = errorText(err);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <TopBar :title="t('import.title')" back="/settings" />
  <main>
    <section class="card form">
      <p>{{ t('import.intro') }}</p>
      <p class="muted small">{{ t('import.goodreads') }}</p>
      <p class="muted small">{{ t('import.storygraph') }}</p>
      <div class="row-buttons">
        <button class="btn primary" :disabled="busy" @click="fileInput.click()"><Icon name="upload" />{{ busy ? t('import.reading') : t('import.choose') }}</button>
      </div>
      <input ref="fileInput" type="file" accept=".csv,text/csv" hidden @change="upload" />
      <p v-if="error" class="error">{{ error }}</p>
      <template v-if="result">
        <p class="ok"><Icon name="check" />{{ t('import.done', { added: result.added, total: result.total, source: t(`import.sources.${result.source}`) }) }}</p>
        <p v-if="result.skipped" class="muted small">{{ t('import.skipped', { n: result.skipped }) }}</p>
        <details v-if="result.skippedTitles?.length" class="small">
          <summary>{{ t('import.skippedList') }}</summary>
          <ul><li v-for="(title, i) in result.skippedTitles" :key="i">{{ title }}</li></ul>
        </details>
        <p v-if="result.added" class="muted small">{{ t('import.covers') }}</p>
        <div class="row-buttons"><RouterLink to="/" class="btn"><Icon name="books" />{{ t('import.toLibrary') }}</RouterLink></div>
      </template>
    </section>
  </main>
</template>
