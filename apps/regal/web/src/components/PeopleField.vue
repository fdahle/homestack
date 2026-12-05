<script setup>
import { computed } from 'vue';
import { t } from '../i18n.js';
import { people, personUrl, pickable } from '../people.js';
import Icon from '../kit/components/Icon.vue';

// Contacts from Contacts on a book ("Verliehen an", "Empfohlen von"): a chip each, and a menu to add
// one. Only there once Contacts is linked; names already noted still show without it.
const props = defineProps({ label: { type: String, required: true }, modelValue: { type: Array, default: () => [] } });
const emit = defineEmits(['update:modelValue']);

const linked = computed(() => people.value !== null);
const choices = computed(() => pickable.value.filter((p) => !props.modelValue.some((x) => x.id === p.id)));

function add(event) {
  const id = Number(event.target.value);
  event.target.value = '';
  const person = pickable.value.find((p) => p.id === id);
  if (person) emit('update:modelValue', [...props.modelValue, { id: person.id, name: person.name }]);
}
const remove = (id) => emit('update:modelValue', props.modelValue.filter((p) => p.id !== id));
</script>

<template>
  <div v-if="linked || modelValue.length" class="people-field">
    <span class="field-label">{{ label }}</span>
    <div class="people-chips">
      <span v-for="p in modelValue" :key="p.id" class="tag person">
        <a v-if="personUrl(p.id)" :href="personUrl(p.id)">{{ p.name }}</a>
        <template v-else>{{ p.name }}</template>
        <button v-if="linked" type="button" class="link-btn" :aria-label="t('people.remove', { name: p.name })" @click="remove(p.id)"><Icon name="close" /></button>
      </span>
      <select v-if="linked && choices.length" class="people-add" :aria-label="`${label}: ${t('people.add')}`" @change="add">
        <option value="">{{ t('people.add') }}</option>
        <option v-for="p in choices" :key="p.id" :value="p.id">{{ p.name }}</option>
      </select>
    </div>
  </div>
</template>
