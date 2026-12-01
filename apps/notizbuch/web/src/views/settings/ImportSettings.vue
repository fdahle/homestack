<script setup>
import { computed, ref } from 'vue';
import { t } from '../../i18n.js';
import { importKeep } from '../../store/notes.js';
import TopBar from '../../kit/components/TopBar.vue';
import Icon from '../../kit/components/Icon.vue';

// The import from Google Keep (a Takeout ZIP). Works offline too: it all happens on the device.
const importInput = ref(null);
const importing = ref(false);
const progress = ref(null); // { done, total }
const imported = ref(null); // what importKeep() found, or { failed: true }

async function runImport(event) {
  const files = [...event.target.files];
  event.target.value = '';
  if (!files.length || importing.value) return;
  importing.value = true;
  progress.value = null;
  imported.value = null;
  try {
    imported.value = await importKeep(files, (done, total) => (progress.value = { done, total }));
  } catch (err) {
    console.warn('Import:', err);
    imported.value = { failed: true };
  } finally {
    importing.value = false;
  }
}

const importStatus = computed(() => (progress.value ? t('settings.importProgress', progress.value) : t('settings.importReading')));
const importLines = computed(() => {
  const r = imported.value;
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
      <p class="muted small">{{ t('settings.importHow') }}</p>
      <a class="takeout-link small" href="https://takeout.google.com/settings/takeout/custom/keep" target="_blank" rel="noopener">{{ t('settings.importTakeout') }}<Icon name="external" /></a>
      <button class="btn" :disabled="importing" @click="importInput.click()"><Icon name="upload" />{{ importing ? importStatus : t('settings.importButton') }}</button>
      <input ref="importInput" type="file" accept=".zip,application/zip,.json,image/*,audio/*" multiple hidden @change="runImport" />
      <ul v-if="importLines.length" class="import-result small" aria-live="polite">
        <li v-for="(line, i) in importLines" :key="i">{{ line }}</li>
      </ul>
    </section>
  </main>
</template>
