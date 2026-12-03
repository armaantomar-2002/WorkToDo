'use strict';
/**
 * WorkToDo planner (pure: no I/O, no clock, no randomness; the caller injects `now`).
 *
 * Division of labour:
 *   - the ML ranker only supplies a SCORE per task (who wins when two tasks compete for the same time);
 *   - this module enforces the HARD rules and never edits a score:
 *       1. fixed tasks are never moved (overlapping fixed tasks: the higher priority keeps the slot, the other is flagged a conflict);
 *       2. flexible work never overlaps anything;
 *       3. work stays inside the task's start-date / end-date window; a strict deadline is never exceeded;
 *       4. "Prepare for" tasks end before the event they prepare for;
 *       5. a task that cannot be split gets one continuous slot.
 *   - the preferred time range is SOFT: a 3 h task with an 8:00-10:00 preference starts at 8:00 and runs on.
 *   - routine tasks are soft: a higher-scoring task takes their slot and the routine occurrence is skipped (never moved elsewhere).
 *
 * All times are the user's local wall clock "YYYY-MM-DDTHH:mm"; internally integer minutes (see time.js).
 * Same input => identical output.
 */
const { DAY, dayNumberOf, dateKeyOf, weekdayOf, toAbs, fromAbs, hhmm, subtractIntervals, mergeIntervals } = require('./time');

const STEP = 5;
const ROUTINE_DAYS = 7;
const ceilStep = (n) => Math.ceil(n / STEP) * STEP;
const PRIORITY = { Critical: 5, High: 4, Medium: 3, Low: 1 };
const isoWeekday = (dayNumber) => { const w = weekdayOf(dayNumber); return w === 0 ? 7 : w; };
const fmtTime = (abs) => fromAbs(abs).slice(11);
const fmtDay = (abs) => fromAbs(abs).slice(0, 10);
const hours = (m) => (m % 60 === 0 ? `${m / 60} h` : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`);

function normaliseConfig(input) {
  const now = ceilStep(toAbs(input.now));
  const horizonDays = Math.min(Math.max(Math.trunc(input.horizonDays ?? 14), 1), 90);
  const today = Math.floor(now / DAY);
  return { now, today, lastDay: today + horizonDays - 1, dayStart: hhmm(input.dayStart ?? '08:00'), dayEnd: hhmm(input.dayEnd ?? '22:00') };
}

/** Fixed anchors. Overlapping fixed tasks: higher priority keeps the slot; the other is reported as a conflict (still shown, decided by the user). */
function resolveFixed(fixedList) {
  const anchors = fixedList.map((f, i) => ({ ...f, order: i, start: toAbs(f.start), end: toAbs(f.end), prio: f.prio ?? PRIORITY[f.priority] ?? 3 }));
  const conflicts = [];
  const byStrength = [...anchors].sort((a, b) => b.prio - a.prio || a.order - b.order);
  const kept = [];
  for (const a of byStrength) {
    const clash = kept.find((k) => a.start < k.end && k.start < a.end);
    if (clash) conflicts.push({ taskId: a.taskId, loserId: a.taskId, winnerId: clash.taskId, start: fromAbs(a.start), end: fromAbs(a.end), message: `Overlaps "${clash.title}" (higher priority). Conflict, your decision.` });
    else kept.push(a);
  }
  return { anchors: anchors.sort((a, b) => a.start - b.start || a.order - b.order), conflicts, loserIds: new Set(conflicts.map((c) => c.loserId)) };
}

/** Latest allowed end (exclusive) of a flexible task, or Infinity. Returns { limit, hard, why }. */
function deadlineOf(t, cfg, fixedByTask, taskById) {
  let limit = Infinity; let hard = !!t.strict; let why = null;
  if (t.windowEnd) { limit = (dayNumberOf(t.windowEnd) + 1) * DAY; why = `its end date (${t.windowEnd})`; }
  if (t.prepareForId) {
    const f = fixedByTask.get(t.prepareForId); const other = taskById.get(t.prepareForId);
    let lim = null; let label = other ? other.title : 'the event';
    if (f) { lim = f.start; label = f.title; } else if (other && other.windowEnd) lim = (dayNumberOf(other.windowEnd) + 1) * DAY;
    if (lim != null && lim < limit) { limit = lim; hard = true; why = `"${label}" (${fromAbs(lim).replace('T', ' ')})`; }
    else if (lim != null) hard = true;
  }
  return { limit, hard, why };
}

function buildPlan(input) {
  const cfg = normaliseConfig(input);
  const horizonEnd = (cfg.lastDay + 1) * DAY;
  const { anchors, conflicts, loserIds } = resolveFixed(input.fixed ?? []);
  const fixedByTask = new Map(anchors.map((a) => [a.taskId, a]));
  const tasks = (input.tasks ?? []).map((t) => ({ ...t, prio: t.prio ?? PRIORITY[t.priority] ?? 3, score: Number.isFinite(t.score) ? t.score : 0 }));
  const taskById = new Map(tasks.map((t) => [t.id, t]));
  const titleOf = (id) => (taskById.get(id) ?? fixedByTask.get(id))?.title ?? 'another task';

  const fixedBusy = anchors.map((a) => ({ start: a.start, end: a.end, who: a.title }));
  const unavailable = (input.unavailable ?? []).map((u) => ({ start: toAbs(u.start), end: toAbs(u.end), who: u.label ?? 'Unavailable' }));
  const staticBusy = [...fixedBusy, ...unavailable];
  // slots the user dropped for ONE task ("not this slot"): never proposed again for that task, free for everything else
  const avoid = (input.avoid ?? []).map((a) => ({ taskId: a.taskId, start: toAbs(a.start), end: toAbs(a.end), who: 'dropped slot' }));
  const overlapsStatic = (s, e) => staticBusy.some((b) => s < b.end && b.start < e);

  // ---- accepted / pinned blocks stay where they are unless a fixed commitment now overlaps them (then they become "moves") ----
  const pinned = []; const moves = [];
  const movedTasks = new Map(); // taskId -> [{from}]
  for (const b of input.pinned ?? []) {
    const s = toAbs(b.start); const e = toAbs(b.end);
    if (overlapsStatic(s, e) && !b.keep) { if (!movedTasks.has(b.taskId)) movedTasks.set(b.taskId, []); movedTasks.get(b.taskId).push({ blockId: b.blockId, start: s, end: e }); }
    else pinned.push({ blockId: b.blockId, taskId: b.taskId, start: s, end: e, who: titleOf(b.taskId), status: b.status ?? 'accepted' });
  }
  const placed = []; // new pieces: { taskId, start, end, who, routine, notes, late }
  const busy = () => [...staticBusy, ...pinned.map((p) => ({ start: p.start, end: p.end, who: p.who })), ...placed.map((p) => ({ start: p.start, end: p.end, who: p.who }))];
  const pinnedMinutes = (id) => pinned.filter((p) => p.taskId === id).reduce((a, p) => a + (p.end - p.start), 0);

  const unscheduled = []; const notes = [];

  // ---- jobs ----
  const jobs = [];
  for (const t of tasks) {
    if (t.kind === 'fixed' || fixedByTask.has(t.id)) continue;
    const dur = t.durationMin;
    const winStart = t.windowStart ? dayNumberOf(t.windowStart) * DAY : -Infinity;
    const dl = deadlineOf(t, cfg, fixedByTask, taskById);
    const ps = t.prefStart ? hhmm(t.prefStart) : null; const pe = t.prefEnd ? hhmm(t.prefEnd) : null;
    const pref = ps != null && pe != null && pe > ps ? { s: ps, e: pe } : null;
    const base = { t, id: t.id, title: t.title, score: t.score, prio: t.prio, splittable: !!t.splittable, minSession: Math.max(STEP, Math.min(t.minSession ?? dur, dur)), pref, earliest: Math.max(cfg.now, winStart), limit: dl.limit, hard: dl.hard, why: dl.why };
    if (t.routine && t.routine.type && t.routine.type !== 'none') {
      const days = t.routine.type === 'daily' ? null : new Set(t.routine.days ?? []);
      for (let d = cfg.today; d <= Math.min(cfg.lastDay, cfg.today + ROUTINE_DAYS - 1); d++) { // routines are shown one week ahead only
        if (days && !days.has(isoWeekday(d))) continue;
        const ds = d * DAY; const de = ds + DAY;
        if (t.windowStart && ds + DAY <= winStart) continue;
        if (t.windowEnd && ds >= (dayNumberOf(t.windowEnd) + 1) * DAY) continue;
        if (pinned.some((p) => p.taskId === t.id && p.start >= ds && p.start < de)) continue;
        if (pref && ds + pref.e <= cfg.now) continue; // today's usual time has already passed: nothing to skip or propose
        jobs.push({ ...base, key: `${t.id}@${d}`, routine: true, remaining: dur, splittable: false, minSession: dur, earliest: Math.max(cfg.now, ds), limit: Math.min(de, base.limit), hard: true, day: d });
      }
    } else {
      const remaining = dur - pinnedMinutes(t.id);
      const moved = movedTasks.get(t.id);
      if (remaining >= 1) jobs.push({ ...base, key: t.id, routine: false, remaining, after: moved ? Math.min(...moved.map((m) => m.start)) : null });
    }
  }
  // moved accepted blocks: their time must be found again (reported as a before -> after change, never applied silently)
  jobs.sort((a, b) => b.score - a.score || b.prio - a.prio || a.limit - b.limit || (a.key < b.key ? -1 : 1));

  function freeIn(lo, hi, job, mode) {
    const out = []; const mine = job ? avoid.filter((a) => a.taskId === job.id) : [];
    for (let d = Math.floor(lo / DAY); d <= Math.floor((hi - 1) / DAY) && d <= cfg.lastDay; d++) {
      if (d < cfg.today) continue;
      const ws = job && job.pref && mode === 'pref' ? Math.min(cfg.dayStart, job.pref.s) : cfg.dayStart; // a preferred range may reach outside the default waking window
      const we = job && job.pref && mode === 'pref' ? Math.max(cfg.dayEnd, job.pref.e) : cfg.dayEnd;
      const s = Math.max(d * DAY + ws, lo); const e = Math.min(d * DAY + we, hi);
      if (e > s) out.push(...subtractIntervals([{ start: s, end: e }], [...busy(), ...mine]).map((x) => ({ ...x, day: d })));
    }
    return out;
  }
  const prefWindow = (job, day) => (job.pref ? { start: day * DAY + job.pref.s, end: day * DAY + job.pref.e } : null);

  /** One attempt to place `job` between job.earliest and `limit`. Returns pieces (already added to `placed`) and the minutes still missing. */
  function attempt(job, limit, late) {
    let missing = job.remaining - placedMinutes(job.key);
    if (missing <= 0) return 0;
    const lo = job.earliest; const hi = Math.min(limit, horizonEnd);
    if (hi <= lo) return missing;
    const daysAvail = Math.max(1, Math.floor((hi - 1) / DAY) - Math.floor(lo / DAY) + 1);
    const cap = job.splittable && !job.routine ? Math.max(job.minSession, ceilStep(Math.ceil(job.remaining / daysAvail))) : Infinity;
    const passes = job.routine ? [{ mode: 'pref', cap: Infinity }]
      : job.splittable ? (job.pref ? [{ mode: 'pref', cap }, { mode: 'any', cap }, { mode: 'any', cap: Infinity }] : [{ mode: 'any', cap }, { mode: 'any', cap: Infinity }])
        : (job.pref ? [{ mode: 'pref', cap: Infinity }, { mode: 'any', cap: Infinity }] : [{ mode: 'any', cap: Infinity }]);
    for (const pass of passes) {
      const perDay = new Map();
      for (const f of freeIn(lo, hi, job, pass.mode)) {
        if (missing <= 0) break;
        const taken = perDay.get(f.day) ?? 0;
        let s = f.start; let e = f.end;
        const pw = prefWindow(job, f.day);
        if (pass.mode === 'pref' && job.pref) {
          if (!pw) continue;
          // soft range: the task may START inside it and run on past its end (non-splittable / routine), or fill the range itself (splittable).
          s = Math.max(f.start, pw.start);
          if (s >= pw.end || s >= f.end) continue;
          if (job.splittable) e = Math.min(f.end, pw.end);
        } else if (pass.mode === 'pref' && !job.pref) { /* routine without a preferred range: anywhere that day */ }
        if (job.routine && !job.pref) s = Math.max(f.start, s);
        s = ceilStep(s) > s && ceilStep(s) < e ? ceilStep(s) : s;
        const room = e - s;
        if (!job.splittable) { if (room < missing) continue; place(job, s, s + missing, pass.mode, late); missing = 0; break; }
        let take = Math.min(room, missing, pass.cap - taken);
        if (take < missing && missing - take < job.minSession && room >= missing) take = missing; // a leftover shorter than the minimum session is merged into this one
        if (take < job.minSession && take < missing) continue; // too short to be a useful session
        if (take <= 0) continue;
        place(job, s, s + take, pass.mode, late); perDay.set(f.day, taken + take); missing -= take;
      }
      if (missing <= 0) break;
    }
    return Math.max(0, missing);
  }
  const placedMinutes = (key) => placed.filter((p) => p.key === key).reduce((a, p) => a + (p.end - p.start), 0);
  function place(job, s, e, mode, late) {
    const n = [];
    const pw = prefWindow(job, Math.floor(s / DAY));
    if (job.routine) n.push('Routine: kept at your usual time');
    else if (mode === 'pref' && pw) n.push(e > pw.end ? `Starts in your preferred ${fmtTime(pw.start)}-${fmtTime(pw.end)} and runs on past it (${hours(e - s)} long)` : `Fits your preferred ${fmtTime(pw.start)}-${fmtTime(pw.end)}`);
    else if (pw) { const occ = occupant(pw.start, pw.end, job.key); n.push(occ ? `Preferred time is taken by "${occ}": earliest free time instead` : 'Earliest free time'); }
    else n.push('Earliest free time');
    const touching = anchors.find((a) => a.end === s || a.start === e);
    if (touching && !job.routine) n.push(`placed around "${touching.title}"`);
    if (job.why && job.limit !== Infinity && !late) n.push(job.hard ? `must finish before ${job.why}` : `due before ${job.why}`);
    if (late) n.push('after its soft deadline');
    placed.push({ key: job.key, taskId: job.id, start: s, end: e, who: job.title, routine: job.routine, notes: n, late: !!late, day: job.day });
  }
  function occupant(s, e, exceptKey) {
    const hit = placed.find((p) => p.key !== exceptKey && p.start < e && s < p.end) ?? pinned.find((p) => p.start < e && s < p.end);
    return hit ? hit.who : null;
  }

  for (const job of jobs) {
    const baseEarliest = job.earliest;
    if (job.after != null) job.earliest = Math.max(baseEarliest, job.after); // a displaced accepted block is pushed LATER first
    let missing = attempt(job, job.limit, false);
    job.earliest = baseEarliest;
    if (missing > 0 && job.after != null) missing = attempt(job, job.limit, false);
    if (missing > 0 && !job.hard && job.limit !== Infinity && !job.routine) missing = attempt(job, horizonEnd, true); // soft deadline: late is allowed, and flagged
    if (job.routine) {
      if (missing > 0) notes.push({ taskId: job.id, title: job.title, day: dateKeyOf(job.day), code: 'routine_skipped', message: `Routine "${job.title}" skipped on ${dateKeyOf(job.day)}: its usual time is taken by a higher-scoring task or a fixed commitment.` });
    } else if (missing > 0) {
      const what = job.splittable ? `only ${hours(job.remaining - missing)} of ${hours(job.remaining)} fit` : `no continuous ${hours(job.remaining)} slot is free`;
      unscheduled.push({ taskId: job.id, title: job.title, shortfallMinutes: missing, code: job.hard && job.limit !== Infinity ? 'does_not_fit_before_deadline' : 'no_free_time', message: `"${job.title}": ${what}${job.limit !== Infinity && job.why ? ` before ${job.why}` : ' in the planning horizon'}. Move something or change the deadline.` });
    }
  }

  // ---- assemble blocks ----
  const all = [...placed.map((p) => ({ ...p, status: 'proposed', blockId: null })), ...pinned.map((p) => ({ key: p.taskId, taskId: p.taskId, start: p.start, end: p.end, status: p.status, blockId: p.blockId, notes: [], routine: false }))];
  all.sort((a, b) => a.start - b.start || (a.taskId < b.taskId ? -1 : 1));
  const partsOf = new Map(); for (const b of all) { partsOf.set(b.key, (partsOf.get(b.key) ?? 0) + 1); }
  const seen = new Map();
  const blocks = all.map((b) => {
    const idx = (seen.get(b.key) ?? 0) + 1; seen.set(b.key, idx);
    const t = taskById.get(b.taskId);
    return { blockId: b.blockId, taskId: b.taskId, title: t ? t.title : b.who, start: fromAbs(b.start), end: fromAbs(b.end), minutes: b.end - b.start, status: b.status,
      tag: b.status === 'accepted' ? 'accepted' : 'proposed', partIndex: idx, partCount: partsOf.get(b.key), routine: !!b.routine, late: !!b.late, reason: b.notes.join('; '), score: t ? t.score : null };
  });
  // moved accepted blocks: report before -> after for the user's approval (they keep their old time until approved)
  for (const [taskId, olds] of movedTasks) {
    const news = blocks.filter((b) => b.taskId === taskId && b.status === 'proposed');
    olds.forEach((o, i) => { const n = news[i] ?? null; moves.push({ blockId: o.blockId, taskId, title: titleOf(taskId), from: { start: fromAbs(o.start), end: fromAbs(o.end) }, to: n ? { start: n.start, end: n.end } : null, reason: 'A fixed commitment now overlaps this accepted block.' }); });
  }
  const fixedBlocks = anchors.map((a) => ({ taskId: a.taskId, title: a.title, start: fromAbs(a.start), end: fromAbs(a.end), minutes: a.end - a.start, status: 'fixed', tag: loserIds.has(a.taskId) ? 'conflict' : 'fixed', priority: a.prio, reason: loserIds.has(a.taskId) ? 'Conflict, your decision: it overlaps a higher-priority fixed task.' : 'Fixed time: never moved.' }));
  return { blocks, fixed: fixedBlocks, conflicts, unscheduled, moves, notes, horizon: { from: fromAbs(cfg.today * DAY), to: fromAbs(horizonEnd) } };
}

/** Validates one user edit of a block against the hard rules. Returns { ok, errors, warnings }. */
function validateEdit(input) {
  const cfg = normaliseConfig(input);
  const { anchors } = resolveFixed(input.fixed ?? []);
  const fixedByTask = new Map(anchors.map((a) => [a.taskId, a]));
  const task = input.task; const errors = []; const warnings = [];
  const s = toAbs(input.start); const e = toAbs(input.end);
  if (!(e > s)) return { ok: false, errors: ['The end must be after the start.'], warnings };
  if (s < cfg.now - 1) errors.push('That time has already passed.');
  for (const a of anchors) if (s < a.end && a.start < e) errors.push(`Overlaps the fixed task "${a.title}" (${fmtTime(a.start)}-${fmtTime(a.end)}).`);
  for (const u of input.unavailable ?? []) if (s < toAbs(u.end) && toAbs(u.start) < e) errors.push(`Overlaps "${u.label ?? 'an unavailable period'}".`);
  for (const o of input.others ?? []) if (o.blockId !== input.blockId && s < toAbs(o.end) && toAbs(o.start) < e) warnings.push('Overlaps another proposed block: the other proposals will be replanned around it.');
  if (task.windowStart && s < dayNumberOf(task.windowStart) * DAY) errors.push(`This task cannot start before ${task.windowStart}.`);
  const taskById = new Map([[task.id, task], ...(input.relatedTasks ?? []).map((t) => [t.id, t])]);
  const dl = deadlineOf({ ...task, strict: task.strict }, cfg, fixedByTask, taskById);
  if (dl.limit !== Infinity && e > dl.limit) { if (dl.hard) errors.push(`Must finish before ${dl.why}.`); else warnings.push(`Ends after the soft deadline (${dl.why}).`); }
  return { ok: errors.length === 0, errors, warnings };
}

module.exports = { buildPlan, validateEdit, resolveFixed, deadlineOf, PRIORITY, STEP };
