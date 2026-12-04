// Weekly AI summary for Puls: Claude looks at one week's numbers against the four weeks before
// and writes 3–5 calm, concrete sentences (plus a one-line version for Start).
// Only aggregated numbers and sport/habit names go to Anthropic — never raw Garmin dumps or notes.

import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { aiEnabled, EstimateError } from './estimate.js';
import { localDate } from './db.js';
import { addDays, weekNumber, weekStart } from '../web/src/lib/training.js';
import { summarize, trendData, weekDays } from '../web/src/lib/trends.js';

const SUMMARY_MODEL = process.env.AI_SUMMARY_MODEL || process.env.AI_MODEL || 'claude-opus-5-5';
const aiKey = () => process.env.ANTHROPIC_API_KEY || process.env.HOMESTACK_ANTHROPIC_API_KEY || '';

const SummaryOutput = z.object({
  text: z.string(),
  one_line: z.string(),
});

const SYSTEM = (lang) => `You write a calm, concise weekly health & training reflection for one person based ONLY on their week's numbers (compared with the 4 weeks before).
- Write in ${lang === 'en' ? 'English' : 'German'}.
- \`text\`: 3 to 5 short, concrete sentences. Spot cross-domain patterns when the numbers show them (e.g. protein dipping on rest days, sleep after hard/late workouts, training load jump vs resting HR/HRV, weight trend vs goal, habit consistency). Acknowledge what went well too. Never lecture, never use bullet lists, never repeat raw numbers robotically.
- \`one_line\`: one single crisp takeaway sentence (at most 120 characters) suitable for a home screen card.`;

let defaultClient = null;

// Gather only structured numbers for one ISO week (starting on Monday `start`) and the 4 weeks before
export function buildWeekPayload({ puls, target, start, today }) {
  const fromHistory = addDays(start, -35);
  const end = addDays(start, 6);
  const sports = new Map(puls.live('sport', '1').map((s) => [s.id, s.name]));
  const data = trendData({
    meals: puls.live('meal', 'date >= ? AND date <= ?', fromHistory, end),
    sessions: puls.live('session', 'date >= ? AND date <= ?', fromHistory, end),
    days: puls.live('day', 'date >= ? AND date <= ?', addDays(fromHistory, -7), end),
    measurements: puls.live('measurement', 'date <= ?', end),
    ticks: puls.live('tick', 'date >= ? AND date <= ?', fromHistory, end),
    habits: puls.live('habit', '1'),
  });
  const settings = target();
  const week = summarize(data, start, end, settings, today);
  const before = [4, 3, 2, 1].map((n) => {
    const f = addDays(start, -7 * n);
    return summarize(data, f, addDays(f, 6), settings, today);
  });
  const days = weekDays(data, start, settings, today).filter((d) => !d.future).map((d) => {
    const g = data.garminBy.get(d.date);
    return {
      date: d.date,
      kcal: d.food?.kcal ?? null,
      protein: d.food?.protein ?? null,
      in_range: d.food?.state ?? null,
      training_min: d.minutes,
      training_load: d.load,
      sleep_min: g?.sleep_min ?? null,
      hrv: g?.hrv ?? null,
      rhr: g?.rhr ?? null,
    };
  });
  const hasData = week.food.days > 0 || week.training.count > 0 || Boolean(week.recovery);
  return {
    hasData,
    payload: {
      week: `KW ${weekNumber(start)} (${start} – ${end})`,
      goal: settings.goal,
      food: week.food,
      training: {
        ...week.training,
        sports: week.training.sports.map((s) => ({ sport: sports.get(s.sport_id) || 'Sport', count: s.count, minutes: s.minutes })),
      },
      recovery: week.recovery,
      body: week.body,
      habits: week.habits.map((h) => ({ name: h.name, done: h.done, of: h.of })),
      days,
      previous_4_weeks_avg: {
        kcal: avg(before.map((w) => w.food.kcal)),
        protein: avg(before.map((w) => w.food.protein)),
        training_load: avg(before.map((w) => w.training.load)),
        training_minutes: avg(before.map((w) => w.training.minutes)),
        sleep_min: avg(before.map((w) => w.recovery?.sleep)),
        hrv: avg(before.map((w) => w.recovery?.hrv)),
        rhr: avg(before.map((w) => w.recovery?.rhr)),
        steps: avg(before.map((w) => w.recovery?.steps)),
      },
    },
  };
}

const avg = (list) => {
  const nums = list.filter((v) => v != null && Number.isFinite(v));
  return nums.length ? Math.round(nums.reduce((a, b) => a + b, 0) / nums.length) : null;
};

export function createWeeklySummary({ store, client: injectedClient = null, now = () => new Date() }) {
  const get = (week) => store.summaries.get(weekStart(week));

  async function generate(week, { force = false, lang = store.ownerLang() } = {}) {
    const start = weekStart(week);
    if (!force) {
      const existing = store.summaries.get(start);
      if (existing) return existing;
    }
    if (!injectedClient && !aiEnabled()) throw new EstimateError('ai_off');
    const today = localDate(now());
    const { hasData, payload } = buildWeekPayload({ puls: store.puls, target: store.target, start, today });
    if (!hasData) throw new EstimateError('no_week_data');
    const client = injectedClient ?? (defaultClient ??= new Anthropic({ apiKey: aiKey(), timeout: 60_000, maxRetries: 1 }));
    let response;
    try {
      response = await client.beta.messages.parse({
        model: SUMMARY_MODEL,
        max_tokens: 2000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'medium', format: betaZodOutputFormat(SummaryOutput) },
        system: SYSTEM(lang),
        messages: [{ role: 'user', content: JSON.stringify(payload) }],
      });
    } catch (err) {
      if (err instanceof Anthropic.APIError || err instanceof Anthropic.APIConnectionError) {
        console.warn(`Weekly summary: ${err.message}`);
        throw new EstimateError('ai_failed', err.message);
      }
      throw err;
    }
    if (response.stop_reason === 'refusal') throw new EstimateError('ai_declined');
    if (!response.parsed_output?.text) throw new EstimateError('ai_failed');
    return store.summaries.save(start, {
      text: String(response.parsed_output.text).trim().slice(0, 2000),
      one_line: String(response.parsed_output.one_line || '').trim().slice(0, 200),
    });
  }

  // What Start shows: this week's summary (e.g. Sunday evening) or last week's on Monday–Tuesday
  function forStart() {
    const d = now();
    const today = localDate(d);
    const thisWeek = weekStart(today);
    const current = store.summaries.get(thisWeek);
    if (current) return { week: current.week, kw: weekNumber(current.week), text: current.one_line || current.text, path: `/week?w=${current.week}` };
    const dow = d.getDay(); // 0 = Sun, 1 = Mon, 2 = Tue
    if (dow === 1 || dow === 2) {
      const prev = store.summaries.get(addDays(thisWeek, -7));
      if (prev) return { week: prev.week, kw: weekNumber(prev.week), text: prev.one_line || prev.text, path: `/week?w=${prev.week}` };
    }
    return null;
  }

  // Sunday evening (19:00+): generate once automatically if AI is on and the week has data
  function start() {
    const tick = () => {
      if (!aiEnabled()) return;
      const d = now();
      if (d.getDay() !== 0 || d.getHours() < 19) return;
      const thisWeek = weekStart(localDate(d));
      if (store.summaries.get(thisWeek)) return;
      generate(thisWeek).catch((err) => {
        if (err.code !== 'no_week_data') console.warn(`Weekly summary auto: ${err.message}`);
      });
    };
    setTimeout(tick, 120_000).unref();
    setInterval(tick, 30 * 60_000).unref();
  }

  return { get, generate, forStart, start };
}
