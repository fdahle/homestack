<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { api } from '../api.js';
import { t } from '../i18n.js';
import { errorText, fmtDate, needsSetup, percent, showToast, timeAgo, useShortcut } from '../util.js';
import { changeCount, changesMade, lastChange, rememberOpen, sameArticle } from '../articles.js';
import TopBar from '../kit/components/TopBar.vue';
import Icon from '../kit/components/Icon.vue';
import ArticleRow from '../components/ArticleRow.vue';

// New posts, what you saved for later, global search, and every blog with how far you are and what's next
const data = ref(null);
const error = ref('');

async function load() {
  try {
    data.value = await api('/home');
  } catch (err) {
    error.value = errorText(err);
  }
}
onMounted(load);

// Shown again (back from a post): fresh numbers
const onVisible = () => document.visibilityState === 'visible' && data.value && load();
onMounted(() => document.addEventListener('visibilitychange', onVisible));
onBeforeUnmount(() => document.removeEventListener('visibilitychange', onVisible));

watch(lastChange, (changed) => {
  if (!data.value) return;
  sameArticle(data.value.fresh, changed);
  sameArticle(data.value.starred, changed);
});
// After marking posts: fresh counts, progress bars and next posts on the blog cards
// (the post lists stay as they are, so a post just ticked off doesn't jump away)
watch(changeCount, async () => {
  if (!data.value) return;
  try {
    data.value.blogs = (await api('/home')).blogs;
  } catch {
    // the next visit brings them
  }
});

const shown = (list) => list.filter((a) => !a.ignored);

// New posts can be many: the first few, and the rest on request
const FEW = 8;
const allFresh = ref(false);
const freshShown = (list) => (allFresh.value ? shown(list) : shown(list).slice(0, FEW));
const unreadFresh = computed(() => (data.value ? shown(data.value.fresh).filter((a) => !a.read_at) : []));

// Mark all currently new posts read in one tap, with undo
const markingFresh = ref(false);
async function markAllFreshRead() {
  if (markingFresh.value || !data.value) return;
  markingFresh.value = true;
  try {
    const { ids } = await api('/fresh/read-all', { method: 'POST' });
    if (!ids.length) return;
    const idSet = new Set(ids);
    const now = new Date().toISOString();
    const touched = [
      ...data.value.fresh.filter((a) => idSet.has(a.id) && !a.read_at),
      ...data.value.starred.filter((a) => idSet.has(a.id) && !a.read_at),
    ];
    for (const a of touched) a.read_at = now;
    changesMade();
    showToast(t('home.freshAllRead', { n: ids.length }), {
      label: t('undo'),
      run: async () => {
        await api('/read-many', { method: 'POST', body: { ids, read: false } });
        for (const a of touched) a.read_at = null;
        changesMade();
      },
    });
  } catch (err) {
    showToast(errorText(err));
  } finally {
    markingFresh.value = false;
  }
}

// --- the blogs: one tag at a time, in the order you pick (both remembered on this device) ---
const SORTS = ['name', 'unread', 'recent', 'progress'];
const remembered = (key, ok, init) => {
  try {
    const v = localStorage.getItem(key);
    return ok(v) ? v : init;
  } catch {
    return init;
  }
};
const blogSort = ref(remembered('backlog.blogSort', (v) => SORTS.includes(v), 'name'));
const blogTag = ref(remembered('backlog.blogTag', (v) => typeof v === 'string', ''));
watch([blogSort, blogTag], () => {
  try {
    localStorage.setItem('backlog.blogSort', blogSort.value);
    localStorage.setItem('backlog.blogTag', blogTag.value);
  } catch {
    // private mode: just not remembered
  }
});

const allTags = computed(() => {
  const seen = new Map();
  for (const b of data.value?.blogs || []) for (const tag of b.tags || []) if (!seen.has(tag.toLowerCase())) seen.set(tag.toLowerCase(), tag);
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
});
// A tag that no blog has any more shows all blogs again
const activeTag = computed(() => allTags.value.find((tag) => tag.toLowerCase() === blogTag.value.toLowerCase()) || '');

const byName = (a, b) => a.name.localeCompare(b.name);
const ORDER = {
  name: byName,
  unread: (a, b) => (b.total - b.read_count) - (a.total - a.read_count) || byName(a, b),
  recent: (a, b) => (b.last_read_at || '').localeCompare(a.last_read_at || '') || byName(a, b),
  progress: (a, b) => percent(b.read_count, b.total) - percent(a.read_count, a.total) || byName(a, b),
};
const blogsShown = computed(() => {
  const tag = activeTag.value.toLowerCase();
  const list = (data.value?.blogs || []).filter((b) => !tag || (b.tags || []).some((x) => x.toLowerCase() === tag));
  return list.sort(ORDER[blogSort.value] || byName);
});

// --- global search (/) ---
const searchInput = ref(null);
const searchQuery = ref('');
const searchResults = ref(null);
const searching = ref(false);
let searchTimer = null;
let searchSeq = 0;

function focusSearch() {
  searchInput.value?.focus();
  searchInput.value?.scrollIntoView?.({ block: 'nearest' });
}

useShortcut('/', focusSearch);
useShortcut('Escape', () => {
  if (!searchQuery.value && document.activeElement !== searchInput.value) return false;
  searchQuery.value = '';
  searchInput.value?.blur();
});

watch(searchQuery, (raw) => {
  clearTimeout(searchTimer);
  const q = raw.trim();
  if (!q) {
    searchSeq++;
    searching.value = false;
    searchResults.value = null;
    return;
  }
  searching.value = true;
  const seq = ++searchSeq;
  searchTimer = setTimeout(async () => {
    try {
      const res = await api(`/search?q=${encodeURIComponent(q)}`);
      if (seq === searchSeq) searchResults.value = res;
    } catch (err) {
      if (seq === searchSeq) showToast(errorText(err));
    } finally {
      if (seq === searchSeq) searching.value = false;
    }
  }, 150);
});
onBeforeUnmount(() => clearTimeout(searchTimer));
</script>

<template>
  <!-- On a computer the bar across the top already says "Backlog" -->
  <TopBar :title="t('home.title')" class="phone-only">
    <button v-if="data?.blogs.length" class="icon-btn" :aria-label="t('shortcuts.search')" @click="focusSearch"><Icon name="search" /></button>
  </TopBar>
  <main class="wide">
    <p v-if="error" class="error">{{ error }}</p>
    <p v-else-if="!data" class="muted center">…</p>

    <div v-else-if="!data.blogs.length" class="empty">
      <img src="/icon.svg" alt="" width="72" height="72" />
      <p>{{ t('home.empty') }}</p>
      <div class="row-buttons"><RouterLink to="/add" class="btn primary"><Icon name="plus" />{{ t('home.addFirst') }}</RouterLink></div>
    </div>

    <template v-else>
      <div class="search-box">
        <Icon name="search" />
        <input
          ref="searchInput"
          v-model="searchQuery"
          type="search"
          :placeholder="t('home.search')"
          :aria-label="t('home.search')"
          autocomplete="off"
        />
        <kbd v-if="!searchQuery" class="desktop-only">/</kbd>
      </div>

      <section v-if="searchQuery.trim()" class="search-results">
        <ul v-if="searchResults?.hits.length" class="results" :class="{ stale: searching }">
          <li v-for="hit in searchResults.hits" :key="hit.id">
            <RouterLink v-if="hit.kind === 'blog'" :to="hit.path" class="result-row">
              <Icon name="books" class="row-icon" />
              <span class="result-body">
                <strong>{{ hit.title }}</strong>
                <span class="meta">
                  <span>{{ hit.unread ? t('home.searchUnread', { n: hit.unread }) : hit.host }}</span>
                </span>
              </span>
              <Icon name="forward" class="row-icon" />
            </RouterLink>
            <div v-else class="search-post-item">
              <a
                v-if="hit.url"
                :href="hit.url"
                target="_blank"
                rel="noopener"
                class="result-row grow"
                :class="{ 'search-read': hit.read }"
                @click="rememberOpen({ id: hit.article_id, title: hit.title })"
              >
                <span class="result-body">
                  <span class="art-title">{{ hit.title }}</span>
                  <span class="meta">
                    <span class="blog-name">{{ hit.blog_name }}</span>
                    <span v-if="hit.published">{{ fmtDate(hit.published) }}</span>
                    <span v-if="hit.read">{{ t('home.searchRead') }}</span>
                  </span>
                </span>
              </a>
              <RouterLink v-else :to="hit.read ? `${hit.path}?show=all` : hit.path" class="result-row grow" :class="{ 'search-read': hit.read }">
                <span class="result-body">
                  <span class="art-title">{{ hit.title }}</span>
                  <span class="meta">
                    <span class="blog-name">{{ hit.blog_name }}</span>
                    <span v-if="hit.published">{{ fmtDate(hit.published) }}</span>
                    <span v-if="hit.read">{{ t('home.searchRead') }}</span>
                  </span>
                </span>
              </RouterLink>
              <RouterLink :to="hit.read ? `${hit.path}?show=all` : hit.path" class="icon-btn" :title="hit.blog_name" :aria-label="hit.blog_name">
                <Icon name="forward" />
              </RouterLink>
            </div>
          </li>
        </ul>
        <p v-if="searchResults?.more" class="muted small search-more">{{ t('home.searchMore', { n: searchResults.more }) }}</p>
        <p v-else-if="searchResults && !searching && !searchResults.hits.length" class="muted center search-empty">{{ t('home.searchEmpty') }}</p>
      </section>

      <RouterLink v-if="data.newSuggestions" to="/discover" class="info suggestion-hint"><Icon name="compass" />{{ t('home.suggestions', { n: data.newSuggestions }) }}</RouterLink>

      <div class="home-columns">
        <div class="home-lists">
          <template v-if="shown(data.fresh).length">
            <h2 class="section">
              <span>{{ t('home.fresh') }}</span>
              <button v-if="unreadFresh.length" class="link-btn section-link" :disabled="markingFresh" @click="markAllFreshRead">{{ t('home.markAllFreshRead') }}</button>
            </h2>
            <ul class="art-list">
              <ArticleRow v-for="a in freshShown(data.fresh)" :key="a.id" :article="a" show-blog :all="freshShown(data.fresh)" scope="list" order="desc" />
            </ul>
            <button v-if="!allFresh && shown(data.fresh).length > FEW" class="link-btn show-all" @click="allFresh = true">{{ t('home.showAll', { n: shown(data.fresh).length }) }}</button>
          </template>
          <template v-if="shown(data.starred).length">
            <h2 class="section">{{ t('home.later') }}</h2>
            <ul class="art-list">
              <ArticleRow v-for="a in shown(data.starred)" :key="a.id" :article="a" show-blog :all="shown(data.starred)" scope="list" order="asc" />
            </ul>
          </template>
        </div>

        <section class="home-blogs">
          <h2 class="section">
            <span>{{ t('home.blogs') }}</span>
            <select v-if="data.blogs.length > 1" v-model="blogSort" class="blog-sort" :aria-label="t('home.sortBy')" :title="t('home.sortBy')">
              <option v-for="s in SORTS" :key="s" :value="s">{{ t(`home.sort.${s}`) }}</option>
            </select>
          </h2>
          <div v-if="allTags.length" class="chips" role="tablist">
            <button class="chip" :class="{ active: !activeTag }" role="tab" :aria-selected="!activeTag" @click="blogTag = ''">{{ t('home.allBlogs') }}</button>
            <button v-for="tag in allTags" :key="tag" class="chip" :class="{ active: activeTag === tag }" role="tab" :aria-selected="activeTag === tag" @click="blogTag = tag">{{ tag }}</button>
          </div>
          <div class="blog-cards">
            <section v-for="b in blogsShown" :key="b.id" class="blog-card">
              <RouterLink :to="`/blog/${b.id}`" class="blog-link">
                <div class="blog-top">
                  <h3>{{ b.name }}</h3>
                  <span class="unread">{{ b.total - b.read_count }} <small>{{ t('home.unread') }}</small></span>
                </div>
                <div class="progress"><span :style="{ '--p': percent(b.read_count, b.total) }"></span></div>
                <div class="meta">
                  <span>{{ t('home.readOf', { read: b.read_count, total: b.total }) }}</span>
                  <span v-if="b.scanning" class="scanning">{{ t('home.scanning') }}</span>
                  <span v-else-if="needsSetup(b)">{{ t('home.needsSetup') }}</span>
                  <span v-else-if="b.last_scan_ok === 0" class="error">{{ t('home.scanFailed') }}</span>
                  <span v-else>{{ t('home.checked', { when: timeAgo(b.last_scan_at) }) }}</span>
                </div>
              </RouterLink>
              <a v-if="b.next" class="continue" :href="b.next.url" target="_blank" rel="noopener" @click="rememberOpen(b.next)">
                <strong>{{ t('home.continue') }}</strong> {{ b.next.title }}
              </a>
            </section>
          </div>
        </section>
      </div>
    </template>
  </main>
</template>
