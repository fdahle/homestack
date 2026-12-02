<script setup lang="ts">
// The settings as in every homestack app: a list in groups (the kit's SettingsGroup and
// SettingsRow, in the kit's look: virtual:kit-page.css). Stammbaum's own first (who is looking,
// causes of death), the links for the family (for whoever may edit), what the old menu held,
// then light or dark, the language and saving the tree as a picture. No account: the server's
// login decides who gets in.
import { computed, ref, watch } from 'vue';
import 'virtual:kit-page.css';
import { createShare, deleteShare, listShares, shareUrl } from '@source';
import type { ShareInfo } from '../../server/api';
import { openNewPerson } from '../edit/editor';
import { LANGS, lang, t } from '../i18n';
import { addIcons } from '../kit/icons.js';
import { navigate } from '../ui/back';
import { displayName } from '../ui/format';
import { PATHS } from '../ui/icons';
import { showsCauses } from '../ui/prefs';
import { canShare, openShare } from '../ui/share';
import Icon from '../kit/components/Icon.vue';
import SettingsGroup from '../kit/components/SettingsGroup.vue';
import SettingsRow from '../kit/components/SettingsRow.vue';
import GeneralSettings from '../kit/components/GeneralSettings.vue';
import { changeLanguage, chooseViewer, editable, editorContext, findRelation, getFamily, saveTree, showCauses, state, toast, viewer } from './store';

// Stammbaum's own glyphs (ui/icons.ts) for the rows, beside the kit's
const glyph = (name: keyof typeof PATHS) => PATHS[name].map((d) => `<path d="${d}"/>`).join('');
addIcons({
  person: glyph('person'),
  link: glyph('link'),
  checklist: glyph('checklist'),
  file: glyph('file'),
  qr: glyph('qr'),
  'add-person': glyph('plus'),
  language: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.6 3.5 5.5 3.5 8.5s-1.1 5.9-3.5 8.5c-2.4-2.6-3.5-5.5-3.5-8.5s1.1-5.9 3.5-8.5z"/>',
});

const words = computed(() => (state.version, t()));

const viewerName = computed(() => {
  void state.version;
  const me = viewer();
  const person = me ? getFamily().person(me) : undefined;
  return person ? displayName(person) : words.value.nobody;
});

// Only once the family has any to hide.
const hasCauses = computed(() => (state.version, getFamily().people().some((person) => person.deathcause)));
const causes = computed(() => (state.version, showsCauses()));
const language = computed(() => (state.version, lang()));
const canEdit = computed(() => (state.version, editable()));

const shareHere = () => openShare(location.href);
const addPerson = () => openNewPerson(editorContext(), (id) => navigate(`#/p/${encodeURIComponent(id)}`));

// Share links: the family read-only, without a login — for whoever may edit, on the hosted app.
const shares = ref<ShareInfo[] | null>(null);
const newLabel = ref('');
const linking = ref(false);
watch(
  canEdit,
  (on) => {
    if (on && shares.value === null) listShares().then((list) => (shares.value = list), () => (shares.value = []));
  },
  { immediate: true },
);
const created = (share: ShareInfo) => new Date(share.created).toLocaleDateString(words.value.locale, { day: 'numeric', month: 'short', year: 'numeric' });
const showLink = (share: ShareInfo) => openShare(shareUrl(share), { title: share.label || words.value.linkTitle, hint: words.value.linkHint });
async function addLink() {
  linking.value = true;
  try {
    const share = await createShare(newLabel.value);
    shares.value = [...(shares.value ?? []), share];
    newLabel.value = '';
    showLink(share);
  } catch {
    toast(words.value.linkFailed);
  } finally {
    linking.value = false;
  }
}
async function removeLink(share: ShareInfo) {
  if (!window.confirm(words.value.linkDeleteAsk(share.label || words.value.linkNoName))) return;
  try {
    await deleteShare(share.id);
    shares.value = (shares.value ?? []).filter((other) => other.id !== share.id);
  } catch {
    toast(words.value.linkFailed);
  }
}
</script>

<template>
  <div class="kit-page settings-list">
    <SettingsGroup title="Stammbaum">
      <SettingsRow icon="person" :label="words.whoIsLooking" :hint="words.changeViewer" :value="viewerName" action @click="chooseViewer" />
      <SettingsRow v-if="hasCauses" icon="eye" :label="words.causes" :hint="words.causesHint">
        <input type="checkbox" :checked="causes" :aria-label="words.causes" @change="showCauses(($event.target as HTMLInputElement).checked)" />
      </SettingsRow>
    </SettingsGroup>

    <SettingsGroup v-if="canEdit" :title="words.links" :note="words.linksHint">
      <SettingsRow v-for="share in shares ?? []" :key="share.id" icon="link" :label="share.label || words.linkNoName" :hint="created(share)">
        <button type="button" class="icon-btn" :aria-label="words.linkShow" :title="words.linkShow" @click="showLink(share)"><Icon name="qr" /></button>
        <button type="button" class="icon-btn danger" :aria-label="words.linkDelete" :title="words.linkDelete" @click="removeLink(share)"><Icon name="trash" /></button>
      </SettingsRow>
      <p v-if="shares && !shares.length" class="set-row muted">{{ words.linkNone }}</p>
      <form class="set-row new-link" @submit.prevent="addLink">
        <Icon name="link" class="set-icon" />
        <input v-model="newLabel" maxlength="80" :placeholder="words.linkFor" :aria-label="words.linkFor" />
        <button class="btn small primary" :disabled="linking">{{ words.linkCreate }}</button>
      </form>
    </SettingsGroup>

    <SettingsGroup :title="words.more">
      <SettingsRow icon="link" :label="words.findRelation" action @click="findRelation()" />
      <SettingsRow icon="checklist" :label="words.missing" href="#/missing" />
      <SettingsRow icon="file" :label="words.viewFile" href="#/file" />
      <SettingsRow v-if="canEdit" icon="add-person" :label="words.addPerson" action @click="addPerson" />
      <SettingsRow v-if="canShare()" icon="qr" :label="words.share" action @click="shareHere" />
    </SettingsGroup>

    <GeneralSettings :account="false">
      <SettingsRow icon="language" :label="words.language" stack>
        <div class="segmented" role="radiogroup" :aria-label="words.language">
          <button v-for="option in LANGS" :key="option.id" type="button" role="radio" :class="{ active: option.id === language }" :aria-checked="option.id === language" @click="changeLanguage(option.id)">
            {{ option.label }}
          </button>
        </div>
      </SettingsRow>
      <SettingsRow icon="download" :label="words.saveTree" :hint="words.saveHint" stack>
        <button type="button" class="btn small" @click="saveTree('png')">{{ words.savePng }}</button>
        <button type="button" class="btn small" @click="saveTree('svg')">{{ words.saveSvg }}</button>
      </SettingsRow>
    </GeneralSettings>
  </div>
</template>

<style>
.settings-list {
  max-width: 760px;
  margin: 0 auto;
  padding: 16px max(16px, env(safe-area-inset-right)) 40px max(16px, env(safe-area-inset-left));
}
/* Stammbaum's .link underlines; the kit's rows use the class for "can be clicked" */
.settings-list .set-row.link { text-decoration: none; }
.settings-list .new-link input { flex: 1; min-width: 0; min-height: 38px; padding: 6px 10px; }
</style>
