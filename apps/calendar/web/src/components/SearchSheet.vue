<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { t } from '../i18n.js';
import { api } from '../kit/api.js';
import { APPS } from '../kit/links.js';
import { FEED_COLORS, mode, shortDay } from '../store.js';
import Icon from '../kit/components/Icon.vue';

// In-app search modal (/ or search icon): queries GET /api/search?q=... and jumps straight to
// the chosen event/day. Arrow keys and Enter navigate results; Escape closes.
const emit = defineEmits(['close', 'pick']);

const query = ref('');
const hits = ref([]);
const more = ref(0);
const sources = ref([]);
const loading = ref(false);
const failed = ref(false);
const active = ref(0);
const input = ref(null);

let timer = null;
let seq = 0;

watch(query, (raw) => {
  clearTimeout(timer);
  const trimmed = raw.trim();
  if (trimmed.length < 2) {
    seq++;
    hits.value = [];
    more.value = 0;
    loading.value = false;
    failed.value = false;
    active.value = 0;
    return;
  }
  loading.value = true;
  failed.value = false;
  timer = setTimeout(async () => {
    const mine = ++seq;
    try {
      const answer = await api(`/search?q=${encodeURIComponent(trimmed)}&mode=${mode.value}`);
      if (mine !== seq) return;
      hits.value = Array.isArray(answer.hits) ? answer.hits : [];
      more.value = answer.more || 0;
      sources.value = Array.isArray(answer.sources) ? answer.sources : [];
      active.value = 0;
    } catch {
      if (mine === seq) failed.value = true;
    } finally {
      if (mine === seq) loading.value = false;
    }
  }, 180);
});

function hitColor(hit) {
  if (!hit.source) return 'var(--accent)';
  if (hit.source.type === 'app') return APPS[hit.source.id]?.color || 'var(--muted)';
  const s = hit.source.type === 'own'
    ? sources.value.find((x) => x.type === 'own')
    : sources.value.find((x) => x.type === hit.source.type && x.id === hit.source.id);
  const c = s?.color;
  return `var(--cal-${FEED_COLORS.includes(c) ? c : 'blue'})`;
}

function hitDetail(hit) {
  if (!hit.day) return hit.detail;
  const when = hit.all_day ? shortDay(hit.day) : `${shortDay(hit.day)}, ${hit.start.slice(11, 16)}`;
  return [when, hit.location].filter(Boolean).join(' · ');
}

function pick(hit) {
  if (!hit) return;
  const day = hit.day || (typeof hit.start === 'string' ? hit.start.slice(0, 10) : '');
  if (day) emit('pick', { day, uid: hit.id });
}

function onKey(ev) {
  if (ev.key === 'Escape') {
    ev.preventDefault();
    emit('close');
  } else if (ev.key === 'ArrowDown' && hits.value.length) {
    ev.preventDefault();
    active.value = (active.value + 1) % hits.value.length;
  } else if (ev.key === 'ArrowUp' && hits.value.length) {
    ev.preventDefault();
    active.value = (active.value - 1 + hits.value.length) % hits.value.length;
  } else if (ev.key === 'Enter' && hits.value.length) {
    ev.preventDefault();
    pick(hits.value[active.value] || hits.value[0]);
  }
}

onMounted(async () => {
  document.addEventListener('keydown', onKey);
  await nextTick();
  input.value?.focus();
});
onBeforeUnmount(() => {
  clearTimeout(timer);
  document.removeEventListener('keydown', onKey);
});
</script>

<template>
  <div class="sheet-backdrop" @click.self="emit('close')">
    <article class="sheet card search-sheet" role="dialog" aria-modal="true" :aria-label="t('cal.search')">
      <header class="sheet-head">
        <h2>{{ t('cal.search') }}</h2>
        <button type="button" class="icon-btn" :aria-label="t('cal.close')" @click="emit('close')"><Icon name="close" /></button>
      </header>
      <div class="search-box">
        <Icon name="search" />
        <input
          ref="input"
          v-model="query"
          type="search"
          maxlength="100"
          :placeholder="t('cal.searchPlaceholder')"
          :aria-label="t('cal.search')"
        />
        <kbd>Esc</kbd>
      </div>

      <p v-if="failed" class="error small">{{ t('errors.generic') }}</p>
      <p v-else-if="query.trim().length < 2" class="muted small">{{ t('cal.searchPrompt') }}</p>
      <p v-else-if="loading && !hits.length" class="muted small">{{ t('cal.loading') }}</p>
      <p v-else-if="!loading && !hits.length" class="muted small">{{ t('cal.searchEmpty') }}</p>

      <ul v-if="hits.length" class="results search-results" :class="{ stale: loading }">
        <li v-for="(hit, idx) in hits" :key="hit.id">
          <button
            type="button"
            class="result-row"
            :class="{ 'search-row-active': idx === active }"
            @mouseenter="active = idx"
            @click="pick(hit)"
          >
            <span class="search-dot" :style="{ background: hitColor(hit) }" aria-hidden="true"></span>
            <span class="result-body">
              <span class="search-title">{{ hit.title }}</span>
              <span v-if="hitDetail(hit)" class="search-detail">{{ hitDetail(hit) }}</span>
            </span>
          </button>
        </li>
      </ul>
      <p v-if="more > 0" class="muted small search-more">{{ t('cal.searchMore', { n: more }) }}</p>
    </article>
  </div>
</template>
