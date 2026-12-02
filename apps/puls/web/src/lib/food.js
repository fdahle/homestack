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

const estimated = (m) => !m.deleted_at && m.kcal != null && ['done', 'manual', 'foods'].includes(m.estimate);

// The meals you logged before, each once: the latest numbers, how often, last eaten, and in
// which slot most often. → [{ key, text, kcal, protein, quality, quality_note, items, estimate, uses, last, slot }]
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
      Object.assign(entry, { text: m.text.trim(), kcal: m.kcal, protein: m.protein, quality: m.quality, quality_note: m.quality_note, items: m.items, estimate: m.estimate, last: when });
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
  kcal: e.kcal, protein: e.protein, quality: e.quality, quality_note: e.quality_note || '', items: e.items || [], estimate: e.estimate,
});

// --- your foods: one portion each, to put meals together from ---
//
// A meal is parts separated by commas, "+" or new lines ("Brötchen, Gouda, Kaffee"); a part that
// isn't a food of yours is split once more at "mit", "und", "&" ("Brötchen mit Gouda"). A part
// may start with how many ("2 Brötchen", "2x Ei", "½ Avocado"), which multiplies the food. An
// amount with a unit ("200 g Quark") is part of the name: that's a food of its own.

export const foodKey = mealKey;

const FRACTIONS = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3 };
const AMOUNT = /^(\d+(?:[.,]\d+)?|\d+\/\d+|[½¼¾⅓⅔])\s*(?:x|×)?\s+(\S.*)$/i;
const UNIT = /^(g|gr|gramm|kg|ml|cl|l|liter|el|tl|stk\.?|stück|scheiben?|gläser|glas|tassen?|schüsseln?|portionen?|becher|dosen?|handvoll|prisen?)\b/i;
const PARTS = /[,;+\n]/;
const JOINS = /\s+(?:und|mit|and|with|en|met|&)\s+/i;

const number = (raw) => {
  if (FRACTIONS[raw]) return FRACTIONS[raw];
  if (raw.includes('/')) {
    const [a, b] = raw.split('/').map(Number);
    return b ? a / b : NaN;
  }
  return Number(raw.replace(',', '.'));
};

// "2 Brötchen" → { count: 2, name: 'Brötchen' }; without an amount (or with a unit) count is 1
export function parseAmount(part) {
  const text = String(part || '').trim();
  const m = AMOUNT.exec(text);
  if (!m || UNIT.test(m[2])) return { count: 1, name: text };
  const count = number(m[1]);
  if (!(count > 0 && count <= 20)) return { count: 1, name: text };
  return { count, name: m[2].trim() };
}

const foodMap = (foods) => new Map(foods.filter((f) => !f.deleted_at && f.name && f.kcal != null).map((f) => [foodKey(f.name), f]));

function matchPart(part, byKey) {
  const scaled = (food, count) => ({
    name: part,
    kcal: Math.round(food.kcal * count),
    protein: food.protein == null ? null : Math.round(food.protein * count),
  });
  const whole = byKey.get(foodKey(part));
  if (whole) return scaled(whole, 1);
  const { count, name } = parseAmount(part);
  const food = count !== 1 ? byKey.get(foodKey(name)) : null;
  return food ? scaled(food, count) : null;
}

// A meal from your foods when every part of it is one: → { kcal, protein, items } or null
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
  const protein = items.some((it) => it.protein != null) ? items.reduce((s, it) => s + (it.protein || 0), 0) : null;
  return { kcal: items.reduce((s, it) => s + it.kcal, 0), protein, items };
}

// The foods in a meal's parts (Claude's, or yours), one portion each: "2 Brötchen" with 280 kcal
// is a Brötchen with 140. → [{ name, kcal, protein }], each name once
export function foodsFromItems(items) {
  const out = new Map();
  for (const it of items || []) {
    if (!it?.name || it.kcal == null) continue;
    const { count, name } = parseAmount(it.name);
    const key = foodKey(name);
    if (!key || out.has(key)) continue;
    out.set(key, {
      name: name.replace(/[.,;!]+$/, '').trim(),
      kcal: Math.round(it.kcal / count),
      protein: it.protein == null ? null : Math.round(it.protein / count),
    });
  }
  return [...out.values()];
}

// Your foods that are parts of a meal, for Claude to use your numbers for them → [{ name, kcal, protein }]
export function foodsIn(text, foods, limit = 20) {
  const byKey = foodMap(foods);
  const found = new Map();
  for (const piece of String(text || '').split(PARTS)) {
    for (const part of [piece, ...piece.split(JOINS)]) {
      for (const key of [foodKey(part), foodKey(parseAmount(part).name)]) {
        const f = byKey.get(key);
        if (f) found.set(key, { name: f.name, kcal: f.kcal, protein: f.protein ?? null });
      }
    }
  }
  return [...found.values()].slice(0, limit);
}

// The part being typed: "Brötchen, 2 Go" → { before: 'Brötchen, ', amount: '2 ', query: 'Go' }
const LAST_PART = /^([\s\S]*(?:[,;+\n]|\s(?:und|mit|and|with|en|met|&)\s)\s*)?([\s\S]*)$/i;
const LEADING_AMOUNT = /^((?:\d+(?:[.,]\d+)?|\d+\/\d+|[½¼¾⅓⅔])\s*(?:x|×)?\s+)?([\s\S]*)$/i;
export function typingPart(text) {
  const [, before = '', rest] = LAST_PART.exec(String(text || ''));
  const [, amount = '', query] = LEADING_AMOUNT.exec(rest);
  return { before, amount, query };
}

// Your foods for the part being typed: containing its words, those starting with them first
export function suggestFoods(foods, text, limit = 5) {
  const q = foodKey(typingPart(text).query);
  if (q.length < 2) return [];
  const words = q.split(' ');
  return [...foodMap(foods).entries()]
    .filter(([key]) => key !== q && words.every((w) => key.includes(w)))
    .sort(([a], [b]) => (b.startsWith(q) - a.startsWith(q)) || a.length - b.length || a.localeCompare(b))
    .slice(0, limit)
    .map(([, f]) => f);
}

// The text with the part being typed replaced by the food, ready for the next part
export function withFood(text, food) {
  const { before, amount } = typingPart(text);
  return `${before}${before && !/\s$/.test(before) ? ' ' : ''}${amount}${food.name}, `;
}

// --- a day ---

const SCORE = { good: 1, ok: 0.5, poor: 0 };

// → { kcal, protein, quality: good|ok|poor|null, meals, pending }
// Quality is weighted by kcal: a coffee doesn't count like a dinner (a meal without numbers as 300 kcal).
export function dayTotals(meals) {
  let kcal = 0;
  let protein = 0;
  let weight = 0;
  let score = 0;
  let pending = 0;
  for (const m of meals) {
    if (m.deleted_at) continue;
    kcal += m.kcal || 0;
    protein += m.protein || 0;
    if (m.kcal == null) pending++;
    if (m.quality) {
      const w = Math.max(m.kcal ?? 300, 20);
      weight += w;
      score += w * SCORE[m.quality];
    }
  }
  const share = weight ? score / weight : null;
  const quality = share == null ? null : share >= 0.75 ? 'good' : share >= 0.4 ? 'ok' : 'poor';
  return { kcal, protein, quality, meals: meals.filter((m) => !m.deleted_at).length, pending };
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
