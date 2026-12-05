import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deleteChecked, sortCheckedToBottom, uncheckAll } from './checklist.js';

test('uncheckAll unchecks top-level and nested items, skipping code fences', () => {
  const md = [
    '# Packliste',
    '- [x] Reisepass',
    '- [X] Ladegerät',
    '  - [x] USB-C',
    '  - [ ] Adapter',
    '- [ ] Zahnbürste',
    '```md',
    '- [x] bleibt im Code',
    '```',
  ].join('\n');

  assert.equal(
    uncheckAll(md),
    [
      '# Packliste',
      '- [ ] Reisepass',
      '- [ ] Ladegerät',
      '  - [ ] USB-C',
      '  - [ ] Adapter',
      '- [ ] Zahnbürste',
      '```md',
      '- [x] bleibt im Code',
      '```',
    ].join('\n'),
  );
});

test('deleteChecked removes checked items with their nested children and keeps unchecked ones', () => {
  const md = [
    '# Einkauf',
    '',
    '- [x] Brot\\',
    '  2 Stück',
    '- [ ] Milch',
    '  - [x] Hafermilch',
    '  - [ ] Vollmilch',
    '- [X] Butter',
    '  - [ ] Bio',
    '',
    'Notiz am Ende',
  ].join('\n');

  assert.equal(
    deleteChecked(md),
    [
      '# Einkauf',
      '',
      '- [ ] Milch',
      '  - [ ] Vollmilch',
      '',
      'Notiz am Ende',
    ].join('\n'),
  );
});

test('deleteChecked cleans up cleanly when every item is checked', () => {
  assert.equal(deleteChecked('- [x] eins\n- [x] zwei'), '');
  assert.equal(deleteChecked('# Titel\n\n- [x] eins\n\nEnde'), '# Titel\n\nEnde');
});

test('sortCheckedToBottom stably moves checked items below unchecked items, per block and nested', () => {
  const md = [
    '## Obst',
    '- [x] Äpfel',
    '- [ ] Bananen',
    '  - [x] reif',
    '  - [ ] grün',
    '- [x] Birnen\\',
    '  2 kg',
    '- [ ] Orangen',
    '',
    '## Getränke',
    '- [x] Wasser',
    '- [ ] Saft',
  ].join('\n');

  assert.equal(
    sortCheckedToBottom(md),
    [
      '## Obst',
      '- [ ] Bananen',
      '  - [ ] grün',
      '  - [x] reif',
      '- [ ] Orangen',
      '- [x] Äpfel',
      '- [x] Birnen\\',
      '  2 kg',
      '',
      '## Getränke',
      '- [ ] Saft',
      '- [x] Wasser',
    ].join('\n'),
  );
});

test('helpers leave code blocks untouched', () => {
  const md = '```\n- [x] a\n- [ ] b\n```';
  assert.equal(uncheckAll(md), md);
  assert.equal(deleteChecked(md), md);
  assert.equal(sortCheckedToBottom(md), md);
});
