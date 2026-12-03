'use strict';
const { AppError } = require('../../errors/AppError');
const { toWall, fromWall, addDays } = require('../planner/wall');
const { toAbs, fromAbs } = require('../scheduler/time');
const { buildPlan, validateEdit, resolveFixed } = require('../scheduler/planner');
const { loadPlanContext } = require('./plan.context');
const { rankTasks } = require('./plan.ranking');

const HORIZON_DAYS = 14;
const notFound = (what = 'Block') => new AppError({ status: 404, code: 'not_found', message: `${what} not found` });
const lockUser = async (tx, userId) => { if (typeof tx.$queryRaw === 'function') await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`; };
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const minutesBetween = (a, b) => Math.round((b - a) / 60000);

function createPlanService({ prisma, mlClient, tasksService = null, now = () => new Date(), log = console.error }) {
  const nameMap = async (userId, ids) => {
    const rows = ids.length ? await prisma.task.findMany({ where: { userId, id: { in: [...new Set(ids)] } } }) : [];
    return new Map(rows.map((t) => [t.id, t]));
  };

  const shapeBlock = (b, task) => ({
    id: b.id, taskId: b.taskId, title: task ? task.taskName : 'Task', start: toWall(b.startAt), end: toWall(b.endAt), minutes: minutesBetween(b.startAt, b.endAt),
    status: b.status, tag: b.status === 'accepted' ? 'accepted' : b.tag, partIndex: b.partIndex, partCount: b.partCount, reason: b.reason, changed: !!b.changed, priority: task ? task.importance : 'Medium',
    routine: !!task && task.routine !== 'none', kind: 'flexible', score: b.mlScore ?? null,
    movedFrom: b.movedFromStart ? { start: toWall(b.movedFromStart), end: toWall(b.movedFromEnd) } : null,
  });

  /** Pinned blocks for the planner: accepted work (until it is moved by approval) and blocks the user placed by hand. */
  function pinnedOf(ctx) {
    const active = new Set(ctx.flexible.map((t) => t.id));
    const nowAbs = toAbs(ctx.nowLocal);
    const movedSources = new Set(ctx.blocks.filter((b) => b.status === 'proposed' && b.tag === 'edited' && b.movedFromStart).map((b) => `${b.taskId}|${toWall(b.movedFromStart)}|${toWall(b.movedFromEnd)}`));
    const out = [];
    for (const b of ctx.blocks) {
      if (!active.has(b.taskId) || toAbs(toWall(b.endAt)) <= nowAbs) continue;
      if (b.status === 'accepted') { if (!movedSources.has(`${b.taskId}|${toWall(b.startAt)}|${toWall(b.endAt)}`)) out.push({ blockId: b.id, taskId: b.taskId, start: toWall(b.startAt), end: toWall(b.endAt), status: 'accepted' }); }
      else if (b.tag === 'edited') out.push({ blockId: b.id, taskId: b.taskId, start: toWall(b.startAt), end: toWall(b.endAt), status: 'proposed', keep: true });
    }
    return out;
  }

  function computePlan(ctx, ranking) {
    return buildPlan({
      now: ctx.nowLocal, horizonDays: HORIZON_DAYS, dayStart: ctx.dayStart, dayEnd: ctx.dayEnd, fixed: ctx.fixed, unavailable: ctx.unavailable, avoid: ctx.avoid, pinned: pinnedOf(ctx),
      tasks: ctx.flexible.map((t) => ({ ...t, score: ranking.scores.get(t.id)?.score ?? 0 })),
    });
  }

  async function persist(ctx, plan, ranking) {
    const userId = ctx.userId;
    const nowDate = fromWall(ctx.nowLocal);
    const activeIds = ctx.flexible.map((t) => t.id);
    const prevProposed = ctx.blocks.filter((b) => b.status === 'proposed');
    const prevKeys = new Set(prevProposed.map((b) => `${b.taskId}|${toWall(b.startAt)}|${toWall(b.endAt)}`));
    const keepIds = plan.blocks.filter((b) => b.blockId && b.status === 'proposed').map((b) => b.blockId);
    const fresh = plan.blocks.filter((b) => !b.blockId);
    await prisma.$transaction(async (tx) => {
      await lockUser(tx, userId);
      await tx.planBlock.deleteMany({ where: { userId, status: 'proposed', id: { notIn: keepIds } } });
      await tx.planBlock.deleteMany({ where: { userId, status: 'accepted', endAt: { gt: nowDate }, taskId: { notIn: activeIds } } }); // work of tasks that no longer exist
      for (const b of fresh) {
        const moved = plan.moves.find((m) => m.to && m.taskId === b.taskId && m.to.start === b.start && m.to.end === b.end);
        const ml = ranking.scores.get(b.taskId);
        const reason = [ml && ml.reason ? cap(ml.reason) : null, b.reason].filter(Boolean).join(' · ').slice(0, 300);
        await tx.planBlock.create({ data: { userId, taskId: b.taskId, startAt: fromWall(b.start), endAt: fromWall(b.end), status: 'proposed', partIndex: b.partIndex, partCount: b.partCount,
          tag: moved ? 'moved' : 'proposed', reason, mlScore: ml ? ml.score : null, changed: prevProposed.length > 0 && !prevKeys.has(`${b.taskId}|${b.start}|${b.end}`),
          movedFromStart: moved ? fromWall(moved.from.start) : null, movedFromEnd: moved ? fromWall(moved.from.end) : null } });
      }
      const scores = {}; for (const [id, s] of ranking.scores) scores[id] = { score: s.score, reason: s.reason };
      await tx.user.update({ where: { id: userId }, data: { planMeta: { generatedAt: ctx.nowLocal, stale: false, rankingSource: ranking.source, engine: ranking.engine, warning: ranking.warning, scores, unscheduled: plan.unscheduled, notes: plan.notes, moves: plan.moves } } });
    });
  }

  async function regenerate(userId, { reuseStored = false } = {}) {
    const ctx = await loadPlanContext(prisma, userId, now());
    const ranking = await rankTasks({ mlClient, ctx, reuseStored, log });
    await persist(ctx, computePlan(ctx, ranking), ranking);
  }

  async function view(userId) {
    const ctx = await loadPlanContext(prisma, userId, now());
    const tasks = await nameMap(userId, ctx.blocks.map((b) => b.taskId));
    const shaped = ctx.blocks.map((b) => shapeBlock(b, tasks.get(b.taskId)));
    const { conflicts, loserIds } = resolveFixed(ctx.fixed);
    const horizonEnd = fromAbs(toAbs(ctx.today + 'T00:00') + HORIZON_DAYS * 1440);
    const fixed = ctx.fixed.filter((f) => f.start < horizonEnd).map((f) => ({ taskId: f.taskId, title: f.title, start: f.start, end: f.end, minutes: toAbs(f.end) - toAbs(f.start), status: 'fixed', tag: loserIds.has(f.taskId) ? 'conflict' : 'fixed', priority: f.priority,
      reason: loserIds.has(f.taskId) ? 'Conflict, your decision: it overlaps a higher-priority fixed task.' : 'Fixed time: never moved.' }));
    const meta = ctx.meta ?? {};
    const proposals = shaped.filter((b) => b.status === 'proposed' && b.end > ctx.nowLocal);
    return {
      now: ctx.nowLocal, timeZone: ctx.timeZone, hasPlan: !!ctx.meta, stale: ctx.meta ? !!meta.stale : true, generatedAt: meta.generatedAt ?? null, rankingSource: meta.rankingSource ?? null, engine: meta.engine ?? null, warning: meta.warning ?? null,
      proposals: proposals.filter((b) => !b.movedFrom), moves: proposals.filter((b) => b.movedFrom), accepted: shaped.filter((b) => b.status === 'accepted' && b.end > ctx.nowLocal),
      fixed: fixed.filter((f) => f.end > ctx.nowLocal), conflicts, unscheduled: meta.unscheduled ?? [], notes: meta.notes ?? [],
    };
  }

  const logFeedback = (db, userId, rows) => (rows.length ? db.planFeedback.createMany({ data: rows.map((r) => ({ userId, ...r })) }) : null);
  const ownedBlock = async (userId, id) => { const b = await prisma.planBlock.findFirst({ where: { id, userId } }); if (!b) throw notFound(); return b; };

  return {
    view,
    async generate(userId) { await regenerate(userId); return view(userId); },

    /** Accept proposals (all, or the given ids). Blocks that move an ACCEPTED block are never accepted here: they need the before -> after approval. */
    async accept(userId, { blockIds, all }) {
      const where = { userId, status: 'proposed', movedFromStart: null, ...(all ? {} : { id: { in: blockIds ?? [] } }) };
      const rows = await prisma.planBlock.findMany({ where });
      if (rows.length) {
        await prisma.$transaction(async (tx) => {
          await tx.planBlock.updateMany({ where: { userId, id: { in: rows.map((r) => r.id) } }, data: { status: 'accepted', tag: 'accepted', changed: false } });
          await logFeedback(tx, userId, rows.map((r) => ({ taskId: r.taskId, action: 'accept', startAt: r.startAt, endAt: r.endAt })));
        });
      }
      return view(userId);
    },

    /** Approve moves of accepted blocks (before -> after). The old accepted block is replaced by the new time. */
    async approveMoves(userId, { blockIds, all }) {
      const rows = (await prisma.planBlock.findMany({ where: { userId, status: 'proposed', ...(all ? {} : { id: { in: blockIds ?? [] } }) } })).filter((r) => r.movedFromStart);
      if (rows.length) {
        await prisma.$transaction(async (tx) => {
          await lockUser(tx, userId);
          for (const r of rows) {
            await tx.planBlock.deleteMany({ where: { userId, taskId: r.taskId, status: 'accepted', startAt: r.movedFromStart, endAt: r.movedFromEnd } });
            await tx.planBlock.updateMany({ where: { id: r.id, userId }, data: { status: 'accepted', tag: 'accepted', changed: false, movedFromStart: null, movedFromEnd: null } });
          }
          await logFeedback(tx, userId, rows.map((r) => ({ taskId: r.taskId, action: 'approve_move', startAt: r.startAt, endAt: r.endAt, detail: { fromStart: toWall(r.movedFromStart), fromEnd: toWall(r.movedFromEnd) } })));
        });
        await regenerate(userId, { reuseStored: true });
      }
      return view(userId);
    },

    /** Edit one block. Validated against fixed tasks, the window and the deadline; the other proposals are then replanned around it. */
    async edit(userId, blockId, { startAt, endAt }) {
      const block = await ownedBlock(userId, blockId);
      const ctx = await loadPlanContext(prisma, userId, now());
      const ptask = ctx.flexible.find((t) => t.id === block.taskId);
      if (!ptask) throw new AppError({ status: 409, code: 'task_not_plannable', message: 'This task is no longer part of the plan.' });
      const check = validateEdit({ now: ctx.nowLocal, fixed: ctx.fixed, unavailable: ctx.unavailable, task: ptask, relatedTasks: ctx.flexible, blockId, start: startAt, end: endAt,
        others: ctx.blocks.filter((b) => b.id !== blockId && b.status === 'accepted').map((b) => ({ blockId: b.id, start: toWall(b.startAt), end: toWall(b.endAt) })) });
      const acceptedClash = ctx.blocks.find((b) => b.id !== blockId && b.status === 'accepted' && toAbs(startAt) < toAbs(toWall(b.endAt)) && toAbs(toWall(b.startAt)) < toAbs(endAt));
      const errors = [...check.errors]; if (acceptedClash) errors.push('Overlaps a block you already accepted.');
      if (errors.length) throw new AppError({ status: 422, code: 'edit_not_allowed', message: errors[0], errors: errors.map((m) => ({ field: 'startAt', message: m })) });
      await prisma.$transaction(async (tx) => {
        await lockUser(tx, userId);
        if (block.status === 'accepted') {
          await tx.planBlock.deleteMany({ where: { userId, taskId: block.taskId, status: 'proposed', movedFromStart: block.startAt, movedFromEnd: block.endAt } });
          await tx.planBlock.create({ data: { userId, taskId: block.taskId, startAt: fromWall(startAt), endAt: fromWall(endAt), status: 'proposed', tag: 'edited', reason: 'You moved this block. Approve the change to apply it.', changed: true, partIndex: block.partIndex, partCount: block.partCount, mlScore: block.mlScore, movedFromStart: block.startAt, movedFromEnd: block.endAt } });
        } else {
          await tx.planBlock.updateMany({ where: { id: blockId, userId }, data: { startAt: fromWall(startAt), endAt: fromWall(endAt), tag: 'edited', changed: true, reason: 'Placed by you.' } });
        }
        await logFeedback(tx, userId, [{ taskId: block.taskId, action: 'edit', startAt: fromWall(startAt), endAt: fromWall(endAt), detail: { fromStart: toWall(block.startAt), fromEnd: toWall(block.endAt), warnings: check.warnings } }]);
      });
      await regenerate(userId, { reuseStored: true });
      return { ...(await view(userId)), warnings: check.warnings };
    },

    /** "Not this slot": the block goes away and that exact slot is not proposed again for the task. The task itself stays. */
    async drop(userId, blockId) {
      const block = await ownedBlock(userId, blockId);
      await prisma.$transaction(async (tx) => {
        await tx.planBlock.deleteMany({ where: { id: blockId, userId } });
        await logFeedback(tx, userId, [{ taskId: block.taskId, action: 'drop', startAt: block.startAt, endAt: block.endAt }]);
      });
      await regenerate(userId, { reuseStored: true });
      return view(userId);
    },

    /** Delete the TASK (soft delete) and everything planned for it. */
    async deleteTask(userId, taskId) {
      if (!tasksService) throw new AppError({ status: 500, code: 'internal_error', message: 'Task service unavailable' });
      await tasksService.remove(userId, taskId);
      await prisma.planBlock.deleteMany({ where: { userId, taskId } });
      await logFeedback(prisma, userId, [{ taskId, action: 'delete' }]);
      await regenerate(userId, { reuseStored: true });
      return view(userId);
    },

    /** Called after any task / appointment / unavailable-period change: the plan is out of date (cheap; no ML call). */
    async markStale(userId) {
      const u = await prisma.user.findUnique({ where: { id: userId } });
      if (u && u.planMeta && !u.planMeta.stale) await prisma.user.update({ where: { id: userId }, data: { planMeta: { ...u.planMeta, stale: true } } });
    },

    /** Read model for the day / week / month calendar. */
    async calendar(userId, { from, to }) {
      const ctx = await loadPlanContext(prisma, userId, now());
      const lo = fromWall(`${from}T00:00`); const hi = fromWall(`${addDays(to, 1)}T00:00`);
      const rows = await prisma.planBlock.findMany({ where: { userId, startAt: { lt: hi }, endAt: { gt: lo } }, orderBy: [{ startAt: 'asc' }, { id: 'asc' }] });
      const tasks = await nameMap(userId, rows.map((b) => b.taskId));
      const { loserIds } = resolveFixed(ctx.fixed);
      const inRange = (s, e) => s < `${addDays(to, 1)}T00:00` && e > `${from}T00:00`;
      return {
        range: { from, to }, today: ctx.today, now: ctx.nowLocal, timeZone: ctx.timeZone,
        blocks: rows.map((b) => shapeBlock(b, tasks.get(b.taskId))),
        fixed: ctx.fixed.filter((f) => inRange(f.start, f.end)).map((f) => ({ taskId: f.taskId, title: f.title, start: f.start, end: f.end, minutes: toAbs(f.end) - toAbs(f.start), status: 'fixed', tag: loserIds.has(f.taskId) ? 'conflict' : 'fixed', priority: f.priority })),
        unavailable: ctx.unavailable.filter((u) => inRange(u.start, u.end)),
      };
    },

    /** Dashboard block: what is planned today and what is next. Reports only stored data. */
    async summary(userId) {
      const ctx = await loadPlanContext(prisma, userId, now());
      const tasks = await nameMap(userId, ctx.blocks.map((b) => b.taskId));
      const today = ctx.blocks.filter((b) => toWall(b.startAt).slice(0, 10) === ctx.today).map((b) => shapeBlock(b, tasks.get(b.taskId)));
      const upcoming = ctx.blocks.filter((b) => toWall(b.endAt) > ctx.nowLocal).map((b) => shapeBlock(b, tasks.get(b.taskId)));
      const nextBlock = upcoming.filter((b) => b.status === 'accepted').sort((a, b) => (a.start < b.start ? -1 : 1))[0] ?? null;
      const fixedToday = ctx.fixed.filter((f) => f.start.slice(0, 10) === ctx.today);
      return { today: ctx.today, now: ctx.nowLocal, hasPlan: !!ctx.meta, stale: ctx.meta ? !!ctx.meta.stale : false, pendingProposals: upcoming.filter((b) => b.status === 'proposed').length,
        todaysBlocks: today, fixedToday, nextBlock, plannedMinutesToday: today.filter((b) => b.status === 'accepted').reduce((a, b) => a + b.minutes, 0) };
    },
  };
}

module.exports = { createPlanService, HORIZON_DAYS };
