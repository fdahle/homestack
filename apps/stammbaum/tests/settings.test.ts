import { describe, expect, it } from 'vitest';
import { homestackApps, megabytes, missingSecret, proxySecret, switchedOn, withFernweh } from '../server/settings';

describe('the settings the server reads', () => {
  it('takes yes however a .env file writes it', () => {
    for (const value of ['1', 'true', 'TRUE', 'yes', 'on', ' On ']) expect(switchedOn(value)).toBe(true);
    for (const value of [undefined, '', '0', 'false', 'no', 'off', 'OFF']) expect(switchedOn(value)).toBe(false);
    expect(switchedOn('maybe')).toBeUndefined();
  });

  it('will not start in production without the proxy secret, and says how to set it', () => {
    const refusal = missingSecret({ NODE_ENV: 'production' });
    expect(refusal).toContain('AUTH_PROXY_SECRET=');
    expect(refusal).toContain('proxy_set_header X-Auth-Proxy-Secret');
    expect(missingSecret({ NODE_ENV: 'production', AUTH_PROXY_SECRET: '' })).toBeDefined();
    // The stand-in from deploy/ is public, so no secret at all.
    expect(missingSecret({ NODE_ENV: 'production', AUTH_PROXY_SECRET: 'replace-with-the-secret' })).toBeDefined();
    expect(missingSecret({ NODE_ENV: 'production', AUTH_PROXY_SECRET: 'long-and-random' })).toBeUndefined();
    // The old name still counts, until the server's .env says the new one.
    expect(missingSecret({ NODE_ENV: 'production', STAMMBAUM_PROXY_SECRET: 'long-and-random' })).toBeUndefined();
    expect(proxySecret({ AUTH_PROXY_SECRET: 'new', STAMMBAUM_PROXY_SECRET: 'old' })).toBe('new');
    expect(proxySecret({ STAMMBAUM_PROXY_SECRET: 'old' })).toBe('old');
    expect(proxySecret({})).toBeUndefined();
    // `npm start` on a laptop, and the tests.
    expect(missingSecret({})).toBeUndefined();
    expect(missingSecret({ NODE_ENV: 'test' })).toBeUndefined();
  });

  it('reads the cap on photos/ in megabytes', () => {
    expect(megabytes(undefined, 2048)).toBe(2048 * 1024 * 1024);
    expect(megabytes(' ', 2048)).toBe(2048 * 1024 * 1024);
    expect(megabytes('500', 2048)).toBe(500 * 1024 * 1024);
    expect(megabytes('0.5', 2048)).toBe(512 * 1024);
    for (const value of ['0', '-1', 'lots', 'Infinity']) expect(megabytes(value, 2048)).toBeUndefined();
  });
});

describe('homestackApps', () => {
  it('reads HOMESTACK_APPS as the other apps do, leaving out what is no app or no address', () => {
    expect(homestackApps('todo=https://tasks.example.org/ ,watchlist=https://watch.example.org\n bogus=https://x.org regal=ftp://books start=nope todo=https://other.org')).toEqual([
      { id: 'todo', url: 'https://tasks.example.org' },
      { id: 'watchlist', url: 'https://watch.example.org' },
    ]);
    expect(homestackApps(undefined)).toEqual([]);
  });

  it("takes Fernweh's address from FERNWEH_URL over HOMESTACK_APPS", () => {
    const apps = homestackApps('fernweh=https://places.example.org todo=https://tasks.example.org');
    expect(withFernweh(apps, undefined)).toEqual(apps);
    expect(withFernweh(apps, 'https://map.example.org/')).toEqual([{ id: 'todo', url: 'https://tasks.example.org' }, { id: 'fernweh', url: 'https://map.example.org' }]);
    expect(withFernweh([], 'not an address')).toEqual([]);
  });
});
