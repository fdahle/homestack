<script setup>
import { computed } from 'vue';
import { t } from '../i18n.js';
import { peopleLinked, personUrl, pickable } from '../people.js';
import Icon from '../kit/components/Icon.vue';

// Contacts from Contacts on a game ("played with", "recommended by"): their names as chips, and a
// list to add one. Shows only when Contacts is linked or the game already has someone.
// modelValue: [{ id, name }]
const props = defineProps({ modelValue: { type: Array, default: () => [] }, label: { type: String, required: true } });
const emit = defineEmits(['update:modelValue']);

const others = computed(() => pickable.value.filter((p) => !props.modelValue.some((x) => x.id === p.id)));

function add(event) {
  const id = Number(event.target.value);
  event.target.value = '';
  const person = pickable.value.find((p) => p.id === id);
  if (person) emit('update:modelValue', [...props.modelValue, { id: person.id, name: person.name }]);
}
const remove = (id) => emit('update:modelValue', props.modelValue.filter((p) => p.id !== id));
</script>

<template>
  <div v-if="peopleLinked || modelValue.length" class="played-on people-field">
    <span class="field-label">{{ label }}</span>
    <div class="chips" role="group" :aria-label="label">
      <span v-for="p in modelValue" :key="p.id" class="chip active">
        <a v-if="personUrl(p.id)" :href="personUrl(p.id)">{{ p.name }}</a>
        <template v-else>{{ p.name }}</template>
        <button type="button" class="chip-x" :aria-label="t('game.removePerson', { name: p.name })" @click="remove(p.id)"><Icon name="close" /></button>
      </span>
      <select v-if="others.length" class="other-platform" :aria-label="label" @change="add">
        <option value="">{{ t('game.addPerson') }}</option>
        <option v-for="p in others" :key="p.id" :value="p.id">{{ p.name }}</option>
      </select>
    </div>
  </div>
</template>
