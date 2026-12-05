# Notizbuch

Self-hosted notes that work offline. Write on the phone in the train, on the laptop at home: every device keeps all your notes and syncs when it's online. The tasks that used to live here are going to their own app.

- **Write with formatting, keep Markdown.** Headings, lists, **checklists**, quotes, code, links: from the toolbar or typed as Markdown (`- [ ] ` starts a checklist, `# ` a heading). What's stored is plain Markdown.
- **Pictures and files** on a note: pick them, paste them or drop them on the note. Phone photos are made smaller first (longest side 2400 px).
- **Colours** for notes (eleven, each with a light and a dark shade); a coloured note tints its card, and the whole page when it's open on the phone.
- **Checklists** have one-tap helpers under the text once something is ticked: untick all (for a shopping list you use again), sort the ticked ones to the bottom, delete the ticked ones (with undo). Links in a note open from a small bar that shows when you tap them, so they work on the phone too (Ctrl/Cmd+click opens them at once).
- **Labels** to sort notes, **pin** the important ones to the top, **archive** what you're done with, a **trash** that empties itself after 30 days, and undo after archiving or deleting.
- **Quick actions on the cards**, like Keep: on a computer, hovering a card shows pin, archive and trash, and a circle to pick it; on the phone a long press picks a note and swiping a card sideways archives it (or brings it back out of the archive). With notes picked, a bar at the top pins, labels, archives or trashes all of them at once (restores or deletes them in the trash); Escape lets go.
- **Areas** like "Zuhause" and "Arbeit" group labels (in the settings). Each device picks the area it shows, or all of them; a note is in an area when it has one of its labels, and a new note starts with the area's first label.
- **Search** across titles, text, labels and file names, on the device, so it's instant and works offline (`/` jumps to it, `N` writes a new note). Case, accents and umlauts don't count: "muller" finds "Müller", "strasse" "Straße". Filters for a colour, notes with files and notes with checklists, and the order: last edited, created or by title (this device remembers it).
- **Offline first.** The app itself and all notes are on the device. Changes made offline wait and are sent when the device is back online; the cloud in the top bar shows how many are waiting.
- **Als Aufgabe**: with [To-do](../todo/) on the same server (`HOMESTACK_APPS`, see [kit](../../kit/README.md#the-other-apps)), a note becomes a task, its checklist the subtasks, and goes to the archive. A task from To-do comes the other way as a note.
- **On Start**: the home page ([Start](../start/)) shows your pinned notes on its *Heute* and has a field for a new note. It asks `GET /api/link/today` server to server with its own token (`LINK_TOKEN`, or the one from `HOMESTACK_LINK_SECRET`) and gets at most 6 pinned notes: title, the start of the text, the checklist's ticks, the colour and a link to the note; no pictures or files. In Start's work mode it asks with `?area=Arbeit` (whichever area you set there) and gets only the notes with that area's labels. A note from Start's field (`POST /api/link/note`) gets the area's first label and reaches your devices with their next sync.
- **Start's search**: Start's search field asks `GET /api/link/search?q=…` (2 to 100 characters) the same way and gets at most 6 notes whose title, text or labels have the words, case, accents and umlauts aside: the title (or the start of the text) and the start of the text, with a link to the note; archived notes after the others, none from the trash, and `more` counts the rest.
- **Notes on meetings**: [Calendar](../calendar/), the calendar, makes a note for a meeting the same way (`POST /api/link/note` with a title; the answer has the new note's id) and later asks `GET /api/link/notes?ids=…` for the titles, the start of the text and whether they're still there (not in the trash).
- **Share into Notizbuch** from other apps on the phone (once it's installed to the home screen): a link or text, and photos, PDFs and other files, which become the note's attachments. **Export** everything as Markdown files in a ZIP, and **import** that ZIP again (or single `.md` files) in the settings: titles, labels, colours, pinned, archive and the attached files come back, notes already there are skipped, so it doubles as a restore.
- **Read with Claude** (optional, with `ANTHROPIC_API_KEY` or `HOMESTACK_ANTHROPIC_API_KEY`): the ✨ on a picture or PDF writes out the text in it (a letter, a receipt, a whiteboard) or a short summary under the note's text, with undo. Only that one file goes to Anthropic, and only when you tap it; online only.
- **Storage** in the settings shows how much of `MAX_USER_MB` the attached files take.
- **Import from Google Keep:** pick the ZIP from Google Takeout in the settings. Text, checklists, labels, colours, pinned, archive and pictures come along (Keep's trash doesn't). It runs on the device, offline too; each Keep note always gets the same id, so importing again only adds what's new.
- On a computer a sidebar like Keep's: the area switch, notes, archive and trash, the labels, and a note opens on top of the list. On the phone the area switch and the labels sit above the notes. German and English interface.

## How the sync works

Each device writes to its own copy first (IndexedDB in the browser) and puts the change into an outbox. `POST /api/sync` sends the outbox and gets back everything that changed since the device last asked; every change on the server gets the next number of one counter, so "since" is a number. Notes get their ids on the device, so a note written offline already exists before the server hears of it. Files picked offline are kept on the device and uploaded after their note.

When two devices change the text of the same note before either has synced, nothing is overwritten: the second text becomes a copy of the note, and the app says so. For everything else (title, labels, pinned, archived) the latest change wins. The details are in `server/notes.js` (server) and `web/src/store/notes.js` (device).

The service worker (`web/sw.js`) keeps the app's files so it opens without a network, and keeps every attached file once it has been shown. Files shared from another app arrive as a post to `/share`; the service worker keeps them in a cache of their own until the share page takes them.

## Deploy

```sh
cp .env.example .env        # set ADMIN_PASSWORD and maybe PORT
docker compose up -d --build
```

The app listens on `127.0.0.1:$PORT`. Put nginx in front of it with HTTPS (see `deploy/`); offline use and installing it as an app both need HTTPS. The first start creates the account `ADMIN_USER`.

**Update:** `docker compose up -d --build`. The data lives in the `notizbuch-data` volume (`notizbuch.db` plus `files/`).

**Backup:** back up `notizbuch.db` with `sqlite3 notizbuch.db ".backup …"`, along with the `files/` folder from the volume. The export in the settings gives you readable Markdown as well. After putting a backup back, each device notices on its next sync: it fetches everything again and sends back the notes the backup is missing ([kit](../../kit/README.md#offline-notizbuch-to-do)). Files added after the backup can't come back that way: the devices don't keep them once they're uploaded.

**Behind Authelia:** set `AUTH_PROXY_SECRET` (see [deploy/](../../deploy/README.md#one-login-for-all-apps)). Offline, the app opens with the account it last saw; when the Authelia login has run out, the next sync online sends you to its login page.

## Configuration

| Variable | Default | |
|---|---|---|
| `ADMIN_USER` / `ADMIN_PASSWORD` | `admin` / – | Your account, created when there is none |
| `AUTH_PROXY_SECRET` | – | Log in through Authelia instead of Notizbuch's own account (or `HOMESTACK_AUTH_PROXY_SECRET` in `homestack.env`) |
| `AUTH_PROXY_USERS` | – | Behind Authelia: who may come in (e.g. `felix`; or `HOMESTACK_AUTH_PROXY_USERS` in `homestack.env`) |
| `MAX_FILE_MB` | 25 | The largest file you can attach (nginx's `client_max_body_size` must allow it) |
| `MAX_USER_MB` | 2048 | Storage limit for all attached files together |
| `LINK_TOKEN` | – | Start's and Calendar's tokens (separated by spaces) for the overview and meeting notes (with `HOMESTACK_LINK_SECRET` in `homestack.env`: not needed). Unset: the link routes answer 404 |
| `TRASH_DAYS` | 30 | Days before a note in the trash is deleted for good (0: never) |
| `ANTHROPIC_API_KEY` | – | Reading a picture or PDF with Claude (or `HOMESTACK_ANTHROPIC_API_KEY` in `homestack.env`). Unset: the ✨ doesn't show |
| `AI_MODEL` | `claude-opus-5-5` | The Claude model that reads them |
| `PORT` | 3070 | |
| `DATA_DIR` | `/data` | Where `notizbuch.db` and `files/` live |

Notizbuch keeps one library for one person. Behind a shared Authelia, set `AUTH_PROXY_USERS` (or `HOMESTACK_AUTH_PROXY_USERS`) to your login.

## Developing

Needs Node 24 or newer (it uses the built-in `node:sqlite`).

```sh
npm install
cp .env.example .env    # set ADMIN_PASSWORD and DATA_DIR=./data
npm run dev            # API on :3070, reads .env
npm run dev:web        # Vue with hot reload on :5170
npm test               # sync and merging, export, the ZIP writer, the Markdown preview, search, checklists, the Keep and Markdown imports, sharing, reading with Claude
```

`npm run build` builds the frontend into `dist/` (with `dist/sw.js`), which the server serves when it exists. The service worker only runs in the build, not with `dev:web`.

Code map: `server/notes.js` holds the notes' SQL and the sync, `server/server.js` the routes, `server/export.js` and `server/zip.js` the export. In `web/src`, `store/notes.js` is what Notizbuch does with the device's copy (the kit's `kit/offline.js` and `kit/localdb.js` keep it in IndexedDB and in step with the server), `lib/files.js` makes photos smaller before they're stored, `lib/handoff.js` hands notes to To-do and back, `session.js` lets the app start offline with the last known account, `components/NoteEditor.vue` the editor ([Tiptap](https://tiptap.dev) with [tiptap-markdown](https://github.com/aguingand/tiptap-markdown)), `lib/markdown.js` the previews in the list, `lib/search.js` the search, filters and order, `lib/checklist.js` the checklist helpers, `lib/keep.js`, `lib/mdimport.js` and `lib/unzip.js` the imports, `lib/share.js` files shared from other apps, `server/read.js` reading with Claude. `npm run icons` regenerates the app icons.

Notizbuch used to be called Zettel. The old Zettel (notes and tasks on CouchDB, with end-to-end encryption) is in the git history before the rebuild.
