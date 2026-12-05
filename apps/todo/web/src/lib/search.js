// Accent- and umlaut-folding text normalization and task search:
// "muller" matches "Müller", "strasse" matches "Straße", "cafe" matches "Café".

export const norm = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/ß/g, 'ss');

export function matchesQuery(task, query) {
  const words = norm(query).split(/\s+/).filter(Boolean);
  if (!words.length) return false;
  const parts = [
    task.title,
    task.note,
    ...(task.subtasks || []).map((s) => s.title),
    ...(task.people || []).map((p) => p.name),
  ];
  const text = norm(parts.join('\n'));
  return words.every((w) => text.includes(w));
}
