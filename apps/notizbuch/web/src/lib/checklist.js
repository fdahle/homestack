// Pure Markdown helpers for checklist notes: unchecking all items (for reusable lists),
// deleting checked items, and sorting checked items to the bottom. Preserves code fences,
// nested sub-items, continuation lines, and surrounding non-checklist text.

const TASK = /^(\s*)([-*+]) \[( |x|X)\](.*)$/;
const FENCE = /^\s*(```+|~~~+)/;

const indentOf = (line) => line.match(/^(\s*)/)[1].length;

function fenceMatch(line) {
  const m = line.match(FENCE);
  return m ? { char: m[1][0], len: m[1].length } : null;
}

function isFenceClose(line, fence) {
  const m = line.match(FENCE);
  return Boolean(m && m[1][0] === fence.char && m[1].length >= fence.len && line.slice(m[0].length).trim() === '');
}

// Finds the next non-blank line index starting at `from` (or -1)
function nextNonBlank(lines, from) {
  for (let i = from; i < lines.length; i++) {
    if (lines[i].trim() !== '') return i;
  }
  return -1;
}

// Parses one contiguous task list at `baseIndent` starting at `start`.
// Returns { items: [{ checked, header, children }], nextIndex }.
function parseTaskList(lines, start, baseIndent) {
  const items = [];
  let i = start;

  while (i < lines.length) {
    const m = lines[i].match(TASK);
    if (!m || m[1].length !== baseIndent) break;

    const item = { checked: m[3] !== ' ', header: lines[i], children: [] };
    i++;

    let inFence = null;
    while (i < lines.length) {
      const line = lines[i];
      if (inFence) {
        item.children.push(line);
        if (isFenceClose(line, inFence)) inFence = null;
        i++;
        continue;
      }

      if (line.trim() === '') {
        const next = nextNonBlank(lines, i + 1);
        if (next === -1) break;
        const nextLine = lines[next];
        const nextIndent = indentOf(nextLine);
        if (nextIndent > baseIndent) {
          // Blank line inside this item's indented content
          item.children.push(line);
          i++;
          continue;
        }
        // Blank line followed by a sibling task item or something outside the list
        break;
      }

      if (indentOf(line) > baseIndent) {
        const fm = fenceMatch(line);
        if (fm) inFence = fm;
        item.children.push(line);
        i++;
        continue;
      }

      break;
    }

    items.push(item);

    // Skip blank lines only if followed by another sibling task item at the exact same indent
    const next = nextNonBlank(lines, i);
    if (next > i) {
      const nm = lines[next].match(TASK);
      if (nm && nm[1].length === baseIndent) {
        i = next;
        continue;
      }
    }
  }

  return { items, nextIndex: i };
}

// Walks lines outside fenced code blocks and applies `transformList(items)` to every task list block.
function transformTaskLists(markdown, transformList) {
  const lines = String(markdown ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;
  let inFence = null;

  while (i < lines.length) {
    const line = lines[i];
    if (inFence) {
      out.push(line);
      if (isFenceClose(line, inFence)) inFence = null;
      i++;
      continue;
    }
    const fm = fenceMatch(line);
    if (fm) {
      inFence = fm;
      out.push(line);
      i++;
      continue;
    }
    const m = line.match(TASK);
    if (m) {
      const { items, nextIndex } = parseTaskList(lines, i, m[1].length);
      const replaced = transformList(items);
      out.push(...replaced);
      i = nextIndex;
      continue;
    }
    out.push(line);
    i++;
  }

  return out;
}

// Unchecks every checked task item (preserving code fences and indentation).
export function uncheckAll(markdown) {
  const lines = String(markdown ?? '').replace(/\r\n?/g, '\n').split('\n');
  let inFence = null;
  return lines
    .map((line) => {
      if (inFence) {
        if (isFenceClose(line, inFence)) inFence = null;
        return line;
      }
      const fm = fenceMatch(line);
      if (fm) {
        inFence = fm;
        return line;
      }
      return line.replace(/^(\s*[-*+] )\[[xX]\]/, '$1[ ]');
    })
    .join('\n');
}

// Removes all checked task items (including their indented sub-items/continuations)
// and cleans up extra blank lines left behind.
export function deleteChecked(markdown) {
  let removedAny = false;
  const keepItems = (items) => {
    const kept = [];
    for (const item of items) {
      if (item.checked) {
        removedAny = true;
        continue;
      }
      kept.push(item.header);
      if (item.children.length) {
        kept.push(...transformTaskLists(item.children.join('\n'), keepItems));
      }
    }
    return kept;
  };

  const out = transformTaskLists(markdown, keepItems);
  if (!removedAny) return String(markdown ?? '').replace(/\r\n?/g, '\n');

  // Collapse runs of >2 blank lines and trim leading/trailing empty lines created by deletion
  const cleaned = [];
  for (const line of out) {
    if (line.trim() === '' && cleaned.length && cleaned.at(-1).trim() === '') continue;
    cleaned.push(line);
  }
  while (cleaned.length && cleaned[0].trim() === '') cleaned.shift();
  while (cleaned.length && cleaned.at(-1).trim() === '') cleaned.pop();
  return cleaned.join('\n');
}

// Within each task list block, moves checked items below unchecked items (stable order)
// and recursively sorts nested checklists inside each item.
export function sortCheckedToBottom(markdown) {
  const sortItems = (items) => {
    const processed = items.map((item) => ({
      checked: item.checked,
      lines: [
        item.header,
        ...(item.children.length ? transformTaskLists(item.children.join('\n'), sortItems) : []),
      ],
    }));
    const unchecked = processed.filter((x) => !x.checked);
    const checked = processed.filter((x) => x.checked);
    return [...unchecked, ...checked].flatMap((x) => x.lines);
  };

  return transformTaskLists(markdown, sortItems).join('\n');
}
