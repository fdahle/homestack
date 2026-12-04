<script setup>
import { t } from '../i18n.js';
import { fmtDate, readingMinutes } from '../util.js';
import { moreActions, rememberOpen, setRead, unhide } from '../articles.js';
import Icon from '../kit/components/Icon.vue';

// One post: the circle to tick it off, its title (opens the post), the blog and date, and
// the other things to do with it behind ⋯. all: the page's posts (for "this and all older").
// scope: 'blog' (whole blog history) or 'list' (only posts in `all`, using `order`).
const props = defineProps({
  article: { type: Object, required: true },
  showBlog: Boolean,
  all: { type: Array, default: () => [] },
  scope: { type: String, default: 'blog' },
  order: { type: String, default: 'asc' },
  blogName: { type: String, default: '' },
});

const openMore = () => moreActions(props.article, {
  all: props.all,
  scope: props.scope,
  order: props.order,
  blogName: props.blogName || props.article.blog_name || '',
});
</script>

<template>
  <li class="art" :class="{ read: article.read_at, ignored: article.ignored }">
    <button
      v-if="!article.ignored"
      class="check"
      role="checkbox"
      :aria-checked="Boolean(article.read_at)"
      :aria-label="article.read_at ? t('article.markUnread') : t('article.markRead')"
      :title="article.read_at ? t('article.markUnread') : t('article.markRead')"
      @click="setRead(article, !article.read_at)"
    >
      <Icon name="check" />
    </button>
    <div class="art-body">
      <a class="art-title" :href="article.url" target="_blank" rel="noopener" @click="rememberOpen(article)">{{ article.title }}</a>
      <div class="meta">
        <span v-if="showBlog" class="blog-name">{{ article.blog_name }}</span>
        <span v-if="article.published">{{ fmtDate(article.published) }}</span>
        <span v-if="readingMinutes(article.words)">{{ t('article.minutes', { n: readingMinutes(article.words) }) }}</span>
        <span v-if="article.starred" class="star-mark" :title="t('article.later')"><Icon name="star" /></span>
      </div>
      <p v-if="article.excerpt && !article.read_at" class="art-excerpt">{{ article.excerpt }}</p>
    </div>
    <button v-if="article.ignored" class="btn subtle small art-restore" @click="unhide(article)">{{ t('article.unhide') }}</button>
    <button v-else class="icon-btn" :aria-label="t('article.more')" :title="t('article.more')" @click="openMore"><Icon name="more" /></button>
  </li>
</template>
