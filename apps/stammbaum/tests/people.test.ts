import { describe, expect, it } from 'vitest';
import { peopleLinks, peopleTarget } from '../server/people';

describe('Contacts, for "In Contacts öffnen"', () => {
  it('is asked as the kit asks it: its own address and token, or the shared secret and HOMESTACK_APPS', () => {
    expect(peopleTarget({}).enabled).toBe(false);
    const own = peopleTarget({ CONTACTS_URL: 'http://contacts:3000/', CONTACTS_LINK_TOKEN: 't', CONTACTS_PUBLIC_URL: 'https://contacts.example.org/' });
    expect(own).toEqual({ enabled: true, url: 'http://contacts:3000', token: 't', publicUrl: 'https://contacts.example.org' });
    const shared = peopleTarget({ HOMESTACK_LINK_SECRET: 's', HOMESTACK_APPS: 'contacts=https://contacts.example.org' });
    // The same as kit/server/links.js linkToken('s', 'people')
    expect(shared).toMatchObject({ enabled: true, url: 'http://contacts:3000', publicUrl: 'https://contacts.example.org' });
    expect(shared.token).toMatch(/^[0-9a-f]{64}$/);
    expect(peopleTarget({ HOMESTACK_LINK_SECRET: 's' }).enabled).toBe(false);
  });

  it('gives names and ids of the contacts not archived, keeps them a while, and nothing when Contacts fails', async () => {
    const target = peopleTarget({ CONTACTS_URL: 'http://contacts:3000', CONTACTS_LINK_TOKEN: 't', CONTACTS_PUBLIC_URL: 'https://contacts.example.org' });
    let asked = 0;
    const fetcher = (async (url: string, init: RequestInit) => {
      asked++;
      expect(url).toBe('http://contacts:3000/api/link/people');
      expect((init.headers as Record<string, string>).Authorization).toBe('Bearer t');
      return new Response(JSON.stringify({ people: [
        { id: 1, name: 'Anna Berg', city: 'Lindau', address: 'Secret 1', archived: false },
        { id: 2, name: 'Old Friend', archived: true },
      ] }));
    }) as typeof fetch;
    const links = peopleLinks(target, fetcher);
    expect(await links()).toEqual({ url: 'https://contacts.example.org', people: [{ id: 1, name: 'Anna Berg' }] });
    await links();
    expect(asked).toBe(1);

    const failing = peopleLinks(target, (async () => new Response('', { status: 401 })) as typeof fetch);
    expect(await failing()).toEqual({ url: null, people: [] });
  });
});
