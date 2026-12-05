# Regal

A self-hosted list of your books, with covers: what you're reading, what you've read, what's on your shelf unread, what you want to get and read, and what you gave up on. It reads your Calibre library on its own, so the e-books are there without typing them in. For one person; nobody else sees it.

- **Look a book up, add it in two taps.** Search [Open Library](https://openlibrary.org) and [Google Books](https://books.google.com) by title, author or ISBN, or scan the barcode on the back with the phone's camera. Tap a result and pick *Will ich lesen*, *Ungelesen*, *Lese ich* or *Gelesen*. Title, authors, series, year, publisher, pages, ISBN, language, description and the cover come along. Books neither catalog knows can be entered by hand.
- **Your Calibre library, kept in step.** Regal reads the library every few hours and shows which books are *E-Book in Calibre* and in which formats (*In Calibre, ohne Datei* for an entry without a file). It never writes to the library (details below).
- **Your entries per book.** Status (*Will ich lesen*: you don't have it yet; *Ungelesen*: you have it and haven't read it; *Lese ich*, *Gelesen*, *Abgebrochen*), a rating in half stars, when you started and finished (a year or month is enough for old books), the page you're on while reading, how you have it (*Gedruckt*, *E-Book*, *Hörbuch*), your own tags (with suggestions from the other books; a Calibre book has Calibre's), notes and your own cover photo. Everything saves as you change it. Starting a book fills in today as the start date, finishing one you were reading (*Fertig gelesen* under where you are) fills in the end date.
- **Reading a book again:** *Nochmal lesen* on a finished book keeps that time (its dates and rating) under *Früher gelesen* and starts it over from today. The stats count every time in its year.
- **Library** as a cover grid, with what you're reading now (and how far) at the top, status chips, search (`/` jumps to it; case, accents and umlauts don't matter: "muller" finds "Müller") and several sort orders, remembered on the device; author, series, tag, format, Calibre and *Verliehen* are behind the filter button, and an author, series or tag on a book's page opens the list filtered by it alone. A series shows in its order with the numbers on the covers, and a book's page lists the other books of its series. On a computer a book opens beside the list.
- **What's still unread at a glance** (optional, in the settings, per device): under *Alle* the books you haven't read yet are grey and pale until you point at them.
- **Als Nächstes:** a book to start picked at random from the ones on the shelf (*Ungelesen*), or the wish list too, by length, format and tag. *Jetzt lesen* starts it, *Ein anderes* picks again.
- **Stats:** books and pages read, per year, your most-read authors, your rating distribution, top-rated books and, if you set one, how your yearly reading goal is going. A year opens its review (*Lesejahr*): the books finished then, month by month, the longest, the authors and favourites of that year.
- **Import from Goodreads or The StoryGraph** (settings, *Import*): their CSV export brings your books with status, rating, dates, format, shelves as tags, review as notes and the earlier times you read them; the series is taken from Goodreads' titles. Books already here (an ISBN, or the same title and author) are left out, so a file can be imported again. Covers come from Open Library by ISBN in the background.
- **Contacts:** with [Contacts](../contacts/) (your contacts) linked, a book can note who you lent it to (*Verliehen an*, also a filter in the library) and who recommended it (*Empfohlen von*). The fields only show once Contacts is linked. Regal asks Contacts for the names (`GET /api/link/people`, with `CONTACTS_URL` and `CONTACTS_LINK_TOKEN`, or `HOMESTACK_LINK_SECRET` with Contacts in `HOMESTACK_APPS`); each book keeps the id and the name, so they still show without Contacts, and the browser keeps the last list for offline use. A name links to the person's page in Contacts when it's in `HOMESTACK_APPS`.
- **Lesehilfe** for the books you choose (needs an EPUB in Calibre and a Gemini key): ask questions about the book, read what happened so far, look up who's who and what a term means, search the text. It never shows or says anything past where you are (details below).
- German and English interface, JSON export and restore, installable on the phone's home screen.

## Calibre

Regal reads the Calibre library folder (the one with `metadata.db` in it), for example one your desktop Calibre syncs to the server or a storage box mounted there. The sync goes one way, Calibre → Regal:

- Calibre, or the tool syncing its library, may be writing `metadata.db` at that very moment, so Regal never opens it: it copies `metadata.db` into its data folder, checks the copy (SQLite's `quick_check`), reads it and deletes it again. A copy that isn't sound (a file still being uploaded) is tried again twice, 5 and 10 seconds later; if it still fails, the sync reports it and nothing in Regal changes. The library is mounted read-only into the container.
- Books are matched by Calibre's uuid. A Calibre book that isn't in Regal yet is first matched against books you added yourself, by ISBN (or by title and first author when neither has an ISBN), and linked to that one instead of added twice. Otherwise it's added with the status set in the settings (*Ungelesen* unless you change it: a book in Calibre is one you have).
- Author names come the way people write them: Calibre keeps a comma in a name as `|`, and a name written last name first (`Camilleri, Andrea`) becomes `Andrea Camilleri`, so it matches your other books by the same author.
- Later syncs update what Calibre knows (title, authors, series and number, year, publisher, ISBNs, language, description, tags, formats, the cover). A field Calibre leaves empty keeps what Regal has. Your own entries (status, rating, dates, page, notes, your cover photo) are never touched. A page count comes from a custom column labelled `pages` (the *Count Pages* plugin's) if there is one.
- **Read in Calibre:** a yes/no column labelled `read` (or `gelesen`), the one Calibre-Web keeps its read status in if you use it, counts too. A book Calibre has as read comes in as *Gelesen*, and a book still on *Ungelesen* or *Will ich lesen* becomes *Gelesen* when it's marked read in Calibre. It never goes the other way, and a book you're reading or dropped keeps its status.
- Books that disappear from Calibre stay in Regal, marked *Nicht mehr in Calibre*. If they come back, the mark goes away.
- A Calibre book you delete in Regal stays out of later syncs; *Wieder aufnehmen* in the settings undoes that.

It runs at every start, every `CALIBRE_SYNC_HOURS` hours and from *Jetzt abgleichen* in the settings, which also shows the last result.

With Docker, mount the library next to `docker-compose.yml` in a `docker-compose.override.yml` (Docker Compose reads it on its own; without it Regal simply runs without Calibre):

```yaml
services:
  regal:
    environment:
      CALIBRE_LIBRARY: /calibre
    volumes:
      - /mnt/storagebox/sync/calibre/Books:/calibre:ro
```

The container runs as user `node` (uid 1000), which needs read access to the library: `metadata.db`, the covers and, for the Lesehilfe, the book files themselves. A library on a network mount (sshfs, a storage box) works, since Regal only reads. If the mount isn't there yet when the container starts, the sync reports *Keine metadata.db gefunden* and your books stay as they are; `docker compose restart` once the mount is back.

If you run Calibre-Web, `CALIBRE_WEB_URL` in `.env` adds an *In Calibre-Web öffnen* link to each book (`<url>/book/<calibre id>`).

## Lesehilfe

A help while reading, for books you set it up for. A book's page has a *Lesehilfe* card. It's greyed out when the book has no EPUB in Calibre or no `GEMINI_API_KEY` is set, and says why. A book Calibre only has as MOBI or AZW3 gets the hint to convert it there (*Convert books* → EPUB): Calibre keeps the original and adds the EPUB, and the next sync brings it to Regal. *Einrichten* first shows what it would send to Gemini (chapters, words, about how many tokens) and roughly what that costs, and only *Jetzt einrichten* starts it.

**Setting up** runs in the background, one book at a time, and picks up after a restart where it stopped:

1. Regal reads the EPUB from Calibre (read-only, like everything else there). It follows the reading order and takes chapter titles from the table of contents. Cover, title page and the like are left out, and a part's title page joins the chapter after it. A chapter of more than 15,000 words is cut into parts.
2. The text is cut into passages of about 300 words that never cross a chapter. They get a full-text index (SQLite's FTS5) and a search vector each (Gemini's embedding model, 768 numbers).
3. Gemini goes through the book chapter by chapter. Each chapter gets a summary, its characters (other names, what you learn about them, relationships) and its terms (places, groups, things and ideas particular to the book). By default the chapters go as one **batch**, at half the price: Google answers within a day, usually within minutes, and Regal looks every minute whether it's done (the card says it's waiting; the page may be closed). In a batch every chapter is read on its own, without the names of the chapters before; what a later chapter reveals about someone stays in that chapter, and names are joined as you read. A chapter the batch failed on, or a batch that failed as a whole, goes on as single requests. `GEMINI_BATCH=0` sends every chapter as a single request right away, at the full price, each knowing the names before it.

**Where you are** comes from the page you enter on the book (page ÷ page count, as a position in the text), or from the chapter picker and slider at the top of the Lesehilfe. That position also moves the page on the book, and turns a book you hadn't started into *Lese ich*. Changing the page on the book later makes the page count again. For a book on *Gelesen* the whole book counts, unless you read it again: *Ich lese es noch einmal* starts at the beginning, the status stays *Gelesen*, and *Wieder das ganze Buch* (or finishing it) ends that.

**What you get**, all of it limited to before that position:

- **Fragen:** Gemini first turns your question into search terms. Full-text and vector search then run side by side, and their results are merged by rank. From the best passages (12, or 24 with *Ausführlich*) and the summaries of the chapters you've read, Gemini answers. Every sentence names the passages it rests on: tap a number to read the passage. A second request then checks each sentence against what it cites. Sentences only partly supported are marked, and unsupported ones are struck through. Questions and answers stay with the book.
- **Bisher:** the summaries of the chapters you've finished. The chapter you're in shows up once you're past it.
- **Personen** and **Begriffe:** from the chapters you've finished, a row each with the latest note; opened, the relationships and a timeline (the first note and the latest three, the rest on request). Someone appearing under another name is one entry.
- **Suche:** full-text search in what you've read, in the book's order, without Gemini.
- **A series:** earlier books of the series that are on *Gelesen* and have a Lesehilfe count in full for questions. The summaries of earlier books are included only with *Ausführlich*.

**Gemini:** a key from [Google AI Studio](https://aistudio.google.com) with billing set up. On the free tier Google may use what it's sent, which here means the text of your books. `GEMINI_MODEL` (default `gemini-3.8-flash`) and `GEMINI_EMBED_MODEL` (default `gemini-embedding-2`) can be changed when Google renames them. A different embedding model only applies to books set up afterwards, so set up the others again (*Neu einrichten*).

**Cost:** everything goes through the API key and is billed to its Google Cloud account (a Google AI Pro or Ultra plan's monthly Cloud credit pays first), questions included. Setting up sends the text twice, once for the vectors and once for the pass through the chapters. A novel of about 100,000 words is about 300,000 tokens in and some 50,000 out (summaries and notes, plus the model's thinking, which is billed as output): with Gemini Flash's prices of November 2026 roughly 25 to 30 cents as a batch, 40 to 50 cents without. A question costs one to three cents. Regal counts with Google's list prices (Flash's double on 1 January 2027, which it knows); `GEMINI_PRICE_IN`, `GEMINI_PRICE_OUT` and `GEMINI_PRICE_EMBED` (dollars per million tokens) set others. The card on the book and the settings show what each book has cost so far.

All of it lives in `regal.db` (tables `reader_*`, about 6 to 10 MB per book). Deleting the book, or *Entfernen* on its card, removes it.

## Book data

Open Library needs no key. Search asks Open Library for the edition in your interface's language, and Google Books at the same time; Google's results that aren't already in Open Library's list come after them. When an Open Library edition lacks a cover, description or page count, Regal fills the gaps from Google Books by ISBN. Covers are stored by Regal, and search thumbnails go through the server, so your browser only ever talks to Regal.

Google Books works without a key, but the keyless quota is shared by everyone and is often used up; after a refusal Regal leaves Google alone for an hour. A key of your own is free: in the [Google Cloud console](https://console.cloud.google.com), enable the *Books API* and create an API key, then set `GOOGLE_BOOKS_API_KEY`.

The ISBN scanner needs HTTPS and camera access for the site (the nginx config in `deploy/` allows it). Chrome on Android reads barcodes itself; other browsers load a small WebAssembly reader when the camera starts.

## Start

[Start](../start/), the home page for all the apps, shows what you're reading on its *Heute*: it asks `GET /api/link/today` for the books on *Lese ich*, the last one you changed first (at most 8), with title, authors, cover, how far you are (the percent from the page or the Lesehilfe, and the chapter if the book has a Lesehilfe) and the link to the book here; covers and links open in Regal itself, with your login there. Nothing else leaves Regal. It needs `LINK_TOKEN` (Start's `REGAL_LINK_TOKEN`; without it the API isn't there) and both apps on the shared Docker network, see [deploy/](../../deploy/README.md#apps-that-talk-to-each-other).

Each book there also has its page and page count, and Start can set the page: `POST /api/link/page` with `{ id, page }` (the same token) for a book on *Lese ich*, from 0 up to its page count. It answers the book as `/today` has it, a 400 `bad_page` past the end and a 404 for a book that isn't there or isn't being read. It counts as your change, like setting the page here.

Start's search asks `GET /api/link/search?q=` (the same token): books whose title, author or series has the text in it, ignoring case, accents and umlauts, at most 6 (the title starting with it first) and how many more there are, each with its authors and series, cover and link.

## Deploy

```sh
cp .env.example .env        # set ADMIN_PASSWORD, PORT, maybe GOOGLE_BOOKS_API_KEY and GEMINI_API_KEY
# for Calibre: docker-compose.override.yml as above
docker compose up -d --build
```

The app listens on `127.0.0.1:$PORT`. Put nginx in front of it with HTTPS (see `deploy/`); installing it as an app and the camera both need HTTPS. The first start creates the account `ADMIN_USER`.

**Update:** `docker compose up -d --build`. The data lives in the `regal-data` volume (`regal.db` plus `covers/`). Changes to the data happen once, at the first start of a new version: with *Ungelesen*, books from Calibre still on *Will ich lesen* moved there.

**Backup:** back up `regal.db` with `sqlite3 regal.db ".backup …"`, along with the `covers/` folder from the volume. Covers copied from Calibre come back with the next sync anyway.

**Restore from the app:** *Sicherung zurückholen* in the settings takes a file from *Export* (`POST /api/restore`). Calibre stays in charge of what it brings, so only Regal's own part comes back:

- A book from Calibre that is here gets your status, format, rating, dates, page, notes and people from the file. Title, authors, formats and cover stay as the last sync brought them. A Calibre book that isn't here (a fresh start) comes back whole, and the next sync links it and copies its cover; with `CALIBRE_LIBRARY` set, that sync starts right after the restore.
- The books you added yourself are **replaced**: afterwards they are exactly the file's. The same book (same id and title) keeps its cover; the others get theirs from the catalog again in the background (the address is in the file, or Open Library by ISBN for files from before). Your own books that aren't in the file are deleted, with their Lesehilfe.
- The earlier reads (*Früher gelesen*) of the books in the file are the file's; a file from before re-reads leaves them alone.
- Calibre books that aren't in the file stay as they are, and so do the Lesehilfe of the books that stay, the reading goal and the other settings.

Ids stay as in the file where they are free, so Start's links still work. A file of another app or a damaged one is turned away before anything changes.

## Configuration

| Variable | Default | |
|---|---|---|
| `ADMIN_USER` / `ADMIN_PASSWORD` | `admin` / – | Your account, created when there is none |
| `AUTH_PROXY_SECRET` | – | Log in through Authelia instead of Regal's own account (see [deploy/](../../deploy/README.md#one-login-for-all-apps)) |
| `GOOGLE_BOOKS_API_KEY` | – | Your own Google Books quota (see above) |
| `CALIBRE_LIBRARY` | – | The Calibre library folder; `/calibre` with the override above. Empty: no sync |
| `CALIBRE_SYNC_HOURS` | 6 | How often the library is read (0: only at start and by hand) |
| `CALIBRE_WEB_URL` | – | Your Calibre-Web if you have one, for a link on each book |
| `GEMINI_API_KEY` | – | For the Lesehilfe (see above). Empty: the Lesehilfe stays greyed out |
| `GEMINI_MODEL` / `GEMINI_EMBED_MODEL` | `gemini-3.8-flash` / `gemini-embedding-2` | The models it uses |
| `GEMINI_BATCH` | 1 | The chapter pass as a batch at half the price (0: single requests, right away) |
| `GEMINI_PRICE_IN` / `_OUT` / `_EMBED` | Google's list prices | Dollars per million tokens, for the costs shown |
| `LINK_TOKEN` | – | The token Start asks for what you're reading with (its `REGAL_LINK_TOKEN`), several separated by spaces; unset = no API |
| `CONTACTS_URL` / `CONTACTS_LINK_TOKEN` | – | Where Contacts is (`http://contacts:3000`) and the token it gave Regal, for *Verliehen an* and *Empfohlen von*; not needed with `HOMESTACK_LINK_SECRET` and Contacts in `HOMESTACK_APPS` |
| `PORT` | 3072 | |
| `DATA_DIR` | `/data` | Where `regal.db` and `covers/` live |
| `TZ` | `Europe/Berlin` | Decides what "today" is for start and finish dates |

## Developing

Needs Node 24 or newer (it uses the built-in `node:sqlite`).

```sh
npm install
cp .env.example .env    # set ADMIN_PASSWORD, DATA_DIR=./data and maybe CALIBRE_LIBRARY
npm run dev            # API on :3072, reads .env
npm run dev:web        # Vue with hot reload on :5172
npm test               # input checks, ISBNs, catalog mapping, the Calibre reader and sync, the Lesehilfe
```

`npm run build` builds the frontend into `dist/`, which the server serves when it exists.

Code map: `server/db.js` holds all SQL, `server/server.js` the routes, `server/link.js` the API for Start. `server/catalog.js` talks to Open Library and Google Books, `server/books.js` checks what the app sends and turns the catalogs' answers into books, `server/isbn.js` handles ISBNs. `server/calibre.js` reads a Calibre library and works out what a sync changes, `server/sync.js` applies it and copies the covers; `server/calibre-fixture.js` builds a small Calibre library for the tests. The Lesehilfe: `server/reader.js` sets a book up (the EPUB from Calibre, passages, search vectors, chapter by chapter summaries, characters and terms) and answers questions, `server/epub.js` unzips an EPUB and reads its chapters in order, `server/passages.js` cuts the text into passages and works out where you are and how far an answer may look, `server/gemini.js` talks to Gemini (also in batches); `server/epub-fixture.js` builds small EPUBs for the tests. The Vue app is in `web/src` (`views/` per page, `i18n.js` for the German and English texts); the library and the stats work on the full book list in the browser. `npm run icons` regenerates the app icons.

Book data and covers come from [Open Library](https://openlibrary.org) and [Google Books](https://books.google.com).
