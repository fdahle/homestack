import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'stammtisch-circles-'));
const { createFriend, getFriend, listFriends, setFriendCircles } = await import('./db.js');

test('circle names come back whole, whatever is in them', () => {
  const id = createFriend({ name: 'Anna' });
  assert.deepEqual(getFriend(id, '2026-11-13').circles, []);
  setFriendCircles(id, ['Uni | Hamburg', 'Kletter, "Halle"', 'Arbeit']);
  assert.deepEqual(getFriend(id, '2026-11-13').circles, ['Arbeit', 'Kletter, "Halle"', 'Uni | Hamburg']);
  assert.deepEqual(listFriends('2026-11-13').find((f) => f.id === id).circles, ['Arbeit', 'Kletter, "Halle"', 'Uni | Hamburg']);
});
