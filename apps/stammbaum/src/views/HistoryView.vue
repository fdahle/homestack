<script setup lang="ts">
// The history (#/history): who changed what (history/changes.log), and the earlier versions of
// family.md the server keeps in history/ — each to compare with the family as it is now, and,
// for whoever may edit, to put back. Putting one back is a save like any other: the family as
// it is now goes into the history first, so that can be undone as well.
import { computed, onMounted, ref } from 'vue';
import { loadHistory, loadVersion } from '@source';
import type { HistoryEntry, HistoryVersion } from '../../server/api';
import { changesOnly, lineDiff } from '../diff';
import { t } from '../i18n';
import { editable, getSource, restore, state } from '../app/store';

const words = computed(() => (state.version, t()));
const canRestore = computed(() => (state.version, editable()));

const versions = ref<HistoryVersion[] | null>(null);
const log = ref<HistoryEntry[]>([]);
const failed = ref(false);
/** How many log lines are shown; more on asking. */
const shownLog = ref(30);

async function load(): Promise<void> {
  try {
    const history = await loadHistory();
    versions.value = history.versions;
    log.value = history.log;
  } catch (error) {
    console.error(error);
    failed.value = true;
    versions.value = [];
  }
}
onMounted(load);

const when = (iso: string) =>
  new Date(iso).toLocaleString(words.value.locale, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** The version open for comparing, and what changed since. */
const open = ref<string | null>(null);
const diff = ref<ReturnType<typeof changesOnly>>([]);
async function compare(version: HistoryVersion): Promise<void> {
  if (open.value === version.name) {
    open.value = null;
    return;
  }
  try {
    const before = await loadVersion(version.name);
    diff.value = changesOnly(lineDiff(before, getSource().markdown));
    open.value = version.name;
  } catch (error) {
    console.error(error);
    failed.value = true;
  }
}

async function putBack(version: HistoryVersion): Promise<void> {
  if (!window.confirm(words.value.restoreAsk(when(version.time)))) return;
  if (await restore(version.name)) {
    open.value = null;
    await load();
  }
}
</script>

<template>
  <article class="page-view history-view">
    <h1 class="page-title">{{ words.history }}</h1>
    <p class="page-hint">{{ failed ? words.loadFailed : words.historyHint }}</p>

    <h2 class="tier-label">{{ words.historyVersions }}</h2>
    <p v-if="versions && !versions.length" class="page-hint">{{ words.historyNone }}</p>
    <ul v-if="versions?.length" class="history-list">
      <li v-for="version in versions" :key="version.name">
        <span class="history-when">{{ when(version.time) }}</span>
        <span class="history-what">{{ words.historyBefore }}</span>
        <span class="history-actions">
          <button type="button" class="btn btn-xs btn-soft btn-primary" :aria-expanded="open === version.name" @click="compare(version)">{{ words.historyCompare }}</button>
          <button v-if="canRestore" type="button" class="btn btn-xs btn-soft" @click="putBack(version)">{{ words.historyRestore }}</button>
        </span>
        <pre v-if="open === version.name" class="diff" :aria-label="words.historySince"><template v-if="diff.length"><span v-for="(line, index) in diff" :key="index" :class="['diff-line', `diff-${line.kind}`]">{{ line.kind === 'gap' ? words.historyGap(line.count) : line.text }}</span></template><span v-else class="diff-line diff-gap">{{ words.historySame }}</span></pre>
      </li>
    </ul>

    <h2 class="tier-label">{{ words.historyLog }}</h2>
    <ul v-if="log.length" class="history-list">
      <li v-for="(entry, index) in log.slice(0, shownLog)" :key="index">
        <span class="history-when">{{ when(entry.time) }}</span>
        <span class="history-what">{{ entry.message }}</span>
        <span class="history-when">{{ entry.user }}</span>
      </li>
    </ul>
    <button v-if="log.length > shownLog" type="button" class="btn btn-sm btn-ghost" @click="shownLog += 100">{{ words.historyMore(log.length - shownLog) }}</button>
  </article>
</template>
