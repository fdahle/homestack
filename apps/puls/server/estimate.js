// Meal estimates by Claude: "2 Brötchen mit Käse, Kaffee mit Milch" → about 520 kcal, 22 g
// protein, quality ok ("viel Weißmehl, kein Gemüse"). Rough on purpose: the trend over weeks
// matters, not the gram. Only the meal's text and its slot go to Anthropic.
//
// The device asks (POST /api/estimate) and writes the numbers into the meal itself. Meals you
// logged before are copied on the device without asking again (the meal library).

import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { cleanItems } from './puls.js';

const AI_MODEL = process.env.AI_MODEL || 'claude-opus-5-5';

// The app's own key, else the one in homestack.env for all apps
const aiKey = () => process.env.ANTHROPIC_API_KEY || process.env.HOMESTACK_ANTHROPIC_API_KEY || '';
export const aiEnabled = () => Boolean(aiKey());

// Why an estimate didn't work, as the frontend's error codes
export class EstimateError extends Error {
  constructor(code, message = code) {
    super(message);
    this.code = code;
  }
}

const Quality = z.enum(['good', 'ok', 'poor']);
// kcal, protein and the rest of a food label (grams), for a part and for the whole meal
const Values = {
  kcal: z.number(),
  protein: z.number(),
  fat: z.number(),
  sat_fat: z.number(),
  carbs: z.number(),
  sugar: z.number(),
  fiber: z.number(),
  salt: z.number(),
};
const Estimate = z.object({
  items: z.array(z.object({ name: z.string(), ...Values, quality: Quality })),
  ...Values,
  quality: Quality,
  quality_note: z.string(),
});

const SYSTEM = `You estimate meals for a personal food log. The person writes in a few words what they ate, \
usually in German, sometimes in English or Dutch. They want it rough and quick, never exact: \
the trend over weeks matters to them, not single grams.

- Split the meal into its parts (items) and estimate for each: kcal, and in grams protein, fat, of which \
saturated fat (sat_fat), carbohydrates (carbs), of which sugar, fibre (fiber) and salt; then the totals.
- Where no amount is given, assume a typical adult portion as eaten in Germany or the Netherlands. \
"Kaffee" is black coffee unless milk or sugar is mentioned.
- Round kcal to the nearest 10, protein to whole grams, the other grams to one decimal. Never ask back; \
always give your best guess.
- quality: how good the meal is for a healthy, active adult who runs and trains regularly.
  good = mostly whole foods, vegetables or fruit, a fair amount of protein;
  ok = an ordinary meal: some processed food, white flour, or little vegetables;
  poor = mostly sugar, sweets, fried food, alcohol, or a very large amount.
  Judge the meal as a whole and for what it is: a black coffee or water on its own is good; one piece of \
fruit as a snack is good. Give each item a quality the same way, judged on its own.
- quality_note: one short phrase (at most 60 characters) with the main reason, in the language the \
person wrote in. No full sentence, no advice.
- Item names in the person's language, short, with how many or how much when it is more than one \
ordinary portion ("2 Brötchen", "150 g Quark", "Gouda", "Kaffee mit Milch"). An item's values are for all of it.
- The person may give their own values for some foods, for one portion or for 100 g / 100 ml as noted: \
use exactly those for these parts (times how many or how much), and estimate only the rest.`;

const SLOT_NAMES = { breakfast: 'Frühstück', lunch: 'Mittagessen', dinner: 'Abendessen', snack: 'Snack' };
const LABEL = ['fat', 'sat_fat', 'carbs', 'sugar', 'fiber', 'salt'];
const LABEL_NAMES = { fat: 'Fett', sat_fat: 'davon gesättigt', carbs: 'Kohlenhydrate', sugar: 'davon Zucker', fiber: 'Ballaststoffe', salt: 'Salz' };

const round = (v, step = 1) => Math.round(v / step) * step;
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const tenth = (v) => clamp(Math.round(v * 10) / 10, 0, 2000);
const label = (values) => Object.fromEntries(LABEL.map((n) => [n, Number.isFinite(values[n]) ? tenth(values[n]) : null]));

// Claude's answer as a meal patch: whole kcal and protein in range, the label to one decimal, a short note
export function toPatch(answer) {
  return {
    kcal: clamp(round(answer.kcal, 10), 0, 20_000),
    protein: clamp(round(answer.protein), 0, 2000),
    ...label(answer),
    quality: answer.quality,
    quality_note: String(answer.quality_note || '').trim().slice(0, 120),
    items: cleanItems((answer.items || []).slice(0, 40).map((it) => ({
      name: it.name,
      kcal: clamp(round(it.kcal), 0, 20_000),
      protein: clamp(round(it.protein), 0, 2000),
      ...label(it),
      quality: ['good', 'ok', 'poor'].includes(it.quality) ? it.quality : null,
    }))),
  };
}

// "Meine Werte: Brötchen (1 Stück, 60 g): 140 kcal, 5 g Protein, 2 g Fett; …" (empty without).
// The names say what the values are for (lib/food.js foodsIn).
function ownValues(foods) {
  const known = (foods || []).filter((f) => f?.name && f.kcal != null).slice(0, 20);
  if (!known.length) return '';
  const grams = (f) => [['Protein', f.protein], ...LABEL.map((n) => [LABEL_NAMES[n], f[n]])].filter(([, v]) => v != null).map(([k, v]) => `${v} g ${k}`);
  const one = (f) => `${f.name}: ${[`${f.kcal} kcal`, ...grams(f)].join(', ')}`;
  return `\n\nMeine Werte: ${known.map(one).join('; ')}`;
}

let defaultClient = null;

// → { kcal, protein, quality, quality_note, items } (a meal patch). Throws EstimateError:
// ai_off (no key), ai_declined (Claude wouldn't), ai_failed (anything else, worth trying again).
// foods: the person's own values for parts of the meal ([{ name, kcal, protein }], lib/food.js foodsIn)
export async function estimateMeal({ text, slot, foods = [] }, { client } = {}) {
  if (!client && !aiEnabled()) throw new EstimateError('ai_off');
  const meal = String(text || '').trim().slice(0, 1000);
  if (!meal) throw new EstimateError('bad_text');
  client ??= defaultClient ??= new Anthropic({ apiKey: aiKey(), timeout: 60_000, maxRetries: 1 });

  let response;
  try {
    response = await client.beta.messages.parse({
      model: AI_MODEL,
      max_tokens: 8000,
      // Server-side fallback: if a safety classifier declines, another model answers instead
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      // A quick everyday estimate: little thinking needed
      output_config: { effort: 'low', format: betaZodOutputFormat(Estimate) },
      system: SYSTEM,
      messages: [{ role: 'user', content: `${SLOT_NAMES[slot] || 'Mahlzeit'}: ${meal}${ownValues(foods)}` }],
    });
  } catch (err) {
    if (err instanceof Anthropic.APIError || err instanceof Anthropic.APIConnectionError) {
      console.warn(`Meal estimate: ${err.message}`);
      throw new EstimateError('ai_failed', err.message);
    }
    throw err;
  }
  if (response.stop_reason === 'refusal') throw new EstimateError('ai_declined');
  if (!response.parsed_output) {
    console.warn(`Meal estimate: no usable answer (${response.stop_reason})`);
    throw new EstimateError('ai_failed');
  }
  return toPatch(response.parsed_output);
}

// --- photo scans (Claude Vision): a nutrition label → food, or a meal photo → meal + estimate ---

const MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const MAX_IMAGE_CHARS = 6_000_000;

function checkImage(data, mediaType) {
  if (!MEDIA_TYPES.includes(mediaType)) throw new EstimateError('bad_image');
  if (typeof data !== 'string' || !data || data.length > MAX_IMAGE_CHARS || !/^[A-Za-z0-9+/=\s]+$/.test(data)) {
    throw new EstimateError('bad_image');
  }
  return data.replace(/\s+/g, '');
}

const LabelScan = z.object({
  name: z.string(),
  brand: z.string(),
  basis: z.enum(['100', 'portion']),
  unit: z.enum(['g', 'ml']),
  portion_name: z.string(),
  portion_amount: z.number().nullable(),
  kcal: z.number().nullable(),
  protein: z.number().nullable(),
  fat: z.number().nullable(),
  sat_fat: z.number().nullable(),
  carbs: z.number().nullable(),
  sugar: z.number().nullable(),
  fiber: z.number().nullable(),
  salt: z.number().nullable(),
  quality: Quality,
});

const LABEL_SYSTEM = `You read a photo of a food package or nutrition facts table (Nährwerttabelle) for a personal food log.
- Prefer the values per 100 g or 100 ml (basis: "100", unit: "g" or "ml") when printed on the label; otherwise use one portion (basis: "portion").
- Extract kcal, protein, fat, saturated fat (sat_fat), carbs, sugar, fiber, and salt in grams (null if not shown on the label).
- If a serving/portion size is visible (e.g. "1 Riegel (45 g)" or "Portion 250 ml"), set portion_name and portion_amount in the same unit; otherwise leave portion_name empty and portion_amount null.
- Extract a short product name and brand if visible (empty string if not visible). Write names in the label's language (usually German, Dutch, or English).
- Rate quality (good / ok / poor) for an active, healthy adult based on the ingredients/nutrition profile.`;

export function toFoodPatch(answer) {
  const numOrNull = (v, max = 2000) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? clamp(Math.round(v * 10) / 10, 0, max) : null);
  const portion = numOrNull(answer.portion_amount, 5000);
  return {
    name: String(answer.name || '').trim().slice(0, 120),
    brand: String(answer.brand || '').trim().slice(0, 80),
    basis: answer.basis === '100' ? '100' : 'portion',
    unit: answer.unit === 'ml' ? 'ml' : 'g',
    portion_name: String(answer.portion_name || '').trim().slice(0, 40),
    portion_amount: portion && portion > 0 ? portion : null,
    kcal: typeof answer.kcal === 'number' && Number.isFinite(answer.kcal) && answer.kcal >= 0 ? clamp(Math.round(answer.kcal), 0, 20_000) : null,
    protein: numOrNull(answer.protein),
    ...Object.fromEntries(LABEL.map((k) => [k, numOrNull(answer[k])])),
    quality: ['good', 'ok', 'poor'].includes(answer.quality) ? answer.quality : null,
  };
}

export async function scanLabel({ data, mediaType }, { client } = {}) {
  if (!client && !aiEnabled()) throw new EstimateError('ai_off');
  const clean = checkImage(data, mediaType);
  client ??= defaultClient ??= new Anthropic({ apiKey: aiKey(), timeout: 60_000, maxRetries: 1 });
  let response;
  try {
    response = await client.beta.messages.parse({
      model: AI_MODEL,
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: betaZodOutputFormat(LabelScan) },
      system: LABEL_SYSTEM,
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: mediaType, data: clean } },
          { type: 'text', text: 'Lies die Nährwerte von diesem Etikett aus.' },
        ],
      }],
    });
  } catch (err) {
    if (err instanceof Anthropic.APIError || err instanceof Anthropic.APIConnectionError) {
      console.warn(`Label scan: ${err.message}`);
      throw new EstimateError('ai_failed', err.message);
    }
    throw err;
  }
  if (response.stop_reason === 'refusal') throw new EstimateError('ai_declined');
  if (!response.parsed_output) throw new EstimateError('ai_failed');
  return toFoodPatch(response.parsed_output);
}

const MealScan = Estimate.extend({ text: z.string() });

export async function scanMeal({ data, mediaType, slot, lang = 'de' }, { client } = {}) {
  if (!client && !aiEnabled()) throw new EstimateError('ai_off');
  const clean = checkImage(data, mediaType);
  client ??= defaultClient ??= new Anthropic({ apiKey: aiKey(), timeout: 60_000, maxRetries: 1 });
  let response;
  try {
    response = await client.beta.messages.parse({
      model: AI_MODEL,
      max_tokens: 8000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: betaZodOutputFormat(MealScan) },
      system: `${SYSTEM}\n- You are given a photo of a meal. Also write \`text\`: a short, natural description of what is on the plate/table in ${lang === 'en' ? 'English' : 'German'} (as the person would type it, e.g. "Lachs mit Reis und Brokkoli").`,
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: mediaType, data: clean } },
          { type: 'text', text: `${SLOT_NAMES[slot] || 'Mahlzeit'}: Foto dieser Mahlzeit schätzen.` },
        ],
      }],
    });
  } catch (err) {
    if (err instanceof Anthropic.APIError || err instanceof Anthropic.APIConnectionError) {
      console.warn(`Meal photo scan: ${err.message}`);
      throw new EstimateError('ai_failed', err.message);
    }
    throw err;
  }
  if (response.stop_reason === 'refusal') throw new EstimateError('ai_declined');
  if (!response.parsed_output) throw new EstimateError('ai_failed');
  const text = String(response.parsed_output.text || '').trim().slice(0, 1000);
  if (!text) throw new EstimateError('ai_failed');
  return { text, ...toPatch(response.parsed_output) };
}
