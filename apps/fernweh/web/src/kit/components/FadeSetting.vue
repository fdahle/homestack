<!-- Copied from kit/web/components/FadeSetting.vue by kit/sync.mjs. Change it there, not here. -->
<script setup>
import { t } from '../i18n.js';

// Which covers a list shows faded (grey and see-through, `.faded` in base.css), so what you
// haven't read, watched or played yet stands out. Applies at once, and only on this device:
// the app keeps the choice in a rememberedRef and binds it with v-model.
// options: [{ value, label }]; hint: what fades where, in the app's words
defineProps({ options: { type: Array, required: true }, hint: String });
const model = defineModel({ type: String, required: true });
</script>

<template>
  <section class="card form">
    <h2>{{ t('account.fade') }}</h2>
    <p class="muted small">{{ hint }} {{ t('account.fadeDevice') }}</p>
    <div class="segmented wide" role="radiogroup" :aria-label="t('account.fade')">
      <button v-for="o in options" :key="o.value" type="button" role="radio" :class="{ active: model === o.value }" :aria-checked="model === o.value" @click="model = o.value">
        {{ o.label }}
      </button>
    </div>
  </section>
</template>
