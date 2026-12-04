import { describe, expect, it } from 'vitest';
import { directory, knownFilter } from '../src/directory';
import { Family } from '../src/family';
import { parseFamily } from '../src/parser/parse';

const family = new Family(
  parseFamily(
    [
      '```family',
      'person anna "Anna Berg"   born=1950-04-02 birthplace=Köln birthcountry=DE',
      'person ben  "Ben Berg"    born=1948-04 died=2020 birthplace=Cologne',
      'person cleo "Cleo Adler"  born=1976-08-15 country=PT',
      'anna + ben -> cleo',
      'cleo -> dora',
      '```',
    ].join('\n'),
  ),
);
const names = (filter = '') => directory(family, filter).map((p) => p.name);

describe('everyone, as the people page lists them', () => {
  it('by surname, without stand-ins or people never declared', () => {
    expect(names()).toEqual(['Cleo Adler', 'Anna Berg', 'Ben Berg']);
  });

  it('narrowed the way the numbers page counts', () => {
    expect(names('living')).toEqual(['Cleo Adler', 'Anna Berg']);
    expect(names('deceased')).toEqual(['Ben Berg']);
    expect(names('surname:Berg')).toEqual(['Anna Berg', 'Ben Berg']);
    // Köln and Cologne are one place
    expect(names('birthplace:Köln')).toEqual(['Anna Berg', 'Ben Berg']);
    expect(names('birthcountry:DE')).toEqual(['Anna Berg']);
    expect(names('country:PT')).toEqual(['Cleo Adler']);
    expect(names('month:4')).toEqual(['Anna Berg', 'Ben Berg']);
    expect(names('nonsense')).toEqual(names());
    expect([knownFilter('surname:Berg'), knownFilter('living'), knownFilter('surname:'), knownFilter('x')]).toEqual([true, true, false, false]);
  });
});
