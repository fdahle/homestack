<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { api } from '../kit/api.js';
import { APPS, otherApps } from '../kit/links.js';
import { t } from '../i18n.js';
import Icon from '../kit/components/Icon.vue';

// Searching all apps at once (GET /api/search): as you type, the hits grouped by app, each
// opening in its app. Escape or a tap beside it closes it; ↑ ↓ and Enter pick a hit.
const props = defineProps({ mode: { type: String, default: '' } });
const emit = defineEmits(['close']);

const query = ref('');
const results = ref(null); // null: nothing asked yet
const busy = ref(false);
const failed = ref(false);
const input = ref(null);

const appUrl = (id) => otherApps.value.find((a) => a.id === id)?.url ?? null;
const hrefOf = (app, hit) => {
  if (typeof hit.url === 'string' && /^https?:\/\//i.test(hit.url)) return hit.url;
  const base = appUrl(app);
  return base && typeof hit.path === 'string' && hit.path.startsWith('/') ? `${base}${hit.path}` : null;
};
const imageOf = (app, hit) => (appUrl(app) && typeof hit.image === 'string' && hit.image.startsWith('/') ? `${appUrl(app)}${hit.image}` : null);

const groups = computed(() => (results.value || []).filter((r) => r.hits?.length).map((r) => ({
  ...r,
  name: APPS[r.app]?.name || r.app,
  url: appUrl(r.app),
  hits: r.hits.map((h) => ({ ...h, href: hrefOf(r.app, h), img: imageOf(r.app, h) })),
})));
const unreachable = computed(() => (results.value || []).filter((r) => r.error).map((r) => APPS[r.app]?.name || r.app));
const flat = computed(() => groups.value.flatMap((g) => g.hits.filter((h) => h.href)));
const active = ref(0);

// Asked 250 ms after the last key; an older answer arriving late is left alone
let timer;
let asked = 0;
watch(query, (q) => {
  clearTimeout(timer);
  const clean = q.trim();
  if (clean.length < 2) {
    results.value = null;
    busy.value = false;
    return;
  }
  busy.value = true;
  timer = setTimeout(async () => {
    const mine = ++asked;
    try {
      const qs = new URLSearchParams({ q: clean });
      if (props.mode) qs.set('mode', props.mode);
      const answer = await api(`/search?${qs}`);
      if (mine !== asked) return;
      results.value = answer.results;
      failed.value = false;
      active.value = 0;
    } catch {
      if (mine === asked) failed.value = true;
    } finally {
      if (mine === asked) busy.value = false;
    }
  }, 250);
});

function onKey(e) {
  if (e.key === 'Escape') emit('close');
  else if (e.key === 'ArrowDown' && flat.value.length) {
    e.preventDefault();
    active.value = (active.value + 1) % flat.value.length;
  } else if (e.key === 'ArrowUp' && flat.value.length) {
    e.preventDefault();
    active.value = (active.value - 1 + flat.value.length) % flat.value.length;
  } else if (e.key === 'Enter' && flat.value[active.value]) {
    e.preventDefault();
    window.open(flat.value[active.value].href, '_blank', 'noopener');
  }
}
const isActive = (hit) => flat.value[active.value] === hit;

onMounted(() => {
  document.addEventListener('keydown', onKey);
  nextTick(() => input.value?.focus());
});
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKey);
  clearTimeout(timer);
});
</script>

<template>
  <div class="search-backdrop" @click.self="emit('close')">
    <section class="search-panel card" role="dialog" aria-modal="true" :aria-label="t('search.label')">
      <div class="search-field">
        <Icon name="search" />
        <input ref="input" v-model="query" type="text" :placeholder="t('search.placeholder')" :aria-label="t('search.label')" maxlength="100" enterkeyhint="search" />
        <button type="button" class="icon-btn" :aria-label="t('search.close')" @click="emit('close')"><Icon name="close" /></button>
      </div>
      <div class="search-results">
        <p v-if="results === null && !busy" class="muted small search-hint">{{ t(mode === 'work' ? 'search.hintWork' : 'search.hint') }}</p>
        <p v-else-if="busy && results === null" class="muted small search-hint">{{ t('today.loading') }}</p>
        <p v-else-if="failed" class="info warn-box">{{ t('errors.generic') }}</p>
        <p v-else-if="results && !groups.length" class="muted search-hint">{{ t('search.nothing', { q: query.trim() }) }}</p>
        <section v-for="g in groups" :key="g.app" class="search-group">
          <h3>
            <img v-if="g.url" :src="`${g.url}/icon.svg`" alt="" width="20" height="20" @error="(e) => (e.target.style.visibility = 'hidden')" />
            {{ g.name }}
          </h3>
          <ul>
            <li v-for="h in g.hits" :key="h.id">
              <component :is="h.href ? 'a' : 'div'" v-bind="h.href ? { href: h.href, target: '_blank', rel: 'noopener' } : {}" class="search-hit" :class="{ active: isActive(h) }">
                <img v-if="h.img" :src="h.img" alt="" class="search-thumb" loading="lazy" @error="(e) => (e.target.style.visibility = 'hidden')" />
                <span class="search-body">
                  <span class="search-title">{{ h.title }}</span>
                  <span v-if="h.detail" class="search-detail">{{ h.detail }}</span>
                </span>
              </component>
            </li>
          </ul>
          <a v-if="g.more && g.url" :href="g.url" target="_blank" rel="noopener" class="search-more">{{ t('today.more', { n: g.more }) }}</a>
        </section>
        <p v-if="unreachable.length" class="muted small search-hint">{{ t('today.unreachable', { apps: unreachable.join(', ') }) }}</p>
      </div>
    </section>
  </div>
</template>
