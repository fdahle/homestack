import { describe, expect, it } from 'vitest';
import { changesOnly, lineDiff } from '../src/diff';

describe('comparing two versions', () => {
  it('finds lines taken out, put in and changed, the rest the same', () => {
    const diff = lineDiff('a\nb\nc\nd\ne', 'a\nc\nD\ne\nf');
    expect(diff).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'removed', text: 'b' },
      { kind: 'same', text: 'c' },
      { kind: 'added', text: 'D' },
      { kind: 'removed', text: 'd' },
      { kind: 'same', text: 'e' },
      { kind: 'added', text: 'f' },
    ]);
    expect(lineDiff('x', 'x')).toEqual([{ kind: 'same', text: 'x' }]);
  });

  it('shows the changes with a little around them, and counts the rest', () => {
    const before = Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n');
    const after = before.replace('line 10', 'line ten');
    const shown = changesOnly(lineDiff(before, after), 1);
    expect(shown).toEqual([
      { kind: 'gap', count: 9 },
      { kind: 'same', text: 'line 9' },
      { kind: 'added', text: 'line ten' },
      { kind: 'removed', text: 'line 10' },
      { kind: 'same', text: 'line 11' },
      { kind: 'gap', count: 8 },
    ]);
    expect(changesOnly(lineDiff('a', 'a'))).toEqual([]);
  });
});
