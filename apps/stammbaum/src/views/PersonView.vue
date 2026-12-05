<script setup lang="ts">
// One person and their first-degree relatives (#/p/<id>): parents above, partners beside,
// children below, brothers and sisters last. The connectors are drawn into an SVG overlay
// after layout (wires.ts), so they stay correct however the rows wrap on a phone.
import { computed, onBeforeUnmount, onMounted, onUpdated, ref } from 'vue';
import { countryLabel, countryList } from '../countries';
import { galleryUrls } from '../data';
import { lang, t } from '../i18n';
import { relation } from '../kinship';
import { isDeceased, knownDate, unionEnd, unionStart, unionStatus, type Person, type Union, type UnionStatus } from '../parser/types';
import { placeName } from '../places';
import { ageOf, displayName, hasBirthday, longDate, parseDate, shortName, today, year, yearsBetween } from '../ui/format';
import type { IconName } from '../ui/icons';
import { openLightbox } from '../ui/lightbox';
import { showsCauses } from '../ui/prefs';
import { addToPerson, editable, editPerson, getFamily, mapLink, peopleLink, pickRelative, state, viewer } from '../app/store';
import PersonBubble from './PersonBubble.vue';
import PersonTile from './PersonTile.vue';
import SIcon from '../app/SIcon.vue';
import { drawWires } from './wires';

const props = defineProps<{ person: Person }>();

const words = computed(() => (state.version, t()));

/** Everything on the page, read again with every change (a save, the language, who is looking). */
const page = computed(() => {
  void state.version;
  const family = getFamily();
  const { person } = props;
  const me = viewer();
  // Everyone is captioned with what they are to whoever is looking.
  const kin = (other: Person) => (me ? relation(family, me, other.id, lang()) : undefined);

  // Someone married to the same person twice gets one tile with both pills.
  const byPartner = new Map<string, { partner: Person; unions: Union[] }>();
  const partnerships = family.partnerships(person.id);
  for (const { union, partner } of partnerships) {
    if (!partner) continue;
    const entry = byPartner.get(partner.id) ?? { partner, unions: [] };
    entry.unions.push(union);
    byPartner.set(partner.id, entry);
  }
  const partners = [...byPartner.values()].map(({ partner, unions }) => ({
    partner,
    unions,
    caption: kin(partner),
    // The connector reads the state of the latest partnership.
    status: unionStatus(unions[unions.length - 1]!),
    pills: unions.map(pill),
  }));
  // The first of several sits left of the card, the rest right; a single partner right.
  const left = partners.length > 1 ? partners.slice(0, 1) : [];
  const right = partners.length > 1 ? partners.slice(1) : partners;

  const parents = family.parents(person.id);
  const broods = family.broods(person.id);
  return {
    me,
    caption: kin(person),
    parents: parents.map((parent) => ({ person: parent, caption: kin(parent) })),
    partners,
    left,
    right,
    broods: broods.map((brood) => ({
      union: brood.union,
      label: broods.length > 1 && brood.partner ? t().withPartner(shortName(brood.partner)) : undefined,
      children: brood.children.map((child) => ({ person: child, caption: kin(child) })),
    })),
    childCount: broods.flatMap((brood) => brood.children).length,
    siblings: family.siblings(person.id).map(({ person: sibling, half }) => ({
      person: sibling,
      caption: kin(sibling),
      // Looking at oneself, the caption already says so.
      half: half && me !== person.id ? t().halfSibling(sibling.sex) : undefined,
    })),
    alone: parents.length === 0 && partnerships.length === 0 && broods.length === 0,
    adopted: family.adopted(person.id),
    hasParents: parents.length > 0,
    hasChildren: family.children(person.id).length > 0,
  };
});

// ---- the card ----

const pictures = computed(() => (state.version, galleryUrls(props.person)));

/** The lines under the name, each with its class, in the order the card shows them. */
const lines = computed(() => {
  void state.version;
  const { person } = props;
  const w = t();
  const out: Array<[string, string]> = [];
  if (page.value.caption) out.push(['focus-relation', page.value.caption]);
  if (person.maiden) out.push(['focus-maiden', w.nee(person.maiden)]);
  if (person.job) out.push(['focus-job', person.job]);

  const now = today();
  const dates: string[] = [];
  // `* 2. April 1931 in Lindau` — the date, the place, or both. A death with neither still gets its cross.
  const dated = (mark: string, date: string | undefined, where: string | undefined, always = false) => {
    const when = knownDate(date);
    if (!when && !where && !always) return;
    dates.push([mark, longDate(when), where && w.inPlace(where)].filter(Boolean).join(' '));
  };
  // A place and its country: "Lindau, Deutschland", or either alone.
  const where = (place: string | undefined, country: string | undefined) =>
    [place && placeName(place), country && countryLabel(country)].filter(Boolean).join(', ') || undefined;
  dated('*', person.born, where(person.birthplace, person.birthcountry));
  dated('†', person.died, where(person.deathplace, person.deathcountry), isDeceased(person));
  if (dates.length > 0) out.push(['focus-dates', dates.join('\n')]);

  const age = ageOf(person, now);
  if (age) out.push(['focus-age', age.final ? w.ageAtDeath(age.years, age.approx) : w.age(age.years, age.approx)]);
  if (person.deathcause && isDeceased(person) && showsCauses()) out.push(['focus-lives', w.deathcause(person.deathcause)]);
  if (hasBirthday(person, now)) out.push(['focus-birthday badge badge-accent', w.birthdayToday]);
  const home = where(person.lives, person.country);
  if (home) out.push(['focus-lives', w.lives(home)]);
  const nationalities = countryList(person.nationality).map((country) => countryLabel(country));
  if (nationalities.length > 0) out.push(['focus-lives', w.nationality(nationalities.join(', '))]);
  if (page.value.adopted) out.push(['focus-adopted', w.adopted]);
  if (person.note) out.push(['focus-note', person.note]);
  return out;
});

/**
 * Where they live, were born and died, each on Fernweh's map — when Fernweh is there
 * (FERNWEH_URL or HOMESTACK_APPS). The same place once.
 */
const places = computed(() => {
  void state.version;
  const { person } = props;
  const seen = new Set<string>();
  const out: Array<{ text: string; href: string }> = [];
  for (const place of [person.lives, person.birthplace, person.deathplace]) {
    if (!place || seen.has(place.toLowerCase())) continue;
    seen.add(place.toLowerCase());
    const href = mapLink(place);
    if (href) out.push({ text: placeName(place), href });
  }
  return out;
});

/** What can be done from here: a link where there is a place to go, a button where something happens. */
const actions = computed(() => {
  void state.version;
  const { person } = props;
  const w = t();
  const id = encodeURIComponent(person.id);
  const out: Array<{ icon: IconName; label: string; href?: string; click?: () => void }> = [];
  const { me } = page.value;
  if (me && me !== person.id) out.push({ icon: 'link', label: w.howAreWeRelated, href: `#/r/${encodeURIComponent(me)}/${id}` });
  out.push({ icon: 'link', label: w.relatedTo, click: () => void pickRelative(person) });
  if (page.value.hasParents) out.push({ icon: 'up', label: w.ancestors, href: `#/up/${id}` });
  if (page.value.hasChildren) out.push({ icon: 'down', label: w.descendants, href: `#/down/${id}` });
  // The same choices as on the tree, not only deep in the editor.
  if (editable()) out.push({ icon: 'plus', label: w.addMenu, click: () => addToPerson(person) });
  // A contact in Contacts by the same name: their page there.
  const contact = peopleLink(person);
  if (contact) out.push({ icon: 'person', label: w.openInPeople, href: contact });
  return out;
});
const canEdit = computed(() => (state.version, editable()));
const name = computed(() => (state.version, displayName(props.person)));

/** How each of the four partnership states is coloured. */
const RELATION: Record<UnionStatus, { badge: string; ended: boolean }> = {
  married: { badge: 'badge-primary', ended: false },
  together: { badge: 'badge-secondary', ended: false },
  divorced: { badge: 'badge-error', ended: true },
  separated: { badge: 'badge-error', ended: true },
};

function pill(union: Union): { id: string; className: string; text: string; title: string } {
  const status = unionStatus(union);
  const { badge, ended } = RELATION[status];
  const label = t().status[status];
  const className = `relation-pill badge badge-sm badge-soft ${badge}`;
  const from = year(unionStart(union));
  const to = year(unionEnd(union));
  if (ended) return { id: union.id, className, text: [from, to].filter(Boolean).join(' – ') || label, title: `${label}${to ? ` ${to}` : ''}` };
  // A lasting partnership also says how long it has lasted.
  const start = parseDate(unionStart(union));
  const lasted = start && yearsBetween(start, today());
  const duration = lasted && lasted.years > 0 ? ` · ${t().yearsTogether(lasted.years)}` : '';
  return { id: union.id, className, text: from ? `${t().since(from)}${duration}` : label, title: `${label}${from ? ` ${t().since(from)}` : ''}` };
}

// ---- the connectors ----

const root = ref<HTMLElement>();
const wires = ref<SVGSVGElement>();
const card = ref<HTMLElement>();

/** Finds the drawn tiles again by where they sit, in the order `page` lists them. */
function draw(): void {
  const article = root.value;
  if (!article || !wires.value || !card.value) return;
  const tilesIn = (element: Element) => [...element.querySelectorAll<HTMLElement>(':scope > .row > .tile')];
  const parents = [...article.querySelectorAll<HTMLElement>(':scope > .tier-parents > .row > .tile')];
  const partners = new Map<string, HTMLElement>();
  const partnerElements = article.querySelectorAll<HTMLElement>(':scope > .tier-focus > .partner-slot > .partner');
  page.value.partners.forEach(({ unions }, index) => {
    const element = partnerElements[index];
    if (element) for (const union of unions) partners.set(union.id, element);
  });
  const broodElements = article.querySelectorAll(':scope > .tier-children > .broods > .brood');
  const broods = page.value.broods.map(({ union }, index) => ({ union, tiles: broodElements[index] ? tilesIn(broodElements[index]) : [] }));
  drawWires(wires.value, article, card.value, parents, partners, broods);
}

let observer: ResizeObserver | undefined;
let frame = 0;
const redraw = () => {
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(draw);
};
onMounted(() => {
  redraw();
  observer = new ResizeObserver(draw);
  if (root.value) observer.observe(root.value);
});
// After a save the page is the same one, with new tiles: the wires follow.
onUpdated(redraw);
onBeforeUnmount(() => {
  observer?.disconnect();
  cancelAnimationFrame(frame);
});
</script>

<template>
  <article ref="root" class="person-view">
    <svg ref="wires" class="wires"></svg>

    <section v-if="page.parents.length" class="tier tier-parents">
      <h2 class="tier-label">{{ words.parents }}</h2>
      <div class="row">
        <PersonTile v-for="parent in page.parents" :key="parent.person.id" :person="parent.person" :relation="parent.caption" />
      </div>
    </section>

    <!-- A three-column grid keeps the person dead centre even when there is only one partner.
         Narrow screens drop the partners below the card; has-left and has-right say which side is taken. -->
    <section :class="['tier tier-focus', { 'has-left': page.left.length > 0, 'has-right': page.right.length > 0 }]">
      <div class="partner-slot slot-left">
        <div v-for="entry in page.left" :key="entry.partner.id" class="partner" :data-status="entry.status">
          <PersonTile :person="entry.partner" :relation="entry.caption" />
          <span v-for="p in entry.pills" :key="p.id" :class="p.className" :title="p.title">{{ p.text }}</span>
        </div>
      </div>

      <div ref="card" :class="['focus-card card bg-base-100 shadow-sm', { 'is-deceased': isDeceased(person) }]">
        <PersonBubble :person="person" :zoom="pictures.length ? words.showPhotos(person.name) : undefined" @open="openLightbox(pictures, 0, person.name)" />
        <!-- Editing sits quietly in the corner, for whoever may; data-focus finds it again after a save -->
        <button v-if="canEdit" type="button" class="focus-edit btn btn-ghost btn-circle btn-sm" data-focus="edit" :title="words.edit" :aria-label="words.editTitle(person.name)" @click="editPerson(person)">
          <SIcon name="pencil" />
        </button>
        <h1 class="focus-name">{{ name }}</h1>
        <p v-for="([className, text], index) in lines" :key="index" :class="className">{{ text }}</p>
        <div v-if="pictures.length > 1" class="focus-gallery">
          <button v-for="(url, index) in pictures" :key="url" type="button" class="gallery-thumb" :aria-label="words.photo(index + 1, pictures.length)" @click="openLightbox(pictures, index, person.name)">
            <img :src="url" alt="" loading="lazy" />
          </button>
        </div>
        <p v-if="places.length" class="focus-places">
          <span>{{ words.onMap }}</span>
          <a v-for="place in places" :key="place.href" :href="place.href">{{ place.text }}</a>
        </p>
        <div class="focus-actions">
          <template v-for="action in actions" :key="action.label">
            <a v-if="action.href" :href="action.href" class="btn btn-sm btn-soft btn-primary"><SIcon :name="action.icon" />{{ action.label }}</a>
            <button v-else type="button" class="btn btn-sm btn-soft btn-primary" @click="action.click?.()"><SIcon :name="action.icon" />{{ action.label }}</button>
          </template>
        </div>
      </div>

      <div class="partner-slot slot-right">
        <div v-for="entry in page.right" :key="entry.partner.id" class="partner" :data-status="entry.status">
          <PersonTile :person="entry.partner" :relation="entry.caption" />
          <span v-for="p in entry.pills" :key="p.id" :class="p.className" :title="p.title">{{ p.text }}</span>
        </div>
      </div>
    </section>

    <section v-if="page.broods.length" class="tier tier-children">
      <h2 class="tier-label">{{ page.childCount === 1 ? words.child : words.children }}</h2>
      <div class="broods">
        <div v-for="brood in page.broods" :key="brood.union.id" class="brood">
          <span v-if="brood.label" class="brood-label">{{ brood.label }}</span>
          <div class="row">
            <PersonTile v-for="child in brood.children" :key="child.person.id" :person="child.person" :relation="child.caption" />
          </div>
        </div>
      </div>
    </section>

    <!-- Brothers and sisters last, without wires: the children's hang in between -->
    <section v-if="page.siblings.length" class="tier tier-siblings">
      <h2 class="tier-label">{{ page.siblings.length === 1 ? words.sibling : words.siblings }}</h2>
      <div class="row">
        <template v-for="sibling in page.siblings" :key="sibling.person.id">
          <div v-if="sibling.half" class="partner">
            <PersonTile :person="sibling.person" :relation="sibling.caption" />
            <span class="relation-pill badge badge-sm badge-soft">{{ sibling.half }}</span>
          </div>
          <PersonTile v-else :person="sibling.person" :relation="sibling.caption" />
        </template>
      </div>
    </section>

    <p v-if="page.alone" class="opacity-60">{{ words.noRelatives }}</p>
  </article>
</template>
