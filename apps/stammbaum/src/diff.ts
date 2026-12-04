/**
 * Two versions of family.md compared line by line, for the history page: what an earlier
 * version had that is gone now, and what is new since. The longest run of lines both share is
 * kept (LCS); the same start and end are set aside first, so a change of a few lines in a long
 * file stays quick.
 */
export interface DiffLine {
  kind: 'same' | 'removed' | 'added';
  text: string;
}

export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before.split(/\r?\n/);
  const b = after.split(/\r?\n/);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const x = a.slice(start, a.length - end);
  const y = b.slice(start, b.length - end);

  // lengths[i][j]: the longest common run of x[i…] and y[j…], one row at a time.
  const width = y.length + 1;
  const lengths = new Uint32Array((x.length + 1) * width);
  for (let i = x.length - 1; i >= 0; i--) {
    for (let j = y.length - 1; j >= 0; j--) {
      lengths[i * width + j] = x[i] === y[j] ? lengths[(i + 1) * width + j + 1]! + 1 : Math.max(lengths[(i + 1) * width + j]!, lengths[i * width + j + 1]!);
    }
  }
  const middle: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) {
      middle.push({ kind: 'same', text: x[i]! });
      i++;
      j++;
    } else if (j < y.length && (i === x.length || lengths[i * width + j + 1]! >= lengths[(i + 1) * width + j]!)) {
      middle.push({ kind: 'added', text: y[j++]! });
    } else {
      middle.push({ kind: 'removed', text: x[i++]! });
    }
  }
  return [...a.slice(0, start).map((text) => ({ kind: 'same' as const, text })), ...middle, ...a.slice(a.length - end).map((text) => ({ kind: 'same' as const, text }))];
}

/** A diff to read: the changes with `context` lines around each, and how many lines were left out between. */
export function changesOnly(lines: DiffLine[], context = 2): Array<DiffLine | { kind: 'gap'; count: number }> {
  const near = lines.map(() => false);
  lines.forEach((line, index) => {
    if (line.kind === 'same') return;
    for (let k = Math.max(0, index - context); k <= Math.min(lines.length - 1, index + context); k++) near[k] = true;
  });
  const out: Array<DiffLine | { kind: 'gap'; count: number }> = [];
  let skipped = 0;
  lines.forEach((line, index) => {
    if (near[index]) {
      if (skipped) out.push({ kind: 'gap', count: skipped });
      skipped = 0;
      out.push(line);
    } else skipped++;
  });
  if (skipped && out.length) out.push({ kind: 'gap', count: skipped });
  return out;
}
