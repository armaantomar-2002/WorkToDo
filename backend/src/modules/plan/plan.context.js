'use strict';
const { toWall, fromWall, nowWall, safeZone, formatDateOnly } = require('../planner/wall');
const { PRIORITY } = require('../scheduler/planner');

const ACTIVE = ['Pending', 'In Progress'];
const DAY_START = '08:00'; const DAY_END = '22:00'; // default waking window: tasks without a preferred time are planned inside it (a preferred range may reach outside)
const DEFAULT_CATEGORY = 22; // "Errand": neutral stand-in for tasks created before categories existed

/** Everything the planner needs, scoped to ONE user, in planner form. Pure reads (safe on a transaction client). */
async function loadPlanContext(db, userId, instant) {
  const prefs = await db.userPreferences.findUnique({ where: { userId } });
  const timeZone = safeZone(prefs?.timeZone);
  const nowLocal = nowWall(instant, timeZone);
  const user = await db.user.findUnique({ where: { id: userId } });
  const rows = await db.task.findMany({ where: { userId, deletedAt: null, status: { in: ACTIVE } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], include: { appointment: true } });
  const ids = rows.map((t) => t.id);
  const timers = ids.length ? await db.focusTimer.findMany({ where: { userId, status: 'finished', taskId: { in: ids } } }) : [];
  const doneSeconds = new Map();
  for (const t of timers) doneSeconds.set(t.taskId, (doneSeconds.get(t.taskId) ?? 0) + (t.actualFocusedSeconds ?? 0));

  const liveAppt = (t) => (t.appointment && t.appointment.status === 'scheduled' ? t.appointment : null);
  const fixedRows = rows.filter((t) => liveAppt(t));
  const flexRows = rows.filter((t) => !liveAppt(t));
  const fixed = fixedRows.map((t) => ({ taskId: t.id, title: t.taskName, start: toWall(liveAppt(t).startAt), end: toWall(liveAppt(t).endAt), priority: t.importance, prio: PRIORITY[t.importance] ?? 3 }))
    .filter((f) => f.end >= nowLocal.slice(0, 10) + 'T00:00'); // yesterday's commitments no longer matter

  const flexible = flexRows.map((t) => {
    const done = Math.floor((doneSeconds.get(t.id) ?? 0) / 60);
    const effStart = [formatDateOnly(t.startDate), formatDateOnly(t.postponedUntil)].filter(Boolean).sort().pop() ?? null;
    return { id: t.id, title: t.taskName, kind: 'flexible', priority: t.importance, durationMin: t.estimatedDurationMinutes - done, splittable: !!t.isSplittable, minSession: t.minimumSessionMinutes ?? undefined,
      windowStart: effStart, windowEnd: formatDateOnly(t.dueDate), strict: !!t.strictDeadline, prefStart: t.preferredStart ?? null, prefEnd: t.preferredEnd ?? null,
      routine: { type: t.routine ?? 'none', days: t.routineDays ?? [] }, prepareForId: t.prepareForTaskId ?? null, categoryId: t.categoryId ?? DEFAULT_CATEGORY, createdAt: toWall(t.createdAt) };
  }).filter((t) => t.durationMin > 0);

  const unavailable = (await db.unavailablePeriod.findMany({ where: { userId, endAt: { gt: fromWall(nowLocal) } }, orderBy: [{ startAt: 'asc' }, { id: 'asc' }] }))
    .map((u) => ({ id: u.id, label: u.label, start: toWall(u.startAt), end: toWall(u.endAt) }));
  const blocks = await db.planBlock.findMany({ where: { userId }, orderBy: [{ startAt: 'asc' }, { id: 'asc' }] });
  const drops = await db.planFeedback.findMany({ where: { userId, action: 'drop', endAt: { gt: fromWall(nowLocal) } } });
  const avoid = drops.filter((d) => d.taskId && d.startAt && d.endAt).map((d) => ({ taskId: d.taskId, start: toWall(d.startAt), end: toWall(d.endAt) }));
  return { userId, timeZone, nowLocal, today: nowLocal.slice(0, 10), dayStart: DAY_START, dayEnd: DAY_END, rows, rowById: new Map(rows.map((t) => [t.id, t])), flexible, fixed, unavailable, blocks, avoid, meta: user?.planMeta ?? null, profession: user?.profession ?? null };
}

module.exports = { loadPlanContext, ACTIVE, DAY_START, DAY_END, DEFAULT_CATEGORY };
