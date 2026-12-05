// A task handed over to another homestack app (Notizbuch: "Als Notiz"), and what another app
// hands over becoming a task. The format is the kit's (kit/links.js):
//   { title, text, items: [{ text, done }], labels, from: { app, url } }
// The lengths are the server's (server/tasks.js): it refuses longer ones.

const TITLE_MAX = 500;
const NOTE_MAX = 20_000;
const SUBTASKS_MAX = 200;

// dueText: "Fällig: 3. Dezember, 14:30" or '' (the page words it in its language).
// appNames: the homestack apps' names. A line that is only a link back to one of them
// ("Notizbuch: https://…", from an earlier handoff) stays behind, so links don't pile up when
// something goes back and forth.
export function taskToHandoff(task, { listName = '', dueText = '', appNames = [], url = null } = {}) {
  const backLink = (line) => appNames.some((name) => line.startsWith(`${name}: `) && /^https?:\/\/\S+$/.test(line.slice(name.length + 2).trim()));
  const note = task.note.split('\n').filter((line) => !backLink(line.trim())).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const text = [dueText, note].filter(Boolean).join('\n\n');
  return {
    title: task.title.trim(),
    text,
    items: task.subtasks.filter((s) => s.title.trim()).map((s) => ({ text: s.title.trim(), done: s.done })),
    labels: listName ? [listName] : [],
    from: { app: 'todo', url },
  };
}

// lists: [{ id, name }]. The list named like one of the labels, else `fallbackList`.
// appName: "Notizbuch", for the link back at the end of the note.
export function handoffToTask(data, { lists = [], fallbackList = null, appName = '', newId = () => crypto.randomUUID().slice(0, 8) } = {}) {
  const wanted = data.labels.map((l) => l.toLowerCase());
  const list = lists.find((l) => wanted.includes(l.name.trim().toLowerCase()));
  const back = data.from.url ? `${appName || 'Link'}: ${data.from.url}` : '';
  let note = data.text;
  if (back) {
    // The link back always fits: the text gives way
    const room = NOTE_MAX - back.length - 2;
    note = note.length > room ? `${note.slice(0, room - 1)}…` : note;
    note = note ? `${note}\n\n${back}` : back;
  }
  return {
    title: data.title.slice(0, TITLE_MAX),
    note: note.slice(0, NOTE_MAX),
    subtasks: data.items.slice(0, SUBTASKS_MAX).map((i) => ({ id: newId(), title: i.text.slice(0, TITLE_MAX), done: i.done })),
    list_id: list?.id ?? fallbackList,
  };
}

// The web addresses in a task's note, each once, without a full stop or bracket after it
export function linksIn(text) {
  const found = (text || '').match(/https?:\/\/[^\s<>"]+/g) || [];
  return [...new Set(found.map((u) => u.replace(/[.,;:!?)\]]+$/, '')))];
}
