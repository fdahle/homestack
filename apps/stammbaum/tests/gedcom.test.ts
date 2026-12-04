import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Family } from '../src/family';
import { fromGedcom, fromGedcomDate, gedcomDate, toGedcom } from '../src/gedcom';
import { parseFamily } from '../src/parser/parse';

const FILE = [
  '# Familie Berg',
  '',
  '```family',
  'person anna "Anna Berg" sex=f born=1950-04-02 birthplace=Lindau maiden=Vogt nick=Oma note="Sagte immer \\"Moin\\""',
  'person ben  "Ben Berg"  sex=m born=1948 died=2020-11 deathplace="Bad Wörishofen" deathcause=Herzinfarkt job=Bäcker',
  'person cleo "Cleo Berg" born=1976-08-15 lives=Lissabon',
  'person dirk "Dirk Roth" sex=m',
  'anna + ben married=1975-05-19 -> cleo',
  'cleo + dirk together=2015 separated=2020',
  '```',
  '',
].join('\n');

describe('GEDCOM', () => {
  it('writes dates the way GEDCOM does, and reads them back', () => {
    expect(gedcomDate('1956-04-02')).toBe('2 APR 1956');
    expect(gedcomDate('1956-04')).toBe('APR 1956');
    expect(gedcomDate('1956')).toBe('1956');
    expect(gedcomDate('Sommer 1956')).toBe('(Sommer 1956)');
    expect(fromGedcomDate('2 APR 1956')).toBe('1956-04-02');
    expect(fromGedcomDate('APR 1956')).toBe('1956-04');
    expect(fromGedcomDate('ABT 1956')).toBe('1956');
    expect(fromGedcomDate('(Sommer 1956)')).toBe('Sommer 1956');
    expect(fromGedcomDate('BEF 1900')).toBe('BEF 1900');
  });

  it('writes people, couples and children with what both sides know', () => {
    const ged = toGedcom(new Family(parseFamily(FILE)));
    expect(ged.startsWith('0 HEAD\r\n')).toBe(true);
    expect(ged.trimEnd().endsWith('0 TRLR')).toBe(true);
    expect(ged).toContain('1 NAME Anna /Berg/\r\n2 NICK Oma\r\n1 NAME Anna /Vogt/\r\n2 TYPE birth\r\n1 SEX F\r\n1 BIRT\r\n2 DATE 2 APR 1950\r\n2 PLAC Lindau');
    expect(ged).toContain('1 DEAT\r\n2 DATE NOV 2020\r\n2 PLAC Bad Wörishofen\r\n2 CAUS Herzinfarkt\r\n1 OCCU Bäcker');
    expect(ged).toContain('1 RESI\r\n2 PLAC Lissabon');
    // The man as HUSB whatever the order written; the wedding, and the child
    expect(ged).toMatch(/0 @F1@ FAM\r\n1 HUSB @I2@\r\n1 WIFE @I1@\r\n1 MARR\r\n2 DATE 19 MAY 1975\r\n1 CHIL @I3@/);
    expect(ged).toContain('1 EVEN\r\n2 TYPE Partnership\r\n2 DATE 2015\r\n1 EVEN\r\n2 TYPE Separation\r\n2 DATE 2020');
  });

  it('reads back into a family.md that says the same', () => {
    const { markdown, people, families } = fromGedcom(toGedcom(new Family(parseFamily(FILE))), 'Familie Berg');
    expect([people, families]).toEqual([4, 2]);
    const graph = parseFamily(markdown);
    expect(graph.title).toBe('Familie Berg');
    expect(graph.warnings).toEqual([]);
    const byName = (name: string) => [...graph.people.values()].find((p) => p.name === name)!;
    expect(byName('Anna Berg')).toMatchObject({ sex: 'f', born: '1950-04-02', birthplace: 'Lindau', maiden: 'Vogt', nick: 'Oma', note: 'Sagte immer "Moin"' });
    expect(byName('Ben Berg')).toMatchObject({ died: '2020-11', deathplace: 'Bad Wörishofen', deathcause: 'Herzinfarkt', job: 'Bäcker' });
    expect(byName('Cleo Berg').lives).toBe('Lissabon');
    const [wedding, couple] = graph.unions;
    expect(wedding).toMatchObject({ married: '1975-05-19', children: [byName('Cleo Berg').id] });
    expect(couple).toMatchObject({ together: '2015', separated: '2020' });
  });

  it('reads what other programs write: CONT lines, a death without a date, a lone parent', () => {
    const ged = [
      '0 HEAD', '1 CHAR UTF-8',
      '0 @P1@ INDI', '1 NAME Maria /Huber/', '1 SEX F', '1 DEAT Y', '1 NOTE Erste Zeile', '2 CONT zweite Zeile',
      '0 @P2@ INDI', '1 NAME Sepp /Huber/', '1 BIRT', '2 DATE ABT 1920',
      '0 @F1@ FAM', '1 WIFE @P1@', '1 CHIL @P2@',
      '0 TRLR',
    ].join('\n');
    const { markdown } = fromGedcom(ged);
    const graph = parseFamily(markdown);
    const maria = [...graph.people.values()].find((p) => p.name === 'Maria Huber')!;
    expect(maria).toMatchObject({ died: '?', note: 'Erste Zeile zweite Zeile' });
    expect(graph.unions).toMatchObject([{ partners: [maria.id], children: ['sepp-huber'] }]);
    expect(graph.people.get('sepp-huber')?.born).toBe('1920');
  });

  it('round-trips the sample family without losing anyone', () => {
    const sample = readFileSync(new URL('../sample/family.md', import.meta.url), 'utf8');
    const family = new Family(parseFamily(sample));
    const back = parseFamily(fromGedcom(toGedcom(family)).markdown);
    expect(back.people.size).toBe(family.people().filter((p) => !p.stub).length);
    expect(back.unions.reduce((n, u) => n + u.children.length, 0)).toBe(family.graph.unions.reduce((n, u) => n + u.children.length, 0));
  });
});
