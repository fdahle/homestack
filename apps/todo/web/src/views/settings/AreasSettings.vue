<script setup>
import { t } from '../../i18n.js';
import { areas, lists } from '../../store/tasks.js';
import TopBar from '../../kit/components/TopBar.vue';
import AreaEditor from '../../kit/components/AreaEditor.vue';

// The areas: which lists belong together (kit AreaEditor)
</script>

<template>
  <TopBar :title="t('areas.title')" back="/settings" />
  <main>
    <AreaEditor
      :areas="areas" :choices="lists.map((l) => ({ value: l.id, name: l.name, cls: l.color ? `c-${l.color}` : 'c-none' }))"
      :how="t('settings.areasHow')" :first="(list) => t('settings.areasFirst', { list })"
    />
  </main>
</template>
