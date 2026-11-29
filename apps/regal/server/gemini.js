// Google's Gemini API, for the Lesehilfe: search vectors for passages and questions, answers as
// JSON, and batches (half the price, answered within hours). Plain fetch against the REST API,
// no SDK. createGemini takes its own fetch, so the tests can stand in for Google.

import { normalize } from './passages.js';

const API = 'https://generativelanguage.googleapis.com/v1beta';
export const DIMENSIONS = 768; // of the search vectors: enough for passages, 6 MB or so per book
const BATCH = 100; // passages per embedding request

export class GeminiError extends Error {
  constructor(code, message = code, status = null) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- prices ---

// US dollars per million tokens. Google's list prices for Gemini Flash and Gemini Embedding 2
// (November 2026; Flash's double on 1 January 2027). GEMINI_PRICE_IN, _OUT and _EMBED override
// them, for another model or new prices. Batches cost half of in and out.
export function geminiPrices({ env = process.env, now = new Date() } = {}) {
  const later = now >= new Date('2027-01-01T00:00:00Z');
  const num = (v, fallback) => (Number(v) >= 0 && v !== '' && v != null ? Number(v) : fallback);
  return {
    in: num(env.GEMINI_PRICE_IN, later ? 1.5 : 0.75),
    out: num(env.GEMINI_PRICE_OUT, later ? 7.5 : 3.75),
    embed: num(env.GEMINI_PRICE_EMBED, 0.2),
  };
}

// What tokens cost in dollars: { tokensIn, tokensOut, embedTokens, batch }
export function costOf({ tokensIn = 0, tokensOut = 0, embedTokens = 0, batch = false }, prices = geminiPrices()) {
  const factor = batch ? 0.5 : 1;
  return ((tokensIn * prices.in + tokensOut * prices.out) * factor + embedTokens * prices.embed) / 1e6;
}

// --- answers ---

// How long Google asks to wait ("RetryInfo" in the error, or the Retry-After header), in ms
function retryDelay(res, body) {
  const header = Number(res.headers?.get?.('retry-after'));
  if (header > 0) return header * 1000;
  const info = body?.error?.details?.find((d) => String(d['@type'] || '').includes('RetryInfo'));
  const seconds = parseFloat(info?.retryDelay);
  return seconds > 0 ? seconds * 1000 : null;
}

// Gemini's JSON, also when it comes wrapped in a ```json fence
function parseJson(text) {
  const s = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    return JSON.parse(s);
  } catch {
    throw new GeminiError('gemini_failed', `Gemini answered no valid JSON: ${s.slice(0, 200)}`);
  }
}

const BLOCKED = ['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'OTHER', 'LANGUAGE'];

// A generateContent response → { data, tokensIn, tokensOut }, or a GeminiError for why there is none
export function readAnswer(data) {
  const usage = data?.usageMetadata || {};
  const tokensIn = usage.promptTokenCount || 0;
  const tokensOut = (usage.candidatesTokenCount || 0) + (usage.thoughtsTokenCount || 0);
  const candidate = data?.candidates?.[0];
  if (!candidate) throw new GeminiError('gemini_blocked', `Blocked: ${data?.promptFeedback?.blockReason || 'no answer'}`);
  const reason = candidate.finishReason;
  if (reason === 'RECITATION') throw new GeminiError('gemini_recitation', 'Gemini stopped: it would have quoted too much of the book');
  if (BLOCKED.includes(reason)) throw new GeminiError('gemini_blocked', `Gemini stopped: ${reason}`);
  if (reason === 'MAX_TOKENS') throw new GeminiError('gemini_too_long', 'The answer got too long');
  const text = (candidate.content?.parts || []).filter((p) => !p.thought && p.text).map((p) => p.text).join('');
  return { data: parseJson(text), tokensIn, tokensOut };
}

// A batch's state without its prefix ('PENDING', 'RUNNING', 'SUCCEEDED', …), wherever the
// REST answer puts it, and its answers in the order they were asked
export function readBatch(data) {
  const raw = data?.metadata?.state || data?.state || data?.response?.state || '';
  const state = String(raw).replace(/^(JOB|BATCH)_STATE_/, '');
  const holders = [data?.response, data?.response?.output, data?.metadata?.output, data?.output, data?.dest, data];
  let items = null;
  for (const h of holders) {
    const list = h?.inlinedResponses?.inlinedResponses || h?.inlined_responses?.inlined_responses;
    if (Array.isArray(list)) {
      items = list;
      break;
    }
  }
  const done = ['SUCCEEDED', 'FAILED', 'CANCELLED', 'EXPIRED'].includes(state) || (data?.done === true && !state);
  return { state: state || (data?.done ? 'SUCCEEDED' : 'PENDING'), done, items };
}

export function createGemini({
  key = process.env.GEMINI_API_KEY || '',
  model = process.env.GEMINI_MODEL || 'gemini-3.8-flash',
  embedModel = process.env.GEMINI_EMBED_MODEL || 'gemini-embedding-2',
  fetch: fetchImpl = globalThis.fetch,
  tries = 6,
  wait = sleep,
} = {}) {
  // What this model turned out not to take, so it isn't sent again
  let noThinkingLevel = false;
  let noJsonSchema = false;

  async function call(path, body, { method = 'POST' } = {}) {
    if (!key) throw new GeminiError('gemini_key', 'GEMINI_API_KEY is not set');
    let lastError;
    for (let attempt = 1; attempt <= tries; attempt++) {
      let res;
      try {
        res = await fetchImpl(`${API}/${path}`, {
          method,
          headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
          signal: AbortSignal.timeout(180_000),
        });
      } catch (err) {
        lastError = new GeminiError('gemini_failed', `Gemini unreachable: ${err.message}`);
        if (attempt < tries) await wait(2000 * attempt);
        continue;
      }
      const data = await res.json().catch(() => null);
      if (res.ok) return data;
      const message = data?.error?.message || `HTTP ${res.status}`;
      if (res.status === 429 || res.status >= 500) {
        lastError = new GeminiError(res.status === 429 ? 'gemini_busy' : 'gemini_failed', message, res.status);
        if (attempt < tries) await wait(Math.min(120_000, retryDelay(res, data) ?? 2000 * 2 ** (attempt - 1)));
        continue;
      }
      // Google answers a wrong key with a 400 (API_KEY_INVALID), not only with 401 or 403
      const badKey = JSON.stringify(data?.error?.details || '').includes('API_KEY_INVALID') || /api key not valid/i.test(message);
      if (res.status === 401 || res.status === 403 || badKey) throw new GeminiError('gemini_key', message, res.status);
      if (res.status === 404) throw new GeminiError('gemini_model', message, res.status);
      throw new GeminiError('gemini_bad_request', message, res.status);
    }
    throw lastError;
  }

  // Once more without what the model doesn't take, if that is why it refused
  async function withFallbacks(send) {
    try {
      return await send();
    } catch (err) {
      if (err.code === 'gemini_bad_request' && /thinking/i.test(err.message) && !noThinkingLevel) {
        noThinkingLevel = true;
        return withFallbacks(send);
      }
      if (err.code === 'gemini_bad_request' && /schema/i.test(err.message) && !noJsonSchema) {
        noJsonSchema = true;
        return withFallbacks(send);
      }
      throw err;
    }
  }

  // The older embedding model takes a task type, the newer one a prefix in the text
  const oldEmbedding = /embedding-001|text-embedding/.test(embedModel);
  const prepare = (text, kind) => {
    if (oldEmbedding) return text;
    return kind === 'query' ? `task: search result | query: ${text}` : `title: none | text: ${text}`;
  };

  // texts → normalized Float32Arrays, in the same order. kind: 'document' (passages) or 'query'.
  // onBatch(done) after every request, for a progress bar.
  async function embed(texts, kind = 'document', { onBatch } = {}) {
    const out = [];
    for (let i = 0; i < texts.length; i += BATCH) {
      const requests = texts.slice(i, i + BATCH).map((text) => ({
        model: `models/${embedModel}`,
        content: { parts: [{ text: prepare(text, kind) }] },
        outputDimensionality: DIMENSIONS,
        ...(oldEmbedding ? { taskType: kind === 'query' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT' } : {}),
      }));
      const data = await call(`models/${embedModel}:batchEmbedContents`, { requests });
      const vectors = data?.embeddings || [];
      if (vectors.length !== requests.length) throw new GeminiError('gemini_failed', `Expected ${requests.length} vectors, got ${vectors.length}`);
      for (const v of vectors) out.push(normalize(v.values || []));
      onBatch?.(out.length);
    }
    return out;
  }

  // A request that answers with JSON in the shape of schema (a JSON Schema).
  // thinking: 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH' (how long the model may think; billed as output).
  function requestBody({ system, prompt, schema, thinking = 'LOW', maxTokens = 16_000 }) {
    const generationConfig = { responseMimeType: 'application/json', maxOutputTokens: maxTokens };
    if (!noJsonSchema && schema) generationConfig.responseJsonSchema = schema;
    if (!noThinkingLevel && thinking) generationConfig.thinkingConfig = { thinkingLevel: thinking };
    const text = schema && noJsonSchema ? `${prompt}\n\nAnswer only with JSON in this schema:\n${JSON.stringify(schema)}` : prompt;
    return {
      ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
      contents: [{ role: 'user', parts: [{ text }] }],
      generationConfig,
    };
  }

  // One request, answered now → { data, tokensIn, tokensOut }
  const generate = (req) => withFallbacks(async () => readAnswer(await call(`models/${model}:generateContent`, requestBody(req))));

  // Several requests as one batch: half the price, answered within 24 hours (usually much sooner).
  // → the batch's name ('batches/…')
  const submitBatch = (reqs, displayName = 'regal') => withFallbacks(async () => {
    const data = await call(`models/${model}:batchGenerateContent`, {
      batch: {
        display_name: displayName,
        input_config: { requests: { requests: reqs.map((r, i) => ({ request: requestBody(r), metadata: { key: String(i) } })) } },
      },
    });
    const name = [data?.metadata?.name, data?.name, data?.response?.name].find((n) => String(n || '').startsWith('batches/'));
    if (!name) throw new GeminiError('gemini_failed', `No batch name in the answer: ${JSON.stringify(data).slice(0, 200)}`);
    return name;
  });

  // How a batch is doing → { state, done, results }. results (once it succeeded): one entry per
  // request, in their order: { data, tokensIn, tokensOut } or { error }.
  async function checkBatch(name) {
    if (!/^batches\/[\w-]+$/.test(name)) throw new GeminiError('gemini_bad_request', `Not a batch name: ${name}`);
    const { state, done, items } = readBatch(await call(name, undefined, { method: 'GET' }));
    if (!done || state !== 'SUCCEEDED') return { state, done, results: null };
    if (!items) throw new GeminiError('gemini_failed', 'The batch succeeded, but its answers were not where expected');
    const results = items.map((item) => {
      if (item?.error) return { error: new GeminiError('gemini_failed', item.error.message || 'Failed in the batch') };
      try {
        return readAnswer(item?.response);
      } catch (err) {
        return { error: err };
      }
    });
    return { state, done, results };
  }

  return { embed, generate, submitBatch, checkBatch, configured: Boolean(key), model, embedModel };
}

export const gemini = createGemini();
