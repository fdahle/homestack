<!-- Copied from kit/web/components/TopBar.vue by kit/sync.mjs. Change it there, not here. -->
<script setup>
import { computed, inject } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { session } from '../api.js';
import { t } from '../i18n.js';
import { wide } from '../util.js';
import Icon from './Icon.vue';
import HeaderCorner from './HeaderCorner.vue';

// back: true or the page to go to when there is no history to go back to.
// Beside a list (SplitView on a wide screen) the back button closes the entry instead
// (not on the list itself: a settings list with its pages beside it).
// sidebarPage: a page the navigation links to (settings): on a computer the bar at the top is the
// way back, so the back button only shows on the phone.
// A page the navigation leads to (a tab, settings) is already named by the bar at the top on a
// computer: there its own title row hides, unless it holds buttons that show on a computer.
// Such a page ends with the gear and the other apps (HeaderCorner) — on the phone, and on a
// computer when there's no bar across the top to hold them (AppShell nav="side").
const props = defineProps({ title: String, back: [String, Boolean], sidebarPage: Boolean });
const router = useRouter();
const route = useRoute();
const inPane = inject('splitPane', false);
const navPage = !props.back || props.sidebarPage;
const shell = inject('appShell', null);
// (Not inPane: SplitView says that to its list too, whose top bar is a page the navigation leads to.)
const corner = computed(() => (navPage && session.user && shell?.settings.value) || null);
const onSettings = computed(() => route.name === corner.value?.name);

function goBack() {
  if (window.history.state?.back) router.back();
  else router.push(typeof props.back === 'string' ? props.back : '/');
}
</script>

<template>
  <header class="top" :class="{ 'nav-page': navPage }">
    <button v-if="back && !(inPane && wide) && !(sidebarPage && wide)" class="icon-btn" :aria-label="t('back')" @click="goBack"><Icon name="back" /></button>
    <h1>{{ title }}</h1>
    <div class="actions">
      <slot />
      <button v-if="back && inPane && wide && !sidebarPage" class="icon-btn" :aria-label="t('close')" :title="`${t('close')} (Esc)`" @click="goBack"><Icon name="close" /></button>
      <HeaderCorner v-if="corner" :class="{ 'phone-only': shell.nav === 'top' }" :to="corner.to" :active="onSettings" />
    </div>
  </header>
</template>
