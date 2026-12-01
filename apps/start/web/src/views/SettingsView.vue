<script setup>
import { t } from '../i18n.js';
import TopBar from '../kit/components/TopBar.vue';
import SplitView from '../kit/components/SplitView.vue';
import GeneralSettings from '../kit/components/GeneralSettings.vue';

// Start has nothing of its own to set: light or dark, and the account
</script>

<template>
  <SplitView>
    <TopBar :title="t('nav.settings')" sidebar-page back="/" />
    <main>
      <GeneralSettings />
    </main>
  </SplitView>
</template>
