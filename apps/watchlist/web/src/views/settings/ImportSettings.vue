<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { api } from '../../api.js';
import { t } from '../../i18n.js';
import { errorText, serverSettings, showToast } from '../../util.js';
import TopBar from '../../kit/components/TopBar.vue';
import Icon from '../../kit/components/Icon.vue';

// Bringing in what you kept elsewhere: Watcharr's export file, Letterboxd's and IMDb's CSV files.
// The server looks every title up on TMDB in the background; this page asks how far it is.
const tmdb = ref(true);
const job = ref(null); // { source, done, total, current, report, error, running }
const sending = ref(false);
let timer = null;

async function poll() {
  try {
    job.value = (await api('/import')).import;
  } catch {
    // asked again in a moment
  }
  clearTimeout(timer);
  if (job.value?.running) timer = setTimeout(poll, 1500);
}
onMounted(async () => {
  serverSettings().then((s) => (tmdb.value = s.tmdb)).catch(() => {});
  poll();
});
onBeforeUnmount(() => clearTimeout(timer));

async function send(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) return;
  sending.value = true;
  try {
    job.value = (await api('/import', { method: 'POST', body: { name: file.name, text: await file.text() } })).import;
    poll();
  } catch (err) {
    showToast(errorText(err));
  } finally {
    sending.value = false;
  }
}

const running = computed(() => sending.value || job.value?.running);
const counts = (c) => t('import.counts', c);
</script>

<template>
  <TopBar :title="t('import.title')" back="/einstellungen" />
  <main>
    <section class="card form">
      <p class="muted small">{{ t('import.hint') }}</p>
      <ul class="import-sources small">
        <li><strong>Letterboxd</strong> · {{ t('import.letterboxd') }}</li>
        <li><strong>IMDb</strong> · {{ t('import.imdb') }}</li>
        <li><strong>Watcharr</strong> · {{ t('import.watcharr') }}</li>
      </ul>
      <p v-if="!tmdb" class="info warn-box">{{ t('import.noTmdb') }}</p>
      <label v-else class="btn primary file-btn" :class="{ disabled: running }">
        <Icon name="upload" />{{ t('import.choose') }}
        <input type="file" accept=".csv,.json,text/csv,application/json" :disabled="running" @change="send" />
      </label>
    </section>

    <section v-if="job" class="card form" aria-live="polite">
      <h2>{{ t(`import.source.${job.source}`) }}</h2>
      <template v-if="job.running">
        <div class="progress"><span :style="{ '--p': job.total ? Math.round((job.done / job.total) * 100) : 0 }"></span></div>
        <p class="muted small">{{ t('import.progress', { n: job.done, total: job.total }) }}<template v-if="job.current"> · {{ job.current }}</template></p>
      </template>
      <p v-else-if="job.error" class="error">{{ t(`errors.${job.error}`) }}</p>
      <template v-else-if="job.report">
        <p><Icon name="film" /> {{ t('nav.films') }}: {{ counts(job.report.films) }}</p>
        <p><Icon name="tv" /> {{ t('nav.series') }}: {{ counts(job.report.series) }}</p>
        <details v-if="job.report.skipped.length || job.report.failed.length">
          <summary>{{ t('import.left', { n: job.report.skipped.length + job.report.failed.length }) }}</summary>
          <ul class="small">
            <li v-for="(s, i) in job.report.skipped" :key="`s${i}`">{{ s.title || '–' }} <span class="muted">({{ t(`import.reasons.${s.reason}`) }})</span></li>
            <li v-for="(f, i) in job.report.failed" :key="`f${i}`">{{ f.title || '–' }} <span class="muted">({{ f.error }})</span></li>
          </ul>
        </details>
      </template>
    </section>
  </main>
</template>
