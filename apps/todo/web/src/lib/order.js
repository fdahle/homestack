// Pure reordering helpers for subtasks (array order) and lists (position numbers).

export function moveSubtaskList(subtasks, subId, delta) {
  const list = [...subtasks];
  const i = list.findIndex((s) => s.id === subId);
  const target = i + delta;
  if (i < 0 || target < 0 || target >= list.length) return null;
  [list[i], list[target]] = [list[target], list[i]];
  return list;
}

// Moves `id` by `delta` within `visible` (e.g. an area's lists, or all lists) and returns
// the { id, position } updates needed across `allLists` so every position is clean and unique.
export function reorderedPositions(allLists, id, delta, visible = allLists) {
  const vi = visible.findIndex((l) => l.id === id);
  const vTarget = vi + delta;
  if (vi < 0 || vTarget < 0 || vTarget >= visible.length) return [];
  const targetId = visible[vTarget].id;
  const ordered = [...allLists];
  const i = ordered.findIndex((l) => l.id === id);
  const j = ordered.findIndex((l) => l.id === targetId);
  if (i < 0 || j < 0) return [];
  [ordered[i], ordered[j]] = [ordered[j], ordered[i]];
  const updates = [];
  ordered.forEach((l, idx) => {
    const position = idx + 1;
    if (l.position !== position) updates.push({ id: l.id, position });
  });
  return updates;
}
