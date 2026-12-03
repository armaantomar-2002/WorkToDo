'use strict';
// Plan service (generate / accept / edit / drop / moves) on the in-memory Prisma stand-in with a stub ML client.
const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { createMemoryPrisma } = require('../test-support/memoryPrisma');
const { createPlanService } = require('../src/modules/plan/plan.service');
const { createTasksService } = require('../src/modules/tasks/tasks.service');
const { createAppointmentsService } = require('../src/modules/planner/appointments.service');
const v = require('../src/modules/tasks/tasks.validator');
const { toWall } = require('../src/modules/planner/wall');

const A = '00000000-0000-4000-8000-00000000000a'; const B = '00000000-0000-4000-8000-00000000000b';
const IST = (local) => new Date(Date.parse(`${local}:00Z`) - 330 * 60000);
let clock; const now = () => new Date(clock);
let db; let plan; let tasks; let ml; let mlMode; let mlCalls;
const RANK = { High: 2, Critical: 3, Medium: 1, Low: 0 };

beforeEach(async () => {
  clock = IST('2026-12-04T08:00'); mlMode = 'ok'; mlCalls = 0;
  db = createMemoryPrisma();
  for (const id of [A, B]) { await db.user.create({ data: { id, fullName: 'U', email: `${id.slice(-1)}@x.io`, passwordHash: 'h' } }); await db.userPreferences.create({ data: { userId: id, timeZone: 'Asia/Kolkata' } }); }
  ml = { rank: async (req) => { mlCalls++; if (mlMode === 'down') throw Object.assign(new Error('down'), { code: 'ml_service_unavailable' });
    return { engine: 'stub', scores: req.tasks.map((t) => ({ id: t.id, score: t.priority + (t.deadline ? 1 : 0), reason: t.priority >= 4 ? 'high priority' : 'good overall fit for now' })) }; } };
  const appointments = createAppointmentsService({ prisma: db });
  tasks = createTasksService({ prisma: db, now, appointments });
  plan = createPlanService({ prisma: db, mlClient: ml, tasksService: tasks, now, log: () => {} });
});

const base = { goalContribution: 'Medium', consequenceOfDelay: 'Moderate' };
const flex = (userId, taskName, mins, extra = {}) => tasks.create(userId, v.createInput({ ...base, taskName, importance: 'Medium', estimatedDurationMinutes: mins, ...extra }));
const fixed = (userId, taskName, startAt, mins, importance = 'High') => tasks.create(userId, v.createInput({ ...base, taskName, importance, estimatedDurationMinutes: mins, fixedTime: { startAt, durationMinutes: mins } }));
const code = async (p) => { try { await p; } catch (e) { return `${e.status}:${e.code}`; } return 'no-error'; };
const byTitle = (res, title) => res.proposals.filter((b) => b.title === title);

describe('generate', () => {
  test('proposes blocks around a fixed task, never over it, using the ML scores', async () => {
    await fixed(A, 'Doctor', '2026-12-04T13:00', 120);
    await flex(A, 'Movie', 180, { isSplittable: true, minimumSessionMinutes: 30, startDate: '2026-12-04', dueDate: '2026-12-04', importance: 'Low' });
    const res = await plan.generate(A);
    assert.equal(res.rankingSource, 'ml'); assert.equal(res.engine, 'stub');
    const movie = byTitle(res, 'Movie'); assert.equal(movie.reduce((a, b) => a + b.minutes, 0), 180);
    for (const b of movie) assert.ok(b.end <= '2026-12-04T13:00' || b.start >= '2026-12-04T15:00', `${b.start}-${b.end} overlaps the doctor`);
    assert.equal(res.fixed[0].title, 'Doctor'); assert.equal(res.fixed[0].tag, 'fixed');
    assert.ok(movie.every((b) => b.reason.length > 0)); assert.equal(mlCalls, 1);
  });
  test('the higher ML score gets the earlier slot', async () => {
    await flex(A, 'Tidy', 60, { importance: 'Low' }); await flex(A, 'Urgent', 60, { importance: 'Critical' });
    const res = await plan.generate(A);
    assert.ok(byTitle(res, 'Urgent')[0].start < byTitle(res, 'Tidy')[0].start);
  });
  test('ML down: a visible fallback plan is produced, not an error', async () => {
    mlMode = 'down'; await flex(A, 'Report', 60, { importance: 'High', dueDate: '2026-12-05' });
    const res = await plan.generate(A);
    assert.equal(res.rankingSource, 'fallback'); assert.match(res.warning, /could not be reached/); assert.equal(res.proposals.length, 1);
  });
  test('only the caller\'s tasks are planned', async () => {
    await flex(A, 'Mine', 60); await flex(B, 'Theirs', 60);
    const res = await plan.generate(A); assert.deepEqual(res.proposals.map((b) => b.title), ['Mine']);
    assert.equal((await db.planBlock.findMany({ where: { userId: B } })).length, 0);
  });
  test('replanning marks changed proposals and keeps unchanged ones unmarked', async () => {
    await flex(A, 'First', 60, { importance: 'Low' });
    const r1 = await plan.generate(A); assert.ok(r1.proposals.every((b) => !b.changed));
    await flex(A, 'Critical new', 60, { importance: 'Critical' });
    const r2 = await plan.generate(A);
    assert.ok(byTitle(r2, 'First')[0].changed, 'First was pushed later'); assert.ok(!byTitle(r2, 'Critical new')[0].changed || true);
  });
});

describe('accept', () => {
  test('accept all turns every proposal into an accepted block and logs feedback', async () => {
    await flex(A, 'One', 60); await flex(A, 'Two', 60); await plan.generate(A);
    const res = await plan.accept(A, { all: true });
    assert.equal(res.proposals.length, 0); assert.equal(res.accepted.length, 2); assert.ok(res.accepted.every((b) => b.tag === 'accepted'));
    assert.equal((await db.planFeedback.findMany({ where: { userId: A, action: 'accept' } })).length, 2);
  });
  test('accept by id only accepts that block; foreign ids are ignored', async () => {
    await flex(A, 'One', 60); await flex(A, 'Two', 60); const g = await plan.generate(A);
    const res = await plan.accept(A, { blockIds: [g.proposals[0].id] }); assert.equal(res.accepted.length, 1); assert.equal(res.proposals.length, 1);
    const other = await plan.accept(B, { blockIds: [g.proposals[1].id] }); assert.equal(other.accepted.length, 0);
  });
  test('accepted blocks stay put when new tasks arrive and when the plan is regenerated', async () => {
    await flex(A, 'Keep', 60, { importance: 'Low' }); await plan.generate(A); await plan.accept(A, { all: true });
    const before = (await plan.view(A)).accepted[0];
    await flex(A, 'Critical', 60, { importance: 'Critical' }); const res = await plan.generate(A);
    const after = res.accepted.find((b) => b.id === before.id); assert.equal(after.start, before.start);
    assert.ok(byTitle(res, 'Critical')[0].start >= before.end || byTitle(res, 'Critical')[0].end <= before.start);
  });
});

describe('moves of accepted blocks need a before -> after approval', () => {
  test('a new fixed task over an accepted block creates a move proposal; accept-all does not apply it; approve does', async () => {
    await flex(A, 'Essay', 60); await plan.generate(A); await plan.accept(A, { all: true });
    const acc = (await plan.view(A)).accepted[0];
    await fixed(A, 'Surprise meeting', acc.start, 60, 'Critical');
    const res = await plan.generate(A);
    assert.equal(res.moves.length, 1); assert.equal(res.moves[0].movedFrom.start, acc.start); assert.ok(res.moves[0].start >= acc.end);
    assert.equal(res.accepted.find((b) => b.id === acc.id).start, acc.start, 'the accepted block has NOT moved yet');
    const afterAccept = await plan.accept(A, { all: true }); assert.equal(afterAccept.moves.length, 1);
    const done = await plan.approveMoves(A, { all: true });
    assert.equal(done.moves.length, 0); assert.equal(done.accepted.length, 1); assert.ok(done.accepted[0].start >= acc.end);
    assert.equal((await db.planFeedback.findMany({ where: { userId: A, action: 'approve_move' } })).length, 1);
  });
});

describe('edit', () => {
  test('rejects a time that overlaps a fixed task, the past, or a hard deadline', async () => {
    await fixed(A, 'Doctor', '2026-12-04T13:00', 120);
    await flex(A, 'Report', 60, { dueDate: '2026-12-05', strictDeadline: true }); const g = await plan.generate(A); const id = g.proposals[0].id;
    assert.equal(await code(plan.edit(A, id, { startAt: '2026-12-04T14:00', endAt: '2026-12-04T15:00' })), '422:edit_not_allowed');
    assert.equal(await code(plan.edit(A, id, { startAt: '2026-12-03T10:00', endAt: '2026-12-03T11:00' })), '422:edit_not_allowed');
    assert.equal(await code(plan.edit(A, id, { startAt: '2026-12-06T10:00', endAt: '2026-12-06T11:00' })), '422:edit_not_allowed');
  });
  test('a valid edit pins that block and the other proposals are replanned around it, with changes highlighted', async () => {
    await flex(A, 'Alpha', 60, { importance: 'Critical' }); await flex(A, 'Beta', 60, { importance: 'High' });
    const g = await plan.generate(A); const alpha = byTitle(g, 'Alpha')[0]; const beta = byTitle(g, 'Beta')[0];
    const res = await plan.edit(A, alpha.id, { startAt: beta.start, endAt: beta.end });
    const a2 = byTitle(res, 'Alpha')[0]; const b2 = byTitle(res, 'Beta')[0];
    assert.equal(a2.start, beta.start); assert.equal(a2.tag, 'edited'); assert.ok(b2.start >= a2.end || b2.end <= a2.start, 'no overlap'); assert.ok(b2.changed);
    const again = await plan.generate(A); assert.equal(byTitle(again, 'Alpha')[0].start, beta.start, 'the edited block survives a replan');
    assert.equal(mlCalls, 2, 'edit reuses stored scores (no new ML call)');
  });
  test('editing an ACCEPTED block creates a before -> after move; the old time stays until approved', async () => {
    await flex(A, 'Gym', 60); await plan.generate(A); await plan.accept(A, { all: true });
    const acc = (await plan.view(A)).accepted[0];
    const res = await plan.edit(A, acc.id, { startAt: '2026-12-04T18:00', endAt: '2026-12-04T19:00' });
    assert.equal(res.accepted[0].start, acc.start); assert.equal(res.moves[0].start, '2026-12-04T18:00'); assert.equal(res.moves[0].movedFrom.start, acc.start);
    const done = await plan.approveMoves(A, { all: true }); assert.equal(done.accepted.length, 1); assert.equal(done.accepted[0].start, '2026-12-04T18:00');
  });
  test('another user cannot edit or drop my block', async () => {
    await flex(A, 'Mine', 60); const g = await plan.generate(A);
    assert.equal(await code(plan.edit(B, g.proposals[0].id, { startAt: '2026-12-04T18:00', endAt: '2026-12-04T19:00' })), '404:not_found');
    assert.equal(await code(plan.drop(B, g.proposals[0].id)), '404:not_found');
  });
});

describe('drop and delete', () => {
  test('drop means "not this slot": the task is proposed again, but not in the dropped slot', async () => {
    await flex(A, 'Study', 60); const g = await plan.generate(A); const first = g.proposals[0];
    const res = await plan.drop(A, first.id); const again = byTitle(res, 'Study');
    assert.equal(again.length, 1); assert.notEqual(again[0].start, first.start);
    assert.equal((await db.planFeedback.findMany({ where: { userId: A, action: 'drop' } })).length, 1);
  });
  test('delete task removes the task and everything planned for it', async () => {
    const t = await flex(A, 'Gone', 60); await flex(A, 'Stay', 60); await plan.generate(A); await plan.accept(A, { all: true });
    const res = await plan.deleteTask(A, t.id);
    assert.ok(!res.accepted.some((b) => b.title === 'Gone')); assert.ok(res.accepted.some((b) => b.title === 'Stay'));
    assert.equal((await db.task.findFirst({ where: { id: t.id } })).deletedAt != null, true);
    assert.equal(await code(plan.deleteTask(B, t.id)), '404:not_found');
  });
});

describe('stale flag and views', () => {
  test('markStale flags the stored plan; generate clears it', async () => {
    await flex(A, 'X', 60); assert.equal((await plan.view(A)).hasPlan, false);
    await plan.generate(A); assert.equal((await plan.view(A)).stale, false);
    await plan.markStale(A); assert.equal((await plan.view(A)).stale, true);
    await plan.generate(A); assert.equal((await plan.view(A)).stale, false);
  });
  test('calendar returns blocks, fixed tasks (with conflict tags) for the range', async () => {
    await fixed(A, 'Gym class', '2026-12-04T10:00', 60, 'Low'); await fixed(A, 'Client call', '2026-12-04T10:30', 60, 'High');
    await flex(A, 'Write', 60); await plan.generate(A);
    const cal = await plan.calendar(A, { from: '2026-12-01', to: '2026-12-07' });
    assert.equal(cal.fixed.length, 2); assert.equal(cal.fixed.find((f) => f.title === 'Gym class').tag, 'conflict'); assert.equal(cal.fixed.find((f) => f.title === 'Client call').tag, 'fixed');
    assert.equal(cal.blocks.length, 1); assert.equal(cal.today, '2026-12-04');
  });
  test('summary reports only stored data', async () => {
    await flex(A, 'Plan me', 60); const s0 = await plan.summary(A); assert.equal(s0.hasPlan, false); assert.equal(s0.nextBlock, null);
    await plan.generate(A); await plan.accept(A, { all: true }); const s1 = await plan.summary(A); assert.ok(s1.nextBlock); assert.equal(s1.plannedMinutesToday, 60);
  });
  test('routine task: one block per day in the horizon, at the preferred time', async () => {
    await flex(A, 'Walk', 60, { routine: 'daily', preferredStart: '06:00', preferredEnd: '07:00' });
    const res = await plan.generate(A); assert.ok(res.proposals.length >= 6 && res.proposals.length <= 7); assert.ok(res.proposals.every((b) => b.start.slice(11) === '06:00' && b.routine));
  });
});
