import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'stammtisch-reminders-'));
const { reminderHour } = await import('./reminders.js');

test('the reminder hour: 0 to 23, else 9', () => {
  assert.equal(reminderHour(undefined), 9);
  assert.equal(reminderHour(''), 9);
  assert.equal(reminderHour('  '), 9);
  assert.equal(reminderHour('abc'), 9);
  assert.equal(reminderHour('24'), 9);
  assert.equal(reminderHour('7.5'), 9);
  assert.equal(reminderHour('0'), 0);
  assert.equal(reminderHour('18'), 18);
});
