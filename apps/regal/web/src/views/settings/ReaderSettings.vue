<script setup>
import { computed } from 'vue';
import { t } from '../../i18n.js';
import { errorText, formatCost, formatNumber } from '../../util.js';
import { settings } from '../../settings.js';
import TopBar from '../../kit/components/TopBar.vue';
import Icon from '../../kit/components/Icon.vue';

// The Lesehilfe: whether Gemini is set up, what it costs, and the books that have one
const reader = computed(() => settings.value?.reader);
</script>

<template>
  <TopBar :title="t('reader.title')" back="/settings" />
  <main>
    <section v-if="reader" class="card form">
      <p v-if="reader.configured" class="ok"><Icon name="check" />{{ t('reader.settingsOn', { model: reader.model, embed: reader.embedModel }) }}</p>
      <p v-else class="info warn-box">{{ t('reader.settingsOff') }}</p>
      <p class="muted small">{{ t('reader.settingsHint') }}</p>
      <p v-if="reader.configured" class="muted small">
        {{ reader.batch ? t('reader.settingsBatch') : t('reader.settingsNoBatch') }}
        {{ t('reader.settingsPrices', { in: formatCost(reader.prices.in), out: formatCost(reader.prices.out), embed: formatCost(reader.prices.embed) }) }}
      </p>
      <ul v-if="reader.books.length" class="card-list reader-books">
        <li v-for="b in reader.books" :key="b.id">
          <RouterLink :to="b.state === 'ready' ? `/book/${b.id}/lesehilfe` : `/book/${b.id}`">{{ b.title }}</RouterLink>
          <span class="muted small">
            <template v-if="b.error">{{ t('reader.failed', { error: errorText({ code: b.error }) }) }}</template>
            <template v-else-if="b.waitingForBatch">{{ t('reader.batchWaiting') }}</template>
            <template v-else-if="b.state !== 'ready'">{{ t(`reader.states.${b.state}`, { step: b.step, steps: b.steps }) }}</template>
            <template v-else>{{ t('reader.wordsN', { n: formatNumber(b.words) }) }} · {{ t('reader.costSoFar', { cost: formatCost(b.cost), tokens: formatNumber(b.tokensIn + b.tokensOut) }) }}</template>
          </span>
        </li>
      </ul>
      <p v-else class="muted small">{{ t('reader.settingsNone') }}</p>
    </section>
  </main>
</template>
