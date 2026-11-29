// Google's Gemini API, for the Lesehilfe: search vectors for passages and questions, and answers
// as JSON. Plain fetch against the REST API, no SDK. createGemini takes its own fetch, so the
// tests can stand in for Google.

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

  async function call(path, body) {
    if (!key) throw new GeminiError('gemini_key', 'GEMINI_API_KEY is not set');
    let lastError;
    for (let attempt = 1; attempt <= tries; attempt++) {
      let res;
      try {
        res = await fetchImpl(`${API}/${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify(body),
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

  // One request that answers with JSON in the shape of schema (a JSON Schema).
  // thinking: 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH' (how long the model may think; thinking is billed as output).
  // → { data, tokensIn, tokensOut }
  async function generate({ system, prompt, schema, thinking = 'LOW', maxTokens = 16_000 }) {
    const generationConfig = { responseMimeType: 'application/json', maxOutputTokens: maxTokens };
    if (!noJsonSchema && schema) generationConfig.responseJsonSchema = schema;
    if (!noThinkingLevel && thinking) generationConfig.thinkingConfig = { thinkingLevel: thinking };
    const body = {
      ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
      contents: [{ role: 'user', parts: [{ text: schema && noJsonSchema ? `${prompt}\n\nAntworte nur mit JSON nach diesem Schema:\n${JSON.stringify(schema)}` : prompt }] }],
      generationConfig,
    };
    let data;
    try {
      data = await call(`models/${model}:generateContent`, body);
    } catch (err) {
      // A model without thinking levels or JSON schemas: once more without them
      if (err.code === 'gemini_bad_request' && /thinking/i.test(err.message) && !noThinkingLevel) {
        noThinkingLevel = true;
        return generate({ system, prompt, schema, thinking, maxTokens });
      }
      if (err.code === 'gemini_bad_request' && /schema/i.test(err.message) && !noJsonSchema) {
        noJsonSchema = true;
        return generate({ system, prompt, schema, thinking, maxTokens });
      }
      throw err;
    }
    const usage = data?.usageMetadata || {};
    const tokensIn = usage.promptTokenCount || 0;
    const tokensOut = (usage.candidatesTokenCount || 0) + (usage.thoughtsTokenCount || 0);
    const candidate = data?.candidates?.[0];
    if (!candidate) {
      throw new GeminiError('gemini_blocked', `Blocked: ${data?.promptFeedback?.blockReason || 'no answer'}`);
    }
    const reason = candidate.finishReason;
    if (reason === 'RECITATION') throw new GeminiError('gemini_recitation', 'Gemini stopped: it would have quoted too much of the book');
    if (BLOCKED.includes(reason)) throw new GeminiError('gemini_blocked', `Gemini stopped: ${reason}`);
    if (reason === 'MAX_TOKENS') throw new GeminiError('gemini_too_long', 'The answer got too long');
    const text = (candidate.content?.parts || []).filter((p) => !p.thought && p.text).map((p) => p.text).join('');
    return { data: parseJson(text), tokensIn, tokensOut };
  }

  return { embed, generate, configured: Boolean(key), model, embedModel };
}

export const gemini = createGemini();
