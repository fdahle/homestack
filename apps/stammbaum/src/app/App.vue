<script setup lang="ts">
// The frame, as in the other homestack apps: on a phone tabs at the bottom and the bar with the
// search above the page; on a computer one bar across the top, with the tabs and the search. The
// pages are views/*.vue, one for each kind of address; the trees are drawn by tree/overview.ts,
// which TreeView.vue puts on screen.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { lang, t, warningText } from '../i18n';
import { session } from '../kit/api.js';
import { lang as kitLang } from '../kit/i18n.js';
import HeaderCorner from '../kit/components/HeaderCorner.vue';
import AppBar from './AppBar.vue';
import SearchBox from './SearchBox.vue';
import SettingsPage from './SettingsPage.vue';
import DatesView from '../views/DatesView.vue';
import StatsView from '../views/StatsView.vue';
import MissingView from '../views/MissingView.vue';
import SourceView from '../views/SourceView.vue';
import RelationView from '../views/RelationView.vue';
import PersonView from '../views/PersonView.vue';
import TreeView from '../views/TreeView.vue';
import HistoryView from '../views/HistoryView.vue';
import PeopleView from '../views/PeopleView.vue';
import SIcon from './SIcon.vue';
import { askLinks, dismissWarnings, familyTitle, links, parseRoute, show, shownWarnings, state, toast, welcome } from './store';

const words = computed(() => (state.version, t()));
const title = computed(() => (state.version, familyTitle()));
const route = computed(() => (state.version, parseRoute(state.hash)));
const kind = computed(() => route.value?.kind ?? 'tree');

const TABS = [
  { kind: 'tree', href: '#/', icon: 'tree', label: () => words.value.navTree },
  { kind: 'people', href: '#/people', icon: 'person', label: () => words.value.navPeople },
  { kind: 'dates', href: '#/dates', icon: 'cake', label: () => words.value.dates },
  { kind: 'stats', href: '#/stats', icon: 'chart', label: () => words.value.navStats },
] as const;
/** Everything that is no tab of its own belongs to the tree: a person, a path, the file. */
const activeTab = computed(() => (TABS.some((tab) => tab.kind === kind.value) ? kind.value : kind.value === 'settings' ? 'settings' : 'tree'));

// ---- drawing the page ----

const view = ref<HTMLElement>();
/** The address last put on screen, to tell a new page from the same one again. */
let rendered: string | undefined;

/** The page the address names. The same page again — after a save — keeps where it was scrolled to. */
function render(): void {
  const page = view.value;
  if (!page) return;
  const same = state.hash === rendered;
  rendered = state.hash;
  const shown = parseRoute(state.hash);
  if (!shown) {
    // An old link, a renamed person, a typo: say so rather than quietly showing the tree.
    if (!same && /^#\/?(p|up|down|r|path)\//.test(state.hash)) toast(t().personNotFound, 'info');
    history.replaceState(history.state, '', '#/');
    state.hash = location.hash;
    return;
  }
  const scrolled = same ? page.scrollTop : 0;
  document.title = show(shown);
  page.scrollTop = scrolled;
}

watch([() => state.hash, () => state.version], render, { flush: 'post' });

// ---- the file's warnings, for whoever can do something about them ----

const WARNINGS_SHOWN = 8;
const warnings = computed(() => (state.version, state.dismissedWarnings, shownWarnings()));

// ---- focus after a sheet ----

/** What last had the focus on the page, as a selector that finds it again once the page is drawn anew. */
let lastFocus: string | undefined;

/** The pen on a card, a bubble in the tree, a link — by what stays the same when they are drawn again. */
function focusKey(element: Element): string | undefined {
  const keyed = element.closest<HTMLElement | SVGElement>('[data-focus], .node[data-id], a[href]');
  if (!keyed) return undefined;
  const { focus, id } = keyed.dataset;
  if (focus) return `[data-focus="${CSS.escape(focus)}"]`;
  if (id) return `.node[data-id="${CSS.escape(id)}"]`;
  return `a[href="${CSS.escape(keyed.getAttribute('href') ?? '')}"]`;
}

function rememberFocus(event: FocusEvent): void {
  lastFocus = focusKey(event.target as Element);
}

// A closed sheet hands the focus back to what opened it. After a save that one was drawn
// anew, and the focus would fall to the page itself: it goes to the new one instead.
function afterSheet(): void {
  setTimeout(() => {
    if (document.querySelector('dialog[open]')) return;
    if (document.activeElement && document.activeElement !== document.body) return;
    if (lastFocus) view.value?.querySelector<HTMLElement | SVGElement>(lastFocus)?.focus();
  });
}

// The app switcher at the top right (kit HeaderCorner) lists the other homestack apps the server
// knows of, and speaks the app's language.
// The same list gives Fernweh's address for the map links on places (store.ts, mapLink).
askLinks();
watch(() => links.apps, (apps) => ((session as { user: unknown }).user = { apps }));
watch(() => (state.version, lang()), (value) => (kitLang.value = value), { immediate: true });

// "/" goes to the search, as on most sites — unless one is typing somewhere, or a sheet is open.
function searchKey(event: KeyboardEvent): void {
  if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest('input, textarea, select, [contenteditable="true"]') || document.querySelector('dialog[open]')) return;
  // On a computer the field is in the bar across the top; on a phone the search icon opens it.
  const field = [...document.querySelectorAll<HTMLInputElement>('.search-input')].find((input) => input.offsetParent !== null);
  const toggle = [...document.querySelectorAll<HTMLButtonElement>('.search-toggle')].find((button) => button.offsetParent !== null);
  if (!field && !toggle) return;
  event.preventDefault();
  if (field) field.focus();
  else toggle?.click();
}

onMounted(() => {
  document.addEventListener('close', afterSheet, true);
  document.addEventListener('keydown', searchKey);
  welcome();
  render();
});
onBeforeUnmount(() => {
  document.removeEventListener('close', afterSheet, true);
  document.removeEventListener('keydown', searchKey);
});
</script>

<template>
  <div class="frame has-nav">
    <nav class="app-nav" :aria-label="words.navLabel">
      <a href="#/" class="brand"><span class="crest"><SIcon name="tree" /></span>{{ title }}</a>
      <a
        v-for="tab in TABS"
        :key="tab.kind"
        :href="tab.href"
        :class="{ active: activeTab === tab.kind }"
        :aria-current="activeTab === tab.kind ? 'page' : undefined"
      >
        <SIcon :name="tab.icon" />
        <span>{{ tab.label() }}</span>
      </a>
      <span class="nav-spacer"></span>
      <SearchBox class="nav-extra nav-search" />
      <HeaderCorner class="nav-extra nav-corner" href="#/settings" :active="kind === 'settings'" />
    </nav>

    <div class="app-shell">
      <AppBar class="phone-only" :back="!['tree', 'dates', 'stats', 'people'].includes(kind)" :settings-open="kind === 'settings'" />
      <main v-show="kind !== 'settings'" id="view" ref="view" class="view" @focusin="rememberFocus">
        <DatesView v-if="kind === 'dates'" :key="state.hash" />
        <StatsView v-else-if="kind === 'stats'" :key="state.hash" />
        <MissingView v-else-if="kind === 'missing'" :key="state.hash" />
        <SourceView v-else-if="kind === 'file'" :key="state.hash" />
        <HistoryView v-else-if="kind === 'history'" :key="state.hash" />
        <PeopleView v-else-if="route?.kind === 'people'" :key="state.hash" :filter="route.filter" />
        <RelationView v-else-if="route?.kind === 'relation'" :key="state.hash" :a="route.a" :b="route.b" />
        <PersonView v-else-if="route?.kind === 'person'" :key="state.hash" :person="route.person" />
        <TreeView v-else-if="route && kind !== 'settings'" :key="state.hash" />
      </main>
      <main v-if="kind === 'settings'" class="view">
        <SettingsPage />
      </main>
    </div>

    <section v-if="warnings.length" class="warnings alert alert-warning shadow-lg flex-col items-start gap-1" aria-labelledby="warnings-heading">
      <strong id="warnings-heading">{{ words.warnings(warnings.length) }}</strong>
      <button type="button" class="btn btn-ghost btn-circle btn-sm warnings-close" :title="words.closeWarnings" :aria-label="words.closeWarnings" @click="dismissWarnings">
        <SIcon name="close" />
      </button>
      <ul>
        <li v-for="warning in warnings.slice(0, WARNINGS_SHOWN)" :key="`${warning.line}|${warning.message}`">{{ warningText(warning) }}</li>
        <li v-if="warnings.length > WARNINGS_SHOWN">{{ words.moreWarnings(warnings.length - WARNINGS_SHOWN) }}</li>
      </ul>
      <!-- The whole list, with everything else the file is missing, has a page -->
      <a href="#/missing" class="link font-semibold">{{ words.missing }} →</a>
    </section>
  </div>
</template>

