import type { Family } from './family';
import { tidyText } from './parser/tidy';
import { isDeceased, knownDate, type Person, type Union } from './parser/types';
import { newId, quote } from './parser/write';

/**
 * GEDCOM, the file every genealogy program reads and writes (Ancestry, MyHeritage, Gramps):
 * the family out of Stammbaum as a .ged file, and a .ged file into family.md. Only what both
 * know goes across — names, sex, birth and death with their dates and places, cause of death,
 * job, where someone lives, notes, nicknames and maiden names, partnerships with their
 * wedding, divorce or start, and children. Photos, countries and what a program keeps of its
 * own (sources, custom tags) stay behind.
 */

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** `1956-04-02` → `2 APR 1956`, `1956-04` → `APR 1956`; anything else as a phrase in brackets. */
export function gedcomDate(date: string): string {
  const match = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?$/.exec(date);
  if (!match) return `(${date.replace(/[()]/g, '')})`;
  const [, y, m, d] = match;
  return [d && String(Number(d)), m && MONTHS[Number(m) - 1], y].filter(Boolean).join(' ');
}

/** `2 APR 1956` → `1956-04-02`, `ABT 1956` → `1956`; what no date of ours can say stays as written. */
export function fromGedcomDate(text: string): string {
  const value = text.trim().replace(/^(ABT|EST|CAL|INT)\.?\s+/i, '');
  const phrase = /^\((.*)\)$/.exec(value);
  if (phrase) return phrase[1]!.trim();
  const match = /^(?:(\d{1,2})\s+)?(?:([A-Za-z]{3})\s+)?(\d{4})$/.exec(value);
  const month = match?.[2] ? MONTHS.indexOf(match[2].toUpperCase()) + 1 : 0;
  if (!match || (match[2] && month === 0) || (match[1] && !match[2])) return value;
  const pad = (n: number) => String(n).padStart(2, '0');
  return [match[3], month ? pad(month) : '', match[1] && month ? pad(Number(match[1])) : ''].filter(Boolean).join('-');
}

// ---- out ----------------------------------------------------------------------

/** The whole family as a GEDCOM 5.5.1 file. */
export function toGedcom(family: Family): string {
  const people = family.people().filter((person) => !person.stub);
  const ids = new Map(people.map((person, index) => [person.id, `@I${index + 1}@`]));
  const unions = family.graph.unions.filter((union) => [...union.partners, ...union.children].some((id) => ids.has(id)));
  const fams = new Map(unions.map((union, index) => [union, `@F${index + 1}@`]));
  const lines = ['0 HEAD', '1 SOUR STAMMBAUM', '2 NAME Stammbaum', '1 GEDC', '2 VERS 5.5.1', '2 FORM LINEAGE-LINKED', '1 CHAR UTF-8'];
  if (family.graph.title) lines.push(`1 NOTE ${line(family.graph.title)}`);

  const event = (tag: string, date: string | undefined, place: string | undefined, always = false) => {
    const when = knownDate(date);
    if (!when && !place && !always) return;
    lines.push(when || place ? `1 ${tag}` : `1 ${tag} Y`);
    if (when) lines.push(`2 DATE ${gedcomDate(when)}`);
    if (place) lines.push(`2 PLAC ${line(place)}`);
  };

  for (const person of people) {
    lines.push(`0 ${ids.get(person.id)} INDI`);
    const [given, ...rest] = person.name.split(' ');
    lines.push(`1 NAME ${line(given ?? '')} /${line(rest.join(' '))}/`);
    if (person.nick) lines.push(`2 NICK ${line(person.nick)}`);
    if (person.maiden) lines.push(`1 NAME ${line(given ?? '')} /${line(person.maiden)}/`, '2 TYPE birth');
    if (person.sex) lines.push(`1 SEX ${person.sex === 'm' ? 'M' : 'F'}`);
    event('BIRT', person.born, person.birthplace);
    event('DEAT', person.died, person.deathplace, isDeceased(person));
    if (person.deathcause && isDeceased(person)) lines.push(`2 CAUS ${line(person.deathcause)}`);
    if (person.job) lines.push(`1 OCCU ${line(person.job)}`);
    if (person.lives) lines.push('1 RESI', `2 PLAC ${line(person.lives)}`);
    if (person.note) lines.push(`1 NOTE ${line(person.note)}`);
    for (const [union, fam] of fams) {
      if (union.partners.includes(person.id)) lines.push(`1 FAMS ${fam}`);
      if (union.children.includes(person.id)) lines.push(`1 FAMC ${fam}`);
    }
  }

  for (const [union, fam] of fams) {
    lines.push(`0 ${fam} FAM`);
    // HUSB and WIFE by sex where the file says; otherwise in the order written.
    const partners = union.partners.filter((id) => ids.has(id)).map((id) => family.person(id)!);
    const [first, second] = [...partners].sort((a, b) => rank(a) - rank(b));
    if (first && second) lines.push(`1 HUSB ${ids.get(first.id)}`, `1 WIFE ${ids.get(second.id)}`);
    else if (first) lines.push(`1 ${first.sex === 'f' ? 'WIFE' : 'HUSB'} ${ids.get(first.id)}`);
    unionEvents(union, lines);
    for (const child of union.children) if (ids.has(child)) lines.push(`1 CHIL ${ids.get(child)}`);
  }
  lines.push('0 TRLR');
  return `${lines.join('\r\n')}\r\n`;
}

/** Men first, then whoever the file doesn't say, then women: HUSB before WIFE. */
function rank(person: Person): number {
  return person.sex === 'm' ? 0 : person.sex === 'f' ? 2 : 1;
}

function unionEvents(union: Union, lines: string[]): void {
  const dated = (tag: string, date: string | undefined) => {
    if (date === undefined) return;
    const when = knownDate(date);
    lines.push(when ? `1 ${tag}` : `1 ${tag} Y`);
    if (when) lines.push(`2 DATE ${gedcomDate(when)}`);
  };
  dated('MARR', union.married);
  dated('DIV', union.divorced);
  // GEDCOM has no word for a couple who never married: a partnership event, as most programs write it.
  if (union.married === undefined && union.together !== undefined) {
    lines.push('1 EVEN', '2 TYPE Partnership');
    const when = knownDate(union.together);
    if (when) lines.push(`2 DATE ${gedcomDate(when)}`);
  }
  if (union.separated !== undefined) {
    lines.push('1 EVEN', '2 TYPE Separation');
    const when = knownDate(union.separated);
    if (when) lines.push(`2 DATE ${gedcomDate(when)}`);
  }
}

/** One line of text: GEDCOM lines end at a line break, and @ starts a reference. */
function line(text: string): string {
  return text.replace(/\s+/g, ' ').replace(/@/g, '@@').trim();
}

// ---- in -----------------------------------------------------------------------

interface Node {
  level: number;
  tag: string;
  value: string;
  children: Node[];
  /** `@I1@` on a record. */
  xref?: string | undefined;
}

/** The lines as a tree: each record with what belongs to it. CONT and CONC are joined into their value. */
function parse(text: string): Node[] {
  const roots: Node[] = [];
  const stack: Node[] = [];
  for (const raw of text.replace(/^﻿/, '').split(/\r\n|\r|\n/)) {
    const match = /^\s*(\d+)\s+(?:(@[^@]+@)\s+)?(\S+)(?: (.*))?$/.exec(raw);
    if (!match) continue;
    const level = Number(match[1]);
    const node: Node = { level, tag: match[3]!.toUpperCase(), value: (match[4] ?? '').replace(/@@/g, '@'), children: [], xref: match[2] };
    while (stack.length && stack[stack.length - 1]!.level >= level) stack.pop();
    const parent = stack[stack.length - 1];
    if (node.tag === 'CONT' && parent) {
      parent.value += `\n${node.value}`;
      continue;
    }
    if (node.tag === 'CONC' && parent) {
      parent.value += node.value;
      continue;
    }
    if (parent) parent.children.push(node);
    else if (level === 0) roots.push(node);
    else continue;
    stack.push(node);
  }
  return roots;
}

const child = (node: Node, tag: string) => node.children.find((c) => c.tag === tag);
const value = (node: Node | undefined, tag: string) => {
  const found = node && child(node, tag)?.value.replace(/\s+/g, ' ').trim();
  return found || undefined;
};

/** How many people and families a GEDCOM file holds, and family.md made from it. */
export function fromGedcom(text: string, title?: string): { markdown: string; people: number; families: number } {
  const records = parse(text);
  const individuals = records.filter((r) => r.tag === 'INDI' && r.xref);
  const families = records.filter((r) => r.tag === 'FAM' && r.xref);
  const taken = new Set<string>();
  const ids = new Map<string, string>();
  const lines: string[] = [];
  const attribute = (key: string, text: string | undefined) => (text ? ` ${key}=${quote(text.slice(0, 500))}` : '');

  for (const record of individuals) {
    const names = record.children.filter((c) => c.tag === 'NAME');
    const main = names.find((n) => !/birth|maiden/i.test(value(n, 'TYPE') ?? '')) ?? names[0];
    const birthName = names.find((n) => n !== main && /birth|maiden/i.test(value(n, 'TYPE') ?? ''));
    const name = main ? personName(main) : '';
    const surname = (n: Node) => (value(n, 'SURN') ?? /\/([^/]*)\//.exec(n.value)?.[1] ?? '').trim();
    const maiden = birthName && surname(birthName) && surname(birthName) !== (main ? surname(main) : '') ? surname(birthName) : undefined;
    const birth = child(record, 'BIRT');
    const death = child(record, 'DEAT');
    const born = value(birth, 'DATE');
    const diedDate = value(death, 'DATE');
    const died = diedDate ? fromGedcomDate(diedDate) : death ? '?' : undefined;
    const sex = value(record, 'SEX')?.toUpperCase();
    const resi = record.children.filter((c) => c.tag === 'RESI').pop();
    const notes = record.children.filter((c) => c.tag === 'NOTE' && !c.value.startsWith('@')).map((c) => c.value.trim()).filter(Boolean);
    const id = newId(name || 'Unbekannt', taken, born && fromGedcomDate(born));
    taken.add(id);
    ids.set(record.xref!, id);
    lines.push(
      `person ${id} ${quote(name || '?')}` +
        attribute('nick', main && value(main, 'NICK')) +
        attribute('maiden', maiden) +
        attribute('sex', sex === 'M' ? 'm' : sex === 'F' ? 'f' : undefined) +
        attribute('born', born && fromGedcomDate(born)) +
        attribute('birthplace', value(birth, 'PLAC')) +
        attribute('died', died) +
        attribute('deathplace', value(death, 'PLAC')) +
        attribute('deathcause', value(death, 'CAUS')) +
        attribute('job', value(record, 'OCCU')) +
        attribute('lives', value(resi, 'PLAC')) +
        attribute('note', notes.join(' ').replace(/\s+/g, ' ')),
    );
  }

  let couples = 0;
  for (const record of families) {
    const partners = ['HUSB', 'WIFE'].flatMap((tag) => record.children.filter((c) => c.tag === tag).map((c) => ids.get(c.value.trim())).filter((id): id is string => !!id));
    const children = record.children.filter((c) => c.tag === 'CHIL').map((c) => ids.get(c.value.trim())).filter((id): id is string => !!id);
    if (partners.length === 0) continue;
    couples++;
    const event = (tag: string, type?: RegExp) => record.children.find((c) => c.tag === tag && (!type || type.test(value(c, 'TYPE') ?? '')));
    const date = (node: Node | undefined) => (node ? fromGedcomDate(value(node, 'DATE') ?? '') || '?' : undefined);
    const keys =
      partners.length === 2
        ? [
            attribute('married', date(event('MARR'))),
            attribute('together', event('MARR') ? undefined : date(event('EVEN', /partner|together|zusammen/i))),
            attribute('divorced', date(event('DIV'))),
            attribute('separated', event('DIV') ? undefined : date(event('EVEN', /separat|getrennt/i))),
          ].join('')
        : '';
    const kids = children.length ? ` -> ${children.join(', ')}` : '';
    if (partners.length === 1 && !kids) continue;
    lines.push(`${partners.slice(0, 2).join(' + ')}${keys}${kids}`);
  }

  const heading = title?.trim() || 'Stammbaum';
  const markdown = `# ${heading}\n\n\`\`\`family\n${lines.join('\n')}\n\`\`\`\n`;
  return { markdown: tidyText(markdown), people: individuals.length, families: couples };
}

/** `Klaus /Bauer/` → `Klaus Bauer`; the given name and surname parts when the slashes are missing. */
function personName(node: Node): string {
  const written = node.value.replace(/\//g, ' ').replace(/\s+/g, ' ').trim();
  if (written) return written;
  return [value(node, 'GIVN'), value(node, 'SURN')].filter(Boolean).join(' ');
}
