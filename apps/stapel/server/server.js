import express from 'express';
import { fileURLToPath } from 'node:url';
import * as store from './db.js';
import { createAuth } from './kit/auth.js';
import { bigJson, createApp, errorHandler, mountAccount, route, serveFrontend, servePrivateFiles, toId as id } from './kit/http.js';
import {
  downloadCover, fetchImage, importSeries, libraryCoverUrls, loadDetails, removeCoverFiles, requestCovers, saveCoverUpload, searchSeries, seriesCoverStatus, startWorker,
  workerStatus,
} from './catalog.js';
import { GcdBusyError, GcdNotFoundError, usage } from './gcd.js';
import { ComicVineBusyError, comicVineUsage, getVolume } from './comicvine.js';
import { linkVolume, seriesCvStatus, startCoverWorker, volumeCandidates, wakeCovers } from './covers.js';
import { lookupIsbn, parseCode } from './isbn.js';
import { mountLinkApi } from './link.js';

const PORT = Number(process.env.PORT || 3067);
const distDir = fileURLToPath(new URL('../dist', import.meta.url));

const app = createApp({ jsonLimit: '2mb', bigBodies: ['/api/restore'] });
// The same cookie as before Stapel used the kit, so nobody has to log in again
const auth = createAuth({ users: store.users, cookie: 'stapel_session' });

// Start (its overview: what to read next; marking one read) asks with its own token, server to
// server, before the login: the token is the key (link.js)
mountLinkApi(app, { store });

// --- login (kit): POST /api/login, /api/logout, GET/PATCH /api/me; everything after needs a login ---

mountAccount(app, { auth, users: store.users, protect: ['/api', '/covers'] });

// Ids from GCD and Comic Vine: whole numbers above 0, or NaN
const positiveId = (v) => (id(v) > 0 ? id(v) : NaN);

// --- overview ---

app.get('/api/home', (req, res) => {
  res.json({
    stats: store.homeStats(),
    reading: store.readingStats(),
    continueReading: store.continueReading(),
    recent: store.recentlyAdded(),
  });
});

app.get('/api/collection', (req, res) => res.json(store.listCollection()));

app.get('/api/collection/search', (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2 || q.length > 100) return res.status(400).json({ error: 'query_too_short' });
  res.json(store.searchCollection(q, 30, { full: true }));
});

app.get('/api/wishlist', (req, res) => {
  res.json({ wanted: store.wantedIssues(), missing: store.missingIssues() });
});

// --- GCD search & import ---

app.get('/api/search', route(async (req, res) => {
  const q = String(req.query.q || '').trim();
  // A letter or digit to search for: ".." alone would change the GCD path instead
  if (q.length < 2 || !/[\p{L}\p{N}]/u.test(q)) return res.status(400).json({ error: 'query_too_short' });
  const year = String(req.query.year || '').trim();
  if (year && !/^\d{4}$/.test(year)) return res.status(400).json({ error: 'bad_year' });
  const languages = String(req.query.lang || '').split(',').filter((l) => /^[a-z]{2}$/.test(l));
  const found = await searchSeries(q, { year: year ? Number(year) : null, page: Math.max(1, id(req.query.page) || 1), languages });
  const local = store.localSeriesForGcd(found.results.map((r) => r.gcdId));
  for (const r of found.results) {
    const l = local.get(r.gcdId);
    r.localId = l?.id ?? null;
    r.collected = Boolean(l?.collected);
  }
  res.json(found);
}));

app.post('/api/series/import', route(async (req, res) => {
  const gcdId = positiveId(req.body.gcdId);
  if (!gcdId) return res.status(400).json({ error: 'bad_request' });
  const seriesId = await importSeries(gcdId);
  store.setCollected(seriesId, true);
  wakeCovers();
  res.json({ id: seriesId });
}));

// A series entered by hand. issues: "1-20" or "1-5, 7, 9" creates numbered issues.
app.post('/api/series', (req, res) => {
  const name = String(req.body.name || '').trim();
  if (!name) return res.status(400).json({ error: 'name_required' });
  const seriesId = store.upsertSeries({
    name,
    publisher_name: String(req.body.publisher || '').trim() || null,
    year_began: id(req.body.year) || null,
    language: String(req.body.language || '').trim() || null,
  });
  const numbers = expandNumbers(String(req.body.issues || ''));
  if (numbers.length) store.addCustomIssues(seriesId, numbers.map((number) => ({ number })));
  store.setCollected(seriesId, true);
  wakeCovers();
  res.json({ id: seriesId });
});

// The most issues a series can get by adding them by hand (also the most per request)
const MAX_ISSUES_PER_SERIES = 5000;

// "1-5, 7, 9a" → ['1','2','3','4','5','7','9a'] (at most 5000)
function expandNumbers(text) {
  const out = [];
  for (const part of text.split(/[,;\s]+/).filter(Boolean)) {
    const range = /^(\d+)-(\d+)$/.exec(part);
    if (range) {
      const [a, b] = [Number(range[1]), Number(range[2])].sort((x, y) => x - y);
      for (let n = a; n <= b && out.length < MAX_ISSUES_PER_SERIES; n++) out.push(String(n));
    } else if (out.length < MAX_ISSUES_PER_SERIES) out.push(part);
  }
  return out;
}

// --- series ---

const seriesOr404 = (req, res) => {
  const series = store.getSeries(id(req.params.id));
  if (!series) res.status(404).json({ error: 'not_found' });
  return series;
};

app.get('/api/series/:id', (req, res) => {
  const series = seriesOr404(req, res);
  if (!series) return;
  res.json({
    series,
    collected: store.isCollected(series.id),
    issues: store.issuesOfSeries(series.id),
    covers: seriesCoverStatus(series.id),
    comicvine: seriesCvStatus(series.id),
  });
});

// Comic Vine volumes that could supply this series' covers, best fits first
app.get('/api/series/:id/comicvine', route(async (req, res) => {
  const series = seriesOr404(req, res);
  if (!series) return;
  res.json(await volumeCandidates(series, String(req.query.q || '').trim()));
}));

// Links the series to a Comic Vine volume ({ volumeId }), or to none ({ volumeId: null })
app.post('/api/series/:id/comicvine', route(async (req, res) => {
  const series = seriesOr404(req, res);
  if (!series) return;
  // Only null means none; "", 0 or a missing id are mistakes, not a wish to unlink
  const volumeId = req.body.volumeId === null ? null : positiveId(req.body.volumeId);
  if (Number.isNaN(volumeId)) return res.status(400).json({ error: 'bad_request' });
  const volume = volumeId ? await getVolume(volumeId) : null;
  if (volumeId && !volume) return res.status(404).json({ error: 'not_found' });
  await linkVolume(series.id, volume);
  res.json(seriesCvStatus(series.id));
}));

// Only hand-entered series can be edited; a GCD series gets its details from GCD
app.patch('/api/series/:id', (req, res) => {
  const series = seriesOr404(req, res);
  if (!series) return;
  if (series.gcd_id) return res.status(400).json({ error: 'not_custom' });
  const name = String(req.body.name ?? series.name).trim();
  if (!name) return res.status(400).json({ error: 'name_required' });
  store.updateSeriesInfo(series.id, {
    name,
    publisher_name: String(req.body.publisher ?? series.publisher_name ?? '').trim(),
    year_began: id(req.body.year ?? series.year_began) || null,
    language: String(req.body.language ?? series.language ?? '').trim(),
  });
  res.json(store.getSeries(series.id));
});

app.post('/api/series/:id/collect', (req, res) => {
  const series = seriesOr404(req, res);
  if (!series) return;
  store.setCollected(series.id, Boolean(req.body.collected));
  wakeCovers();
  res.json({ ok: true });
});

app.post('/api/series/:id/pause', (req, res) => {
  const series = seriesOr404(req, res);
  if (!series) return;
  const paused = Boolean(req.body.paused);
  store.setPaused(series.id, paused);
  res.json({ ok: true, paused });
});

app.post('/api/series/:id/sync', route(async (req, res) => {
  const series = seriesOr404(req, res);
  if (!series) return;
  if (!series.gcd_id) return res.status(400).json({ error: 'not_from_gcd' });
  await importSeries(series.gcd_id, { maxAgeMs: 0 });
  res.json({ ok: true });
}));

app.post('/api/series/:id/covers', (req, res) => {
  const series = seriesOr404(req, res);
  if (!series) return;
  requestCovers(series.id);
  res.json(seriesCoverStatus(series.id));
});

app.post('/api/series/:id/issues', (req, res) => {
  const series = seriesOr404(req, res);
  if (!series) return;
  const numbers = expandNumbers(String(req.body.numbers || ''));
  if (!numbers.length) return res.status(400).json({ error: 'numbers_required' });
  if (store.countIssuesOfSeries(series.id) + numbers.length > MAX_ISSUES_PER_SERIES) return res.status(400).json({ error: 'too_many_issues' });
  const title = numbers.length === 1 ? String(req.body.title || '').trim() : '';
  const ids = store.addCustomIssues(series.id, numbers.map((number) => ({ number, title, variant: String(req.body.variant || '').trim() })));
  res.json({ ids });
});

// Only hand-entered series can be deleted; GCD series are just removed from the collection.
app.delete('/api/series/:id', route(async (req, res) => {
  const series = seriesOr404(req, res);
  if (!series) return;
  if (series.gcd_id) return res.status(400).json({ error: 'not_custom' });
  const covers = store.coverFilesOfSeries(series.id);
  store.deleteSeries(series.id);
  await removeCoverFiles(covers);
  res.json({ ok: true });
}));

// --- issues ---

const issueOr404 = (req, res) => {
  const issue = store.getIssueWithSeries(id(req.params.id));
  if (!issue) res.status(404).json({ error: 'not_found' });
  return issue;
};

app.get('/api/issues/:id', route(async (req, res) => {
  let issue = issueOr404(req, res);
  if (!issue) return;
  let detailsError = null;
  if (issue.gcd_id && !issue.details_at && !issue.details_failed) {
    try {
      await loadDetails(issue);
      issue = store.getIssueWithSeries(issue.id);
    } catch (err) {
      detailsError = err instanceof GcdBusyError ? 'gcd_busy' : err instanceof GcdNotFoundError ? 'gcd_not_found' : 'gcd_failed';
    }
  }
  res.json({ issue, variants: store.variantsOf(issue), ...store.adjacentIssues(issue), detailsError });
}));

const EDITABLE = ['number', 'title', 'variant', 'isbn', 'key_date', 'price'];

app.patch('/api/issues/:id', (req, res) => {
  const issue = issueOr404(req, res);
  if (!issue) return;
  const fields = {};
  for (const key of EDITABLE) if (req.body[key] !== undefined) fields[key] = String(req.body[key]).trim() || null;
  if (fields.number === null) fields.number = '';
  if (fields.title === null) fields.title = '';
  if (fields.variant === null) fields.variant = '';
  if (fields.isbn) fields.isbn = parseCode(fields.isbn).isbn13 || fields.isbn.replace(/[^0-9X]/gi, '');
  store.updateIssueInfo(issue.id, fields);
  // Remember what was changed by hand, so loading details from GCD keeps it
  const changed = Object.keys(fields).filter((k) => fields[k] !== (issue[k] ?? (['number', 'title', 'variant'].includes(k) ? '' : null)));
  if (changed.length) store.markUserFields(issue.id, changed);
  res.json(store.getIssueWithSeries(issue.id));
});

app.delete('/api/issues/:id', route(async (req, res) => {
  const issue = issueOr404(req, res);
  if (!issue) return;
  if (issue.gcd_id) return res.status(400).json({ error: 'not_custom' });
  store.deleteIssue(issue.id);
  await removeCoverFiles([issue.cover_file]);
  res.json({ ok: true });
}));

app.post('/api/issues/:id/refresh', route(async (req, res) => {
  const issue = issueOr404(req, res);
  if (!issue) return;
  if (!issue.gcd_id) return res.status(400).json({ error: 'not_from_gcd' });
  store.updateIssueInfo(issue.id, { details_failed: 0 });
  await loadDetails(issue, { refresh: true });
  res.json(store.getIssueWithSeries(issue.id));
}));

// A photo as the cover. The browser makes it small first (900 px high, JPEG), so 5 MB is
// plenty; catalog.js checks the bytes really are a picture.
app.put('/api/issues/:id/cover', express.raw({ type: 'image/*', limit: '5mb' }), route(async (req, res) => {
  const issue = issueOr404(req, res);
  if (!issue) return;
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'image_required' });
  await saveCoverUpload(issue.id, req.body);
  res.json(store.getIssueWithSeries(issue.id));
}));

app.patch('/api/issues/:id/mine', (req, res) => {
  const issue = issueOr404(req, res);
  if (!issue) return;
  const rating = req.body.rating === undefined ? undefined : Math.max(0, Math.min(5, id(req.body.rating) || 0));
  const notes = req.body.notes === undefined ? undefined : String(req.body.notes).slice(0, 5000);
  store.setPersonal(issue.id, { rating, notes });
  res.json(store.getIssueWithSeries(issue.id));
});

// Sets owned/read/wanted on many issues at once: { ids: [...], owned: true, read: false }
app.post('/api/status', (req, res) => {
  const ids = [...new Set((Array.isArray(req.body.ids) ? req.body.ids : []).map(id).filter(Number.isInteger))].slice(0, 10_000);
  const flags = {};
  for (const flag of ['owned', 'read', 'wanted']) if (typeof req.body[flag] === 'boolean') flags[flag] = req.body[flag];
  if (!ids.length || !Object.keys(flags).length) return res.status(400).json({ error: 'bad_request' });
  if (store.existingIssueIds(ids).length !== ids.length) return res.status(400).json({ error: 'not_found' });
  store.setStatus(ids, flags);
  // Marking something owned in a series you don't track yet adds the series to your collection
  if (flags.owned || flags.read || flags.wanted) {
    const seriesIds = new Set(ids.map((i) => store.getIssue(i)?.series_id).filter(Boolean));
    for (const s of seriesIds) store.setCollected(s, true);
  }
  res.json({ ok: true });
});

// --- barcode / ISBN ---

app.get('/api/lookup/:code', route(async (req, res) => {
  const parsed = parseCode(req.params.code);
  if (parsed.code.length < 8) return res.status(400).json({ error: 'bad_code' });
  const matches = store.findByCode(parsed.code, parsed.isbn13, parsed.isbn10);
  const book = !matches.length && parsed.isbn13 ? await lookupIsbn(parsed.isbn13) : null;
  res.json({ ...parsed, matches, book });
}));

// The DNB/Open Library cover for an ISBN, passed through so the scan result can show it
app.get('/api/library-cover/:isbn', route(async (req, res) => {
  const { isbn13 } = parseCode(req.params.isbn);
  if (!isbn13) return res.status(400).end();
  for (const url of libraryCoverUrls(isbn13)) {
    const image = await fetchImage(url).catch(() => null);
    if (image) return res.type(image.type).set('Cache-Control', 'private, max-age=86400').send(image.buffer);
  }
  res.status(404).end();
}));

// Remembers a scanned code on an issue so the next scan finds it directly.
// Also takes the library's cover if the issue has none.
app.post('/api/issues/:id/code', route(async (req, res) => {
  const issue = issueOr404(req, res);
  if (!issue) return;
  const parsed = parseCode(req.body.code);
  if (parsed.isbn13 && !issue.isbn) {
    store.updateIssueInfo(issue.id, { isbn: parsed.isbn13 });
    store.markUserFields(issue.id, ['isbn']);
  } else if (!parsed.isbn13 && parsed.code.length >= 8 && !issue.barcode) {
    store.updateIssueInfo(issue.id, { barcode: parsed.code });
    store.markUserFields(issue.id, ['barcode']);
  }
  const cover = String(req.body.cover || '');
  if (!issue.cover_file && /^https:\/\/(portal\.dnb\.de|covers\.openlibrary\.org)\//.test(cover)) {
    try {
      await downloadCover(issue.id, cover);
    } catch (err) {
      console.warn(`Library cover for issue ${issue.id}: ${err.message}`);
    }
  }
  res.json(store.getIssueWithSeries(issue.id));
}));

// --- settings & export ---

app.get('/api/system', (req, res) => {
  res.json({
    gcd: usage(),
    worker: workerStatus(),
    covers: store.coverCount(),
    comicvine: { ...comicVineUsage(), waiting: store.countCvCoversWaiting() },
  });
});

// What's going on in the background, per series of the collection: covers coming
// from Comic Vine, series that need their Comic Vine series picked, GCD details.
app.get('/api/activity', (req, res) => {
  const gcd = usage();
  const cv = comicVineUsage();
  const series = [];
  for (const p of store.collectionProgress()) {
    const cvStatus = cv.enabled ? seriesCvStatus(p.id) : null;
    const needsPick = cv.enabled && (p.cv_state === 'unmatched' || p.cv_state === null);
    if (!p.covers_waiting && !p.details_waiting && !needsPick && !(cvStatus?.volume && !cvStatus.synced)) continue;
    const details = p.details_waiting ? seriesCoverStatus(p.id) : null;
    series.push({
      id: p.id,
      name: p.name,
      cv: cvStatus && {
        state: cvStatus.state,
        volumeName: cvStatus.volume?.name ?? null,
        synced: cvStatus.synced,
        done: p.covers_done,
        waiting: p.covers_waiting,
        doneAt: cvStatus.doneAt,
      },
      details: { done: p.details_done, waiting: p.details_waiting, doneAt: details?.doneAt ?? null, requested: details?.requested ?? false },
    });
  }
  const cvSeries = series.filter((s) => s.cv?.waiting);
  res.json({
    comicvine: { enabled: cv.enabled, cooldownUntil: cv.cooldownUntil, waiting: cvSeries.reduce((n, s) => n + s.cv.waiting, 0), doneAt: cvSeries.map((s) => s.cv.doneAt).sort().at(-1) ?? null },
    gcd: { perHour: gcd.backgroundPerHour, pausedUntil: gcd.cooldownUntil, account: gcd.account },
    series,
  });
});

app.get('/api/export.json', (req, res) => {
  res.set('Cache-Control', 'private, no-store'); // everything you have: no copy in any cache
  res.attachment(`stapel-${new Date().toISOString().slice(0, 10)}.json`)
    .json({ app: 'stapel', exportedAt: store.now(), series: store.exportSeries(), items: store.exportRows() });
});

// A backup put back (db.js, restoreMarks): up to 50 MB, read only after the login check. Series it
// made are synced from GCD and get covers in the background, like any series added.
app.post('/api/restore', bigJson('50mb'), (req, res) => {
  const result = store.restoreMarks(req.body);
  wakeCovers();
  res.json(result);
});

app.get('/api/export.csv', (req, res) => {
  res.set('Cache-Control', 'private, no-store'); // everything you have: no copy in any cache
  const rows = store.exportRows();
  const columns = rows.length ? Object.keys(rows[0]) : ['series'];
  // Text starting with = + - @ would run as a formula in a spreadsheet; a leading ' keeps it text
  const text = (v) => (typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : String(v));
  const cell = (v) => (v == null ? '' : /[",;\r\n]/.test(text(v)) ? `"${text(v).replace(/"/g, '""')}"` : text(v));
  const csv = [columns.join(';'), ...rows.map((r) => columns.map((c) => cell(r[c])).join(';'))].join('\r\n');
  res.attachment(`stapel-${new Date().toISOString().slice(0, 10)}.csv`).type('text/csv').send(`﻿${csv}`);
});

// --- static files ---

// Covers are behind the login, so shared caches (Cloudflare) must not keep them
servePrivateFiles(app, '/covers', store.COVER_DIR);
// The barcode scanner's reader is WebAssembly (barcode-detector, kit/README.md)
serveFrontend(app, distDir, { csp: { 'script-src': "'wasm-unsafe-eval'" } });

app.use(errorHandler((err, req, res) => {
  if (err instanceof GcdBusyError) res.status(503).json({ error: 'gcd_busy', retryAt: err.retryAt });
  else if (err instanceof GcdNotFoundError) res.status(404).json({ error: 'gcd_not_found' });
  else if (err instanceof ComicVineBusyError) res.status(503).json({ error: 'comicvine_busy', retryAt: err.retryAt });
  else return false;
  return true;
}));

await auth.ensureAdmin();
app.listen(PORT, () => {
  console.log(`Stapel listening on :${PORT}`);
  startWorker();
  startCoverWorker();
});
