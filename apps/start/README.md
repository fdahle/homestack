# Start

The home page for the homestack apps: every app you run as a big icon, and under *Heute* what's waiting in them today. For one person: you.

- **All your apps in one place.** The ones listed in `HOMESTACK_APPS` (in `homestack.env`, like the app switcher in every app), each opening in a new tab. On a phone, put Start on the home screen and it's the one icon you need; each app opens as its own installed app, if you installed it.
- **Heute**, fetched fresh from the apps each time you open the page (and when you come back to it after a few minutes):
  - **To-do:** what's overdue and due today, most important first, with how many there are in all.
  - **Stammtisch:** plans for the next two weeks, and whose birthday is coming up (with the age they turn).
  - **Watchlist:** new episodes of the shows you follow from the last week, and what airs in the next one.
  - **Regal:** the books you're reading and how far you are.
  - **Checkpoint:** the games you're playing, the last one played first.
  - **Puls:** today's food against the target (kcal, protein, quality), your habits and this week's training. This card also **writes**: log a meal in one line or tap one of your usual ones, tick a habit, enter the weight when it's due (more than a week since the last). It goes straight into Puls.

  Each entry opens in its app. Covers load from the app itself, with your login there. An app that isn't set up stays out; one that doesn't answer within a few seconds is named at the bottom, and the rest show anyway.
- A greeting and the date, light and dark, German and English, the kit's look on the phone and on a computer, installable.

Start stores nothing but the account. Everything it shows stays in the other apps.

## How Heute gets its data

Start's server asks each app container to container, over the shared Docker network, never through nginx or Authelia: `GET /api/link/today?user=<your name>` with a token (the [design kit's links](../../kit/README.md#the-other-apps)). Each app answers with a few entries, at most 8 per list, and only what Start shows. The answers are described in each app's README, under *Start*. The name tells To-do whose tasks to send (the account with that name, like everywhere behind Authelia). The other four keep one library and send it whatever the name, so **Start is for you alone**: behind Authelia set `AUTH_PROXY_USERS=felix`, and the rule in [deploy/authelia.yml](../../deploy/authelia.yml) lets only you in, with the second factor.

Per app, once (shown for To-do):

```sh
token=$(openssl rand -hex 32)
# To-do: add it to LINK_TOKEN in apps/todo/.env (several tokens there are separated by spaces)
# Start: TODO_LINK_TOKEN=$token in apps/start/.env
```

Both containers must join the network `homestack` in their `docker-compose.override.yml` ([deploy/](../../deploy/README.md#apps-that-talk-to-each-other)). Start then reaches the app at `http://todo:3000`; `TODO_URL` changes that. The same goes for Stammtisch, Watchlist, Regal, Checkpoint and Puls, with their own prefix (`STAMMTISCH_`, `WATCHLIST_`, `REGAL_`, `CHECKPOINT_`, `PULS_`). Restart both apps after a change. When Start starts, it lists the apps it will ask, and the server log says why an app didn't answer.

**Writing (Puls):** the page sends `POST /api/today/puls/<action>` to Start's server, which passes it on as `POST /api/link/<action>` with the same token. Only the actions in `ACTIONS` (`server/today.js`) get through: `meal`, `habit`, `weight`. Puls checks them like any change from a device and answers with its card again; when it says no ("bad_text"), the page shows why.

## Deploy

```sh
cp .env.example .env        # ADMIN_USER, or AUTH_PROXY_SECRET + AUTH_PROXY_USERS; the tokens
docker compose up -d --build
```

The app listens on `127.0.0.1:$PORT`. [deploy/home.fdahle.de.conf](deploy/home.fdahle.de.conf) is the nginx configuration behind the homestack Authelia login (the steps are in [deploy/](../../deploy/README.md#one-login-for-all-apps)). Add `start=https://home.fdahle.de` to `HOMESTACK_APPS` so the apps' switchers show Start as well.

**Update:** `docker compose up -d --build`. The volume `start-data` holds only `start.db` (the account).

## Configuration

| Variable | Default | |
|---|---|---|
| `ADMIN_USER` / `ADMIN_PASSWORD` | `admin` / – | Your account, created when there is none |
| `AUTH_PROXY_SECRET` | – | Log in through Authelia instead (see the [design kit](../../kit/README.md#login)) |
| `AUTH_PROXY_USERS` | – | Who may come in through Authelia: `felix` |
| `TODO_LINK_TOKEN`, `STAMMTISCH_LINK_TOKEN`, `WATCHLIST_LINK_TOKEN`, `REGAL_LINK_TOKEN`, `CHECKPOINT_LINK_TOKEN`, `PULS_LINK_TOKEN` | – | One token per app for *Heute*, also in that app's `LINK_TOKEN`. Unset: the app isn't asked |
| `TODO_URL`, … | `http://<app>:3000` | Where Start reaches the app, if not at its container name |
| `HOMESTACK_APPS` | – | The apps and their public addresses (from `homestack.env`): the icons, and the links in *Heute* |
| `PORT` | 3074 | |
| `DATA_DIR` | `/data` | Where `start.db` lives |
| `TZ` | `Europe/Berlin` | |

## Developing

Needs Node 24 or newer (it uses the built-in `node:sqlite`).

```sh
node ../../try.mjs start todo stammtisch watchlist regal checkpoint --sample   # with the others' sample data, linked
npm run dev            # API on :3074, reads .env
npm run dev:web        # Vue with hot reload on :5174
npm test               # which apps are asked, and how a broken one shows
```

`try.mjs` gives the apps started together fresh tokens and each other's addresses, so *Heute* works locally too. The page turns each app's answer into its rows in `web/src/today.js`.
