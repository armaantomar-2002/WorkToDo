'use strict';
// Appointment, postponement and time-zone tests (the draft-schedule tests were removed with the draft mechanism). They run the REAL service/engine/validator code against the in-memory Prisma STAND-IN (rollback-capable, no isolation):
// they prove logic, ownership filters, transitions and atomicity of multi-step changes. Real PostgreSQL constraints are checked in test-db/.
const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { createMemoryPrisma } = require('../test-support/memoryPrisma');
const { createAppointmentsService } = require('../src/modules/planner/appointments.service');
const { createPostponeService } = require('../src/modules/planner/postpone.service');
const { createUsersService } = require('../src/modules/users/users.service');
const v = require('../src/modules/planner/appointments.validator');
const { fromWall, toWall, nowWall } = require('../src/modules/planner/wall');

// "now" = 2026-11-25 08:00 in Asia/Kolkata (02:30 UTC). Mutable so tests can move the clock.
let clock; const now = () => new Date(clock);
const IST = (local) => new Date(Date.parse(`${local}:00Z`) - 330 * 60000); // wall-clock in IST -> instant
const A = '00000000-0000-4000-8000-00000000000a'; const B = '00000000-0000-4000-8000-00000000000b';

let db; let appts; let post;
const date = (s) => (s ? new Date(`${s}T00:00:00Z`) : null);
const mkTask = (userId, taskName, minutes, extra = {}) => db.task.create({ data: { userId, taskName, importance: 'High', importanceRank: 2, goalContribution: 'High', consequenceOfDelay: 'Major', complexity: 'Moderate', estimatedDurationMinutes: minutes, isSplittable: false, preferredTime: 'Anytime', ...extra, dueDate: date(extra.dueDate), startDate: date(extra.startDate) } });
const code = async (p) => { try { await p; } catch (e) { return e.code ?? e.message; } return 'no-error'; };

beforeEach(async () => {
  clock = IST('2026-11-25T08:00');
  db = createMemoryPrisma();
  for (const id of [A, B]) { await db.user.create({ data: { id, fullName: id.slice(-1), email: `${id.slice(-1)}@x.io`, passwordHash: 'h' } }); await db.userPreferences.create({ data: { userId: id, timeZone: 'Asia/Kolkata', workDayStart: '09:00', workDayEnd: '18:00', workDays: '0,1,2,3,4,5,6', breaksEnabled: false, breakMinutes: 10, breakAfterMinutes: 90, planningHorizonDays: 3 } }); }
  appts = createAppointmentsService({ prisma: db }); post = createPostponeService({ prisma: db, now });
});
const doctor = (o = {}) => ({ title: 'Doctor', startAt: '2026-11-25 11:00', endAt: '2026-11-25 13:00', description: null, location: 'Clinic', preparationBufferMinutes: 0, travelBufferMinutes: 0, importance: 'High', consequenceOfDelay: 'Major', ...o });

describe('appointments', () => {
  test('input validation: end after start, max 24h, buffers 0-480', () => {
    assert.throws(() => v.create({ title: 'x', startAt: '2026-11-25 11:00', endAt: '2026-11-25 10:00' }), (e) => e.status === 422);
    assert.throws(() => v.create({ title: 'x', startAt: '2026-11-25 11:00', endAt: '2026-11-26 12:00' }), (e) => e.status === 422);
    assert.throws(() => v.create({ title: 'x', startAt: '2026-11-25 11:00', endAt: '2026-11-25 12:00', travelBufferMinutes: 500 }), (e) => e.status === 422);
    assert.equal(v.create({ title: 'ok', startAt: '2026-11-25 11:00', endAt: '2026-11-25 12:30' }).importance, 'Medium');
  });
  test('create computes duration, writes history; overlap is rejected; duration is derived not stored by the client', async () => {
    const { appointment } = await appts.create(A, v.create(doctor())); assert.equal(appointment.durationMinutes, 120); assert.equal(appointment.startAt, '2026-11-25T11:00');
    assert.equal(await code(appts.create(A, v.create(doctor({ title: 'Clash', startAt: '2026-11-25 12:00', endAt: '2026-11-25 13:30' })))), 'appointment_conflict');
    assert.equal((await appts.history(A, appointment.id)).length, 1);
    await appts.create(B, v.create(doctor())); // another user may have the same slot
  });
  test('reschedule keeps the previous times in history and bumps the revision; stale revision and cancelled edits are rejected', async () => {
    const { appointment } = await appts.create(A, v.create(doctor()));
    const r = await appts.update(A, appointment.id, v.update({ startAt: '2026-11-25 15:00', endAt: '2026-11-25 17:00', revision: 1 })); assert.equal(r.appointment.revision, 2);
    const h = await appts.history(A, appointment.id); assert.equal(h[1].action, 'rescheduled'); assert.equal(h[1].previousStartAt, '2026-11-25T11:00'); assert.equal(h[1].newStartAt, '2026-11-25T15:00');
    assert.equal(await code(appts.update(A, appointment.id, v.update({ title: 'x', revision: 1 }))), 'stale_revision');
    await appts.cancel(A, appointment.id, { reason: 'moved clinic' });
    assert.equal(await code(appts.update(A, appointment.id, v.update({ title: 'again' }))), 'invalid_transition');
    assert.equal(await code(appts.cancel(A, appointment.id, {})), 'invalid_transition');
    assert.equal((await appts.history(A, appointment.id)).at(-1).action, 'cancelled');
  });
  test('another user cannot read, edit, cancel or see history (404)', async () => {
    const { appointment } = await appts.create(A, v.create(doctor()));
    for (const f of [() => appts.get(B, appointment.id), () => appts.update(B, appointment.id, { title: 'h' }), () => appts.cancel(B, appointment.id, {}), () => appts.history(B, appointment.id)]) assert.equal(await code(f()), 'not_found');
    assert.deepEqual(await appts.list(B, {}), []);
  });
  test('unavailable periods: create/list/delete are owner-scoped', async () => {
    const p = await appts.createUnavailable(A, v.unavailable({ label: 'Errand', startAt: '2026-11-25 09:00', endAt: '2026-11-25 10:00' }));
    assert.equal((await appts.listUnavailable(A, { from: '2026-11-25', to: '2026-11-25' })).length, 1); assert.equal((await appts.listUnavailable(B, {})).length, 0);
    assert.equal(await code(appts.removeUnavailable(B, p.id)), 'not_found'); await appts.removeUnavailable(A, p.id);
    assert.throws(() => v.unavailable({ startAt: '2026-11-25 10:00', endAt: '2026-11-25 09:00' }), (e) => e.status === 422);
  });
});


describe('postponement', () => {
  test('postpones by one day, keeps the original deadline, records history and counts', async () => {
    const t = await mkTask(A, 'Report', 60, { dueDate: '2026-11-30' });
    const r = await post.postpone(A, t.id, { days: 1, reason: 'sick' }); assert.equal(r.task.postponedUntil, '2026-11-26'); assert.equal(r.task.dueDate, '2026-11-30'); assert.equal(r.needsRecalculation, true);
    const r2 = await post.postpone(A, t.id, {}); assert.equal(r2.task.postponedUntil, '2026-11-27'); assert.equal(r2.task.postponeCount, 2);
    const h = await post.history(A, t.id); assert.equal(h.postponeCount, 2); assert.equal(h.history.length, 2); assert.equal(h.history[1].reason, 'sick'); assert.equal(h.history[0].previousPostponedUntil, '2026-11-26'); assert.equal(h.history[0].originalDueDate, '2026-11-30');
    assert.equal((await db.task.findFirst({ where: { id: t.id } })).dueDate.toISOString().slice(0, 10), '2026-11-30');
  });
  test('going past the deadline requires confirmation; completed/other users/missing tasks are refused', async () => {
    const t = await mkTask(A, 'Due today', 60, { dueDate: '2026-11-25' });
    assert.equal(await code(post.postpone(A, t.id, {})), 'confirmation_required'); assert.equal((await db.task.findFirst({ where: { id: t.id } })).postponeCount, 0);
    const ok = await post.postpone(A, t.id, { confirm: true }); assert.equal(ok.pastDeadline, true);
    assert.equal(await code(post.postpone(B, t.id, { confirm: true })), 'not_found'); assert.equal(await code(post.history(B, t.id)), 'not_found');
    const done = await mkTask(A, 'Done', 10, { status: 'Completed' }); assert.equal(await code(post.postpone(A, done.id, {})), 'invalid_transition');
  });
});

describe('time zone handling', () => {
  test('Asia/Kolkata midnight boundary and a non-DST zone resolve the right local date; unknown zones fall back', () => {
    assert.equal(nowWall(new Date('2026-11-24T18:29:00Z'), 'Asia/Kolkata'), '2026-11-24T23:59'); assert.equal(nowWall(new Date('2026-11-24T18:30:00Z'), 'Asia/Kolkata'), '2026-11-25T00:00');
    assert.equal(nowWall(new Date('2026-11-24T18:30:00Z'), 'Not/AZone'), '2026-11-25T00:00'); assert.equal(nowWall(new Date('2026-11-24T18:30:00Z'), 'Asia/Tokyo'), '2026-11-25T03:30');
  });
});
