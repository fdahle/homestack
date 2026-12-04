import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handoffToTask, linksIn, taskToHandoff } from './handoff.js';

let n = 0;
const newId = () => `s${++n}`;

test('a note handed over becomes a task in the list named like its label, with a link back', () => {
  n = 0;
  const data = {
    title: 'Umzug',
    text: 'Bis Ende März.',
    items: [{ text: 'Kisten', done: false }, { text: 'Kündigen', done: true }],
    labels: ['Zuhause', 'haushalt'],
    from: { app: 'notizbuch', url: 'https://notes.example.org/note/1' },
  };
  const lists = [{ id: 'L1', name: 'Arbeit' }, { id: 'L2', name: 'Haushalt' }];
  assert.deepEqual(handoffToTask(data, { lists, fallbackList: 'L1', appName: 'Notizbuch', newId }), {
    title: 'Umzug',
    note: 'Bis Ende März.\n\nNotizbuch: https://notes.example.org/note/1',
    subtasks: [{ id: 's1', title: 'Kisten', done: false }, { id: 's2', title: 'Kündigen', done: true }],
    list_id: 'L2',
  });
});

test('no list with a matching name: the fallback; the server\'s limits hold', () => {
  const data = { title: 'x'.repeat(900), text: 'y'.repeat(30_000), items: Array.from({ length: 300 }, () => ({ text: 'z', done: false })), labels: ['Nope'], from: { app: 'notizbuch', url: 'https://n.example.org/note/2' } };
  const task = handoffToTask(data, { lists: [{ id: 'L1', name: 'Arbeit' }], fallbackList: null, appName: 'Notizbuch', newId });
  assert.equal(task.list_id, null);
  assert.equal(task.title.length, 500);
  assert.equal(task.subtasks.length, 200);
  assert.ok(task.note.length <= 20_000);
  assert.ok(task.note.endsWith('Notizbuch: https://n.example.org/note/2'));
});

test('a task handed over: the date first, the subtasks as items, the list as a label', () => {
  const task = { title: ' Steuer ', note: 'Belege im Ordner', subtasks: [{ id: 'a', title: 'Belege', done: true }, { id: 'b', title: ' ', done: false }] };
  assert.deepEqual(taskToHandoff(task, { listName: 'Arbeit', dueText: 'Fällig: 3. Dezember' }), {
    title: 'Steuer',
    text: 'Fällig: 3. Dezember\n\nBelege im Ordner',
    items: [{ text: 'Belege', done: true }],
    labels: ['Arbeit'],
    from: { app: 'todo', url: null },
  });
  assert.deepEqual(taskToHandoff(task, { url: 'https://tasks.example.org/task/1' }).from, {
    app: 'todo',
    url: 'https://tasks.example.org/task/1',
  });
});

test('links in a note, each once, without the full stop after them', () => {
  assert.deepEqual(linksIn('Siehe https://a.example.org/x. Und (https://b.example.org) oder https://a.example.org/x'), ['https://a.example.org/x', 'https://b.example.org']);
  assert.deepEqual(linksIn(''), []);
});

test('a link back from an earlier handoff stays behind', () => {
  const task = { title: 'Umzug', note: 'Bis März.\n\nNotizbuch: https://notes.example.org/note/1', subtasks: [] };
  assert.equal(taskToHandoff(task, { appNames: ['Notizbuch', 'To-do'] }).text, 'Bis März.');
  const other = { title: 'x', note: 'Notizbuch: siehe oben', subtasks: [] };
  assert.equal(taskToHandoff(other, { appNames: ['Notizbuch'] }).text, 'Notizbuch: siehe oben');
});
