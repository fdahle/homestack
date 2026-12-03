<script setup lang="ts">
// A clickable person: bubble, name, years — and how they are related, if known.
import { computed } from 'vue';
import { isDeceased, type Person } from '../parser/types';
import { familyName, lifespan, shortName } from '../ui/format';
import { state } from '../app/store';
import PersonBubble from './PersonBubble.vue';

const props = defineProps<{ person: Person; relation?: string | undefined }>();

// Read again with every change: a stand-in parent is named for whoever looks, in their language.
const text = computed(() => (state.version, { name: shortName(props.person), surname: familyName(props.person), years: lifespan(props.person) }));
</script>

<template>
  <a :class="['tile', { 'is-deceased': isDeceased(person) }]" :href="`#/p/${encodeURIComponent(person.id)}`">
    <PersonBubble :person="person" />
    <span class="tile-name">{{ text.name }}</span>
    <span v-if="text.surname" class="tile-surname">{{ text.surname }}</span>
    <span v-if="text.years" class="tile-years">{{ text.years }}</span>
    <span v-if="relation" class="tile-relation">{{ relation }}</span>
  </a>
</template>
