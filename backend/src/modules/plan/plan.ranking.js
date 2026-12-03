'use strict';
const { fromAbs } = require('../scheduler/time');
const { resolveFixed, deadlineOf, PRIORITY } = require('../scheduler/planner');
const { toAbs } = require('../scheduler/time');

/** Request for the Python ranking service. Only what the user typed (plus the clock): no scheduler rule, no history, no boost. */
function toRankRequest(ctx) {
  const { anchors } = resolveFixed(ctx.fixed);
  const fixedByTask = new Map(anchors.map((a) => [a.taskId, a]));
  const byId = new Map(ctx.flexible.map((t) => [t.id, t]));
  return {
    now: ctx.nowLocal, day_start: ctx.dayStart, day_end: ctx.dayEnd,
    tasks: ctx.flexible.map((t) => {
      const dl = deadlineOf(t, null, fixedByTask, byId);
      const p = PRIORITY[t.priority] ?? 3;
      return { id: t.id, title: t.title, category_id: t.categoryId, priority: p, importance: p, remaining_minutes: Math.max(1, t.durationMin), splittable: !!t.splittable,
        ...(t.splittable && t.minSession ? { min_session_minutes: t.minSession } : {}), ...(t.windowStart ? { available_from: `${t.windowStart}T00:00` } : {}),
        ...(dl.limit !== Infinity ? { deadline: fromAbs(dl.limit), deadline_type: dl.hard ? 'hard' : 'soft' } : { deadline_type: 'none' }), ...(t.createdAt ? { created_at: t.createdAt } : {}) };
    }),
    fixed: ctx.fixed.map((f) => ({ start: f.start, end: f.end })),
  };
}

/** Deterministic stand-in used ONLY when the ML service cannot answer (cold start, outage). It is announced to the user, never silent. */
function fallbackScores(ctx) {
  const nowAbs = toAbs(ctx.nowLocal);
  const { anchors } = resolveFixed(ctx.fixed);
  const fixedByTask = new Map(anchors.map((a) => [a.taskId, a]));
  const byId = new Map(ctx.flexible.map((t) => [t.id, t]));
  const raw = ctx.flexible.map((t) => {
    const dl = deadlineOf(t, null, fixedByTask, byId);
    const hrs = dl.limit === Infinity ? null : Math.max(0, (dl.limit - nowAbs) / 60);
    const urgency = hrs == null ? 0 : 3 / (1 + hrs / 24);
    return { id: t.id, score: (PRIORITY[t.priority] ?? 3) + urgency, reason: hrs != null && hrs <= 48 ? `deadline within ${Math.round(hrs)} h; ${t.priority.toLowerCase()} priority` : `${t.priority.toLowerCase()} priority` };
  });
  const mean = raw.reduce((a, r) => a + r.score, 0) / (raw.length || 1);
  const sd = Math.sqrt(raw.reduce((a, r) => a + (r.score - mean) ** 2, 0) / (raw.length || 1)) || 1;
  return new Map(raw.map((r) => [r.id, { score: (r.score - mean) / sd, reason: r.reason }]));
}

/** @returns {{ scores: Map, source: 'ml'|'stored'|'fallback', engine: string|null, warning: string|null }} */
async function rankTasks({ mlClient, ctx, reuseStored = false, log = () => {} }) {
  if (!ctx.flexible.length) return { scores: new Map(), source: 'ml', engine: null, warning: null };
  const stored = ctx.meta && ctx.meta.scores ? ctx.meta.scores : null;
  if (reuseStored && stored && ctx.flexible.every((t) => stored[t.id])) {
    return { scores: new Map(ctx.flexible.map((t) => [t.id, stored[t.id]])), source: 'stored', engine: ctx.meta.engine ?? null, warning: ctx.meta.rankingSource === 'fallback' ? ctx.meta.warning ?? null : null };
  }
  try {
    const res = await mlClient.rank(toRankRequest(ctx));
    const map = new Map(res.scores.map((s) => [s.id, { score: s.score, reason: s.reason, pAccept: s.p_accept ?? null, pComplete: s.p_complete ?? null, pFeasible: s.p_feasible ?? null }]));
    for (const t of ctx.flexible) if (!map.has(t.id)) throw new Error('ranking response is missing a task');
    return { scores: map, source: 'ml', engine: res.engine ?? null, warning: null };
  } catch (err) {
    log('[plan] ML ranking unavailable, using the simple fallback order:', err && err.code ? err.code : err && err.message);
    return { scores: fallbackScores(ctx), source: 'fallback', engine: null, warning: 'The recommendation model could not be reached, so this plan uses a simple priority and deadline order. Press Replan to try again.' };
  }
}

module.exports = { rankTasks, toRankRequest, fallbackScores };
