/**
 * How main.ts reads what the environment says — kept apart from it, since
 * main.ts starts listening as soon as it is loaded, and the tests want these
 * on their own.
 */

/**
 * `1`, `true`, `yes`, `on` — however a .env file says yes; empty, `0`,
 * `false`, `no`, `off` say no. Anything else is `undefined`: the server
 * cannot tell, and says so.
 */
export function switchedOn(value: string | undefined): boolean | undefined {
  const text = (value ?? '').trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(text)) return true;
  if (['', '0', 'false', 'no', 'off'].includes(text)) return false;
  return undefined;
}

/**
 * Why the server must not start, if it must not: in production — the docker
 * image — it answers only the proxy, so without the secret that tells the
 * proxy apart, it would trust whatever reaches the port to say who is logged
 * in. Outside production (`npm start` on a laptop) no secret is needed.
 */
export function missingSecret(env: NodeJS.ProcessEnv): string | undefined {
  // The stand-in from deploy/family.fdahle.de.conf is as good as none: it is public.
  const secret = proxySecret(env);
  if (env.NODE_ENV !== 'production' || (secret && secret !== 'replace-with-the-secret')) return undefined;
  return [
    'AUTH_PROXY_SECRET is not set (or still the stand-in from deploy/), and without it anything that reaches the port could claim to be anyone.',
    'Make one with `openssl rand -hex 32`, put it into .env next to docker-compose.yml as',
    '  AUTH_PROXY_SECRET=<the value>',
    'and into the file the nginx site includes, /etc/nginx/homestack-secrets/stammbaum.conf, as',
    '  proxy_set_header X-Auth-Proxy-Secret "<the value>";',
    '(see deploy/family.fdahle.de.conf), then `docker compose up -d` and `systemctl reload nginx`.',
  ].join('\n');
}

/**
 * The secret the proxy sends along, under the same name as in the other homestack apps
 * (falling back to HOMESTACK_AUTH_PROXY_SECRET from homestack.env).
 * STAMMBAUM_PROXY_SECRET is its old name, still read until the server's .env says the new one.
 */
export function proxySecret(env: NodeJS.ProcessEnv): string | undefined {
  return env.AUTH_PROXY_SECRET || env.HOMESTACK_AUTH_PROXY_SECRET || env.STAMMBAUM_PROXY_SECRET || undefined;
}

/**
 * The logins that may use the app — the owner, as in the other homestack apps: AUTH_PROXY_USERS,
 * else HOMESTACK_AUTH_PROXY_USERS from homestack.env. Lower case; empty means everyone logged in.
 */
export function proxyUsers(env: NodeJS.ProcessEnv): string[] {
  return (env.AUTH_PROXY_USERS || env.HOMESTACK_AUTH_PROXY_USERS || '')
    .split(/[\s,]+/)
    .map((login) => login.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * A size in megabytes, as bytes: `2048` → 2 GB. Unset or empty is `fallback`;
 * anything that is no positive number is `undefined`, and the server says so.
 */
export function megabytes(value: string | undefined, fallback: number): number | undefined {
  const text = (value ?? '').trim();
  if (text === '') return fallback * 1024 * 1024;
  const number = Number(text);
  return Number.isFinite(number) && number > 0 ? Math.round(number * 1024 * 1024) : undefined;
}
