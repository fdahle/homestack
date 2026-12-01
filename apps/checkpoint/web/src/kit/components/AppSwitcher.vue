<!-- Copied from kit/web/components/AppSwitcher.vue by kit/sync.mjs. Change it there, not here. -->
<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { otherApps } from '../links.js';
import { t } from '../i18n.js';
import Icon from './Icon.vue';
import '../apps.css';

// The other homestack apps (HOMESTACK_APPS, see links.js), each with its icon. Shown only when
// there are some. As a grid (the settings card), or with `menu` behind the apps icon at the top
// right of the header (HeaderCorner), opening below it. Each opens in a new tab: on a phone
// that's the installed app, if it catches links. No vue-router needed (Stammbaum has none).
const props = defineProps({ menu: { type: Boolean, default: false } });

const open = ref(false);
const root = ref(null);
const broken = ref({}); // apps whose icon didn't load: their first letter instead

// Another page, outside the menu, or Esc: it closes
const close = () => (open.value = false);
const onOutside = (event) => !root.value?.contains(event.target) && close();
watch(open, (value) => {
  if (value) document.addEventListener('pointerdown', onOutside);
  else document.removeEventListener('pointerdown', onOutside);
});
onMounted(() => {
  window.addEventListener('popstate', close);
  window.addEventListener('hashchange', close);
});
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onOutside);
  window.removeEventListener('popstate', close);
  window.removeEventListener('hashchange', close);
});
</script>

<template>
  <div v-if="otherApps.length" ref="root" class="app-switcher" :class="{ 'switcher-menu': props.menu }" @keydown.esc="close">
    <button v-if="props.menu" type="button" class="apps-btn" :aria-label="t('apps.open')" :title="t('apps.open')" aria-haspopup="true" :aria-expanded="open" @click="open = !open">
      <Icon name="grid" />
    </button>
    <div v-if="!props.menu || open" class="app-grid" :style="{ '--apps': otherApps.length }">
      <a v-for="a in otherApps" :key="a.id" :href="a.url" target="_blank" rel="noopener" class="app-tile" @click="close">
        <img v-if="!broken[a.id]" :src="`${a.url}/icon.svg`" alt="" width="40" height="40" @error="broken[a.id] = true" />
        <span v-else class="app-letter" :style="{ background: a.color }" aria-hidden="true">{{ a.name[0] }}</span>
        <span class="app-name">{{ a.name }}</span>
      </a>
    </div>
  </div>
</template>
