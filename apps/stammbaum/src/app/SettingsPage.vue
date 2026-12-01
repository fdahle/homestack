<script setup lang="ts">
// What the old menu held, as a page like the other apps' settings: who is looking, where else
// to go, share links for the family (for whoever may edit), language, light or dark, causes of
// death, and saving the tree as a picture.
import { computed, ref, watch } from 'vue';
import { createShare, deleteShare, listShares, shareUrl } from '@source';
import type { ShareInfo } from '../../server/api';
import { openNewPerson } from '../edit/editor';
import { LANGS, lang, t } from '../i18n';
import { theme, applyTheme } from '../kit/theme.js';
import { navigate } from '../ui/back';
import { displayName } from '../ui/format';
import type { IconName } from '../ui/icons';
import { showsCauses } from '../ui/prefs';
import { canShare, openShare } from '../ui/share';
import { bubble } from '../ui/tile';
import SIcon from './SIcon.vue';
import { changeLanguage, chooseViewer, editable, editorContext, findRelation, getFamily, saveTree, showCauses, state, toast, viewer } from './store';

const words = computed(() => (state.version, t()));

const viewerPerson = computed(() => {
  void state.version;
  const me = viewer();
  return me ? getFamily().person(me) : undefined;
});
const viewerSlot = ref<HTMLElement>();
watch(
  [viewerPerson, viewerSlot],
  ([person, slot]) => {
    if (slot && person) slot.replaceChildren(bubble(person));
    else slot?.replaceChildren();
  },
  { flush: 'post' },
);

type Entry = { icon: IconName; label: string; href?: string; run?: () => void };
const links = computed<Entry[]>(() => {
  const w = words.value;
  const list: Entry[] = [
    { icon: 'link', label: w.findRelation, run: () => void findRelation() },
    { icon: 'checklist', label: w.missing, href: '#/missing' },
    { icon: 'file', label: w.viewFile, href: '#/file' },
  ];
  if (editable()) {
    list.push({
      icon: 'plus',
      label: w.addPerson,
      run: () => openNewPerson(editorContext(), (id) => navigate(`#/p/${encodeURIComponent(id)}`)),
    });
  }
  if (canShare()) list.push({ icon: 'qr', label: w.share, run: () => openShare(location.href) });
  return list;
});

// Share links: the family read-only, without a login — for whoever may edit, on the hosted app.
const canLink = computed(() => (state.version, editable()));
const shares = ref<ShareInfo[] | null>(null);
const newLabel = ref('');
const linking = ref(false);
watch(
  canLink,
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

const MODES = [
  { id: 'auto', mode: 'system', icon: 'auto' },
  { id: 'light', mode: 'light', icon: 'sun' },
  { id: 'dark', mode: 'dark', icon: 'moon' },
] as const;

// Only once the family has any to hide.
const hasCauses = computed(() => (state.version, getFamily().people().some((person) => person.deathcause)));
const causes = computed(() => (state.version, showsCauses()));
const language = computed(() => (state.version, lang()));
</script>

<template>
  <div class="settings-page">
    <h1 class="page-title">{{ words.menu }}</h1>

    <section class="settings-group">
      <h2 class="settings-label">{{ words.whoIsLooking }}</h2>
      <button type="button" class="settings-viewer" @click="chooseViewer">
        <span v-show="viewerPerson" ref="viewerSlot" class="viewer-bubble"></span>
        <SIcon v-if="!viewerPerson" name="person" />
        <span class="flex-1">{{ viewerPerson ? `${words.iAm} ${displayName(viewerPerson)}` : words.nobody }}</span>
        <small class="settings-hint">{{ words.changeViewer }}</small>
      </button>
    </section>

    <section class="settings-group">
      <h2 class="settings-label">{{ words.more }}</h2>
      <div class="settings-links">
        <template v-for="entry in links" :key="entry.label">
          <a v-if="entry.href" :href="entry.href" class="btn btn-ghost btn-sm w-full justify-start">
            <SIcon :name="entry.icon" />{{ entry.label }}
          </a>
          <button v-else type="button" class="btn btn-ghost btn-sm w-full justify-start" @click="entry.run?.()">
            <SIcon :name="entry.icon" />{{ entry.label }}
          </button>
        </template>
      </div>
    </section>

    <section v-if="canLink" class="settings-group">
      <h2 class="settings-label">{{ words.links }}</h2>
      <ul v-if="shares?.length" class="share-links">
        <li v-for="share in shares" :key="share.id">
          <button type="button" class="share-link-open" :title="words.linkShow" @click="showLink(share)">
            <SIcon name="qr" />
            <span class="flex-1">{{ share.label || words.linkNoName }}</span>
            <small class="settings-hint">{{ created(share) }}</small>
          </button>
          <button type="button" class="btn btn-ghost btn-sm btn-square" :aria-label="words.linkDelete" :title="words.linkDelete" @click="removeLink(share)">
            <SIcon name="trash" />
          </button>
        </li>
      </ul>
      <p v-else-if="shares" class="settings-hint">{{ words.linkNone }}</p>
      <form class="share-new" @submit.prevent="addLink">
        <input v-model="newLabel" class="input flex-1" maxlength="80" :placeholder="words.linkFor" :aria-label="words.linkFor" />
        <button class="btn btn-sm btn-primary" :disabled="linking"><SIcon name="link" />{{ words.linkCreate }}</button>
      </form>
      <p class="settings-hint">{{ words.linksHint }}</p>
    </section>

    <section class="settings-group">
      <h2 class="settings-label">{{ words.language }}</h2>
      <div class="join w-full">
        <button
          v-for="option in LANGS"
          :key="option.id"
          type="button"
          class="btn btn-sm join-item flex-1"
          :class="option.id === language ? 'btn-primary' : 'btn-ghost bg-base-200'"
          :aria-pressed="option.id === language"
          @click="changeLanguage(option.id)"
        >
          {{ option.label }}
        </button>
      </div>
    </section>

    <section class="settings-group">
      <h2 class="settings-label">{{ words.appearance }}</h2>
      <div class="join w-full">
        <button
          v-for="option in MODES"
          :key="option.id"
          type="button"
          class="btn btn-sm join-item flex-1"
          :class="option.id === theme ? 'btn-primary' : 'btn-ghost bg-base-200'"
          :aria-pressed="option.id === theme"
          @click="applyTheme(option.id)"
        >
          <SIcon :name="option.icon" />{{ words.modes[option.mode] }}
        </button>
      </div>
    </section>

    <section v-if="hasCauses" class="settings-group">
      <h2 class="settings-label">{{ words.causes }}</h2>
      <div class="join w-full">
        <button
          v-for="option in (['show', 'hide'] as const)"
          :key="option"
          type="button"
          class="btn btn-sm join-item flex-1"
          :class="(option === 'show') === causes ? 'btn-primary' : 'btn-ghost bg-base-200'"
          :aria-pressed="(option === 'show') === causes"
          @click="showCauses(option === 'show')"
        >
          {{ words.causesModes[option] }}
        </button>
      </div>
      <p class="settings-hint">{{ words.causesHint }}</p>
    </section>

    <section class="settings-group">
      <h2 class="settings-label">{{ words.saveTree }}</h2>
      <div class="join w-full">
        <button type="button" class="btn btn-sm join-item flex-1 btn-ghost bg-base-200" @click="saveTree('png')">
          <SIcon name="download" />{{ words.savePng }}
        </button>
        <button type="button" class="btn btn-sm join-item flex-1 btn-ghost bg-base-200" @click="saveTree('svg')">
          <SIcon name="download" />{{ words.saveSvg }}
        </button>
      </div>
      <p class="settings-hint">{{ words.saveHint }}</p>
    </section>
  </div>
</template>
