// A note handed over to another homestack app (To-do: "Als Aufgabe"), and what another app
// hands over becoming a note. The format is the kit's (kit/links.js):
//   { title, text, items: [{ text, done }], labels, from: { app, url } }

import { inlineText } from './markdown.js';

const CHECK = /^\s*[-*+] \[( |x|X)\]\s?(.*)$/;
const HEADING = /^#{1,6}\s+/;

const tidy = (lines) => lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();

// The checklist becomes the items (subtasks), the rest stays text. A note without a title takes
// its first line of text as one, or else its first checklist item.
export function noteToHandoff(note, url) {
  const items = [];
  const rest = [];
  let inFence = false;
  for (const line of (note.body || '').split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    const m = !inFence && line.match(CHECK);
    if (m) {
      const text = inlineText(m[2]);
      if (text) items.push({ text, done: m[1] !== ' ' });
    } else {
      rest.push(line);
    }
  }
  let title = (note.title || '').trim();
  if (!title) {
    const i = rest.findIndex((l) => l.trim() && !/^\s*(```|~~~)/.test(l));
    if (i >= 0) {
      title = inlineText(rest[i].replace(HEADING, '').replace(/^\s*(?:[-*+]|\d+[.)])\s+/, ''));
      rest.splice(i, 1);
    } else if (items.length) {
      title = items.shift().text;
    }
  }
  return { title, text: tidy(rest), items, labels: [...(note.labels || [])], from: { app: 'notizbuch', url } };
}

// What another app handed over, as a new note's fields: the text, then the items as a
// checklist, then a link back to where it came from (appName: "To-do")
export function handoffToNote(data, appName = '') {
  const parts = [];
  if (data.text) parts.push(data.text);
  if (data.items.length) parts.push(data.items.map((i) => `- [${i.done ? 'x' : ' '}] ${i.text}`).join('\n'));
  if (data.from.url) parts.push(`[${appName || data.from.url}](${data.from.url})`);
  return { title: data.title.slice(0, 300), body: parts.join('\n\n').slice(0, 500_000), labels: data.labels };
}
