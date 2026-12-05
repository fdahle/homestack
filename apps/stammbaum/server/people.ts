import { createHmac } from 'node:crypto';
import type { PeopleLinks } from './api';
import { homestackApps } from './settings';

/**
 * Contacts, the homestack app for friends and colleagues: a relative who is a contact there too
 * gets "In Contacts öffnen" on their page. Stammbaum asks Contacts' GET /api/link/people over the
 * Docker network, as the kit's kit/server/links.js linkTarget does it for the other apps:
 *
 *   CONTACTS_URL and CONTACTS_LINK_TOKEN, else — with HOMESTACK_LINK_SECRET and contacts in
 *   HOMESTACK_APPS — http://contacts:3000 and the token derived from the secret.
 *
 * The page links to Contacts' address in the browser: CONTACTS_PUBLIC_URL, else its address in
 * HOMESTACK_APPS. Only names and ids reach the page; the answer is kept a few minutes, and a
 * Contacts that doesn't answer means no links, nothing more.
 */
export interface PeopleTarget {
  enabled: boolean;
  url: string;
  token: string;
  publicUrl: string | null;
}

export function peopleTarget(env: NodeJS.ProcessEnv = process.env): PeopleTarget {
  const secret = String(env.HOMESTACK_LINK_SECRET ?? '').trim();
  const listed = homestackApps(env.HOMESTACK_APPS).find((app) => app.id === 'contacts');
  const derived = !!secret && !!listed;
  const url = String(env.CONTACTS_URL || (derived ? 'http://contacts:3000' : '')).trim().replace(/\/+$/, '');
  const token = String(env.CONTACTS_LINK_TOKEN || (derived ? createHmac('sha256', secret).update('homestack-link:contacts').digest('hex') : '')).trim();
  const publicUrl = String(env.CONTACTS_PUBLIC_URL ?? '').trim().replace(/\/+$/, '') || listed?.url || null;
  return { enabled: !!url && !!token, url, token, publicUrl };
}

/** How long one answer from Contacts is used before it is asked again. */
const KEEP_MS = 5 * 60 * 1000;

/** api/people's answer: Contacts' address and its contacts that aren't archived — or nothing. */
export function peopleLinks(target: PeopleTarget, fetcher: typeof fetch = fetch): () => Promise<PeopleLinks> {
  let kept: { at: number; links: PeopleLinks } | undefined;
  const none: PeopleLinks = { url: null, people: [] };
  return async () => {
    if (!target.enabled || !target.publicUrl) return none;
    if (kept && Date.now() - kept.at < KEEP_MS) return kept.links;
    try {
      const response = await fetcher(`${target.url}/api/link/people`, {
        headers: { Authorization: `Bearer ${target.token}`, Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error(`Contacts answered ${response.status}`);
      const body = (await response.json()) as { people?: Array<{ id?: unknown; name?: unknown; archived?: unknown }> };
      const people = (body.people ?? [])
        .filter((p) => (typeof p.id === 'number' || typeof p.id === 'string') && typeof p.name === 'string' && !p.archived)
        .map((p) => ({ id: p.id as number | string, name: p.name as string }));
      kept = { at: Date.now(), links: { url: target.publicUrl, people } };
    } catch (error) {
      console.warn(`Contacts: ${(error as Error).message}`);
      // Asked again only after a while, so a Contacts that is down doesn't slow every page.
      kept = { at: Date.now(), links: none };
    }
    return kept.links;
  };
}
