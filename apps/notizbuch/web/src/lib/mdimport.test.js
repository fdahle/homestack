import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportZip } from '../../../server/export.js';
import { parseFrontMatter, parseMarkdownNote, readMarkdownImport } from './mdimport.js';

test('parseFrontMatter parses Notizbuch export front matter and YAML list syntax', () => {
  const raw = [
    '---',
    'title: "Einkauf \\"Samstag\\""',
    'labels: ["Haus", "Wichtig"]',
    'color: yellow',
    'pinned: true',
    'archived: 2026-03-01T12:00:00.000Z',
    'created: 2026-02-01T08:00:00.000Z',
    'updated: 2026-02-10T09:30:00.000Z',
    '---',
    '',
    '# Einkauf "Samstag"',
    '',
    '- [ ] Milch',
  ].join('\n');

  const { meta, body } = parseFrontMatter(raw);
  assert.equal(meta.title, 'Einkauf "Samstag"');
  assert.deepEqual(meta.labels, ['Haus', 'Wichtig']);
  assert.equal(meta.color, 'yellow');
  assert.equal(meta.pinned, true);
  assert.equal(meta.archived, '2026-03-01T12:00:00.000Z');
  assert.match(body, /^# Einkauf/);

  const yamlList = '---\ntags:\n  - Arbeit\n  - "Projekt A"\n---\nHallo';
  assert.deepEqual(parseFrontMatter(yamlList).meta.tags, ['Arbeit', 'Projekt A']);
});

test('parseMarkdownNote handles plain .md with H1 or filename title', () => {
  const withH1 = parseMarkdownNote('# Rezept\n\nMehl und Eier', { path: 'rezept.md' });
  assert.equal(withH1.fields.title, 'Rezept');
  assert.equal(withH1.fields.body, 'Mehl und Eier');
  assert.equal(withH1.hasFrontMatterCreated, false);

  const plain = parseMarkdownNote('Einfach Text ohne Titel', { path: 'Ideenliste.md' });
  assert.equal(plain.fields.title, 'Ideenliste');
  assert.equal(plain.fields.body, 'Einfach Text ohne Titel');
});

test('readMarkdownImport round-trips a full Notizbuch exportZip with attachments and archive', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'notizbuch-mdimport-'));
  try {
    writeFileSync(join(dir, 'f1'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    writeFileSync(join(dir, 'f2'), Buffer.from('PDF data'));

    const exportedNotes = [
      {
        title: 'Urlaub',
        body: '- [ ] Koffer packen\n- [x] Flug buchen',
        labels: ['Reise', 'Sommer'],
        color: 'teal',
        pinned: true,
        archived_at: null,
        created_at: '2026-04-01T10:00:00.000Z',
        updated_at: '2026-04-02T11:00:00.000Z',
        files: [
          { id: 'f1', name: 'strand.png', type: 'image/png', created_at: '2026-04-01T10:05:00.000Z' },
          { id: 'f2', name: 'ticket.pdf', type: 'application/pdf', created_at: '2026-04-01T10:06:00.000Z' },
        ],
      },
      {
        title: 'Alte Notiz',
        body: 'Schon erledigt.\n\n[External](https://example.com)',
        labels: [],
        color: '',
        pinned: false,
        archived_at: '2026-03-15T09:00:00.000Z',
        created_at: '2026-03-01T08:00:00.000Z',
        updated_at: '2026-03-15T09:00:00.000Z',
        files: [],
      },
    ];

    const chunks = await Array.fromAsync(exportZip(exportedNotes, dir));
    const zipFile = new File(chunks, 'Notizbuch 2026-04-03.zip', { type: 'application/zip' });
    const brokenZip = new File(['not a zip'], 'kaputt.zip', { type: 'application/zip' });
    const looseMd = new File(['# Lose\n\nHallo Welt'], 'lose.md', { type: 'text/markdown' });

    const { notes, unreadable } = await readMarkdownImport([zipFile, brokenZip, looseMd]);
    assert.deepEqual(unreadable, ['kaputt.zip']);
    assert.equal(notes.length, 3);

    const archived = notes.find((n) => n.fields.title === 'Alte Notiz');
    assert.equal(archived.fields.archived_at, '2026-03-15T09:00:00.000Z');
    assert.equal(archived.fields.body, 'Schon erledigt.\n\n[External](https://example.com)');

    const urlaub = notes.find((n) => n.fields.title === 'Urlaub');
    assert.equal(urlaub.fields.body, '- [ ] Koffer packen\n- [x] Flug buchen');
    assert.deepEqual(urlaub.fields.labels, ['Reise', 'Sommer']);
    assert.equal(urlaub.fields.color, 'teal');
    assert.equal(urlaub.fields.pinned, true);
    assert.equal(urlaub.fields.archived_at, null);
    assert.equal(urlaub.fields.created_at, '2026-04-01T10:00:00.000Z');
    assert.equal(urlaub.fields.updated_at, '2026-04-02T11:00:00.000Z');
    assert.deepEqual(urlaub.files.map((f) => [f.name, f.type]), [
      ['strand.png', 'image/png'],
      ['ticket.pdf', 'application/pdf'],
    ]);
    assert.equal((await (await urlaub.files[0].open()).arrayBuffer()).byteLength, 4);

    const lose = notes.find((n) => n.fields.title === 'Lose');
    assert.equal(lose.fields.body, 'Hallo Welt');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
