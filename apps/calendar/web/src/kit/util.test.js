// Copied from kit/web/util.test.js by kit/sync.mjs. Change it there, not here.
// Runs as web/src/kit/util.test.js in the offline apps (npm test in To-do and Notizbuch).
// Berlin, so a timestamp's UTC day and its day here can differ (set before any date is made).
process.env.TZ = 'Europe/Berlin';

const { test } = await import('node:test');
const assert = (await import('node:assert/strict')).default;
const { relativeDay } = await import('./util.js');

test('relativeDay: a timestamp counts by its day here, not in UTC', () => {
  // 23:30 UTC on 30 November is 00:30 on 1 December in Berlin
  assert.equal(relativeDay('2026-11-30T23:30:00.000Z', '2026-12-01'), 'heute');
  assert.equal(relativeDay('2026-06-30T22:30:00.000Z', '2026-07-01'), 'heute', 'summer time too');
  assert.equal(relativeDay('2026-11-30T12:00:00.000Z', '2026-12-01'), 'gestern');
});

test('relativeDay: a plain date stays that date', () => {
  assert.equal(relativeDay('2026-11-30', '2026-12-01'), 'gestern');
  assert.equal(relativeDay('2026-12-03', '2026-12-01'), 'übermorgen');
  assert.equal(relativeDay('', '2026-12-01'), '');
});
