import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { linkApi, linkTokens } from '../server/link';

const TOKEN = 'a'.repeat(64);
const FAMILY = [
  '```family',
  'person anna  "Anna Berg"     born=1990-12-10 lives=Lindau photo=anna.jpg',
  'person ben   "Ben Berg"      born=1988-12-03',
  'person carl  "Carl Müller"   born=1950-12-20 died=2020-01-01 birthplace=Ulm note="secret"',
  'person dora  "Dora Straße"   born=1961-01-05 photo=dora.jpg',
  'person emil  "Emil Berg"     born=1987',
  'anna + ben married=2015-12-12',
  'carl + dora married=1980-12-08',
  '```',
  '',
].join('\n');

let dir: string;
let server: Server;
let base: string;

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'stammbaum-link-'));
  await mkdir(path.join(dir, 'photos', '.thumbs'), { recursive: true });
  await writeFile(path.join(dir, 'family.md'), FAMILY);
  await writeFile(path.join(dir, 'photos', '.thumbs', 'anna.jpg.jpg'), '');
  const link = linkApi({ dataDir: dir, tokens: [TOKEN], now: () => new Date(2026, 11, 3, 9) });
  const off = linkApi({ dataDir: dir, tokens: [] });
  server = createServer((request, response) => {
    const handled = request.headers['x-off'] ? off(request, response) : link(request, response);
    if (!handled) {
      response.statusCode = 418;
      response.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.close();
  await rm(dir, { recursive: true, force: true });
});

const ask = async (address: string, headers: Record<string, string> = { authorization: `Bearer ${TOKEN}` }) => {
  const response = await fetch(`${base}${address}`, { headers });
  return { status: response.status, body: (await response.json()) as any };
};

describe('the link for Start and Calendar', () => {
  it('takes LINK_TOKEN, or derives one from HOMESTACK_LINK_SECRET as the kit does', () => {
    expect(linkTokens({ LINK_TOKEN: 'x y' })).toEqual(['x', 'y']);
    expect(linkTokens({})).toEqual([]);
    // The same as kit/server/links.js linkToken('s', 'stammbaum')
    expect(linkTokens({ HOMESTACK_LINK_SECRET: 's' })).toEqual(['eabdc20a1a3fe4ac9b4746b793789a619cc28bd6032c77012b10ad56471b49ca']);
  });

  it('is not there without a token, and wants the right one', async () => {
    expect((await ask('/api/link/today', { 'x-off': '1', authorization: `Bearer ${TOKEN}` })).status).toBe(404);
    for (const authorization of ['', `Bearer ${'b'.repeat(64)}`, TOKEN]) {
      expect(await ask('/api/link/today', { authorization })).toEqual({ status: 401, body: { error: 'wrong_token' } });
    }
    expect((await fetch(`${base}/api/family`)).status).toBe(418);
  });

  it('today: birthdays and anniversaries of the next 14 days, of the living only', async () => {
    const { status, body } = await ask('/api/link/today?user=felix');
    expect(status).toBe(200);
    expect(body.birthdays).toEqual([
      { id: 'ben', name: 'Ben Berg', date: '2026-12-03', age: 38, path: '/#/p/ben' },
      { id: 'anna', name: 'Anna Berg', date: '2026-12-10', age: 36, path: '/#/p/anna' },
    ]);
    expect(body.anniversaries).toEqual([
      { id: 'anna+ben', names: 'Anna Berg & Ben Berg', date: '2026-12-12', years: 11, kind: 'married', path: '/#/p/anna' },
    ]);
  });

  it('calendar: a range, both ends included, across the new year', async () => {
    const { body } = await ask('/api/link/calendar?from=2026-12-10&to=2027-01-10');
    expect(body.events.map((e: any) => [e.date, e.kind, e.title, e.age ?? e.years])).toEqual([
      ['2026-12-10', 'birthday', 'Anna Berg', 36],
      ['2026-12-12', 'anniversary', 'Anna Berg & Ben Berg', 11],
      ['2027-01-05', 'birthday', 'Dora Straße', 66],
    ]);
    expect(body.events[1].partnership).toBe('married');
    for (const q of ['', 'from=2026-12-10', 'from=2026-12-10&to=2026-12-01', 'from=2026-01-01&to=2026-12-31', 'from=2026-02-30&to=2026-03-01']) {
      expect(await ask(`/api/link/calendar?${q}`)).toEqual({ status: 400, body: { error: 'bad_range' } });
    }
  });

  it('search: people, umlauts and ß folded; the small photo where there is one', async () => {
    const { body } = await ask(`/api/link/search?q=${encodeURIComponent('muller')}`);
    expect(body).toEqual({ hits: [{ id: 'carl', title: 'Carl Müller', detail: '1950–2020', path: '/#/p/carl' }], more: 0 });
    expect((await ask('/api/link/search?q=strasse')).body.hits[0].title).toBe('Dora Straße');
    const berg = (await ask('/api/link/search?q=berg')).body;
    expect(berg.hits.map((h: any) => h.id).sort()).toEqual(['anna', 'ben', 'emil']);
    expect(berg.hits.find((h: any) => h.id === 'anna')).toEqual({ id: 'anna', title: 'Anna Berg', detail: '* 1990 · Lindau', path: '/#/p/anna', image: '/thumbs/anna.jpg' });
    for (const q of ['', 'a', 'x'.repeat(101)]) {
      expect(await ask(`/api/link/search?q=${q}`)).toEqual({ status: 400, body: { error: 'bad_query' } });
    }
  });

  it('places: everyone with a place for Fernweh, where they live or else were born, and nothing more', async () => {
    const { status, body } = await ask('/api/link/places');
    expect(status).toBe(200);
    expect(body).toEqual({
      people: [
        { id: 'anna', name: 'Anna Berg', place: 'Lindau', years: '*1990', path: '/#/p/anna' },
        { id: 'carl', name: 'Carl Müller', place: 'Ulm', years: '1950–2020', path: '/#/p/carl' },
      ],
    });
    expect(JSON.stringify(body)).not.toContain('secret');
  });

  it('only reads', async () => {
    const response = await fetch(`${base}/api/link/today`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}` } });
    expect(response.status).toBe(405);
  });
});
