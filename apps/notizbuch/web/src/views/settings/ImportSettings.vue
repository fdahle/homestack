<script setup>
import { computed, ref } from 'vue';
import { t } from '../../i18n.js';
import { importKeep, importMarkdown } from '../../store/notes.js';
import TopBar from '../../kit/components/TopBar.vue';
import Icon from '../../kit/components/Icon.vue';

// Import Markdown (.md files or a Notizbuch export ZIP) or Google Keep Takeout ZIPs.
// Both run offline on the device and sync automatically.
const mdInput = ref(null);
const mdImporting = ref(false);
const mdProgress = ref(null);
const mdImported = ref(null);

async function runMdImport(event) {
  const files = [...event.target.files];
  event.target.value = '';
  if (!files.length || mdImporting.value) return;
  mdImporting.value = true;
  mdProgress.value = null;
  mdImported.value = null;
  try {
    mdImported.value = await importMarkdown(files, (done, total) => (mdProgress.value = { done, total }));
  } catch (err) {
    console.warn('Markdown import:', err);
    mdImported.value = { failed: true };
  } finally {
    mdImporting.value = false;
  }
}

const mdStatus = computed(() => (mdProgress.value ? t('settings.importProgress', mdProgress.value) : t('settings.importReading')));
const mdLines = computed(() => {
  const r = mdImported.value;
  if (!r) return [];
  if (r.failed) return [t('settings.importFailed')];
  const lines = r.unreadable.map((name) => t('files.unreadable', { name }));
  if (!r.found) return [...lines, t('settings.importMdNone')];
  lines.push(r.added ? t('settings.importDone', { n: r.added }) : t('settings.importNothing'));
  if (r.files) lines.push(t('settings.importFiles', { n: r.files }));
  if (r.existing) lines.push(t('settings.importExisting', { n: r.existing }));
  return lines;
});

// Google Keep Takeout import
const keepInput = ref(null);
const keepImporting = ref(false);
const keepProgress = ref(null); // { done, total }
const keepImported = ref(null); // what importKeep() found, or { failed: true }

async function runKeepImport(event) {
  const files = [...event.target.files];
  event.target.value = '';
  if (!files.length || keepImporting.value) return;
  keepImporting.value = true;
  keepProgress.value = null;
  keepImported.value = null;
  try {
    keepImported.value = await importKeep(files, (done, total) => (keepProgress.value = { done, total }));
  } catch (err) {
    console.warn('Import:', err);
    keepImported.value = { failed: true };
  } finally {
    keepImporting.value = false;
  }
}

const keepStatus = computed(() => (keepProgress.value ? t('settings.importProgress', keepProgress.value) : t('settings.importReading')));
const keepLines = computed(() => {
  const r = keepImported.value;
  if (!r) return [];
  if (r.failed) return [t('settings.importFailed')];
  const lines = r.unreadable.map((name) => t('files.unreadable', { name }));
  if (!r.found) return [...lines, t('settings.importNone')];
  lines.push(r.added ? t('settings.importDone', { n: r.added }) : t('settings.importNothing'));
  if (r.files) lines.push(t('settings.importFiles', { n: r.files }));
  if (r.existing) lines.push(t('settings.importExisting', { n: r.existing }));
  if (r.trashed) lines.push(t('settings.importTrash', { n: r.trashed }));
  if (r.missing) lines.push(t('settings.importMissing', { n: r.missing }));
  return lines;
});
</script>

<template>
  <TopBar :title="t('settings.import')" back="/settings" />
  <main>
    <section class="card form">
      <h2><Icon name="file" />{{ t('settings.importMdTitle') }}</h2>
      <p class="muted small">{{ t('settings.importMdHow') }}</p>
      <button class="btn" :disabled="mdImporting" @click="mdInput.click()">
        <Icon name="upload" />{{ mdImporting ? mdStatus : t('settings.importMdButton') }}
      </button>
      <input ref="mdInput" type="file" accept=".md,.markdown,.zip,application/zip,text/markdown,text/plain" multiple hidden @change="runMdImport" />
      <ul v-if="mdLines.length" class="import-result small" aria-live="polite">
        <li v-for="(line, i) in mdLines" :key="i">{{ line }}</li>
      </ul>
    </section>

    <section class="card form">
      <h2><Icon name="upload" />{{ t('settings.importKeepTitle') }}</h2>
      <p class="muted small">{{ t('settings.importHow') }}</p>
      <a class="takeout-link small" href="https://takeout.google.com/settings/takeout/custom/keep" target="_blank" rel="noopener">{{ t('settings.importTakeout') }}<Icon name="external" /></a>
      <button class="btn" :disabled="keepImporting" @click="keepInput.click()"><Icon name="upload" />{{ keepImporting ? keepStatus : t('settings.importButton') }}</button>
      <input ref="keepInput" type="file" accept=".zip,application/zip,.json,image/*,audio/*" multiple hidden @change="runKeepImport" />
      <ul v-if="keepLines.length" class="import-result small" aria-live="polite">
        <li v-for="(line, i) in keepLines" :key="i">{{ line }}</li>
      </ul>
    </section>
  </main>
</template>
