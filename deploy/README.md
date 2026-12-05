# Deploy

Every push to `main` updates the server, once the checks in [CI](../.github/workflows/ci.yml) pass (the kit's copies match `kit/`, and every app that changed passes `npm test` and `npm run build`; pull requests and other branches get the same checks). Then the [Deploy workflow](../.github/workflows/deploy.yml) logs in over SSH with a key that can do exactly one thing, start `homestack-deploy.service`. The server then fetches this repository itself, fast-forwards its checkout and rebuilds only the apps whose folder changed. If a build fails, the old version keeps running and the workflow run turns red.

GitHub never gets a shell or Docker on the server: a leaked key could only start a deploy of what is already on GitHub.

## Server setup

One checkout for all apps, owned by a normal user (git runs as that user, docker as root):

```sh
git clone https://github.com/fdahle/homestack.git /srv/docker/homestack
```

In each app's folder (`apps/<app>/`), put what belongs to your server only. Git ignores all of it:

- `.env`: the app's settings (see its `.env.example`). If the app ran before from a folder with another name, add `COMPOSE_PROJECT_NAME=<old folder name>` so Docker keeps using the same volumes and container names.
- `docker-compose.override.yml`: changes to the app's `docker-compose.yml` for your server (limits, volumes, ports). Compose reads it on its own.
- the app's data folder, where it has one.

Then, as root:

```sh
install -m 755 deploy/homestack-deploy /usr/local/sbin/
install -m 644 deploy/homestack-deploy.service /etc/systemd/system/
install -m 600 deploy/homestack-deploy.conf.example /etc/homestack-deploy.conf   # list your apps in APPS
systemctl daemon-reload
homestack-deploy --all

# A user that may only start the deploy
useradd --system --create-home --shell /bin/sh ghdeploy
usermod -p '*' ghdeploy   # no password, but not "locked": with UsePAM no, sshd refuses locked accounts even with a key
echo 'ghdeploy ALL=(root) NOPASSWD: /usr/bin/systemctl start homestack-deploy.service' > /etc/sudoers.d/homestack-deploy
chmod 440 /etc/sudoers.d/homestack-deploy
install -d -m 755 -o root ~ghdeploy/.ssh
# One line, with the public half of the key below:
# restrict,command="sudo -n /usr/bin/systemctl start homestack-deploy.service" ssh-ed25519 AAAA... github-actions
nano ~ghdeploy/.ssh/authorized_keys
```

The script is copied rather than run from the checkout, so a push can't change what runs as root. After changing it here, install it again.

## GitHub

Make a key pair just for this (`ssh-keygen -t ed25519 -N '' -f deploy-key`). The public half goes into `authorized_keys` above. Then add four repository secrets (Settings → Secrets and variables → Actions):

| Secret | Value |
|---|---|
| `DEPLOY_SSH_KEY` | the private half (`deploy-key`), then delete the file |
| `DEPLOY_KNOWN_HOSTS` | `ssh-keyscan -p <port> <host>`, checked against the server's own host keys |
| `DEPLOY_HOST` | the server's address |
| `DEPLOY_PORT` | its SSH port |

## Once: the apps moved into apps/

The apps used to sit at the top of the repository; now they're in `apps/`, the design kit is `kit/`, and Flimmer, Zettel, Haken and Leute are called Watchlist, Notizbuch, To-do and Stammtisch. After the push with that change, the installed deploy script can't find the apps and leaves the running containers alone. Then, on the server:

```sh
git -C /srv/docker/homestack pull                    # as the checkout's owner
sudo sh /srv/docker/homestack/deploy/move-to-apps.sh
```

It moves each app's `.env`, `docker-compose.override.yml` and data folder (Fernweh's and Stammbaum's `data/`, after stopping them) into `apps/<app>/`, renames the four apps in `APPS`, installs the new deploy script and rebuilds everything.

Stammtisch and Watchlist drop their old names in Docker too. The script stops and removes the old containers (Docker projects `bande` and `flimmer`) and copies their volumes into new ones, `stammtisch_stammtisch-data` and `watchlist_watchlist-data`, renaming `bande.db` and `flimmer.db` on the way. The old volumes stay as a backup: `docker volume rm bande_bande-data flimmer_flimmer-data` once everything works. It also renames the nginx secret `leute.conf` to `stammtisch.conf` (and the include in the installed site config), `LEUTE_…` to `STAMMTISCH_…` in Fernweh's `.env`, and the service `leute` to `stammtisch` in the `docker-compose.override.yml` files. The login cookies have new names, so you log in once more; Stammtisch's calendar events get new ids. Fernweh renames its own database columns when it starts.

The old Zettel's containers stop, because Notizbuch uses its port; its CouchDB volume stays until you remove it. In Notizbuch's `.env`, `ADMIN_USERNAME` is now called `ADMIN_USER`.

The nginx configs only changed in their comments and Stammtisch's secret file name (which the script fixes in the installed copy); the ports are the same.

## Day to day

- `journalctl -u homestack-deploy` shows what was deployed and why something failed.
- Re-run a failed workflow on GitHub to try the same commit again, or run `homestack-deploy --all` on the server to rebuild every app (after a base image update, for example).
- nginx configs (each app's `deploy/`) aren't applied automatically. Copy them yourself when they change. Regal and Stapel need the camera for their scanners and include `security-headers-camera.conf` instead of the server's `security-headers.conf`; install it once: `install -m 644 deploy/nginx/security-headers-camera.conf /etc/nginx/snippets/`.
- Compression for all sites, once: `install -m 644 deploy/nginx/gzip.conf /etc/nginx/conf.d/homestack-gzip.conf` ([gzip.conf](nginx/gzip.conf) says what to do if `nginx -t` complains). The apps don't compress their answers themselves.
- Stammbaum, once: its secret now has the same names as in the other apps, and its nginx config the same kind of file name. The server still takes the old names, so the order doesn't matter:

  ```sh
  sed -i 's/^STAMMBAUM_PROXY_SECRET=/AUTH_PROXY_SECRET=/' /srv/docker/homestack/apps/stammbaum/.env
  sed -i 's/X-Stammbaum-Proxy/X-Auth-Proxy-Secret/' /etc/nginx/homestack-secrets/stammbaum.conf
  rm /etc/nginx/sites-enabled/nginx-stammbaum.conf /etc/nginx/sites-available/nginx-stammbaum.conf
  cp /srv/docker/homestack/apps/stammbaum/deploy/family.fdahle.de.conf /etc/nginx/sites-available/
  ln -s /etc/nginx/sites-available/family.fdahle.de.conf /etc/nginx/sites-enabled/
  nginx -t && systemctl reload nginx
  cd /srv/docker/homestack/apps/stammbaum && docker compose up -d
  ```
- The apps that answer other apps (`/api/link/…`: Calendar, To-do, Notizbuch, Contacts, Fernweh, Watchlist, Regal, Stapel, Checkpoint, Backlog, Puls) do so only over the Docker network; their nginx configs answer `/api/link/` from outside with a 404.

## One login for all apps

Authelia's session cookie is set for `fdahle.de`, so it covers every subdomain: log in once and every app behind it knows you. With "remember me" the login lasts 30 days (`remember_me` in [authelia.yml](authelia.yml)); every app asks for the second factor, once per login (not every time).

Every personal app keeps **one library for you alone** (no multi-user accounts inside the apps). Exceptions stay strictly isolated:

- **Read-only sharing:** Fernweh's secret share links (`/share/…`, optional password & expiry) and Stammbaum's (`/share/…`, made and deleted on its settings page) work without an Authelia account.
- **Standalone / GitHub use:** If someone runs an app on its own without Authelia, leaving the proxy secret empty enables its built-in single-owner `ADMIN_USER` / `ADMIN_PASSWORD` login.
- **Someone else wanting their own comic collection (Stapel):** Run a second Stapel container with its own port, data volume, subdomain (e.g. `comics-papa.fdahle.de`), Authelia rule (`subject: 'user:papa'`) and `AUTH_PROXY_USERS=papa` in its `.env`.

**Server, once:**

1. Merge [authelia.yml](authelia.yml) into Authelia's configuration (adjust the domains marked "yours") and put yourself into the `admin` group. Restart Authelia.
2. `install -m 644 deploy/nginx/homestack-authelia.conf /etc/nginx/snippets/` (next to Authelia's own `authelia-location.conf` and `authelia-authrequest.conf`).
3. Give **every app its own** proxy secret, in its `.env` and in an nginx file of its own, and say once in `homestack.env` who may come in. Not one secret for all: the apps reach each other over the Docker network, so with a shared secret one broken app could speak for you to all the others.

```sh
install -d -m 750 -o root -g www-data /etc/nginx/homestack-secrets
grep -q '^HOMESTACK_AUTH_PROXY_USERS=' /srv/docker/homestack/homestack.env || echo 'HOMESTACK_AUTH_PROXY_USERS=felix' >> /srv/docker/homestack/homestack.env
for app in backlog checkpoint fernweh notizbuch puls regal stammbaum contacts stapel start calendar todo watchlist; do
  secret=$(openssl rand -hex 32)
  env=/srv/docker/homestack/apps/$app/.env
  touch "$env" && sed -i '/^AUTH_PROXY_SECRET=/d; /^STAMMBAUM_PROXY_SECRET=/d' "$env"
  echo "AUTH_PROXY_SECRET=$secret" >> "$env"
  echo "proxy_set_header X-Auth-Proxy-Secret \"$secret\";" > /etc/nginx/homestack-secrets/$app.conf
  chown root:www-data /etc/nginx/homestack-secrets/$app.conf && chmod 640 /etc/nginx/homestack-secrets/$app.conf
done
sed -i '/^HOMESTACK_AUTH_PROXY_SECRET=/d' /srv/docker/homestack/homestack.env   # no shared one any more
```

   Run it for the apps you have, then do step 4 right away: until nginx sends an app's new secret and the app has restarted with it, that app answers 403.
4. Copy each app's nginx config from `apps/<app>/deploy/*.conf` into `/etc/nginx/sites-available/`, `nginx -t && systemctl reload nginx`, and run `homestack-deploy --all` (or `docker compose up -d` per app) so every container picks up `homestack.env`.

Each app's site in `apps/<app>/deploy/` includes `/etc/nginx/homestack-secrets/<app>.conf`. An app's own `AUTH_PROXY_SECRET` and `AUTH_PROXY_USERS` in `apps/<app>/.env` win over `HOMESTACK_AUTH_PROXY_SECRET` / `HOMESTACK_AUTH_PROXY_USERS` in `homestack.env`; the shared secret still works for a quick try, but isn't what to run. `AUTH_PROXY_USERS` must be set (here once, as `HOMESTACK_AUTH_PROXY_USERS`): left empty, an app behind the proxy lets nobody in and says so in its log; `*` lets in everyone Authelia lets through.

With the proxy secret set, the app has no login page of its own: it takes the user from Authelia, restricts access to `HOMESTACK_AUTH_PROXY_USERS` / `AUTH_PROXY_USERS` even if an Authelia rule is too wide, and keeps all your existing data across the switch (every app is single-library, including To-do, Notizbuch and Stapel). When the Authelia login runs out, the app reloads itself and lands on Authelia's login page.

**Where each app stands:**

| App | Login & sharing |
|---|---|
| Start, Contacts, To-do, Notizbuch, Fernweh, Calendar | Behind Authelia with a second factor (`group:admin`, plus `HOMESTACK_AUTH_PROXY_USERS=felix`). Bypass rules for `/ics/` (Contacts, To-do, Calendar) and `/share/` (Fernweh read-only share links). Notizbuch and To-do open offline with the session they last saw |
| Watchlist, Checkpoint, Regal, Stapel, Backlog | Behind Authelia with a second factor (`group:admin`, plus `HOMESTACK_AUTH_PROXY_USERS=felix`). All single-library; any app can also run standalone with `ADMIN_USER` / `ADMIN_PASSWORD` |
| Stammbaum | Behind Authelia with a second factor (`group:admin`, plus `HOMESTACK_AUTH_PROXY_USERS=felix`). Relatives get read-only share links (`/share/…`, a bypass rule in `apps/stammbaum/deploy/authelia.yml`) instead of accounts |

## Which apps you run

Each app links only to the apps it knows of: an app switcher in the settings, Notizbuch's *Als Aufgabe* and To-do's *Als Notiz* ([kit](../kit/README.md#the-other-apps)). List them once, for all apps, in `homestack.env` at the top of the checkout (ignored by git):

```sh
cp /srv/docker/homestack/homestack.env.example /srv/docker/homestack/homestack.env
nano /srv/docker/homestack/homestack.env      # your apps and their addresses; leave out what you don't run
```

Every app's `docker-compose.yml` reads it, if it's there. After changing it, `homestack-deploy --all` (or `docker compose up -d` in each app) so the containers get the new list. Nothing here needs a token or the shared network: the browser opens the other app, and that app's own login applies.

## Apps that talk to each other

Some apps fetch data from each other directly, container to container, never through nginx or Authelia. They meet on a shared Docker network, `homestack`, which `homestack-deploy` creates when it's missing (by hand: `docker network create homestack`).

Each app that takes part joins it in its `docker-compose.override.yml` (next to its `docker-compose.yml`, ignored by git):

```yaml
services:
  contacts:           # the service name from the app's docker-compose.yml (Fernweh's is `app`)
    networks: [default, homestack]
networks:
  homestack:
    external: true
```

The override stays the app's own, so an app also runs on its own, without the network.

The apps then reach each other by container name, e.g. `http://contacts:3000`, each with a secret token. **The simple way: one secret for all links**, in `homestack.env`:

```sh
HOMESTACK_LINK_SECRET=<openssl rand -hex 32>
```

Every app derives the token it is asked with from it, and an app listed in `HOMESTACK_APPS` is asked at `http://<app>:3000`. That's all: every link in the table below works, and a new app is linked once it's in `HOMESTACK_APPS` and on the network. An app's own settings from the table still win over the secret.

**Or a token per link**, set by hand as in the table: each app that asks has its own token, which the asked app lists in its `LINK_TOKEN` (several separated by spaces), so one can be replaced without the others ([kit](../kit/README.md#the-other-apps)). Mix the two only per app: an app with its own `LINK_TOKEN` takes only those tokens, not the one from the secret. `node try.mjs todo people` links them locally with fresh tokens.

| Link | Settings, without `HOMESTACK_LINK_SECRET` |
|---|---|
| To-do offers your contacts from Contacts for `@Anna`; a person's page in Contacts lists their tasks | To-do: `CONTACTS_URL=http://contacts:3000`, `CONTACTS_LINK_TOKEN=<A>`, `LINK_TOKEN=<B>`. Contacts: `LINK_TOKEN=<Fernweh's> <A>`, `TODO_URL=http://todo:3000`, `TODO_LINK_TOKEN=<B>` ([Contacts' README](../apps/contacts/README.md#to-do)) |
| Calendar shows due tasks from To-do, plans and birthdays from Contacts, the family's birthdays and anniversaries from Stammbaum, trips and planned places from Fernweh, new episodes from Watchlist and game releases from Checkpoint in its calendar, and makes notes on meetings in Notizbuch | Calendar: `TODO_LINK_TOKEN`, `CONTACTS_LINK_TOKEN`, `STAMMBAUM_LINK_TOKEN`, `FERNWEH_LINK_TOKEN`, `WATCHLIST_LINK_TOKEN`, `CHECKPOINT_LINK_TOKEN`, `NOTIZBUCH_LINK_TOKEN`, each also in that app's `LINK_TOKEN`; the addresses default to `http://<app>:3000`. All eight join the network ([Calendar's README](../apps/calendar/README.md#how-it-asks-the-apps)) |
| Start's *Heute* asks Calendar, To-do, Notizbuch, Contacts, Stammbaum, Fernweh, Watchlist, Regal, Stapel, Checkpoint, Backlog and Puls what's on; it also writes: meals, habits and weight in Puls, new tasks and ticks in To-do, new notes in Notizbuch, read in Backlog and Stapel, episodes seen in Watchlist | Per app: a token in that app's `LINK_TOKEN` and the same in Start's `<APP>_LINK_TOKEN` (`CALENDAR_`, `TODO_`, `NOTIZBUCH_`, `CONTACTS_`, `STAMMBAUM_`, `FERNWEH_`, `WATCHLIST_`, `REGAL_`, `STAPEL_`, `CHECKPOINT_`, `BACKLOG_`, `PULS_`); the addresses default to `http://<app>:3000`. All thirteen join the network (Stammbaum's service is called `web`) ([Start's README](../apps/start/README.md#how-heute-gets-its-data)) |
| Regal (lent to, recommended by), Watchlist (watched with, recommended by) and Checkpoint (played with, recommended by) offer your contacts from Contacts | Each of them: `CONTACTS_URL=http://contacts:3000`, `CONTACTS_LINK_TOKEN`, also in Contacts' `LINK_TOKEN` |
| Fernweh places your contacts' addresses from Contacts on the map (collection "Freunde"); "Auf der Karte" in Contacts, "Open in Contacts" in Fernweh | Contacts: `LINK_TOKEN`. Fernweh: `CONTACTS_URL=http://contacts:3000`, `CONTACTS_LINK_TOKEN` (the same token). The links between them take the addresses from `homestack.env` (or `FERNWEH_URL` / `CONTACTS_PUBLIC_URL`) |
