import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase } from './db.js';
import { createUserStore } from './kit/users.js';
import { cleanPatch, createNoteStore } from './notes.js';
import { exportZip, noteMarkdown, safeName } from './export.js';
import { zip } from './zip.js';

function setup() {
  const { notes } = openDatabase(':memory:');
  return { notes };
}

const at = '2026-11-21T10:00:00.000Z';
const create = (id, fields = {}) => ({ kind: 'note', id, base_seq: 0, patch: { title: '', body: '', labels: [], created_at: at, updated_at: at, ...fields } });

test('a note written offline arrives, and comes back with its seq', () => {
  const { notes } = setup();
  const id = randomUUID();
  const { answer } = notes.sync({ since: 0, changes: [create(id, { title: 'Einkauf', body: '- [ ] Milch' })] });
  assert.equal(answer.items.note.length, 1);
  assert.equal(answer.items.note[0].title, 'Einkauf');
  assert.equal(answer.items.note[0].body, '- [ ] Milch');
  assert.equal(answer.items.note[0].seq, answer.seq);
  assert.deepEqual(answer.conflicts, []);
});

test('since only returns what changed after it', () => {
  const { notes } = setup();
  const a = randomUUID();
  const b = randomUUID();
  const first = notes.sync({ changes: [create(a)] }).answer;
  notes.sync({ changes: [create(b)] });
  const later = notes.sync({ since: first.seq }).answer;
  assert.deepEqual(later.items.note.map((n) => n.id), [b]);
});

test('two devices change the text: the second one becomes a copy, nothing is lost', () => {
  const { notes } = setup();
  const id = randomUUID();
  const base = notes.sync({ changes: [create(id, { title: 'Ideen', body: 'eins' })] }).answer.seq;
  // Phone, then laptop, both starting from `base`
  notes.sync({ changes: [{ kind: 'note', id, base_seq: base, patch: { body: 'eins, zwei' } }] });
  const { answer } = notes.sync({ since: base, changes: [{ kind: 'note', id, base_seq: base, patch: { body: 'eins, drei', pinned: true } }] });
  assert.equal(answer.conflicts.length, 1);
  const original = answer.items.note.find((n) => n.id === id);
  const copy = answer.items.note.find((n) => n.id === answer.conflicts[0].copy);
  assert.equal(original.body, 'eins, zwei');
  assert.equal(original.pinned, true, 'the other fields still take the change');
  assert.equal(copy.body, 'eins, drei');
  assert.equal(copy.title, 'Ideen');
});

test('a device that saw the latest text just overwrites it', () => {
  const { notes } = setup();
  const id = randomUUID();
  notes.sync({ changes: [create(id, { body: 'a' })] });
  const seen = notes.sync({ changes: [{ kind: 'note', id, base_seq: 1, patch: { body: 'b' } }] }).answer.seq;
  const { answer } = notes.sync({ changes: [{ kind: 'note', id, base_seq: seen, patch: { body: 'c' } }] });
  assert.deepEqual(answer.conflicts, []);
  assert.equal(answer.items.note.at(-1).body, 'c');
});

test('only the title changed elsewhere: no copy for the text', () => {
  const { notes } = setup();
  const id = randomUUID();
  const base = notes.sync({ changes: [create(id, { body: 'a' })] }).answer.seq;
  notes.sync({ changes: [{ kind: 'note', id, base_seq: base, patch: { title: 'Neu' } }] });
  const { answer } = notes.sync({ since: base, changes: [{ kind: 'note', id, base_seq: base, patch: { body: 'b' } }] });
  assert.deepEqual(answer.conflicts, []);
  const note = answer.items.note.find((n) => n.id === id);
  assert.equal(note.title, 'Neu');
  assert.equal(note.body, 'b');
});

test('deleting for good leaves only the id, and its files go', () => {
  const { notes } = setup();
  const id = randomUUID();
  const fileId = randomUUID();
  notes.sync({ changes: [create(id, { title: 'Weg' })] });
  notes.addFile({ id: fileId, note_id: id, name: 'a.jpg', type: 'image/jpeg', size: 3 });
  const { answer, removedFiles } = notes.sync({ since: 0, changes: [{ kind: 'note', id, patch: { purge: true } }] });
  assert.deepEqual(removedFiles, [fileId]);
  assert.deepEqual(answer.items.note, [{ id, seq: answer.items.note[0].seq, purged: true }]);
  assert.equal(answer.items.file[0].purged, true);
  // Later changes from a device that hadn't heard yet change nothing
  const again = notes.sync({ since: 0, changes: [{ kind: 'note', id, base_seq: 0, patch: { title: 'Zurück?' } }] }).answer;
  assert.equal(again.items.note[0].purged, true);
});

test('a bad change is rejected without blocking the others', () => {
  const { notes } = setup();
  const good = randomUUID();
  const { answer } = notes.sync({ changes: [{ kind: 'note', id: 'nope', patch: {} }, create(good), { kind: 'note', id: randomUUID(), patch: { labels: 'x' } }] });
  assert.deepEqual(answer.items.note.map((n) => n.id), [good]);
  assert.deepEqual(answer.rejected.map((r) => r.error), ['bad_id', 'bad_labels']);
});

test('the trash empties itself after the given days', () => {
  const { notes } = setup();
  const old = randomUUID();
  const recent = randomUUID();
  notes.sync({ changes: [create(old, { deleted_at: '2026-01-01T00:00:00Z' }), create(recent, { deleted_at: new Date().toISOString() })] });
  notes.emptyOldTrash(30);
  assert.equal(notes.getNote(old).purged, 1);
  assert.equal(notes.getNote(recent).purged, 0);
});

test('patches: labels tidied, future times clamped, unknown fields dropped', () => {
  const p = cleanPatch({ labels: [' Arbeit ', 'arbeit', 'Haus  und Hof', ''], updated_at: '2999-01-01T00:00:00Z', secret: 1 });
  assert.deepEqual(p.labels, ['Arbeit', 'Haus und Hof']);
  assert.ok(Date.parse(p.updated_at) <= Date.now());
  assert.equal('secret' in p, false);
  assert.throws(() => cleanPatch({ body: 'x'.repeat(500_001) }), { code: 'too_large' });
  assert.throws(() => cleanPatch({ archived_at: 'gestern' }), { code: 'bad_archived_at' });
  assert.deepEqual(cleanPatch({ purge: true, title: 'x' }), { purge: true });
});

test('export: Markdown with front matter, names every file system takes', () => {
  const md = noteMarkdown({ title: 'Einkauf', body: '- [ ] Milch', labels: ['Haus'], pinned: false, archived_at: null, created_at: at, updated_at: at }, [{ name: 'a b.jpg', path: 'files/x.jpg', image: true }]);
  assert.match(md, /^---\ntitle: "Einkauf"\nlabels: \["Haus"\]\n/);
  assert.match(md, /# Einkauf\n\n- \[ \] Milch\n/);
  assert.match(md, /!\[a b\.jpg\]\(<files\/x\.jpg>\)/);
  assert.equal(safeName('a/b: c?'), 'a b c');
  assert.equal(safeName('...'), 'Notiz');
});

// The whole ZIP from the pieces zip() hands out
const collect = async (chunks) => Buffer.concat(await Array.fromAsync(chunks));

// Every entry as the central directory lists it, read back through its local header
function readZip(data) {
  const end = data.length - 22;
  assert.equal(data.readUInt32LE(end), 0x06054b50);
  const out = [];
  let at = data.readUInt32LE(end + 16);
  for (let i = 0; i < data.readUInt16LE(end + 10); i++) {
    assert.equal(data.readUInt32LE(at), 0x02014b50);
    const nameLen = data.readUInt16LE(at + 28);
    const local = data.readUInt32LE(at + 42);
    assert.equal(data.readUInt32LE(local), 0x04034b50);
    const method = data.readUInt16LE(local + 8);
    const size = data.readUInt32LE(local + 18);
    const start = local + 30 + data.readUInt16LE(local + 26);
    const body = data.subarray(start, start + size);
    out.push({ name: data.subarray(at + 46, at + 46 + nameLen).toString('utf8'), method, data: method === 8 ? inflateRawSync(body) : body });
    at += 46 + nameLen;
  }
  return out;
}

test('zip: entries can be read back', async () => {
  const data = await collect(zip([{ name: 'Notizbuch/ä.md', data: 'hallo '.repeat(100), date: new Date() }, { name: 'Notizbuch/x', data: Buffer.from([1, 2, 3]) }]));
  assert.equal(data.readUInt32LE(0), 0x04034b50);
  const nameLen = data.readUInt16LE(26);
  assert.equal(data.subarray(30, 30 + nameLen).toString('utf8'), 'Notizbuch/ä.md');
  const size = data.readUInt32LE(18);
  const body = data.subarray(30 + nameLen, 30 + nameLen + size);
  assert.equal(inflateRawSync(body).toString(), 'hallo '.repeat(100));
  // End of central directory: two entries
  assert.equal(data.readUInt32LE(data.length - 22), 0x06054b50);
  assert.equal(data.readUInt16LE(data.length - 12), 2);
  assert.deepEqual(readZip(data).map((e) => [e.name, e.method]), [['Notizbuch/ä.md', 8], ['Notizbuch/x', 0]]);
});

test('export: pictures are stored as they are, text is deflated, missing files left out', async () => {
  const { notes } = setup();
  const dir = mkdtempSync(join(tmpdir(), 'notizbuch-'));
  try {
    const id = randomUUID();
    const photo = randomUUID();
    const text = randomUUID();
    notes.sync({ changes: [create(id, { title: 'Urlaub', body: 'Strand' })] });
    for (const [fileId, name, type] of [[photo, 'a.jpg', 'image/jpeg'], [text, 'b.txt', 'text/plain'], [randomUUID(), 'gone.pdf', 'application/pdf']]) {
      notes.addFile({ id: fileId, note_id: id, name, type, size: 600 });
    }
    writeFileSync(join(dir, photo), 'x'.repeat(600));
    writeFileSync(join(dir, text), 'y'.repeat(600));
    const entries = readZip(await collect(exportZip(notes.notesForExport(), dir)));
    assert.deepEqual(entries.map((e) => [e.name, e.method]), [
      ['Notizbuch/files/Urlaub - a.jpg', 0],
      ['Notizbuch/files/Urlaub - b.txt', 8],
      ['Notizbuch/Urlaub.md', 8],
    ]);
    assert.equal(entries[0].data.toString(), 'x'.repeat(600));
    assert.equal(entries[1].data.toString(), 'y'.repeat(600));
    assert.match(entries[2].data.toString(), /!\[a\.jpg\]\(<files\/Urlaub - a\.jpg>\)/);
    assert.doesNotMatch(entries[2].data.toString(), /gone\.pdf/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a file is deleted through a sync, and other devices learn about it', () => {
  const { notes } = setup();
  const id = randomUUID();
  const fileId = randomUUID();
  const base = notes.sync({ changes: [create(id)] }).answer.seq;
  notes.addFile({ id: fileId, note_id: id, name: 'a.pdf', type: 'application/pdf', size: 3 });
  const { answer, removedFiles } = notes.sync({ since: base, changes: [{ kind: 'file', id: fileId, patch: { purge: true } }] });
  assert.deepEqual(removedFiles, [fileId]);
  assert.equal(answer.items.file.at(-1).purged, true);
  assert.equal(notes.fileFor(fileId), null);
});

test("an upload can't reuse a purged id or attach to a missing note", () => {
  const { notes } = setup();
  const mine = randomUUID();
  const fileId = randomUUID();
  notes.sync({ changes: [create(mine)] });
  const meta = { id: fileId, note_id: mine, name: 'a.jpg', type: 'image/jpeg', size: 3 };
  assert.equal(notes.checkUpload(meta), null, 'new: may be written');
  notes.addFile(meta);
  assert.equal(notes.checkUpload(meta).id, fileId, 'sent again: comes back, nothing written');
  // Deleted for good: sending it again doesn't bring it (or its bytes) back
  notes.sync({ changes: [{ kind: 'file', id: fileId, patch: { purge: true } }] });
  assert.throws(() => notes.checkUpload(meta), { code: 'bad_id' });
  // Non-existent note
  assert.throws(() => notes.checkUpload({ ...meta, id: randomUUID(), note_id: randomUUID() }), { code: 'bad_note' });
});

test('storage limit for attached files; deleted ones no longer count', () => {
  const { notes } = setup();
  const id = randomUUID();
  notes.sync({ changes: [create(id)] });
  assert.equal(notes.bytesUsed(), 0);
  const file = (size) => ({ id: randomUUID(), note_id: id, name: 'a', type: 'text/plain', size });
  const first = file(600);
  notes.addFile(first, 1000);
  assert.equal(notes.bytesUsed(), 600);
  assert.throws(() => notes.checkUpload(file(500), 1000), { code: 'storage_full' });
  assert.equal(notes.checkUpload(file(400), 1000), null, 'exactly full is fine');
  // Sending the same file again doesn't count it twice
  assert.equal(notes.checkUpload(first, 1000).id, first.id);
  notes.sync({ changes: [{ kind: 'file', id: first.id, patch: { purge: true } }] });
  assert.equal(notes.bytesUsed(), 0);
  assert.equal(notes.checkUpload(file(900), 1000), null);
});

test('a colour is kept, changed and taken off; one the server does not know is rejected', () => {
  const { notes } = setup();
  const id = randomUUID();
  const first = notes.sync({ changes: [create(id, { color: 'yellow' })] }).answer;
  assert.equal(first.items.note[0].color, 'yellow');
  const seq = first.seq;
  assert.equal(notes.sync({ since: seq, changes: [{ kind: 'note', id, base_seq: seq, patch: { color: 'darkblue' } }] }).answer.items.note[0].color, 'darkblue');
  assert.equal(notes.sync({ changes: [{ kind: 'note', id, base_seq: seq, patch: { color: '' } }] }).answer.items.note[0].color, '');
  const { answer } = notes.sync({ changes: [{ kind: 'note', id, base_seq: seq, patch: { color: 'gold' } }] });
  assert.deepEqual(answer.rejected, [{ kind: 'note', id, error: 'bad_color' }]);
  assert.equal(notes.sync({ changes: [create(randomUUID())] }).answer.items.note.at(-1).color, '', 'none by default');
});

test('the copy made when two devices change the text keeps the colour', () => {
  const { notes } = setup();
  const id = randomUUID();
  const base = notes.sync({ changes: [create(id, { body: 'a', color: 'green' })] }).answer.seq;
  notes.sync({ changes: [{ kind: 'note', id, base_seq: base, patch: { body: 'b' } }] });
  const { answer } = notes.sync({ since: base, changes: [{ kind: 'note', id, base_seq: base, patch: { body: 'c' } }] });
  assert.equal(answer.items.note.find((n) => n.id === answer.conflicts[0].copy).color, 'green');
});

test('a legacy database with user_id and without colours migrates cleanly', () => {
  const db = new DatabaseSync(':memory:');
  const users = createUserStore(db);
  const me = users.createUser({ username: 'me', displayName: 'Me', passwordHash: 'x' });
  db.exec(`CREATE TABLE notes (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, title TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '',
    labels TEXT NOT NULL DEFAULT '[]', pinned INTEGER NOT NULL DEFAULT 0, archived_at TEXT, deleted_at TEXT, purged INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, seq INTEGER NOT NULL, body_seq INTEGER NOT NULL DEFAULT 0)`);
  db.exec(`CREATE TABLE files (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, note_id TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL,
    size INTEGER NOT NULL, width INTEGER, height INTEGER, created_at TEXT NOT NULL, purged INTEGER NOT NULL DEFAULT 0, seq INTEGER NOT NULL)`);
  const old = randomUUID();
  const oldFile = randomUUID();
  db.prepare("INSERT INTO notes (id, user_id, title, created_at, updated_at, seq) VALUES (?, ?, 'Alt', ?, ?, 1)").run(old, me, at, at);
  db.prepare("INSERT INTO files (id, user_id, note_id, name, type, size, created_at, seq) VALUES (?, ?, ?, 'a.txt', 'text/plain', 5, ?, 2)").run(oldFile, me, old, at);
  const notes = createNoteStore(db);
  createNoteStore(db); // opening it again changes nothing
  const { answer } = notes.sync({ changes: [create(randomUUID(), { color: 'pink' })] });
  assert.equal(answer.items.note.find((n) => n.id === old).color, '');
  assert.equal(answer.items.note.find((n) => n.id !== old).color, 'pink');
  assert.equal(notes.fileFor(oldFile).name, 'a.txt');
});

test('export: the colour is in the front matter', () => {
  const md = noteMarkdown({ title: '', body: 'x', labels: [], color: 'teal', pinned: true, archived_at: null, created_at: at, updated_at: at });
  assert.match(md, /^---\ncolor: teal\npinned: true\n/);
});

test('the copy made when two devices change the text keeps the labels that came with it', () => {
  const { notes } = setup();
  const id = randomUUID();
  const base = notes.sync({ changes: [create(id, { body: 'a', labels: ['Alt'] })] }).answer.seq;
  notes.sync({ changes: [{ kind: 'note', id, base_seq: base, patch: { body: 'b' } }] });
  const { answer } = notes.sync({ since: base, changes: [{ kind: 'note', id, base_seq: base, patch: { body: 'c', labels: ['Neu'] } }] });
  assert.deepEqual(answer.items.note.find((n) => n.id === answer.conflicts[0].copy).labels, ['Neu']);
  // Without labels in the change, the note's own
  const id2 = randomUUID();
  const base2 = notes.sync({ changes: [create(id2, { body: 'a', labels: ['Alt'] })] }).answer.seq;
  notes.sync({ changes: [{ kind: 'note', id: id2, base_seq: base2, patch: { body: 'b' } }] });
  const second = notes.sync({ since: base2, changes: [{ kind: 'note', id: id2, base_seq: base2, patch: { body: 'c' } }] }).answer;
  assert.deepEqual(second.items.note.find((n) => n.id === second.conflicts[0].copy).labels, ['Alt']);
});

test('the trash empties deleted areas too', () => {
  const { notes } = setup();
  const old = randomUUID();
  const kept = randomUUID();
  notes.sync({
    changes: [
      { kind: 'area', id: old, patch: { name: 'Alt', members: ['x'], deleted_at: '2026-01-01T00:00:00Z', created_at: at, updated_at: at } },
      { kind: 'area', id: kept, patch: { name: 'Neu', members: [], created_at: at, updated_at: at } },
    ],
  });
  assert.deepEqual(notes.emptyOldTrash(30), []);
  const areas = notes.sync({ since: 0 }).answer.items.area;
  assert.equal(areas.find((a) => a.id === old).purged, true);
  assert.equal(areas.find((a) => a.id === kept).name, 'Neu');
});
