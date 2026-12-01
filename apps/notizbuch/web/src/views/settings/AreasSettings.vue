<script setup>
import { computed } from 'vue';
import { t } from '../../i18n.js';
import { areas, labelCounts } from '../../store/notes.js';
import TopBar from '../../kit/components/TopBar.vue';
import AreaEditor from '../../kit/components/AreaEditor.vue';

// The areas: which labels belong together (kit AreaEditor). What an area can group: the labels
// on notes, and those an area has that no note has any more.
const areaChoices = computed(() => {
  const names = labelCounts.value.map(([l]) => l);
  for (const area of areas.list.value) for (const l of area.members) if (!names.some((x) => x.toLowerCase() === l.toLowerCase())) names.push(l);
  return names.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true })).map((l) => ({ value: l, name: l }));
});
</script>

<template>
  <TopBar :title="t('areas.title')" back="/settings" />
  <main>
    <AreaEditor :areas="areas" :choices="areaChoices" :how="t('settings.areasHow')" :first="(label) => t('settings.areasFirst', { label })" />
  </main>
</template>
