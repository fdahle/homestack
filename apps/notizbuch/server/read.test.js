import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canRead, readWithClaude } from './read.js';

// A stand-in for the Anthropic client: remembers the request, answers with `reply`
function fakeClient(reply) {
  const calls = [];
  return {
    calls,
    beta: { messages: { create: async (req) => (calls.push(req), reply) } },
  };
}
const answer = (text, stop_reason = 'end_turn') => ({ stop_reason, content: [{ type: 'text', text }] });

test('a picture goes as an image, a PDF as a document; the answer comes back trimmed', async () => {
  const client = fakeClient(answer('  Einkauf\n- Milch  '));
  const text = await readWithClaude({ type: 'image/jpeg', data: Buffer.from('jpg') }, 'text', { client });
  assert.equal(text, 'Einkauf\n- Milch');
  const [block, ask] = client.calls[0].messages[0].content;
  assert.equal(block.type, 'image');
  assert.deepEqual(block.source, { type: 'base64', media_type: 'image/jpeg', data: Buffer.from('jpg').toString('base64') });
  assert.equal(ask.type, 'text');

  await readWithClaude({ type: 'application/pdf', data: Buffer.from('%PDF') }, 'summary', { client });
  assert.equal(client.calls[1].messages[0].content[0].type, 'document');
  assert.notEqual(client.calls[1].messages[0].content[1].text, ask.text, 'a summary asks something else');
});

test('only pictures and PDFs, not too big, known modes; a refusal or an empty answer is an error', async () => {
  const client = fakeClient(answer('x'));
  assert.equal(canRead('image/png'), true);
  assert.equal(canRead('text/plain'), false);
  await assert.rejects(readWithClaude({ type: 'text/plain', data: Buffer.from('a') }, 'text', { client }), { code: 'bad_type' });
  await assert.rejects(readWithClaude({ type: 'image/png', data: Buffer.alloc(6 * 1024 * 1024) }, 'text', { client }), { code: 'too_large' });
  await assert.rejects(readWithClaude({ type: 'image/png', data: Buffer.from('a') }, 'poem', { client }), { code: 'bad_mode' });
  assert.equal(client.calls.length, 0, 'nothing was sent');

  await assert.rejects(readWithClaude({ type: 'image/png', data: Buffer.from('a') }, 'text', { client: fakeClient(answer('', 'refusal')) }), { code: 'ai_declined' });
  await assert.rejects(readWithClaude({ type: 'image/png', data: Buffer.from('a') }, 'text', { client: fakeClient(answer('  ')) }), { code: 'ai_failed' });
});

test('without a key it is off', async () => {
  const saved = [process.env.ANTHROPIC_API_KEY, process.env.HOMESTACK_ANTHROPIC_API_KEY];
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.HOMESTACK_ANTHROPIC_API_KEY;
  try {
    await assert.rejects(readWithClaude({ type: 'image/png', data: Buffer.from('a') }, 'text'), { code: 'ai_off' });
  } finally {
    if (saved[0] !== undefined) process.env.ANTHROPIC_API_KEY = saved[0];
    if (saved[1] !== undefined) process.env.HOMESTACK_ANTHROPIC_API_KEY = saved[1];
  }
});
