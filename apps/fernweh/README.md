# Fernweh

A personal map bookmarking app. Save places, organise them into categories and collections, plan trips, and share views with others via share links.

Built for my own use — but feel free to use it, fork it, or adapt it however you like. Part of the homestack apps: it wears their look (the [design kit](../../kit/README.md)'s colours, type and icon style, in Fernweh's plum), can sign in through their shared Authelia login, and shows your contacts from [Contacts](../contacts/) on the map.

---

## Features

- Add markers to a map with labels, descriptions, photos, ratings, favorites, websites and more; move them by dragging
- **Own photos** — take or pick a photo for a place; it is made smaller in the browser (1600 px) and kept on your server ([below](#data-persistence)), and a share link shows it too
- **Wishlist** — give places a planned date; favorites and planned places get their own lists
- Organise markers into **categories** (by type) and **collections** (by trip or theme)
- **Trip mode** — order stops, draw walking/cycling/driving routes via OSRM or OpenRouteService, see distance and travel time, export as GPX; **Shortest order** sorts the stops (the first stays), each leg shows its distance and stops with a date are grouped by day
- **Track as a trip** — import a GPX or KML track (from Komoot, Strava, a watch…) under Settings → Import: it becomes a trip with its start and end and the way in between
- **Persons** — associate places with people and store their addresses
- **Your contacts** — your friends, colleagues and family and where they live, imported from [Contacts](#from-contacts) (called People, and Stammtisch before that) and kept up to date
- **Family from Stammbaum** — where your relatives lived, as small brown dots on the map, from [Stammbaum](#family-from-stammbaum); switched on in the settings
- **On Start** — trips coming up and places you planned show on [Start](../start/)'s *Heute* ([below](#on-start))
- **Share links** — share a filtered view (read-only, including trip routes) with optional password and expiry
- Save places found on the map with their website and Wikipedia image
- **Add from Google Maps** — paste a place's "Share" link into the search bar (or, on Android, share it straight to the installed app); it opens at that spot with Google's name, matched to the OpenStreetMap place when there is one
- Search across names, notes, addresses and groups (accent-insensitive); `/?q=<text>` opens the map with that search
- **Stats** — countries, places visited per year, categories and collections; a tap shows those places on the map
- **Duplicate places** — Settings → Duplicate places finds places saved twice (within 30 m, or 300 m with the same name) to delete one or keep both
- **Trash** — deleted markers can be undone or restored for 30 days
- Import places from Google Maps (saved-list CSV, Takeout "Saved Places.json"), Google My Maps / Google Earth (KML, KMZ; folders can become collections or categories), GPX waypoints and GeoJSON, or from a Fernweh JSON export; export/backup to JSON or download the full database; export all places, a collection or a category as GeoJSON, KML or GPX for other map apps
- **Offline** — the places, collections and trip routes last seen stay readable without a connection (with a note at the top; changes need the connection back); signing out clears them
- Installable on phones (PWA); "locate me"; sign out of all devices; light and dark follow the system (or pick one in Settings → Appearance)
- Self-hosted, one map: the homestack login (an account per person, from the [design kit](../../kit/README.md#login)), its own accounts or behind Authelia

## Tech stack

- **Backend:** Node.js 24, Express 5, SQLite (built-in `node:sqlite`)
- **Frontend:** Vue 3, Pinia, Leaflet; colours and sizes from the homestack kit (`web/src/kit/tokens.css`, Fernweh's own in `web/src/theme.css`)
- **Auth:** the homestack design kit's accounts (`server/accounts.js`: scrypt, a signed HttpOnly cookie), or the homestack login proxy (`AUTH_PROXY_SECRET`)
- **Build:** Vite (`web/` → `dist/`), Docker (deployment)
- **Folders**, as in every homestack app: `server/` (the API, which also sends the built frontend), `web/` (Vue), `shared/` (what both use: dates, marker fields), `scripts/`, one `package.json`

---

## Self-hosting

### Requirements

- Docker + Docker Compose
- A reverse proxy handling HTTPS (nginx, Caddy, etc.). HTTPS is required: in production the sign-in cookie is `Secure` and the app sends HSTS and `upgrade-insecure-requests`, so over plain HTTP you cannot sign in and the page's assets fail to load.

### Setup

```bash
git clone https://github.com/your-username/mapMarker.git
cd mapMarker

# Your account
cp .env.example .env    # set ADMIN_USER and ADMIN_PASSWORD

# The container runs as uid 1000 and needs to write the database here
mkdir -p data && sudo chown 1000:1000 data

# Build and start
docker compose up -d
```

Then open the app through your proxy and sign in with `ADMIN_USER` and `ADMIN_PASSWORD`: the first start makes that account, like in every homestack app. Without `ADMIN_PASSWORD` there is no account and nobody can sign in (the log says so); [the password command](#forgotten-password) makes one from the shell too.

**From a Fernweh before the homestack login** (one password, chosen on the first visit): your password stays, and now goes with a user name, `ADMIN_USER` (default `admin`). The first sign-in checks it the old way (bcrypt) and stores it the kit's way. Everyone is signed out once by the update, and `SESSION_SECRET` is no longer needed.

If the log says `Cannot open the database`, the `data` directory is not writable by uid 1000 (Docker creates a missing one as root): run `sudo chown -R 1000:1000 data` and start again.

The app listens on port **3063**, bound to `127.0.0.1` so it is only reachable through the reverse proxy on the same host. Point your reverse proxy at `localhost:3063`.

If your proxy runs elsewhere (another host or container), set `BIND_ADDRESS` in `.env` and make sure `TRUST_PROXY` matches the number of proxies in front of the app. Never expose the port directly while `TRUST_PROXY` is set: clients could then fake their IP address and bypass the sign-in rate limit.

### nginx

[deploy/places.fdahle.de.conf](deploy/places.fdahle.de.conf) is the configuration behind the homestack Authelia login (see [below](#sign-in-through-the-homestack-login)). Without Authelia, a plain one:

```nginx
server {
    listen 443 ssl;
    server_name your-domain.example;

    location / {
        proxy_pass http://localhost:3063;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    # The app does not compress responses itself.
    gzip on;
    gzip_types text/css application/javascript application/json image/svg+xml;
}
```

### Sign in through the homestack login

Behind Authelia (see [deploy/README.md](../../deploy/README.md#one-login-for-all-apps)), Fernweh doesn't ask for its own password: nginx asks Authelia, then passes the user in `Remote-User` together with a shared secret in `X-Auth-Proxy-Secret`.

```sh
secret=$(openssl rand -hex 32)
echo "AUTH_PROXY_SECRET=$secret" >> /srv/docker/homestack/apps/fernweh/.env
echo "proxy_set_header X-Auth-Proxy-Secret \"$secret\";" > /etc/nginx/homestack-secrets/fernweh.conf
chmod 640 /etc/nginx/homestack-secrets/fernweh.conf
cp apps/fernweh/deploy/places.fdahle.de.conf /etc/nginx/sites-available/
nginx -t && systemctl reload nginx
cd /srv/docker/homestack/apps/fernweh && docker compose up -d
```

With `AUTH_PROXY_SECRET` set, the API trusts `Remote-User` only together with the right secret (compared in constant time) and makes an account for each person the first time (the design kit's login). Fernweh keeps one map: list the logins that may use it in `AUTH_PROXY_USERS` (for example `AUTH_PROXY_USERS=felix`, comma-separated, any case), and others get a 403. `*` shares it with everyone Authelia lets through; left empty, nobody gets in. Every other request to the API gets a 403, a session cookie alone included. The login page, signing out and the password change disappear (Settings → Account says you're signed in through the server's login). When the Authelia login runs out, the app reloads itself (at most once a minute) and lands on Authelia's login page. Shared map views stay public: Authelia must let `/share/…`, `/api/public/share/…`, the built files under `/assets/`, and the icons, `manifest.webmanifest`, `sw.js` and `theme-init.js` through without a login (a bypass rule for places.fdahle.de in [deploy/authelia.yml](../../deploy/authelia.yml)). Your places and the accounts stay; leave `AUTH_PROXY_SECRET` empty again and Fernweh asks for a user name and password as before.

### From Contacts

With [Contacts](../contacts/README.md#fernweh-and-stammbaum) (the homestack contacts app, called People, and Stammtisch before that) on the same server, Fernweh imports your contacts and their addresses, one way: Contacts is where you keep them, Fernweh shows them on the map.

1. In Contacts' `.env` set `LINK_TOKEN` (`openssl rand -hex 32`), the same value here as `CONTACTS_LINK_TOKEN`. With `HOMESTACK_LINK_SECRET` in homestack.env and Contacts listed in `HOMESTACK_APPS`, both sides derive it and you set nothing here.
2. Fernweh reaches Contacts over the shared Docker network `homestack` (`docker network create homestack` once; Contacts joins it as described in its README). Put a `docker-compose.override.yml` next to Fernweh's `docker-compose.yml`:

   ```yaml
   services:
     app:
       networks: [default, homestack]
   networks:
     homestack:
       external: true
   ```

3. In Fernweh's `.env`: `CONTACTS_URL=http://contacts:3000` and `CONTACTS_LINK_TOKEN=…`. The links to Contacts take its address from `HOMESTACK_APPS` ([kit](../../kit/README.md#the-other-apps)), or from `CONTACTS_PUBLIC_URL=https://contacts.fdahle.de`. Then `docker compose up -d`. The older names `STAMMTISCH_URL`, `STAMMTISCH_LINK_TOKEN`, `STAMMTISCH_PUBLIC_URL` and `STAMMTISCH_SYNC_HOURS` still work, each where its `CONTACTS_*` one is empty.

Without `CONTACTS_URL` and `CONTACTS_LINK_TOKEN` (or the shared secret) none of this is there. With them, the sync runs at start, every `CONTACTS_SYNC_HOURS` (6), and from **Settings → Contacts → Sync now**, which also shows the last result (added, linked, moved, unchanged, gone, addresses not found, errors). The rules:

- Every contact in Contacts who isn't archived and has an address or a city becomes a person here, named as in Contacts. A person with the same name (ignoring case) who isn't linked yet is linked instead of duplicated, and keeps their address pin if they have one.
- The address (or the city when there is none) is looked up with OpenStreetMap's Nominatim, from the server: one request a second, cached by the address text. It becomes the person's address pin, in the collection **Freunde** (made when needed; rename it as you like, Fernweh keeps using it). An address Nominatim doesn't know leaves the person without a pin and is listed in the result (and asked again after a month).
- A pin moves only when the address changes in Contacts, so a pin you moved by hand stays where you put it. Your label, notes, categories and everything else you edit here stay too; only the name follows Contacts. A pin that is also another person's address isn't moved: the contact gets a new one.
- Nothing is deleted because of Contacts: a contact who is gone or archived there stays here, marked as no longer linked (and named in the result). A person you delete here isn't imported again.
- A linked person has **Open in Contacts** (in the person's list on the map, the person editor, and on their address pin). Contacts' *Auf der Karte* links to `/?people=<id>` (`/?stammtisch=<id>` from before still works), which opens Fernweh at that contact's pin (after signing in). An event's place in Contacts links to `/?q=<place>`, which searches for it here.

Inside Fernweh the link keeps its older name: the `stammtisch_*` columns of persons and the backups' `stammtisch` entry.

### Family from Stammbaum

[Stammbaum](../stammbaum/), the family tree, can show where your relatives lived. Fernweh asks `GET /api/link/places` there server to server (the token from `HOMESTACK_LINK_SECRET` when Stammbaum is in `HOMESTACK_APPS`, or `STAMMBAUM_URL` and `STAMMBAUM_LINK_TOKEN`, one of Stammbaum's `LINK_TOKEN` values) and gets each relative's name, years and place as written in the family file. Fernweh looks the places up with Nominatim (cached, one a second, so a big family takes a few minutes the first time; the dots fill in meanwhile) and asks Stammbaum again at most every 10 minutes.

When Stammbaum is linked, **Settings → Family from Stammbaum** (this device) puts the relatives on the map as small brown dots, one per place, each with the people who lived there and a link back to Stammbaum (its address from `HOMESTACK_APPS`, or `STAMMBAUM_PUBLIC_URL`). They are a layer, not places of your own: nothing is saved, shared, exported or backed up.

### On Start

[Start](../start/), the homestack home page, asks `GET /api/link/today` server to server over the shared Docker network, with the token from `HOMESTACK_LINK_SECRET` (or `LINK_TOKEN` here, the same as Start's `FERNWEH_LINK_TOKEN`). The answer: collections with dates that are on now or start within 60 days (name, dates, number of places), and places with a planned date from a week ago to 30 days ahead that you haven't visited (name, date, address). No notes, photos or coordinates. [Calendar](../calendar/), the calendar, asks `GET /api/link/calendar?from=…&to=…` the same way (at most 120 days) and gets the trips and planned places in that range. Start links to them as `/?collection=<id>` (the trip's places as the filter, fitted on the map) and `/?marker=<id>` (the place opens). nginx answers `/api/link/` from outside with a 404.

Start's search field asks `GET /api/link/search?q=…` (2 to 100 characters) the same way and gets at most 6 collections and places that have the words, case, accents and umlauts aside: collections by name (with their dates; a trip when it has some) and places by name or address (with the address, or the country), each with the same `/?collection=` or `/?marker=` link, and `more` counts the rest. Deleted places are not found.

### Data persistence

The SQLite database is stored in `./data/mapper.db` (mounted as a Docker volume). For a live backup, use Settings → Export → Backup (restore it under Settings → Import). JSON backups include markers, categories, collections, persons, and trip routes; they exclude the account, share links, own photos and browser preferences. Restoring keeps the IDs of places, collections, categories and persons, so bookmarked `/?marker=` and `/?collection=` links keep working; share links are revoked (the backup may come from another copy, where the same IDs are other places) and the trash is emptied.

Own photos are files in `data/photos/` (or `PHOTO_DIR`); copy the `data` directory to keep them. A photo no place uses any more (nor one in the trash) is removed after a day.

For a complete database backup including the account and share links, use Settings → Export → "Download database" (a consistent snapshot taken while the app runs), or stop the app (`docker compose stop`) and copy the entire `data` directory (including any SQLite WAL files). Do not copy just the main database file while the app is writing to it. To restore a database file, stop the app, replace `data/mapper.db` (and delete any `mapper.db-wal`/`mapper.db-shm`), then start it again.

### Forgotten password

```bash
docker compose exec app node server/reset-password.js [user name]
```

It asks for a new password (typed input is hidden), stores it and signs out every device of that account; an account that isn't there yet is made. Without a name it takes the only account, else `ADMIN_USER`. Markers and all other data stay. To script it: `printf '%s
' 'new password' | docker compose exec -T app node server/reset-password.js felix`.

### Updates

```bash
git pull
docker compose up -d --build
```

---

## Configuration

| Variable | Required | Description |
|---|---|---|
| `ADMIN_USER` / `ADMIN_PASSWORD` | Yes, without Authelia | Your account, made on the first start when there is none (`ADMIN_USER` default: `admin`; it also names the account an older Fernweh's password goes to) |
| `PORT` | No | Port the app listens on without Docker, and the host port docker-compose publishes (default: `3063`; inside the container always 3000) |
| `NODE_ENV` | No | Set to `production` in production (HSTS, shorter error logs). The session cookie is Secure whenever the request came over HTTPS (nginx's `X-Forwarded-Proto`) |
| `BIND_ADDRESS` | No | Host address docker-compose publishes the port on (default: `127.0.0.1`) |
| `TRUST_PROXY` | No | Number of reverse proxies in front of the app, `false` when there is none, or a list of proxy addresses such as `loopback, 10.0.0.0/8` (default: `false`; docker-compose sets `1`) |
| `DATA_DIR` | No | Folder of the database, `mapper.db` (default: `data/` next to `server/`; in Docker `/app/data`, which is `./data` on the host) |
| `MAPPER_DB_PATH` | No | The SQLite file itself, instead of `DATA_DIR` (named after Fernweh's earlier name) |
| `AUTH_PROXY_SECRET` | No | Sign in through the homestack login (Authelia) instead of the password: the secret nginx sends in `X-Auth-Proxy-Secret` ([above](#sign-in-through-the-homestack-login)) |
| `AUTH_PROXY_USERS` | No | With `AUTH_PROXY_SECRET`: the logins that may use Fernweh, comma-separated, any case (`*`: everyone Authelia lets through; empty: nobody) |
| `CONTACTS_URL` | No | Contacts' address server to server, normally `http://contacts:3000` over the `homestack` network ([above](#from-contacts)); `STAMMTISCH_URL` still works |
| `CONTACTS_LINK_TOKEN` | No | The secret Contacts' link API expects (`LINK_TOKEN` there); `STAMMTISCH_LINK_TOKEN` still works |
| `LINK_TOKEN` | No | Start's token for its *Heute* ([On Start](#on-start)); with `HOMESTACK_LINK_SECRET` not needed. Unset: `/api/link/` answers 404 |
| `CONTACTS_PUBLIC_URL` | No | Contacts' address in the browser, e.g. `https://contacts.fdahle.de`, for "Open in Contacts" (default: its address in `HOMESTACK_APPS`); `STAMMTISCH_PUBLIC_URL` still works |
| `CONTACTS_SYNC_HOURS` | No | Hours between syncs with Contacts (default: `6`); `STAMMTISCH_SYNC_HOURS` still works |
| `PHOTO_DIR` | No | Folder of the own photos (default: `photos/` next to the database) |
| `STAMMBAUM_URL` / `STAMMBAUM_LINK_TOKEN` | No | Stammbaum's address server to server and one of its `LINK_TOKEN` values ([above](#family-from-stammbaum)); with `HOMESTACK_LINK_SECRET` not needed |
| `STAMMBAUM_PUBLIC_URL` | No | Stammbaum's address in the browser, for the links back (default: its address in `HOMESTACK_APPS`) |
| `HOMESTACK_APPS` | No | The other homestack apps and their addresses, normally in `homestack.env` at the top of the repository ([kit](../../kit/README.md#the-other-apps)) |

Sessions last as long as browsers allow (400 days); signing out ends the sessions on every device, and so does a password change (except on the device that changed it).

---

## License

Do whatever you want with it.

## Development checks

Use Node.js 24. `npm ci` installs everything; `npm run dev` starts the API (on :3063, with restarts, reading `.env`) and `npm run dev:web` the frontend with hot reload (on :5163), like every homestack app; or `node try.mjs fernweh` from the repository root. Run `npm run check` for linting, regression tests (including the Contacts sync against a fake Contacts and geocoder, and the login through the proxy), a production build and an isolated HTTP smoke test. Tests use an in-memory database and never open `data/mapper.db`.

The homestack design kit is copied in by `node kit/sync.mjs fernweh` (from the repository root) to `web/src/kit`, `server/kit` and `scripts/kit`; don't edit those copies. Fernweh, a full-screen map, takes the kit's tokens (`kit/tokens.css`, mapped to Fernweh's own variable names in `web/src/theme.css`), icon style, login and accounts, light/dark (`kit/theme.js`, kept per device under the kit's key; `web/public/theme-init.js` sets it before the first paint, as a file because the Content-Security-Policy allows no inline scripts), the gear and the app switcher at the top right (`HeaderCorner`), and the settings: the kit's list (`SettingsGroup`, `SettingsRow`, `GeneralSettings`, `AccountPage`) as the route `/settings`, a child of the map, shown over it (`views/SettingsView.vue`, its pages in `views/settings/`); the map stays loaded underneath, and the pages reach it through what `MapView` provides (`fernwehMap`). The kit's `base.css` would restyle the map's panels, so it applies only inside `.kit-page` (`virtual:kit-page.css`, the kit's Vite plugin `scripts/kit/kit-page.js`). Not its page layout otherwise: one full-screen page has no use for the kit's tabs. Fernweh speaks German and English: the account's language (Settings → Account), before signing in and on a shared map the browser's. The texts are in `web/src/i18n/`, one file per part of the app, with the words they share in `GLOSSARY.md`; the tests run in English. The auth store keeps the kit's `session` in step, so kit components know who is signed in. The other apps may show Fernweh's icon (`Cross-Origin-Resource-Policy: same-site`). `npm run icons` redraws the app icon (a white map pin on plum, `scripts/make-icons.js`) into `web/public/`.

Stop the app before running `npm run reset`; this deletes the local database. Database upgrades run transactionally and are recorded in `schema_migrations`. Sessions end whenever the password is changed or reset.

Shared maps include the selected markers with their descriptions, images, addresses, links and visited dates, but not ratings, favorites or planned dates. Only the categories, collections and persons the link selects are shown (a link to all markers shows all categories and collections, but no persons); trip routes appear for shared trips only. Person address references are excluded. Treat everything shown as public to anyone holding the link.
