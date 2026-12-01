<script setup>
import { computed } from 'vue';
import { t } from '../../i18n.js';
import TopBar from '../../kit/components/TopBar.vue';

// Marking a post as read from the blog itself: share on Android, the bookmarklet, a shortcut on the iPhone
const origin = location.origin;
const bookmarklet = computed(() => `javascript:location.href='${origin}/mark?url='+encodeURIComponent(location.href)`);
</script>

<template>
  <TopBar :title="t('tools.mark')" back="/settings" />
  <main>
    <section class="card form">
      <p class="small">{{ t('tools.android') }}</p>
      <p class="small">{{ t('tools.desktop') }} <a class="btn small bookmarklet" :href="bookmarklet" @click.prevent>{{ t('tools.bookmarklet') }}</a></p>
      <p class="small">{{ t('tools.iphone', { url: `${origin}/mark?url=` }) }}</p>
    </section>
  </main>
</template>
