import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handoffToNote, noteToHandoff } from './handoff.js';

const URL = 'https://notes.example.org/note/1';

test('the checklist becomes items, the rest stays text', () => {
  const note = { title: 'Umzug', body: 'Bis Ende März.\n\n- [ ] Kisten **besorgen**\n- [x] Kündigen\n\n\n\nTel. 0123', labels: ['Zuhause'] };
  assert.deepEqual(noteToHandoff(note, URL), {
    title: 'Umzug',
    text: 'Bis Ende März.\n\nTel. 0123',
    items: [{ text: 'Kisten besorgen', done: false }, { text: 'Kündigen', done: true }],
    labels: ['Zuhause'],
    from: { app: 'notizbuch', url: URL },
  });
});

test('without a title, the first line of text is one', () => {
  const out = noteToHandoff({ title: '', body: '## Zahnarzt anrufen\nwegen der Krone', labels: [] }, URL);
  assert.equal(out.title, 'Zahnarzt anrufen');
  assert.equal(out.text, 'wegen der Krone');
});

test('only a checklist and no title: the first item is the title', () => {
  const out = noteToHandoff({ title: '', body: '- [ ] Milch\n- [ ] Brot', labels: [] }, URL);
  assert.equal(out.title, 'Milch');
  assert.deepEqual(out.items, [{ text: 'Brot', done: false }]);
});

test('a checklist inside a code block stays text', () => {
  const out = noteToHandoff({ title: 'x', body: '```\n- [ ] not an item\n```', labels: [] }, URL);
  assert.deepEqual(out.items, []);
  assert.equal(out.text, '```\n- [ ] not an item\n```');
});

test('a task handed over becomes text, checklist and a link back', () => {
  const data = { title: 'Steuer', text: 'Fällig: 3. Dezember', items: [{ text: 'Belege', done: true }, { text: 'Abschicken', done: false }], labels: ['Arbeit'], from: { app: 'todo', url: 'https://tasks.example.org/task/9' } };
  assert.deepEqual(handoffToNote(data, 'To-do'), {
    title: 'Steuer',
    body: 'Fällig: 3. Dezember\n\n- [x] Belege\n- [ ] Abschicken\n\n[To-do](https://tasks.example.org/task/9)',
    labels: ['Arbeit'],
  });
});
