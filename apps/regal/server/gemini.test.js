// The Gemini client against a fake Google: what it sends, what it makes of the answers
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGemini, DIMENSIONS } from './gemini.js';

// A fetch that answers from a list of responses ({ status, body } or a function of the request) and records the requests
function fakeFetch(responses) {
  const requests = [];
  const fetch = async (url, init) => {
    const request = { url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : null };
    requests.push(request);
    let r = responses.shift();
    if (typeof r === 'function') r = r(request);
    if (!r) throw new Error('No more responses');
    return { ok: r.status === 200, status: r.status, headers: new Map(Object.entries(r.headers || {})), json: async () => r.body };
  };
  return { fetch, requests };
}

const answer = (json, extra = {}) => ({
  status: 200,
  body: {
    candidates: [{ content: { parts: [{ text: 'thinking…', thought: true }, { text: JSON.stringify(json) }] }, finishReason: 'STOP', ...extra }],
    usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 30, thoughtsTokenCount: 10 },
  },
});
const noWait = async () => {};

test('without a key nothing is sent', async () => {
  const g = createGemini({ key: '', fetch: () => assert.fail('sent') });
  assert.equal(g.configured, false);
  await assert.rejects(g.generate({ prompt: 'x' }), { code: 'gemini_key' });
});

test('generate: the request, the JSON without the thoughts, the tokens', async () => {
  const { fetch, requests } = fakeFetch([answer({ ok: true })]);
  const g = createGemini({ key: 'k', model: 'gemini-test', fetch });
  const res = await g.generate({ system: 'Sei kurz.', prompt: 'Frage', schema: { type: 'object' }, thinking: 'LOW', maxTokens: 500 });
  assert.deepEqual(res, { data: { ok: true }, tokensIn: 120, tokensOut: 40 });
  const [r] = requests;
  assert.match(r.url, /\/v1beta\/models\/gemini-test:generateContent$/);
  assert.equal(r.headers['x-goog-api-key'], 'k');
  assert.deepEqual(r.body.systemInstruction, { parts: [{ text: 'Sei kurz.' }] });
  assert.deepEqual(r.body.contents, [{ role: 'user', parts: [{ text: 'Frage' }] }]);
  assert.deepEqual(r.body.generationConfig, {
    responseMimeType: 'application/json', maxOutputTokens: 500, responseJsonSchema: { type: 'object' }, thinkingConfig: { thinkingLevel: 'LOW' },
  });
});

test('generate: JSON in a fence is fine, a stop for quoting or safety is an error', async () => {
  const fenced = { status: 200, body: { candidates: [{ content: { parts: [{ text: '```json\n{"a":1}\n```' }] }, finishReason: 'STOP' }] } };
  const { fetch } = fakeFetch([fenced, answer({}, { finishReason: 'RECITATION' }), answer({}, { finishReason: 'SAFETY' }),
    { status: 200, body: { promptFeedback: { blockReason: 'SAFETY' } } }, answer({}, { finishReason: 'MAX_TOKENS' })]);
  const g = createGemini({ key: 'k', fetch });
  assert.deepEqual((await g.generate({ prompt: 'x' })).data, { a: 1 });
  await assert.rejects(g.generate({ prompt: 'x' }), { code: 'gemini_recitation' });
  await assert.rejects(g.generate({ prompt: 'x' }), { code: 'gemini_blocked' });
  await assert.rejects(g.generate({ prompt: 'x' }), { code: 'gemini_blocked' });
  await assert.rejects(g.generate({ prompt: 'x' }), { code: 'gemini_too_long' });
});

test('busy: waits as asked and tries again; a wrong key or model is not retried', async () => {
  const waits = [];
  const busy = { status: 429, body: { error: { message: 'quota', details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '7s' }] } } };
  const { fetch, requests } = fakeFetch([busy, { status: 503, body: {} }, answer({ ok: 1 }), { status: 403, body: { error: { message: 'bad key' } } }, { status: 404, body: {} }]);
  const g = createGemini({ key: 'k', fetch, wait: async (ms) => waits.push(ms) });
  assert.deepEqual((await g.generate({ prompt: 'x' })).data, { ok: 1 });
  assert.deepEqual(waits, [7000, 4000]);
  await assert.rejects(g.generate({ prompt: 'x' }), { code: 'gemini_key' });
  await assert.rejects(g.generate({ prompt: 'x' }), { code: 'gemini_model' });
  assert.equal(requests.length, 5);
});

test('still busy after every try: gemini_busy', async () => {
  const { fetch } = fakeFetch(Array.from({ length: 3 }, () => ({ status: 429, body: {} })));
  await assert.rejects(createGemini({ key: 'k', fetch, tries: 3, wait: noWait }).generate({ prompt: 'x' }), { code: 'gemini_busy' });
});

test('a model without thinking levels: once more without them, and not again', async () => {
  const { fetch, requests } = fakeFetch([{ status: 400, body: { error: { message: 'thinkingLevel is not supported' } } }, answer({ a: 1 }), answer({ b: 2 })]);
  const g = createGemini({ key: 'k', fetch });
  assert.deepEqual((await g.generate({ prompt: 'x', thinking: 'LOW' })).data, { a: 1 });
  await g.generate({ prompt: 'y', thinking: 'LOW' });
  assert.ok(requests[0].body.generationConfig.thinkingConfig);
  assert.equal(requests[1].body.generationConfig.thinkingConfig, undefined);
  assert.equal(requests[2].body.generationConfig.thinkingConfig, undefined);
});

test('embed: batches of 100, prefixes for gemini-embedding-2, normalized vectors in order', async () => {
  const vector = (i) => ({ values: Array.from({ length: DIMENSIONS }, (_, d) => (d === 0 ? 3 : d === 1 ? 4 : 0) * (i + 1)) });
  const reply = (r) => ({ status: 200, body: { embeddings: r.body.requests.map((_, i) => vector(i)) } });
  const { fetch, requests } = fakeFetch([reply, reply, reply]);
  const g = createGemini({ key: 'k', embedModel: 'gemini-embedding-2', fetch });
  const batches = [];
  const out = await g.embed(Array.from({ length: 150 }, (_, i) => `Text ${i}`), 'document', { onBatch: (n) => batches.push(n) });
  assert.equal(out.length, 150);
  assert.deepEqual(batches, [100, 150]);
  assert.ok(Math.abs(out[0][0] - 0.6) < 1e-6 && Math.abs(out[0][1] - 0.8) < 1e-6);
  assert.match(requests[0].url, /models\/gemini-embedding-2:batchEmbedContents$/);
  assert.equal(requests[0].body.requests.length, 100);
  assert.deepEqual(requests[0].body.requests[0], {
    model: 'models/gemini-embedding-2', content: { parts: [{ text: 'title: none | text: Text 0' }] }, outputDimensionality: DIMENSIONS,
  });
  await g.embed(['Wer ist Paul?'], 'query');
  assert.equal(requests[2].body.requests[0].content.parts[0].text, 'task: search result | query: Wer ist Paul?');
});

test('embed: the older model gets a task type instead of a prefix', async () => {
  const { fetch, requests } = fakeFetch([(r) => ({ status: 200, body: { embeddings: r.body.requests.map(() => ({ values: [1, 0] })) } })]);
  await createGemini({ key: 'k', embedModel: 'gemini-embedding-001', fetch }).embed(['Frage'], 'query');
  assert.equal(requests[0].body.requests[0].taskType, 'RETRIEVAL_QUERY');
  assert.equal(requests[0].body.requests[0].content.parts[0].text, 'Frage');
});

test('a batch: what is sent, its name, and its answers in order once it succeeded', async () => {
  const done = {
    status: 200,
    body: {
      name: 'batches/abc',
      metadata: { state: 'BATCH_STATE_SUCCEEDED' },
      response: { inlinedResponses: { inlinedResponses: [{ response: answer({ n: 1 }).body }, { error: { message: 'kaputt' } }] } },
    },
  };
  const { fetch, requests } = fakeFetch([
    { status: 200, body: { name: 'batches/abc', metadata: { state: 'BATCH_STATE_PENDING' } } },
    { status: 200, body: { name: 'batches/abc', metadata: { state: 'BATCH_STATE_RUNNING' } } },
    done,
  ]);
  const g = createGemini({ key: 'k', model: 'gemini-test', fetch });
  const name = await g.submitBatch([{ system: 'S', prompt: 'eins', schema: { type: 'object' } }, { prompt: 'zwei' }], 'regal-7');
  assert.equal(name, 'batches/abc');
  assert.match(requests[0].url, /models\/gemini-test:batchGenerateContent$/);
  const batch = requests[0].body.batch;
  assert.equal(batch.display_name, 'regal-7');
  const inline = batch.input_config.requests.requests;
  assert.equal(inline.length, 2);
  assert.deepEqual(inline[0].metadata, { key: '0' });
  assert.deepEqual(inline[0].request.systemInstruction, { parts: [{ text: 'S' }] });
  assert.equal(inline[0].request.generationConfig.responseMimeType, 'application/json');

  assert.deepEqual(await g.checkBatch(name), { state: 'RUNNING', done: false, results: null });
  assert.match(requests[1].url, /\/v1beta\/batches\/abc$/);
  const finished = await g.checkBatch(name);
  assert.equal(finished.state, 'SUCCEEDED');
  assert.deepEqual(finished.results[0], { data: { n: 1 }, tokensIn: 120, tokensOut: 40 });
  assert.equal(finished.results[1].error.code, 'gemini_failed');
  await assert.rejects(g.checkBatch('../models'), { code: 'gemini_bad_request' });
});

test('the state and answers of a batch, wherever the answer puts them', async () => {
  const { readBatch } = await import('./gemini.js');
  assert.deepEqual(readBatch({ state: 'JOB_STATE_EXPIRED' }), { state: 'EXPIRED', done: true, items: null });
  const items = [{ response: {} }];
  assert.equal(readBatch({ metadata: { state: 'BATCH_STATE_SUCCEEDED', output: { inlinedResponses: { inlinedResponses: items } } } }).items, items);
  assert.equal(readBatch({ done: true, response: { output: { inlinedResponses: { inlinedResponses: items } } } }).items, items);
});

test('prices: Flash until the end of 2026, twice that from 2027, overridable; batches at half', async () => {
  const { costOf, geminiPrices } = await import('./gemini.js');
  assert.deepEqual(geminiPrices({ env: {}, now: new Date('2026-11-29') }), { in: 0.75, out: 3.75, embed: 0.2 });
  assert.deepEqual(geminiPrices({ env: {}, now: new Date('2027-01-02') }), { in: 1.5, out: 7.5, embed: 0.2 });
  assert.equal(geminiPrices({ env: { GEMINI_PRICE_IN: '0.3' }, now: new Date('2027-01-02') }).in, 0.3);
  const prices = { in: 1, out: 4, embed: 0.2 };
  assert.equal(costOf({ tokensIn: 1e6, tokensOut: 1e6, embedTokens: 1e6 }, prices), 5.2);
  assert.equal(costOf({ tokensIn: 1e6, tokensOut: 1e6, embedTokens: 1e6, batch: true }, prices), 2.7);
});
