<script setup>
// The Lesehilfe on a book's page: set it up (always shown, greyed out with the reason when it
// can't be), its progress while Gemini works, then the way into it
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { api } from '../api.js';
import { t } from '../i18n.js';
import { errorText, formatCost, formatNumber, showToast } from '../util.js';
import Icon from '../kit/components/Icon.vue';

const props = defineProps({ book: Object, info: Object });
const info = ref(props.info);
watch(() => props.info, (v) => (info.value = v));
const estimate = ref(null);
const busy = ref(false);

const reasons = computed(() => info.value?.reasons || []);
const KINDLE_FORMATS = ['MOBI', 'AZW3', 'AZW', 'KF8'];
const REASON_TEXTS = { no_key: 'reader.noKey', no_epub: 'reader.noEpub', mobi_only: 'reader.mobiOnly' };
const reasonTexts = computed(() => reasons.value.map((r) => t(REASON_TEXTS[r] || 'reader.noEpub', {
  formats: (props.book.formats || []).filter((f) => KINDLE_FORMATS.includes(f)).join(', '),
})));
const setup = computed(() => info.value?.setup || null);
const working = computed(() => !!setup.value && setup.value.state !== 'ready' && !setup.value.error);
const progress = computed(() => (setup.value?.steps ? Math.round((100 * setup.value.step) / setup.value.steps) : null));

// While Gemini works, look again every few seconds
let timer = null;
let gone = false; // left the page while an answer was on its way: no new round
function poll() {
  clearTimeout(timer);
  if (gone || !working.value) return;
  timer = setTimeout(async () => {
    try {
      info.value = await api(`/books/${props.book.id}/reader`);
    } catch { /* next time */ }
    poll();
  }, 2000);
}
watch(working, poll, { immediate: true });
onBeforeUnmount(() => {
  gone = true;
  clearTimeout(timer);
});

async function run(fn) {
  busy.value = true;
  try {
    await fn();
  } catch (err) {
    showToast(errorText(err));
  } finally {
    busy.value = false;
  }
}

const askEstimate = () => run(async () => {
  estimate.value = await api(`/books/${props.book.id}/reader/estimate`, { method: 'POST' });
});
const start = (body = {}) => run(async () => {
  info.value = await api(`/books/${props.book.id}/reader`, { method: 'POST', body });
  estimate.value = null;
});
function again() {
  if (confirm(t('reader.againConfirm'))) start({ again: true });
}
function remove() {
  if (!confirm(t('reader.removeConfirm', { title: props.book.title }))) return;
  run(async () => {
    info.value = await api(`/books/${props.book.id}/reader`, { method: 'DELETE' });
  });
}
</script>

<template>
  <section class="card reader-card">
    <h2 class="card-title"><Icon name="book-open" />{{ t('reader.title') }}</h2>
    <p class="muted small">{{ t('reader.cardHint') }}</p>

    <template v-if="setup?.error">
      <p class="error small">{{ t('reader.failed', { error: errorText({ code: setup.error }) }) }}</p>
      <div class="row-buttons">
        <button class="btn" :disabled="busy || reasons.length > 0" @click="start()"><Icon name="refresh" />{{ t('reader.retry') }}</button>
        <button class="link-btn small danger" :disabled="busy" @click="remove">{{ t('reader.remove') }}</button>
      </div>
    </template>

    <template v-else-if="working">
      <p class="small">{{ setup.waitingForBatch ? t('reader.batchWaiting') : t(`reader.states.${setup.state}`, { step: formatNumber(setup.step), steps: formatNumber(setup.steps) }) }}</p>
      <div v-if="progress !== null && !setup.waitingForBatch" class="progress" :style="{ '--p': progress }"><span></span></div>
    </template>

    <template v-else-if="setup">
      <div class="row-buttons">
        <RouterLink class="btn primary" :to="`/book/${book.id}/lesehilfe`"><Icon name="book-open" />{{ t('reader.open') }}</RouterLink>
      </div>
      <p class="muted small reader-meta">
        <span>{{ t('reader.costSoFar', { cost: formatCost(setup.cost), tokens: formatNumber(setup.tokensIn + setup.tokensOut) }) }}</span>
        <button v-if="!reasons.length" class="link-btn small" :disabled="busy" @click="again">{{ t('reader.again') }}</button>
        <button class="link-btn small danger" :disabled="busy" @click="remove">{{ t('reader.remove') }}</button>
      </p>
    </template>

    <div v-else-if="estimate" class="reader-estimate">
      <p class="small">{{ t('reader.estimate', { chapters: estimate.chapters, words: formatNumber(estimate.words), tokens: formatNumber(estimate.tokens), cost: formatCost(estimate.cost) }) }}</p>
      <p v-if="estimate.batch" class="muted small">{{ t('reader.estimateBatch', { full: formatCost(estimate.costNow) }) }}</p>
      <div class="row-buttons">
        <button class="btn primary" :disabled="busy" @click="start()">{{ t('reader.confirm') }}</button>
        <button class="btn subtle" :disabled="busy" @click="estimate = null">{{ t('cancel') }}</button>
      </div>
    </div>

    <template v-else>
      <!-- A disabled button gets no hover, so the reason sits on what holds it -->
      <div class="row-buttons">
        <span class="reader-setup" :title="reasonTexts.join(' ') || undefined">
          <button class="btn" :disabled="busy || reasons.length > 0" @click="askEstimate"><Icon name="book-open" />{{ busy ? t('reader.estimating') : t('reader.setUp') }}</button>
        </span>
      </div>
      <p v-for="r in reasonTexts" :key="r" class="muted small reader-reason">{{ r }}</p>
    </template>
  </section>
</template>
