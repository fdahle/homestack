<script setup>
import { t } from '../i18n.js';
import TopBar from '../kit/components/TopBar.vue';
import AccountCards from '../kit/components/AccountCards.vue';
</script>

<template>
  <TopBar :title="t('nav.settings')" sidebar-page back="/" />
  <main>
    <AccountCards>
      <section class="card form">
        <h2>{{ t('settings.today') }}</h2>
        <p class="muted small">{{ t('settings.todayHint') }}</p>
      </section>
    </AccountCards>
  </main>
</template>
