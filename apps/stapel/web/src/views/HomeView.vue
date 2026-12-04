<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { api, session, setStatus } from '../api.js';
import { lang, t } from '../i18n.js';
import { errorText, issueLabel, showToast, useShortcut } from '../util.js';
import TopBar from '../kit/components/TopBar.vue';
import Icon from '../kit/components/Icon.vue';
import BarList from '../kit/components/BarList.vue';
import CoverImage from '../components/CoverImage.vue';

const data = ref(null);
const busy = ref(new Set());
const searchInput = ref(null);
const query = ref('');
const searchHits = ref(null);
const searchMore = ref(0);
let searchTimer = null;
let searchSeq = 0;

async function load() {
  data.value = await api('/home');
}
onMounted(load);

// Reading stats: the last six months as bars, named like "Dez. 26"
const readingRows = computed(() => (data.value?.reading?.months || []).slice(-6).map(({ month, n }) => [
  new Date(`${month}-01T12:00:00Z`).toLocaleDateString(lang.value, { month: 'short', year: '2-digit', timeZone: 'UTC' }),
  n,
]));
const hasReading = computed(() => (data.value?.reading?.months || []).some((m) => m.n > 0));
onBeforeUnmount(() => clearTimeout(searchTimer));

useShortcut('/', () => {
  if (!searchInput.value) return false;
  searchInput.value.focus();
});

watch(query, (value) => {
  clearTimeout(searchTimer);
  const q = value.trim();
  if (q.length < 2) {
    searchSeq++;
    searchHits.value = null;
    searchMore.value = 0;
    return;
  }
  const seq = ++searchSeq;
  searchTimer = setTimeout(async () => {
    try {
      const res = await api(`/collection/search?q=${encodeURIComponent(q)}`);
      if (seq !== searchSeq) return;
      searchHits.value = res.hits;
      searchMore.value = res.more;
    } catch {
      if (seq === searchSeq) searchHits.value = [];
    }
  }, 160);
});

async function markRead(issue) {
  if (busy.value.has(issue.id)) return;
  busy.value = new Set([...busy.value, issue.id]);
  try {
    await setStatus([issue.id], { read: true });
    await load();
    showToast(t('home.markedRead', { name: `${issue.series_name} ${issueLabel(issue)}` }), {
      label: t('undo'),
      run: () => undoRead(issue),
    });
  } catch (err) {
    showToast(errorText(err));
  } finally {
    const next = new Set(busy.value);
    next.delete(issue.id);
    busy.value = next;
  }
}

async function undoRead(issue) {
  try {
    await setStatus([issue.id], { read: false });
    await load();
  } catch (err) {
    showToast(errorText(err));
  }
}
</script>

<template>
  <TopBar :title="t('home.greeting', { name: session.user?.display_name })">
    <RouterLink class="icon-btn phone-only" to="/scan" :aria-label="t('home.scan')"><Icon name="scan" /></RouterLink>
  </TopBar>
  <main v-if="data">
    <div v-if="!data.stats.series" class="empty">
      <p>{{ t('home.empty') }}</p>
      <div class="row-buttons">
        <RouterLink class="btn primary" to="/add"><Icon name="search" /> {{ t('home.addSeries') }}</RouterLink>
        <RouterLink class="btn" to="/scan"><Icon name="scan" /> {{ t('home.scan') }}</RouterLink>
      </div>
    </div>

    <template v-else>
      <div class="home-search">
        <input
          ref="searchInput"
          v-model="query"
          type="search"
          enterkeyhint="search"
          :placeholder="t('home.searchPlaceholder')"
          :aria-label="t('home.searchPlaceholder')"
          @keydown.enter="$event.target.blur()"
          @keydown.escape="query = ''; $event.target.blur()"
        />
        <template v-if="searchHits !== null">
          <p v-if="!searchHits.length" class="muted small search-empty">{{ t('home.searchEmpty') }}</p>
          <ul v-else class="hit-list">
            <li v-for="hit in searchHits" :key="hit.id">
              <RouterLink :to="hit.path" class="hit-row">
                <img v-if="hit.image" :src="hit.image" alt="" class="hit-thumb" loading="lazy" />
                <span v-else class="hit-thumb hit-icon"><Icon :name="hit.kind === 'series' ? 'stack' : 'book'" /></span>
                <span class="hit-body">
                  <span class="hit-title">{{ hit.title }}</span>
                  <span v-if="hit.detail" class="muted small">{{ hit.detail }}</span>
                  <span v-if="hit.match" class="hit-match small">{{ hit.match }}</span>
                </span>
                <span v-if="hit.paused" class="tag paused">{{ t('series.paused') }}</span>
                <span v-else-if="hit.kind === 'issue'" class="hit-flags">
                  <Icon v-if="hit.owned" name="check" class="c-owned" />
                  <Icon v-if="hit.read" name="book" class="c-read" />
                  <Icon v-if="hit.wanted" name="heart" class="c-wanted" />
                </span>
              </RouterLink>
            </li>
          </ul>
          <p v-if="searchMore" class="muted small search-more">{{ t('home.searchMore', { n: searchMore }) }}</p>
        </template>
      </div>

      <div class="stats">
        <RouterLink to="/collection" class="stat"><strong>{{ data.stats.series }}</strong><span>{{ t('home.series') }}</span></RouterLink>
        <div class="stat"><strong>{{ data.stats.owned }}</strong><span>{{ t('home.owned') }}</span></div>
        <div class="stat"><strong>{{ data.stats.read }}</strong><span>{{ t('home.read') }}</span></div>
        <RouterLink to="/wishlist" class="stat"><strong>{{ data.stats.wanted }}</strong><span>{{ t('home.wanted') }}</span></RouterLink>
      </div>

      <template v-if="data.continueReading.length">
        <h2 class="section">{{ t('home.continue') }} <small>{{ t('home.unreadOwned', { n: data.stats.unread_owned }) }}</small></h2>
        <div class="shelf">
          <div v-for="i in data.continueReading" :key="i.id" class="shelf-card">
            <RouterLink :to="`/issue/${i.id}`" class="shelf-item">
              <CoverImage :issue="i" :series-name="i.series_name" />
              <span class="shelf-title">{{ i.series_name }}</span>
              <span class="shelf-sub">{{ issueLabel(i) }}{{ i.title ? ` · ${i.title}` : '' }}</span>
            </RouterLink>
            <button
              class="shelf-check"
              :disabled="busy.has(i.id)"
              :aria-label="`${t('home.markRead')}: ${i.series_name} ${issueLabel(i)}`"
              @click="markRead(i)"
            >
              <Icon name="check" /> {{ t('status.read') }}
            </button>
          </div>
        </div>
      </template>

      <template v-if="hasReading">
        <h2 class="section">{{ t('home.reading') }} <small>{{ t('home.readThisYear', { n: data.reading.thisYear }) }}</small></h2>
        <BarList :rows="readingRows" class="reading-bars" />
      </template>

      <template v-if="data.recent.length">
        <h2 class="section">{{ t('home.recent') }}</h2>
        <div class="shelf">
          <RouterLink v-for="i in data.recent" :key="i.id" :to="`/issue/${i.id}`" class="shelf-item">
            <CoverImage :issue="i" :series-name="i.series_name" />
            <span class="shelf-title">{{ i.series_name }}</span>
            <span class="shelf-sub">{{ issueLabel(i) }}{{ i.title ? ` · ${i.title}` : '' }}</span>
          </RouterLink>
        </div>
      </template>

      <div class="row-buttons spaced">
        <RouterLink class="btn" to="/add"><Icon name="search" /> {{ t('home.addSeries') }}</RouterLink>
        <RouterLink class="btn" to="/scan"><Icon name="scan" /> {{ t('home.scan') }}</RouterLink>
      </div>
    </template>
  </main>
</template>
