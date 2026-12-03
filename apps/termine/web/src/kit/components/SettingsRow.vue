<!-- Copied from kit/web/components/SettingsRow.vue by kit/sync.mjs. Change it there, not here. -->
<script setup>
import { computed } from 'vue';
import Icon from './Icon.vue';

// One line of the settings: an icon, the label (a short hint under it), and at the right end
// - with `to`: the current value and an arrow; the page opens beside the list on a computer
//   (a child route of the settings, see SplitView), in its place on the phone;
// - with `href`: a link (another site, in a new tab), a page of the app's own (`#/…`, for apps
//   without the router: Stammbaum), or a file with `download`;
// - with `action`: a button (listen with @click), for something done at once (import, search);
// - otherwise the control in the slot, which applies at once. `stack` puts it under the label on
//   the phone, for segmented buttons that don't fit beside it.
// state: a dot before the value, for connections: 'ok', 'warn', 'error' or 'off'.
const props = defineProps({
  icon: String,
  label: { type: String, required: true },
  hint: String,
  value: [String, Number],
  state: String,
  to: [String, Object],
  href: String,
  download: Boolean,
  stack: Boolean,
  action: Boolean,
});

const inApp = computed(() => props.href?.startsWith('#'));
// RouterLink by its name (registered by the router), so apps without the router can use the rest
const tag = computed(() => (props.to ? 'RouterLink' : props.href ? 'a' : props.action ? 'button' : 'div'));
const attrs = computed(() => {
  if (props.to) return { to: props.to };
  if (props.href && props.download) return { href: props.href, download: '' };
  if (props.href) return inApp.value ? { href: props.href } : { href: props.href, target: '_blank', rel: 'noopener' };
  return props.action ? { type: 'button' } : {};
});
</script>

<template>
  <component :is="tag" class="set-row" :class="{ stack, link: to || href || action }" v-bind="attrs">
    <Icon v-if="icon" :name="icon" class="set-icon" />
    <span class="set-label">
      {{ label }}
      <small v-if="hint" class="set-hint">{{ hint }}</small>
    </span>
    <span v-if="state || value != null" class="set-value">
      <i v-if="state" class="set-dot" :class="state" aria-hidden="true"></i>{{ value }}
    </span>
    <span v-if="$slots.default" class="set-control"><slot /></span>
    <Icon v-if="to || inApp" name="forward" class="set-arrow" />
    <Icon v-else-if="href" :name="download ? 'download' : 'external'" class="set-arrow" />
  </component>
</template>
