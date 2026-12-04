// The food side of Puls as plain functions (no Vue, tested in food.test.js): which meal of the
// day a time belongs to, the meal library, a day's totals and quality, and the target.

export const SLOTS = ['breakfast', 'lunch', 'dinner', 'snack'];
export const QUALITY = ['good', 'ok', 'poor'];

// The meal of the day a time ('HH:MM') belongs to
export function slotFor(time) {
  const [h] = String(time || '12:00').split(':').map(Number);
  if (h >= 4 && h < 11) return 'breakfast';
  if (h >= 11 && h < 15) return 'lunch';
  if (h >= 17 && h < 22) return 'dinner';
  return 'snack';
}

// The same meal written twice is one entry in the library: "2 Brötchen mit Käse" = "2 brötchen mit käse."
export const mealKey = (text) => String(text || '').toLowerCase().normalize('NFC').replace(/\s+/g, ' ').trim().replace(/[.,;!]+$/, '').trim();

// kcal, protein and the rest of the label of a meal or a library entry (null where unknown)
const labelOf = (m) => Object.fromEntries(NUTRIENTS.map((k) => [k, m[k] ?? null]));

const estimated = (m) => !m.deleted_at && m.kcal != null && ['done', 'manual', 'foods'].includes(m.estimate);

// The meals you logged before, each once: the latest numbers, how often, last eaten, and in
// which slot most often. → [{ key, text, kcal, protein, …NUTRIENTS, quality, quality_note, items, estimate, uses, last, slot }]
export function mealLibrary(meals) {
  const byKey = new Map();
  for (const m of meals) {
    if (!estimated(m)) continue;
    const key = mealKey(m.text);
    if (!key) continue;
    const entry = byKey.get(key) || { key, uses: 0, last: '', slots: {} };
    entry.uses++;
    entry.slots[m.slot] = (entry.slots[m.slot] || 0) + 1;
    const when = `${m.date}T${m.time || '00:00'}|${m.updated_at || ''}`;
    if (when > entry.last) {
      Object.assign(entry, { text: m.text.trim(), ...labelOf(m), quality: m.quality, quality_note: m.quality_note, items: m.items, estimate: m.estimate, last: when });
    }
    byKey.set(key, entry);
  }
  return [...byKey.values()].map(({ slots, ...e }) => ({
    ...e,
    last: e.last.slice(0, 10),
    slot: Object.entries(slots).sort((a, b) => b[1] - a[1])[0][0],
  }));
}

// What to offer while typing: entries containing the words typed, those starting with them
// first, then the most used and most recent
export function suggest(library, query, limit = 5) {
  const q = mealKey(query);
  if (q.length < 2) return [];
  const words = q.split(' ');
  return library
    .filter((e) => e.key !== q && words.every((w) => e.key.includes(w)))
    .sort((a, b) => (b.key.startsWith(q) - a.key.startsWith(q)) || (b.uses - a.uses) || b.last.localeCompare(a.last))
    .slice(0, limit);
}

// Your usual meals for this slot, for one tap: eaten at least twice, mostly in this slot
export function usual(library, slot, limit = 4) {
  return library
    .filter((e) => e.uses >= 2 && e.slot === slot)
    .sort((a, b) => (b.uses - a.uses) || b.last.localeCompare(a.last))
    .slice(0, limit);
}

// The numbers a library entry gives a new meal
export const fromLibrary = (e) => ({
  ...labelOf(e), quality: e.quality, quality_note: e.quality_note || '', items: e.items || [], estimate: e.estimate,
});

// --- your foods, to put meals together from ---
//
// A food: a name, maybe a brand or shop ("AH to go"), maybe a quality, and its values (NUTRIENTS:
// kcal, protein and the rest of a package's label, in grams) either for one portion (basis
// 'portion', the default) or for 100 g / 100 ml (basis '100', unit 'g' or 'ml'). A portion may
// say what it is and how much ("Stück", 180 g): then the one gives the other.
//
// A meal is parts separated by commas, "+" or new lines ("Brötchen, Gouda, Kaffee"); a part that
// isn't a food of yours is split once more at "mit", "und", "&" ("Brötchen mit Gouda"). A part
// may start with how many ("2 Brötchen", "2x Ei", "½ Avocado", "2 Scheiben Brot"), which counts
// portions, or how much ("150 g Quark", "0,3 l Milch"), which needs the food's values per 100 or
// its portion's size. A food may also be named with its brand ("AH to go Club Sandwich").

export const foodKey = mealKey;
export const NUTRIENTS = ['kcal', 'protein', 'fat', 'sat_fat', 'carbs', 'sugar', 'fiber', 'salt'];

const FRACTIONS = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3 };
const NUMBER = String.raw`\d+(?:[.,]\d+)?|\d+\/\d+|[½¼¾⅓⅔]`;
// Grams or millilitres in one of these
const METRIC = { g: [1, 'g'], gr: [1, 'g'], gramm: [1, 'g'], kg: [1000, 'g'], ml: [1, 'ml'], cl: [10, 'ml'], l: [1000, 'ml'], liter: [1000, 'ml'] };
// Words for one portion: "2 Scheiben Brot" is two portions of Brot
const PORTIONS = String.raw`stk\.?|stück|scheiben?|gläser|glas|tassen?|schüsseln?|portionen?|becher|dosen?|packungen?|riegel|handvoll`;
const UNIT_WORDS = `${Object.keys(METRIC).join('|')}|${PORTIONS}`;
const QUANTITY = new RegExp(String.raw`^(${NUMBER})\s*(?:x|×)?\s*(?:(${UNIT_WORDS})\.?(?=\s))?\s+(\S[\s\S]*)$`, 'i');
// Between parts: a comma (not a decimal one: "0,3 l"), ";", "+" or a new line
const PARTS = /[;+\n]|,(?!\d)|(?<!\d),/;
export const onePart = (text) => !PARTS.test(String(text || ''));
const JOINS = /\s+(?:und|mit|and|with|en|met|&)\s+/i;

const number = (raw) => {
  if (FRACTIONS[raw]) return FRACTIONS[raw];
  if (raw.includes('/')) {
    const [a, b] = raw.split('/').map(Number);
    return b ? a / b : NaN;
  }
  return Number(raw.replace(',', '.'));
};

// "2 Brötchen" → { count: 2, amount: null, name: 'Brötchen' }; "150 g Quark" → { count: 1,
// amount: 150, unit: 'g', name: 'Quark' }; without either the whole part is the name
export function parseQuantity(part) {
  const text = String(part || '').trim();
  const whole = { count: 1, amount: null, unit: null, name: text };
  const m = QUANTITY.exec(text);
  if (!m) return whole;
  const n = number(m[1]);
  const unit = (m[2] || '').toLowerCase();
  const name = m[3].trim();
  if (METRIC[unit]) {
    const [factor, base] = METRIC[unit];
    return n > 0 && n * factor <= 5000 ? { count: 1, amount: Math.round(n * factor * 10) / 10, unit: base, name } : whole;
  }
  return n > 0 && n <= 20 ? { count: n, amount: null, unit: null, name } : whole;
}

const tenth = (v) => Math.round(v * 10) / 10;

// A number field's text as a value: empty is unknown (null); not a number or out of range is no change (undefined)
export function readNumber(text, { max = 2000, decimals = 1 } = {}) {
  if (text === '' || text == null) return null;
  const n = Number(String(text).trim().replace(',', '.'));
  if (!Number.isFinite(n) || n < 0 || n > max) return undefined;
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}
// Values times a factor: kcal whole, the grams to one decimal; unknown stays unknown
export function scaleValues(values, factor) {
  return Object.fromEntries(NUTRIENTS.map((k) => [k, values[k] == null ? null : k === 'kcal' ? Math.round(values[k] * factor) : tenth(values[k] * factor)]));
}
const valuesOf = (food) => Object.fromEntries(NUTRIENTS.map((k) => [k, food[k] ?? null]));

// One portion of a food (null when it's per 100 without a portion size)
export function portionValues(food) {
  if (food.basis !== '100') return valuesOf(food);
  return food.portion_amount > 0 ? scaleValues(food, food.portion_amount / 100) : null;
}

// 100 g / 100 ml of it (null when it's per portion without the portion's size)
export function per100Values(food) {
  if (food.basis === '100') return valuesOf(food);
  return food.portion_amount > 0 ? scaleValues(food, 100 / food.portion_amount) : null;
}

// What a quantity of a food gives (null when it can't be said: grams of a food without a size)
function valuesFor(food, { count, amount }) {
  if (amount != null) {
    const per100 = per100Values(food);
    return per100 ? scaleValues(per100, amount / 100) : null;
  }
  const portion = portionValues(food);
  return portion ? scaleValues(portion, count) : null;
}

// The name it's typed as: with its brand when it has one ("AH to go Club Sandwich")
export const foodLabel = (food) => (food.brand ? `${food.brand} ${food.name}` : food.name);

// Your foods by what you'd type: the name (a food without a brand first), and brand + name
function foodMap(foods) {
  const map = new Map();
  for (const f of foods) {
    if (f.deleted_at || !f.name || f.kcal == null) continue;
    const key = foodKey(f.name);
    if (!map.has(key) || (map.get(key).brand && !f.brand)) map.set(key, f);
    if (f.brand) map.set(foodKey(foodLabel(f)), f);
  }
  return map;
}

// The food a part is, and how much of it: the whole part as a name first ("200 g Quark" may be a food)
function findPart(part, byKey) {
  const whole = byKey.get(foodKey(part));
  if (whole) return { food: whole, quantity: { count: 1, amount: null } };
  const quantity = parseQuantity(part);
  const food = quantity.name !== part ? byKey.get(foodKey(quantity.name)) : null;
  return food ? { food, quantity } : null;
}

function matchPart(part, byKey) {
  const found = findPart(part, byKey);
  const values = found && valuesFor(found.food, found.quantity);
  return values?.kcal != null ? { name: part, ...values, quality: found.food.quality ?? null } : null;
}

const SCORE = { good: 1, ok: 0.5, poor: 0 };

// The quality of meals or parts with one, weighted by kcal (one without numbers as 300 kcal); null without any
export function qualityOf(parts) {
  let weight = 0;
  let score = 0;
  for (const p of parts) {
    if (!p.quality) continue;
    const w = Math.max(p.kcal ?? 300, 20);
    weight += w;
    score += w * SCORE[p.quality];
  }
  if (!weight) return null;
  const share = score / weight;
  return share >= 0.75 ? 'good' : share >= 0.4 ? 'ok' : 'poor';
}

// A meal from your foods when every part of it is one: → { kcal, protein, …, quality, items } or null.
// A meal's protein is whole; the other grams are summed where a part has them.
export function fromFoods(text, foods) {
  const byKey = foodMap(foods);
  if (!byKey.size) return null;
  const items = [];
  for (const piece of String(text || '').split(PARTS).map((p) => p.trim()).filter(Boolean)) {
    const whole = matchPart(piece, byKey);
    if (whole) {
      items.push(whole);
      continue;
    }
    const subs = piece.split(JOINS).map((p) => p.trim()).filter(Boolean);
    if (subs.length < 2) return null;
    for (const sub of subs) {
      const found = matchPart(sub, byKey);
      if (!found) return null;
      items.push(found);
    }
  }
  if (!items.length) return null;
  const sum = (k) => (items.some((it) => it[k] != null) ? items.reduce((s, it) => s + (it[k] || 0), 0) : null);
  const totals = Object.fromEntries(NUTRIENTS.map((k) => [k, sum(k)]));
  totals.kcal = Math.round(totals.kcal);
  if (totals.protein != null) totals.protein = Math.round(totals.protein);
  for (const k of NUTRIENTS.slice(2)) if (totals[k] != null) totals[k] = tenth(totals[k]);
  return { ...totals, quality: qualityOf(items), items };
}

// The foods in a meal's parts (Claude's, or yours): "2 Brötchen" with 280 kcal is a Brötchen with
// 140 (per portion), "150 g Quark" with 105 kcal is Quark with 70 per 100 g. Each name once.
export function foodsFromItems(items) {
  const out = new Map();
  for (const it of items || []) {
    if (!it?.name || it.kcal == null) continue;
    const q = parseQuantity(it.name);
    const name = q.name.replace(/[.,;!]+$/, '').trim();
    const key = foodKey(name);
    if (!key || out.has(key)) continue;
    const per100 = q.amount != null;
    out.set(key, {
      name,
      ...scaleValues(it, per100 ? 100 / q.amount : 1 / q.count),
      basis: per100 ? '100' : 'portion',
      unit: q.unit || 'g',
      quality: it.quality ?? null,
    });
  }
  return [...out.values()];
}

// Your foods that are parts of a meal, for Claude to use your values for them: the name says what
// they are for ("Brötchen (1 Stück, 60 g)", "Quark (100 g)") → [{ name, kcal, protein, … }]
export function foodsIn(text, foods, limit = 20) {
  const byKey = foodMap(foods);
  const found = new Map();
  for (const piece of String(text || '').split(PARTS)) {
    for (const part of [piece, ...piece.split(JOINS)]) {
      const hit = part.trim() && findPart(part.trim(), byKey);
      if (!hit || found.has(hit.food.id ?? hit.food.name)) continue;
      const f = hit.food;
      const size = f.portion_amount > 0 ? `, ${f.portion_amount} ${f.unit || 'g'}` : '';
      const portion = portionValues(f);
      const [what, values] = portion ? [`1 ${f.portion_name || 'Portion'}${size}`, portion] : [`100 ${f.unit || 'g'}`, per100Values(f)];
      found.set(f.id ?? f.name, { name: `${foodLabel(f)} (${what})`, ...values });
    }
  }
  return [...found.values()].slice(0, limit);
}

// The part being typed: "Brötchen, 2 Go" → { before: 'Brötchen, ', amount: '2 ', query: 'Go' }
const LAST_PART = /^([\s\S]*(?:[;+\n]|,(?!\d)|(?<!\d),|\s(?:und|mit|and|with|en|met|&)\s)\s*)?([\s\S]*)$/i;
const LEADING_AMOUNT = new RegExp(String.raw`^((?:${NUMBER})\s*(?:x|×)?\s*(?:(?:${UNIT_WORDS})\.?\s+)?\s*)?([\s\S]*)$`, 'i');
export function typingPart(text) {
  const [, before = '', rest] = LAST_PART.exec(String(text || ''));
  const [, amount = '', query] = LEADING_AMOUNT.exec(rest);
  return { before, amount, query };
}

// Your foods for the part being typed: name or brand containing its words, those starting with them first
export function suggestFoods(foods, text, limit = 5) {
  const q = foodKey(typingPart(text).query);
  if (q.length < 2) return [];
  const words = q.split(' ');
  return foods
    .filter((f) => !f.deleted_at && f.name && f.kcal != null)
    .map((f) => ({ f, key: foodKey(foodLabel(f)), name: foodKey(f.name) }))
    .filter(({ key, name }) => name !== q && key !== q && words.every((w) => key.includes(w)))
    .sort((a, b) => (b.name.startsWith(q) - a.name.startsWith(q)) || (b.key.startsWith(q) - a.key.startsWith(q)) || a.key.length - b.key.length || a.key.localeCompare(b.key))
    .slice(0, limit)
    .map(({ f }) => f);
}

// The text with the part being typed replaced by the food, ready for the next part
export function withFood(text, food) {
  const { before, amount } = typingPart(text);
  return `${before}${before && !/\s$/.test(before) ? ' ' : ''}${amount}${foodLabel(food)}, `;
}

// --- a day ---

// → { kcal, protein, quality: good|ok|poor|null, meals, pending }
// Quality is weighted by kcal (qualityOf): a coffee doesn't count like a dinner.
export function dayTotals(meals) {
  const live = meals.filter((m) => !m.deleted_at);
  return {
    kcal: live.reduce((s, m) => s + (m.kcal || 0), 0),
    protein: live.reduce((s, m) => s + (m.protein || 0), 0),
    quality: qualityOf(live),
    meals: live.length,
    pending: live.filter((m) => m.kcal == null).length,
  };
}

// The rest of the nutrition label (fat, sat_fat, carbs, sugar, fiber, salt) summed across meals;
// null for nutrients no meal has, or null overall when none are present
export function dayNutrients(meals) {
  const live = meals.filter((m) => !m.deleted_at);
  const extra = NUTRIENTS.slice(2);
  const out = {};
  let any = false;
  for (const k of extra) {
    const withVal = live.filter((m) => m[k] != null);
    if (withVal.length) {
      out[k] = tenth(withVal.reduce((s, m) => s + m[k], 0));
      any = true;
    } else {
      out[k] = null;
    }
  }
  return any ? out : null;
}

// What Garmin says you burn on a day: the full-day resting kcal (the median of the 7 days before:
// today's only grows during the day) + that day's active kcal so far. Needs at least 3 of those
// 7 days, else null (then the fixed base from the settings counts).
// days: Garmin's days [{ date, resting_kcal, active_kcal, as_of }]
export function garminBurn(days, date) {
  const from = shiftDate(date, -7);
  const resting = days.filter((d) => d.date >= from && d.date < date && d.resting_kcal > 0).map((d) => d.resting_kcal).sort((a, b) => a - b);
  if (resting.length < 3) return null;
  const mid = Math.floor(resting.length / 2);
  const median = resting.length % 2 ? resting[mid] : Math.round((resting[mid - 1] + resting[mid]) / 2);
  const day = days.find((d) => d.date === date);
  const active = day?.active_kcal > 0 ? day.active_kcal : 0;
  return { resting: median, active, kcal: median + active, asOf: day?.as_of ?? null };
}

function shiftDate(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// The target for a day: what you burn + the goal's offset, as a range (green inside, never a
// countdown). What you burn: Garmin's (garminBurn) when there is some, else the base from the
// settings. protein: per kg of the latest weight, or null without one.
export function dayTarget({ baseKcal, offsetKcal, proteinPerKg }, weight = null, burn = null) {
  const kcal = Math.round(((burn ? burn.kcal : baseKcal) + offsetKcal) / 10) * 10;
  return {
    kcal,
    burn,
    low: Math.round((kcal * 0.9) / 10) * 10,
    high: Math.round((kcal * 1.05) / 10) * 10,
    protein: weight ? Math.round(proteinPerKg * weight) : null,
  };
}

// Where the day stands: under (still room, not a problem during the day), in, or over the range
export const kcalState = (kcal, target) => (kcal < target.low ? 'under' : kcal <= target.high ? 'in' : 'over');

// The latest weight from the measurements (or null)
export function latestWeight(measurements) {
  let best = null;
  for (const m of measurements) {
    if (m.deleted_at || m.kind !== 'weight' || m.value == null) continue;
    if (!best || m.date > best.date || (m.date === best.date && (m.updated_at || '') > (best.updated_at || ''))) best = m;
  }
  return best ? best.value : null;
}

// Smoothed weight for the protein target: 7-day average ending at the latest weigh-in on or
// before `date` (so daily water-weight swings don't jitter the daily protein goal)
export function weightTrend(measurements, date = null) {
  const byDate = new Map();
  for (const m of measurements) {
    if (m.deleted_at || m.kind !== 'weight' || m.value == null || !m.date) continue;
    if (date && m.date > date) continue;
    const have = byDate.get(m.date);
    if (!have || (m.updated_at || '') > (have.updated_at || '')) byDate.set(m.date, m);
  }
  if (!byDate.size) return null;
  const dates = [...byDate.keys()].sort();
  const last = dates.at(-1);
  const from = shiftDate(last, -6);
  const recent = dates.filter((d) => d >= from).map((d) => byDate.get(d).value);
  return Math.round((recent.reduce((a, b) => a + b, 0) / recent.length) * 10) / 10;
}
