// Reading a picture or PDF with Claude, when you ask for it on a note's file: the text in it
// ("Text erkennen": a photo of a letter, a receipt, a whiteboard) or a short summary
// ("Zusammenfassen": a long PDF). Only that one file goes to Anthropic, and only on a tap.
// The answer goes into the note's text on the device, like anything you type.
//
// Off without a key: ANTHROPIC_API_KEY for Notizbuch, else HOMESTACK_ANTHROPIC_API_KEY in
// homestack.env for all apps (like Puls).

import Anthropic from '@anthropic-ai/sdk';

const AI_MODEL = process.env.AI_MODEL || 'claude-opus-5-5';

const aiKey = () => process.env.ANTHROPIC_API_KEY || process.env.HOMESTACK_ANTHROPIC_API_KEY || '';
export const aiEnabled = () => Boolean(aiKey());

export const READ_MODES = ['text', 'summary'];
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
// The API takes pictures up to 5 MB and requests up to 32 MB (a PDF is sent as base64, a third more)
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_PDF_BYTES = 20 * 1024 * 1024;

// Why reading didn't work, as the frontend's error codes
export class ReadError extends Error {
  constructor(code, message = code) {
    super(message);
    this.code = code;
  }
}

export const canRead = (type) => IMAGE_TYPES.includes(type) || type === 'application/pdf';

const SYSTEM = `You help someone keep notes. They attached a picture or a PDF to a note and want its \
content as text in the note. Answer with that text only: no preamble, no remarks about the file, no \
closing line. Write Markdown the note can show: paragraphs, "- " lists, "- [ ] " for a checklist or a \
to-do list on paper, "# " headings only where the file has headings. No tables, no code fences.`;

const ASK = {
  text: `Write out the text in this file as it is, in its own language, keeping its order and line \
breaks where they matter (addresses, lists, receipts). If there is no text, describe in one short line \
what it shows.`,
  summary: `Summarise this file in a few short "- " points (at most 8), in the language the file is \
written in: what it is, the key facts, numbers, dates and anything to do or decide.`,
};

let defaultClient = null;

// file: { type, data: Buffer } → the text for the note. Throws ReadError: ai_off (no key),
// bad_type, too_large, ai_declined (Claude wouldn't), ai_failed (anything else, worth trying again).
export async function readWithClaude({ type, data }, mode = 'text', { client } = {}) {
  if (!client && !aiEnabled()) throw new ReadError('ai_off');
  if (!READ_MODES.includes(mode)) throw new ReadError('bad_mode');
  if (!canRead(type)) throw new ReadError('bad_type');
  const pdf = type === 'application/pdf';
  if (data.length > (pdf ? MAX_PDF_BYTES : MAX_IMAGE_BYTES)) throw new ReadError('too_large');
  client ??= defaultClient ??= new Anthropic({ apiKey: aiKey(), timeout: 120_000, maxRetries: 1 });

  const source = { type: 'base64', media_type: type, data: data.toString('base64') };
  let response;
  try {
    response = await client.beta.messages.create({
      model: AI_MODEL,
      max_tokens: 16000,
      // Server-side fallback: if a safety classifier declines, another model answers instead
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      // Reading off a page needs little thinking
      output_config: { effort: 'low' },
      system: SYSTEM,
      messages: [{
        role: 'user',
        content: [
          pdf ? { type: 'document', source } : { type: 'image', source },
          { type: 'text', text: ASK[mode] },
        ],
      }],
    });
  } catch (err) {
    if (err instanceof Anthropic.APIError || err instanceof Anthropic.APIConnectionError) {
      console.warn(`Reading a file: ${err.message}`);
      throw new ReadError('ai_failed', err.message);
    }
    throw err;
  }
  if (response.stop_reason === 'refusal') throw new ReadError('ai_declined');
  const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
  if (!text) {
    console.warn(`Reading a file: no answer (${response.stop_reason})`);
    throw new ReadError('ai_failed');
  }
  return text.slice(0, 100_000);
}
