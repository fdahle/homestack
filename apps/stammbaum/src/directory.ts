import type { Family } from './family';
import { isDeceased, type Person } from './parser/types';
import { placeName } from './places';
import { familyName, isStandIn, parseDate } from './ui/format';

/**
 * Everyone, for the people page (#/people): sorted by surname, and narrowed the way the numbers
 * page counts them — so a tile there opens the people it is about. A filter is a word in the
 * address: `living`, `deceased`, `surname:Bauer`, `birthplace:Köln`, `birthcountry:DE`,
 * `country:DE` (where the living live) or `month:4` (born in April). Anything else: everyone.
 */
export function directory(family: Family, filter = ''): Person[] {
  const [kind = '', ...rest] = filter.split(':');
  const wanted = rest.join(':');
  const keep = (person: Person): boolean => {
    switch (kind) {
      case 'living':
        return !isDeceased(person);
      case 'deceased':
        return isDeceased(person);
      case 'surname':
        return familyName(person) === wanted;
      case 'birthplace':
        // "Köln" and "Cologne" are one place, as the numbers count them.
        return !!person.birthplace && placeName(person.birthplace, 'de') === placeName(wanted, 'de');
      case 'birthcountry':
        return person.birthcountry === wanted;
      case 'country':
        return !isDeceased(person) && person.country === wanted;
      case 'month':
        return parseDate(person.born)?.m === Number(wanted);
      default:
        return true;
    }
  };
  return family
    .people()
    .filter((person) => !isStandIn(person) && !person.stub && keep(person))
    .sort((a, b) => familyName(a).localeCompare(familyName(b), 'de') || a.name.localeCompare(b.name, 'de'));
}

/** Whether a filter is one directory() knows. */
export function knownFilter(filter: string): boolean {
  return /^(living|deceased|(surname|birthplace|birthcountry|country|month):.+)$/.test(filter);
}
