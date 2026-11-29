// server.js starts the whole app, so the other tests don't load it: at least it must compile
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('server.js compiles', () => {
  execFileSync(process.execPath, ['--check', fileURLToPath(new URL('./server.js', import.meta.url))]);
});
