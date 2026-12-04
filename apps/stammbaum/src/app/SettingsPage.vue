<script setup lang="ts">
// The settings as in every homestack app: a list in groups (the kit's SettingsGroup and
// SettingsRow, in the kit's look: virtual:kit-page.css). Stammbaum's own first (who is looking,
// causes of death), the links for the family (for whoever may edit), what the old menu held,
// the family in and out (GEDCOM, the calendar feed), then light or dark, the language and saving
// the tree as a picture. No account: the server's login decides who gets in.
import { computed, ref, watch } from 'vue';
import 'virtual:kit-page.css';
import { calendarUrl, createShare, deleteShare, listShares, shareUrl } from '@source';
import type { ShareInfo } from '../../server/api';
import { fromGedcom, toGedcom } from '../gedcom';
import { pickPerson } from '../ui/picker';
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
import { changeLanguage, chooseViewer, editable, editorContext, familyTitle, findRelation, getFamily, pageBeforeSettings, replaceAll, saveTree, showCauses, state, toast, viewer } from './store';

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

// The page one came from, not the settings themselves.
const shareHere = () => openShare(pageBeforeSettings());
const addPerson = () => openNewPerson(editorContext(), (id) => navigate(`#/p/${encodeURIComponent(id)}`));

// Share links: the family read-only, without a login — for whoever may edit, on the hosted app.
const shares = ref<ShareInfo[] | null>(null);
const newLabel = ref('');
const linking = ref(false);
// What a new link may be: until when, for whom, without notes or causes of death.
const newExpires = ref('');
const newViewer = ref<string | null>(null);
const newHideNotes = ref(false);
const newHideCauses = ref(false);
const newViewerName = computed(() => {
  void state.version;
  const person = newViewer.value ? getFamily().person(newViewer.value) : undefined;
  return person ? displayName(person) : undefined;
});
async function pickLinkViewer() {
  const chosen = await pickPerson(getFamily(), { title: words.value.linkViewer, hint: words.value.linkViewerHint, none: true });
  if (chosen !== undefined) newViewer.value = chosen ? chosen.id : null;
}
const hasNotes = computed(() => (state.version, getFamily().people().some((person) => person.note)));
/** What the list says under a link: when it was made, until when, for whom, what it leaves out. */
function shareHint(share: ShareInfo): string {
  const w = words.value;
  const person = share.viewer ? getFamily().person(share.viewer) : undefined;
  return [
    created(share),
    share.expires && w.linkUntil(new Date(`${share.expires}T12:00:00`).toLocaleDateString(w.locale, { day: 'numeric', month: 'short', year: 'numeric' })),
    person && w.linkAs(displayName(person)),
    share.hideNotes && w.linkNoNotes,
    share.hideCauses && w.linkNoCauses,
  ]
    .filter(Boolean)
    .join(' · ');
}
const isOver = (share: ShareInfo) => !!share.expires && share.expires < new Date().toLocaleDateString('sv');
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
    const share = await createShare(newLabel.value, {
      expires: newExpires.value || undefined,
      viewer: newViewer.value ?? undefined,
      hideNotes: newHideNotes.value || undefined,
      hideCauses: newHideCauses.value || undefined,
    });
    shares.value = [...(shares.value ?? []), share];
    newLabel.value = '';
    newExpires.value = '';
    newViewer.value = null;
    newHideNotes.value = false;
    newHideCauses.value = false;
    showLink(share);
  } catch {
    toast(words.value.linkFailed);
  } finally {
    linking.value = false;
  }
}
// ---- the family in and out: GEDCOM, and the calendar feed ----

/** The whole family as a .ged file, for any genealogy program — the single file can do it too. */
function exportGedcom(event: MouseEvent) {
  const link = event.currentTarget as HTMLAnchorElement;
  link.href = URL.createObjectURL(new Blob([toGedcom(getFamily())], { type: 'text/plain;charset=utf-8' }));
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

const gedcomInput = ref<HTMLInputElement>();
const importing = ref(false);
/** A .ged file in place of the family there is — asked first; the old family stays in the history. */
async function importGedcom(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  importing.value = true;
  try {
    const { markdown, people, families } = fromGedcom(await file.text(), familyTitle());
    if (people === 0) return toast(words.value.gedcomEmpty);
    if (!window.confirm(words.value.gedcomAsk(people, families))) return;
    if (await replaceAll(markdown, words.value.gedcomMessage(file.name))) location.hash = '#/';
  } catch (error) {
    console.error(error);
    toast(words.value.gedcomEmpty);
  } finally {
    importing.value = false;
  }
}

/** The calendar feed's address, with a reminder the day before or without, in the app's language. */
const alarm = ref(false);
async function showCalendar(renew = false) {
  if (renew && !window.confirm(words.value.calendarRenewAsk)) return;
  try {
    const feed = new URL(await calendarUrl(renew));
    if (language.value === 'en') feed.searchParams.set('lang', 'en');
    if (alarm.value) feed.searchParams.set('alarm', '1');
    openShare(feed.toString(), { title: words.value.calendar, hint: words.value.calendarHint });
  } catch (error) {
    console.error(error);
    toast(words.value.linkFailed);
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
      <SettingsRow v-for="share in shares ?? []" :key="share.id" icon="link" :label="share.label || words.linkNoName" :hint="shareHint(share)" v-bind="isOver(share) ? { state: 'off', value: words.linkOver } : {}">
        <button type="button" class="icon-btn" :aria-label="words.linkShow" :title="words.linkShow" @click="showLink(share)"><Icon name="qr" /></button>
        <button type="button" class="icon-btn danger" :aria-label="words.linkDelete" :title="words.linkDelete" @click="removeLink(share)"><Icon name="trash" /></button>
      </SettingsRow>
      <p v-if="shares && !shares.length" class="set-row muted">{{ words.linkNone }}</p>
      <form class="set-row new-link" @submit.prevent="addLink">
        <Icon name="link" class="set-icon" />
        <div class="new-link-fields">
          <div class="new-link-line">
            <input v-model="newLabel" maxlength="80" :placeholder="words.linkFor" :aria-label="words.linkFor" />
            <button class="btn small primary" :disabled="linking">{{ words.linkCreate }}</button>
          </div>
          <div class="new-link-options">
            <label>{{ words.linkExpires }} <input v-model="newExpires" type="date" :min="new Date().toLocaleDateString('sv')" /></label>
            <button type="button" class="btn small" @click="pickLinkViewer">{{ newViewerName ? words.linkAs(newViewerName) : words.linkViewer }}</button>
            <label v-if="hasNotes"><input v-model="newHideNotes" type="checkbox" /> {{ words.linkNoNotes }}</label>
            <label v-if="hasCauses"><input v-model="newHideCauses" type="checkbox" /> {{ words.linkNoCauses }}</label>
          </div>
        </div>
      </form>
    </SettingsGroup>

    <SettingsGroup :title="words.more">
      <SettingsRow icon="person" :label="words.everyone" href="#/people" />
      <SettingsRow icon="link" :label="words.findRelation" action @click="findRelation()" />
      <SettingsRow icon="checklist" :label="words.missing" href="#/missing" />
      <SettingsRow icon="file" :label="words.viewFile" href="#/file" />
      <SettingsRow v-if="canEdit" icon="clock" :label="words.history" :hint="words.historyRowHint" href="#/history" />
      <SettingsRow v-if="canEdit" icon="add-person" :label="words.addPerson" action @click="addPerson" />
      <SettingsRow v-if="canShare()" icon="qr" :label="words.share" action @click="shareHere" />
    </SettingsGroup>

    <SettingsGroup :title="words.exchange">
      <SettingsRow icon="download" :label="words.gedcomExport" :hint="words.gedcomExportHint">
        <a class="btn small" download="stammbaum.ged" href="#" @click="exportGedcom">.ged</a>
      </SettingsRow>
      <SettingsRow v-if="canEdit" icon="upload" :label="words.gedcomImport" :hint="importing ? words.uploading : words.gedcomImportHint" action @click="gedcomInput?.click()" />
      <input ref="gedcomInput" type="file" accept=".ged,.gedcom,text/plain" hidden @change="importGedcom" />
      <SettingsRow v-if="canEdit" icon="calendar" :label="words.calendar" :hint="words.calendarRowHint" action @click="showCalendar()" />
      <SettingsRow v-if="canEdit" icon="bell" :label="words.calendarAlarm" :hint="words.calendarAlarmHint">
        <input v-model="alarm" type="checkbox" :aria-label="words.calendarAlarm" />
      </SettingsRow>
      <SettingsRow v-if="canEdit" icon="refresh" :label="words.calendarRenew" action @click="showCalendar(true)" />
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
.settings-list .new-link { align-items: flex-start; }
.settings-list .new-link-fields { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 8px; }
.settings-list .new-link-line { display: flex; gap: 8px; }
.settings-list .new-link-line input { flex: 1; min-width: 0; min-height: 38px; padding: 6px 10px; }
.settings-list .new-link-options { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; font-size: 0.875rem; }
.settings-list .new-link-options label { display: inline-flex; align-items: center; gap: 6px; }
.settings-list .new-link-options input[type='date'] { min-height: 32px; padding: 2px 6px; }
</style>
