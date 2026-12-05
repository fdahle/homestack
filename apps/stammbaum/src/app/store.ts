/**
 * Everything the app knows and does that isn't a piece of the page: the family and where it
 * comes from, who is looking, the trees, editing and saving, live updates. Moved here from
 * the old main.ts nearly unchanged; the Vue app (App.vue) shows it. `state.version` goes up
 * whenever something changed that the page shows, and the page draws itself again.
 */

import { shallowReactive, shallowRef } from 'vue';
import { fetchChanges, loadApps, loadPeople, replaceFamily, restoreVersion, saveEdits, uploadPhoto, uploadThumb } from '@source';
import { photosWithoutThumb, readFamily } from '../data';
import { makeThumb } from '../edit/photos';
import { openEditor, openNewPerson, type EditorContext } from '../edit/editor';
import { Family } from '../family';
import { LANGS, lang, setLang, t, type Lang } from '../i18n';
import { relation } from '../kinship';
import type { Person } from '../parser/types';
import type { Edit } from '../parser/write';
import { PhotosFull, SaveConflict, UnsupportedImage, type FamilySource } from '../source/types';
import { navigate } from '../ui/back';
import { displayName, nameStandIns, shortName } from '../ui/format';
import { closeMenu, openMenu } from '../ui/menu';
import { pickPerson } from '../ui/picker';
import { setShowsCauses } from '../ui/prefs';
import { readStored, writeStored } from '../ui/storage';
import { OverviewView, type TreeTarget } from '../tree/overview';
import { treeBar } from '../tree/tree-bar';
import { addMenu, treeMenu } from '../tree/tree-menu';

export const state = shallowReactive({
  /** Goes up with every change the page shows: a save, another language, someone else looking. */
  version: 0,
  /** The address on screen (`#/p/klaus`); hash routing, so links, QR codes and the offline file keep working. */
  hash: location.hash,
  /** The whole family, or only whoever is looking's own. */
  scope: (readStored('stammbaum-scope') === 'kin' ? 'kin' : 'all') as 'all' | 'kin',
  /** The warnings last closed, so the same ones do not come back with every save. */
  dismissedWarnings: undefined as string | undefined,
});

window.addEventListener('hashchange', () => (state.hash = location.hash));

let source: FamilySource;
let family: Family;
let tree: OverviewView;
/** Ancestor and descendant trees, built the first time they are asked for. */
const subtrees = new Map<string, OverviewView>();
/** The tree on screen, if a tree is on screen. */
let shownTree: OverviewView | undefined;

export const getFamily = (): Family => family;
export const getSource = (): FamilySource => source;
export const editable = (): boolean => source.editable;

/** Starts with the family as loaded. */
export function start(loaded: FamilySource): void {
  source = loaded;
  family = new Family(readFamily(source));
  tree = makeTree();
  // A parent nobody has named yet goes by what they are to whoever is looking.
  nameStandIns((person) => caption(person));
  document.documentElement.lang = lang();
  document.querySelector('meta[name="description"]')?.setAttribute('content', t().description);
  document.addEventListener('visibilitychange', checkForChanges);
  setTimeout(() => void fillThumbs(), 4000);
}

/** After the language or the viewer changed: every word and every caption again. */
export function refresh(): void {
  captions.clear();
  tree.localize();
  for (const overview of subtrees.values()) overview.localize();
  document.documentElement.lang = lang();
  document.querySelector('meta[name="description"]')?.setAttribute('content', t().description);
  state.version++;
}

export function changeLanguage(id: Lang): void {
  setLang(id);
  // The tree's words — stand-ins' among them — are drawn in when it is built.
  tree = makeTree();
  subtrees.clear();
  refresh();
}

/** Causes of death shown or hidden, on this device. */
export function showCauses(show: boolean): void {
  setShowsCauses(show);
  state.version++;
}

/** The heading of family.md — without one, the app's own name, in the language on screen. */
export function familyTitle(): string {
  return /^#\s+\S/m.test(source.markdown) ? family.graph.title : t().appName;
}

// ---- who is looking -------------------------------------------------------

/** Stored when someone says they are none of the people in the file. */
const NOBODY = '-';

/**
 * Who the captions are written for: whoever was chosen on this device, else whom the share
 * link was made for, else the file's `me` line.
 */
export function viewer(): string | undefined {
  const chosen = readStored('stammbaum-me');
  if (chosen === NOBODY) return undefined;
  if (chosen && family.person(chosen)) return chosen;
  if (source.viewer && family.person(source.viewer)) return source.viewer;
  return family.graph.me;
}

function setViewer(id: string | null): void {
  writeStored('stammbaum-me', id ?? NOBODY);
  // Someone new is looking: the tree is theirs, and opens on them.
  tree = makeTree();
  // Stand-ins in every tree are named for whoever looks.
  subtrees.clear();
  refresh();
}

/** What someone is to the viewer, in the current language — cached, since search asks a lot. */
const captions = new Map<string, string | undefined>();
export function caption(person: Person): string | undefined {
  const me = viewer();
  if (!me) return undefined;
  const key = `${me}|${lang()}|${person.id}`;
  if (!captions.has(key)) captions.set(key, relation(family, me, person.id, lang()));
  return captions.get(key);
}

/** Search finds people by what they are to you, in either language: "tante", "aunt". */
export function relationWords(person: Person): Array<string | undefined> {
  const me = viewer();
  if (!me) return [];
  const key = `${me}|*|${person.id}`;
  if (!captions.has(key)) {
    captions.set(key, LANGS.map(({ id }) => relation(family, me, person.id, id) ?? '').join(' '));
  }
  return [captions.get(key)];
}

export async function chooseViewer(): Promise<void> {
  const chosen = await pickPerson(family, { title: t().whoAreYou, hint: t().iAmHint, none: true });
  if (chosen !== undefined) setViewer(chosen ? chosen.id : null);
}

/**
 * A first visit asks who is looking, rather than quietly captioning everything for the
 * file's `me`. Asked once: closing the sheet keeps the `me` line, and the bubble next to
 * search can still change it.
 */
export function welcome(): void {
  if (readStored('stammbaum-me') !== null || readStored('stammbaum-asked') !== null) return;
  // A link made for Tante Eva already knows who is looking.
  if (source.viewer && family.person(source.viewer)) return;
  if (family.people().length < 2) return;
  writeStored('stammbaum-asked', 'yes');
  void chooseViewer();
}

/** Asks who to compare `person` with, then shows how the two are related. */
export async function pickRelative(person: Person): Promise<void> {
  const other = await pickPerson(family, {
    title: t().pickOther(shortName(person)),
    caption,
    extra: relationWords,
    exclude: person.id,
  });
  if (other) navigate(relationRoute(person, other));
}

/** The page for how `a` and `b` are related. */
export function relationRoute(a: Person, b: Person): string {
  return `#/r/${encodeURIComponent(a.id)}/${encodeURIComponent(b.id)}`;
}

/** Asks for someone else in place of `a` or `b` on the relation page. */
export async function changeRelation(which: 'a' | 'b', a: Person, b: Person): Promise<void> {
  const keep = which === 'a' ? b : a;
  const other = await pickPerson(family, { title: t().pickOther(shortName(keep)), caption, extra: relationWords });
  if (other) navigate(which === 'a' ? relationRoute(other, b) : relationRoute(a, other));
}

export async function findRelation(): Promise<void> {
  const me = viewer();
  const first = (me && family.person(me)) || (await pickPerson(family, { title: t().pickFirst, caption, extra: relationWords }));
  if (first) await pickRelative(first);
}

// ---- routing --------------------------------------------------------------

export type Route =
  | { kind: 'tree' | 'dates' | 'stats' | 'missing' | 'file' | 'settings' | 'history' }
  | { kind: 'people'; filter: string }
  | { kind: 'up' | 'down' | 'person'; person: Person }
  | { kind: 'relation' | 'path'; a: Person; b: Person };

/** How far ahead the birthday list looks. */
export const DATES_SPAN = 30;

/**
 * `#/`, `#/p/klaus`, `#/up/klaus`, `#/down/klaus`, `#/r/jonas/jakob`,
 * `#/path/jonas/jakob`, `#/dates`, `#/file`, `#/settings`, `#/history`, `#/people` — or
 * `#/people/<filter>`, everyone the numbers page counted (PeopleView.vue).
 */
export function parseRoute(hash: string): Route | undefined {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  const people = parts.slice(1).map((part) => {
    try {
      return family.person(decodeURIComponent(part));
    } catch {
      return undefined;
    }
  });
  const [kind] = parts;
  if (kind === undefined) return { kind: 'tree' };
  if ((kind === 'dates' || kind === 'stats' || kind === 'missing' || kind === 'file' || kind === 'settings' || kind === 'history') && parts.length === 1) return { kind };
  if (kind === 'people' && parts.length <= 2) {
    try {
      return { kind, filter: decodeURIComponent(parts[1] ?? '') };
    } catch {
      return undefined;
    }
  }
  if (people.some((p) => !p)) return undefined;
  const [a, b] = people as Person[];
  if ((kind === 'p' || kind === 'up' || kind === 'down') && a && !b) {
    return { kind: kind === 'p' ? 'person' : kind, person: a };
  }
  if ((kind === 'r' || kind === 'path') && a && b && people.length === 2) {
    return { kind: kind === 'r' ? 'relation' : 'path', a, b };
  }
  return undefined;
}

// ---- trees ------------------------------------------------------------------

/** The tree for the overview, as wide as `scope` says. */
function makeTree(): OverviewView {
  const me = viewer();
  const shown = state.scope === 'kin' && me ? new Family(family.kinGraph(me)) : family;
  return new OverviewView(shown, openFromTree, openTreeMenu, pickOnTree, me);
}

/** Everyone, whatever the overview shows — a path between two people may run through anybody. */
function wholeTree(): OverviewView {
  if (state.scope === 'all' || !viewer()) return tree;
  let whole = subtrees.get('all');
  if (!whole) {
    whole = new OverviewView(family, openFromTree, openTreeMenu, pickOnTree, viewer());
    subtrees.set('all', whole);
  }
  return whole;
}

function openFromTree(id: string): void {
  navigate(`#/p/${encodeURIComponent(id)}`);
}

/** What can be done about `target` on a tree. */
function treeChoices(target: TreeTarget): ReturnType<typeof treeMenu> {
  return treeMenu(target, {
    family,
    editor: source.editable ? editorContext() : undefined,
    open: openFromTree,
    added: showAdded,
    fit: () => (shownTree ?? tree).fit(),
  });
}

/** Right-click or long press on a tree: what can be done right there — for a finger, as a sheet. */
function openTreeMenu(target: TreeTarget, at: { x: number; y: number }, touch: boolean): void {
  const { title, items } = treeChoices(target);
  openMenu(touch ? undefined : at, title, items);
}

/**
 * A tap on a tree on a phone: the same choices, in a bar along the bottom. Someone who may
 * only look has nothing to choose but opening, so their tap just opens.
 */
function pickOnTree(target: TreeTarget, done: () => void): HTMLElement | undefined {
  const { title, items } = treeChoices(target);
  if (!title || items.length === 0) return undefined;
  if (target.kind === 'person') {
    if (items.length === 1) return undefined;
    return treeBar(title, items, done, () => openFromTree(target.id));
  }
  return treeBar(title, items, done);
}

/** Someone new on the tree: brought into view and ringed, so the next step starts there. */
function showAdded(id: string): void {
  if (shownTree?.has(id)) shownTree.highlight(id);
}

function subtree(kind: 'up' | 'down', person: Person): OverviewView {
  const key = `${kind}/${person.id}`;
  let overview = subtrees.get(key);
  if (!overview) {
    const graph = kind === 'up' ? family.ancestorsGraph(person.id) : family.descendantsGraph(person.id);
    overview = new OverviewView(new Family(graph), openFromTree, openTreeMenu, pickOnTree, person.id);
    subtrees.set(key, overview);
  }
  return overview;
}

/** The whole family, or only one's own. */
export function setScope(scope: 'all' | 'kin'): void {
  state.scope = scope;
  writeStored('stammbaum-scope', scope);
  tree = makeTree();
  state.version++;
}

/** Search on a tree: a hit centres the bubble instead of leaving the map. */
export function openPerson(person: Person): void {
  if (shownTree?.has(person.id)) shownTree.highlight(person.id);
  else navigate(`#/p/${encodeURIComponent(person.id)}`);
}

// ---- the page on screen -------------------------------------------------------------

/** Whether the first person has been asked for once already — closing the sheet means "not now". */
let offeredStart = false;

/** The first person of a family that has nobody yet. */
export function startFamily(): void {
  openNewPerson(editorContext(), showAdded);
}

/** A tree to put on screen (TreeView.vue): which one, its chip, and whom to open on or bring out. */
export interface TreeShown {
  overview: OverviewView;
  /** The chip at the top — "Vorfahren von Nina" — and where its × leads. */
  label?: string | undefined;
  closeTo: string;
  /** Whom a tree too big for the screen opens on. */
  focus?: string | undefined;
  /** Whom to bring out, the rest faded (`ids` undefined: everyone evenly again); left as it is without. */
  emphasize?: { ids: string[] | undefined } | undefined;
  /** The "only my family" switch: on the overview, for whoever has said who they are. */
  scope: boolean;
}

/** The tree on screen, a new one for every time a tree page is shown; TreeView.vue puts it there. */
export const treePage = shallowRef<TreeShown | undefined>();

/**
 * Everything that comes with going to the page `route` names, or with the family changing
 * under it (the old main.ts show()). Returns the title for the browser tab. The pages are
 * Vue components (App.vue); a tree is put on screen by TreeView.vue, from `treePage`.
 */
export function show(route: Route): string {
  const title = enter(route);
  // The settings page saves the tree one came from as a picture, and shows that page as a QR code.
  if (route.kind !== 'settings') {
    lastTree = shownTree ? { overview: shownTree, title } : undefined;
    lastPage = location.href;
  }
  return title;
}

/** The address of the page last on screen before the settings — what "Diese Seite teilen" shows. */
let lastPage: string | undefined;
export const pageBeforeSettings = (): string => lastPage ?? location.href.replace(/#.*$/, '#/');

/** The tree last on screen and its title, for saving it as a picture. */
let lastTree: { overview: OverviewView; title: string } | undefined;

function enter(route: Route): string {
  shownTree = undefined;
  treePage.value = undefined;
  closeMenu();
  // A ring from the last search, or a tapped person's bar, would read as part of whatever comes next.
  for (const overview of [tree, ...subtrees.values()]) {
    overview.unhighlight();
    overview.unpick();
  }

  const showTree = (shown: Omit<TreeShown, 'scope'>): void => {
    treePage.value = { ...shown, scope: shown.overview === tree && !!viewer() };
    shownTree = shown.overview;
  };

  switch (route.kind) {
    case 'person':
      return `${displayName(route.person)} — ${familyTitle()}`;
    case 'relation':
      return `${shortName(route.a)} & ${shortName(route.b)} — ${familyTitle()}`;
    case 'dates':
      return `${t().datesTitle} — ${familyTitle()}`;
    case 'stats':
      return `${t().stats} — ${familyTitle()}`;
    case 'missing':
      // The page lists the file's warnings itself.
      dismissWarnings();
      return `${t().missing} — ${familyTitle()}`;
    case 'file':
      return `family.md — ${familyTitle()}`;
    case 'settings':
      return `${t().menu} — ${familyTitle()}`;
    case 'history':
      return `${t().history} — ${familyTitle()}`;
    case 'people':
      return `${t().everyone} — ${familyTitle()}`;
    case 'tree':
      if (family.people().length === 0) {
        // A family that does not exist yet starts with its first person.
        if (source.editable && !offeredStart && !document.querySelector('dialog[open]')) {
          offeredStart = true;
          startFamily();
        }
        return familyTitle();
      }
      showTree({ overview: tree, closeTo: '#/', focus: viewer(), emphasize: { ids: undefined } });
      return familyTitle();
    case 'path': {
      const { a, b } = route;
      showTree({ overview: wholeTree(), label: `${shortName(a)} ↔ ${shortName(b)}`, closeTo: relationRoute(a, b), emphasize: { ids: family.path(a.id, b.id) } });
      return `${shortName(a)} ↔ ${shortName(b)} — ${familyTitle()}`;
    }
    case 'up':
    case 'down': {
      const { person } = route;
      const label = route.kind === 'up' ? t().ancestorsOf(shortName(person)) : t().descendantsOf(shortName(person));
      showTree({ overview: subtree(route.kind, person), label, closeTo: `#/p/${encodeURIComponent(person.id)}`, focus: person.id });
      return `${label} — ${familyTitle()}`;
    }
  }
}

// ---- saving the tree as a picture -------------------------------------------------

/** Downloads the tree last on screen — or the whole family, when the last page was no tree. */
export async function saveTree(format: 'png' | 'svg'): Promise<void> {
  const overview = lastTree?.overview ?? tree;
  const heading = lastTree?.title ?? familyTitle();
  try {
    const blob = await overview.exportImage(format, heading);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `${fileName(heading)}.${format}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  } catch (error) {
    console.error(error);
    toast(t().saveFailed);
  }
}

/** "Vorfahren von Nina — Familie Bauer" → "vorfahren-von-nina-familie-bauer". */
function fileName(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return slug || 'stammbaum';
}

// ---- messages -------------------------------------------------------------------

/** A short message at the bottom of the screen that goes away on its own. */
export function toast(text: string, kind: 'error' | 'success' | 'info' = 'error'): void {
  // One at a time: "uploading" gives way to "saved".
  for (const earlier of document.querySelectorAll('.toast-note')) earlier.remove();
  const element = document.createElement('div');
  element.className = `toast-note alert alert-${kind} shadow-lg`;
  // Screen readers hear it from the region that is always there, not from here.
  element.setAttribute('aria-hidden', 'true');
  element.textContent = text;
  document.body.append(element);
  setTimeout(() => element.remove(), kind === 'error' ? 6000 : 2500);
  announce(text);
}

/**
 * Says `text` through the live region in index.html. A region that is already there is what
 * screen readers listen to; one appearing with its words in it often goes unread. Emptied
 * first, so the same words twice are said twice.
 */
function announce(text: string): void {
  const region = document.querySelector('#announcer');
  if (!region) return;
  region.textContent = '';
  setTimeout(() => (region.textContent = text), 50);
}

// ---- editing ----------------------------------------------------------------

export function editorContext(): EditorContext {
  return {
    // Read at the moment it is needed: after a save, the new family.
    get family() {
      return family;
    },
    save,
    upload,
    caption,
    fail: (text) => toast(text),
  };
}

/** The editor for `person` — for whoever may edit. */
export function editPerson(person: Person): void {
  openEditor(person, editorContext());
}

/** What can be added to `person`: relatives, a photo — the same choices as on the tree. */
export function addToPerson(person: Person): void {
  openMenu(undefined, t().addMenu, addMenu(family, person, editorContext()));
}

/** Puts family.md in order: a section per generation, each household together, aligned. */
export function tidyFile(): void {
  void save([{ kind: 'tidy' }], t().msg.tidied);
}

export function addPerson(): void {
  openNewPerson(editorContext(), (id) => navigate(`#/p/${encodeURIComponent(id)}`));
}

async function upload(image: Blob, name: string): Promise<string | undefined> {
  toast(t().uploading, 'info');
  try {
    const saved = await uploadPhoto(image, name);
    // The small version for the bubbles goes along; without it they show the big one.
    const thumb = await makeThumb(image);
    if (thumb) await uploadThumb(saved, thumb).catch((error: unknown) => console.error(error));
    return saved;
  } catch (error) {
    console.error(error);
    // A kind of picture the server does not take, or no room left, says so; anything else is a failed upload.
    if (error instanceof PhotosFull) toast(t().photosFull);
    else toast(error instanceof UnsupportedImage ? t().unreadable(image instanceof File ? image.name : '') : t().uploadError);
    return undefined;
  }
}

/**
 * Sends edits to the server and shows the family as it is afterwards. When someone else got
 * there first, their version is shown instead and nothing of this edit is lost silently — it
 * just has to be made again.
 */
async function save(edits: Edit[], message: string): Promise<Record<string, string> | undefined> {
  // Whatever a check for changes brings back from before this save is older than its result.
  generation++;
  try {
    const saved = await saveEdits(edits, message);
    followRenames(saved.renamed);
    useSource(saved.source);
    toast(t().saved, 'success');
    return saved.created;
  } catch (error) {
    if (error instanceof SaveConflict) {
      // Any open form still holds the old values; it has to start again from the new ones.
      for (const dialog of document.querySelectorAll('dialog[open]')) (dialog as HTMLDialogElement).close();
      useSource(error.source);
      toast(t().saveConflict);
    } else {
      console.error(error);
      toast(t().saveError);
    }
    return undefined;
  }
}

/** Someone's id changed: the page on screen and who is looking follow, so nothing points at the old one. */
function followRenames(renamed: Record<string, string>): void {
  if (Object.keys(renamed).length === 0) return;
  const parts = location.hash.split('/').map((part) => {
    try {
      const now = renamed[decodeURIComponent(part)];
      return now ? encodeURIComponent(now) : part;
    } catch {
      return part;
    }
  });
  // The state stays: it may be an open sheet's. Still the same page, under its new name.
  history.replaceState(history.state, '', parts.join('/') || '#/');
  state.hash = location.hash;
  const me = readStored('stammbaum-me');
  if (me && renamed[me]) writeStored('stammbaum-me', renamed[me]);
}

/** Goes up with every save and every new version on screen, so a late answer can tell it is late. */
let generation = 0;

/** Puts a new version of the family on screen, wherever one was looking. */
function useSource(next: FamilySource): void {
  generation++;
  source = next;
  family = new Family(readFamily(next));
  const before = tree;
  tree = makeTree();
  // The same family a moment later: stay where one was looking.
  tree.keepViewOf(before);
  subtrees.clear();
  lastTree = undefined;
  refresh();
}

/** An earlier version put back (HistoryView.vue): on screen at once, like a save. */
export async function restore(name: string): Promise<boolean> {
  generation++;
  try {
    useSource(await restoreVersion(name));
    toast(t().restored, 'success');
    return true;
  } catch (error) {
    console.error(error);
    toast(t().saveError);
    return false;
  }
}

/** A whole family in place of this one (a GEDCOM file); the old one stays in the history. */
export async function replaceAll(markdown: string, message: string): Promise<boolean> {
  generation++;
  try {
    useSource(await replaceFamily(markdown, message));
    toast(t().saved, 'success');
    return true;
  } catch (error) {
    console.error(error);
    toast(t().saveError);
    return false;
  }
}

// ---- the other homestack apps: Fernweh's map, Contacts' contacts --------------------

/** The other apps the server knows (for the switcher), and Contacts' contacts by name — asked once. */
export const links = shallowReactive({
  apps: [] as Array<{ id: string; url: string }>,
  peopleUrl: null as string | null,
  /** Contacts' contact ids by name, folded (see fold). */
  people: new Map<string, string | number>(),
});
let linksAsked = false;
export function askLinks(): void {
  if (linksAsked) return;
  linksAsked = true;
  void loadApps().then((apps) => (links.apps = apps));
  // Only the owner, who may edit, has Contacts; a share link is turned away there anyway.
  if (source.editable) {
    void loadPeople().then(({ url, people }) => {
      links.peopleUrl = url;
      links.people = new Map(people.map((p) => [fold(p.name), p.id]));
    });
  }
}

/** Case, accents and umlauts don't count: "Jürgen Müller" is "jurgen muller", as Contacts' search has it. */
export function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/ß/g, 'ss').replace(/\s+/g, ' ').trim();
}

/** Fernweh's map with a place searched, when Fernweh is there. */
export function mapLink(place: string): string | undefined {
  const fernweh = links.apps.find((app) => app.id === 'fernweh');
  return fernweh ? `${fernweh.url}/?q=${encodeURIComponent(place)}` : undefined;
}

/** The same person as a contact in Contacts, by their full name. */
export function peopleLink(person: Person): string | undefined {
  if (!links.peopleUrl) return undefined;
  const id = links.people.get(fold(person.name));
  return id === undefined ? undefined : `${links.peopleUrl}/friend/${encodeURIComponent(String(id))}`;
}

/** Someone else may have saved while this tab was in the background. */
function checkForChanges(): void {
  if (document.visibilityState !== 'visible') return;
  const asked = generation;
  fetchChanges()
    .then((next) => {
      // A save in the meantime put a newer family on screen than this answer may be.
      if (generation !== asked) return;
      if (next && (next.version !== source.version || next.editable !== source.editable)) useSource(next);
    })
    .catch(() => undefined);
}

// ---- the file's warnings ------------------------------------------------------

export function warningsKey(): string {
  return family.graph.warnings.map((warning) => `${warning.line}|${warning.message}`).join('\n');
}

/** The warnings, for whoever can do something about them, unless closed (until they change). */
export function shownWarnings(): typeof family.graph.warnings {
  const { warnings } = family.graph;
  if (!source.editable || warnings.length === 0 || warningsKey() === state.dismissedWarnings) return [];
  return warnings;
}

export function dismissWarnings(): void {
  state.dismissedWarnings = warningsKey();
}

// ---- small pictures for old photos ---------------------------------------------------

/**
 * Photos from before there were small versions — or put into photos/ by hand — get theirs
 * from the first editor who comes by, one at a time and in the background. The bubbles use
 * them from the next visit on.
 */
async function fillThumbs(): Promise<void> {
  if (!source.editable || sparingData()) return;
  for (const name of photosWithoutThumb()) {
    const url = source.photos.get(name);
    if (!url) continue;
    try {
      const thumb = await makeThumb(await (await fetch(url)).blob());
      if (thumb) await uploadThumb(name, thumb);
    } catch (error) {
      console.error(error);
    }
  }
}

/** Whether the phone asked to save data, or is on mobile data. Only some browsers say either. */
function sparingData(): boolean {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; type?: string } }).connection;
  return connection?.saveData === true || connection?.type === 'cellular';
}
