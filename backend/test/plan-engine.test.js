'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildPlan, validateEdit } = require('../src/modules/scheduler/planner');

const T = (o) => ({ kind: 'flexible', priority: 'Medium', score: 0.5, durationMin: 60, splittable: false, ...o });
const F = (id, title, start, end, priority = 'Medium') => ({ taskId: id, title, start, end, priority });
const mine = (plan, id) => plan.blocks.filter((b) => b.taskId === id).map((b) => `${b.start.slice(5, 16)}>${b.end.slice(11, 16)}`);
const overlap = (a, b) => a.start < b.end && b.start < a.end;
const noOverlaps = (plan) => { const all = [...plan.blocks, ...plan.fixed.filter((f) => f.tag === 'fixed')]; for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) assert.ok(!overlap(all[i], all[j]), `overlap: ${all[i].title} / ${all[j].title}`); };

test('movie 12-1, doctor 1-3 (fixed), movie continues after the doctor', () => {
  const plan = buildPlan({ now: '2026-12-04T12:00', fixed: [F('doc', 'Doctor', '2026-12-04T13:00', '2026-12-04T15:00', 'High')],
    tasks: [T({ id: 'mv', title: 'Movie', durationMin: 180, splittable: true, minSession: 30, windowStart: '2026-12-04', windowEnd: '2026-12-04' })] });
  assert.deepEqual(mine(plan, 'mv'), ['12-04T12:00>13:00', '12-04T15:00>17:00']);
  assert.equal(plan.blocks[0].partCount, 2); noOverlaps(plan);
});

test('meeting added at 5 pm for 6 pm: flexible work is placed around it, never over it', () => {
  const plan = buildPlan({ now: '2026-12-04T17:00', fixed: [F('m', 'Team meeting', '2026-12-04T18:00', '2026-12-04T19:00', 'Critical')],
    tasks: [T({ id: 'a', title: 'Report', durationMin: 120, splittable: true, minSession: 30, windowStart: '2026-12-04', windowEnd: '2026-12-04' })] });
  assert.deepEqual(mine(plan, 'a'), ['12-04T17:00>18:00', '12-04T19:00>20:00']); noOverlaps(plan);
});

test('non-splittable task needs one continuous slot', () => {
  const plan = buildPlan({ now: '2026-12-04T09:00', dayStart: '09:00', dayEnd: '13:00',
    fixed: [F('x', 'Lunch', '2026-12-04T10:00', '2026-12-04T11:00'), F('y', 'Call', '2026-12-04T12:00', '2026-12-04T13:00')],
    tasks: [T({ id: 'a', title: 'Deep work', durationMin: 180, windowStart: '2026-12-04', windowEnd: '2026-12-04', strict: true })] });
  assert.equal(plan.blocks.length, 0);
  assert.equal(plan.unscheduled[0].taskId, 'a'); assert.match(plan.unscheduled[0].message, /continuous/);
});

test('preferred range shorter than the task is soft: starts at 8 and runs on', () => {
  const plan = buildPlan({ now: '2026-12-03T22:00', tasks: [T({ id: 'a', title: 'Project', durationMin: 180, prefStart: '08:00', prefEnd: '10:00', priority: 'High', windowStart: '2026-12-04', windowEnd: '2026-12-04' })] });
  assert.deepEqual(mine(plan, 'a'), ['12-04T08:00>11:00']); assert.match(plan.blocks[0].reason, /runs on/);
});

test('"Prepare for" study never goes past the exam, and is spread over days', () => {
  const plan = buildPlan({ now: '2026-12-04T09:00', fixed: [F('exam', 'Maths exam', '2026-12-13T10:00', '2026-12-13T13:00', 'Critical')],
    tasks: [T({ id: 'st', title: 'Study maths', durationMin: 600, splittable: true, minSession: 60, prepareForId: 'exam', priority: 'High' })] });
  const total = plan.blocks.reduce((a, b) => a + b.minutes, 0);
  assert.equal(total, 600);
  for (const b of plan.blocks) assert.ok(b.end <= '2026-12-13T10:00', 'after exam: ' + b.end);
  assert.ok(new Set(plan.blocks.map((b) => b.start.slice(0, 10))).size >= 5, 'should be spread over several days'); noOverlaps(plan);
});

test('routine walk 6-7 is kept daily, but a higher-scoring emergency takes the slot and the walk is skipped that day', () => {
  const walk = T({ id: 'w', title: 'Morning walk', durationMin: 60, prefStart: '06:00', prefEnd: '07:00', routine: { type: 'daily' }, score: 0.3 });
  const calm = buildPlan({ now: '2026-12-03T22:00', horizonDays: 4, tasks: [walk] });
  assert.equal(calm.blocks.length, 3); assert.ok(calm.blocks.every((b) => b.routine && b.start.slice(11) === '06:00'));
  const emergency = T({ id: 'e', title: 'Emergency: server down', durationMin: 60, prefStart: '06:00', prefEnd: '07:00', priority: 'Critical', score: 0.95, windowStart: '2026-12-04', windowEnd: '2026-12-04', strict: true });
  const plan = buildPlan({ now: '2026-12-03T22:00', horizonDays: 4, tasks: [walk, emergency] });
  assert.deepEqual(mine(plan, 'e'), ['12-04T06:00>07:00']);
  assert.deepEqual(mine(plan, 'w'), ['12-05T06:00>07:00', '12-06T06:00>07:00']);
  assert.equal(plan.notes.filter((n) => n.code === 'routine_skipped').length, 1); noOverlaps(plan);
});

test('weekly routine only on the chosen ISO weekdays (Mon=1)', () => {
  const plan = buildPlan({ now: '2026-12-03T22:00', horizonDays: 14, tasks: [T({ id: 'g', title: 'Gym', durationMin: 60, routine: { type: 'weekly', days: [1, 3] } })] });
  assert.ok(plan.blocks.length >= 1 && plan.blocks.length <= 2); // routines are planned one week ahead only
  for (const b of plan.blocks) { const wd = new Date(b.start.slice(0, 10) + 'T00:00:00Z').getUTCDay(); assert.ok(wd === 1 || wd === 3, b.start); }
});

test('overlapping fixed tasks: higher priority keeps the slot, the lower is a conflict', () => {
  const plan = buildPlan({ now: '2026-12-04T08:00', fixed: [F('a', 'Gym class', '2026-12-04T10:00', '2026-12-04T11:00', 'Low'), F('b', 'Client call', '2026-12-04T10:30', '2026-12-04T11:30', 'High')], tasks: [] });
  assert.equal(plan.conflicts.length, 1); assert.equal(plan.conflicts[0].loserId, 'a'); assert.equal(plan.conflicts[0].winnerId, 'b');
  assert.equal(plan.fixed.find((f) => f.taskId === 'a').tag, 'conflict'); assert.equal(plan.fixed.find((f) => f.taskId === 'b').tag, 'fixed');
});

test('strict deadline is never exceeded; soft deadline may be missed but is flagged', () => {
  const base = { now: '2026-12-04T09:00', dayStart: '09:00', dayEnd: '10:00', fixed: [] };
  const mk = (strict) => buildPlan({ ...base, tasks: [T({ id: 'a', title: 'Big', durationMin: 120, splittable: true, minSession: 30, windowEnd: '2026-12-04', strict })] });
  const hard = mk(true); assert.equal(hard.blocks.reduce((a, b) => a + b.minutes, 0), 60); assert.equal(hard.unscheduled.length, 1);
  hard.blocks.forEach((b) => assert.ok(b.end <= '2026-12-05T00:00'));
  const soft = mk(false); assert.equal(soft.blocks.reduce((a, b) => a + b.minutes, 0), 120); assert.ok(soft.blocks.some((b) => b.late)); assert.equal(soft.unscheduled.length, 0);
});

test('higher score is placed first; the lower-scored task goes later (never overlapping)', () => {
  const plan = buildPlan({ now: '2026-12-04T09:00', tasks: [T({ id: 'lo', title: 'Tidy', score: 0.2, durationMin: 60 }), T({ id: 'hi', title: 'Urgent', score: 0.9, durationMin: 60, priority: 'Critical' })] });
  assert.deepEqual(mine(plan, 'hi'), ['12-04T09:00>10:00']); assert.deepEqual(mine(plan, 'lo'), ['12-04T10:00>11:00']); noOverlaps(plan);
});

test('an accepted block overlapped by a NEW fixed task is reported as a before -> after move, accepted blocks otherwise stay', () => {
  const pinned = [{ blockId: 'B1', taskId: 'a', start: '2026-12-04T10:00', end: '2026-12-04T11:00', status: 'accepted' }, { blockId: 'B2', taskId: 'c', start: '2026-12-04T13:00', end: '2026-12-04T14:00', status: 'accepted' }];
  const plan = buildPlan({ now: '2026-12-04T08:00', fixed: [F('m', 'Surprise meeting', '2026-12-04T10:00', '2026-12-04T11:00', 'Critical')], pinned,
    tasks: [T({ id: 'a', title: 'Essay', durationMin: 60 }), T({ id: 'c', title: 'Gym', durationMin: 60 })] });
  assert.equal(plan.moves.length, 1); assert.equal(plan.moves[0].blockId, 'B1'); assert.equal(plan.moves[0].from.start, '2026-12-04T10:00'); assert.ok(plan.moves[0].to.start >= '2026-12-04T11:00');
  assert.ok(plan.blocks.find((b) => b.blockId === 'B2' && b.status === 'accepted')); noOverlaps(plan);
});

test('window start date: nothing before it', () => {
  const plan = buildPlan({ now: '2026-12-04T09:00', tasks: [T({ id: 'a', title: 'Later', durationMin: 60, windowStart: '2026-12-08' })] });
  assert.ok(plan.blocks[0].start >= '2026-12-08T00:00');
});

test('deterministic and never mutates scores', () => {
  const input = { now: '2026-12-04T09:00', fixed: [F('d', 'Dentist', '2026-12-04T11:00', '2026-12-04T12:00')], tasks: [T({ id: 'a', title: 'A', durationMin: 90, splittable: true, minSession: 30, score: 0.7 }), T({ id: 'b', title: 'B', score: 0.7 })] };
  const a = JSON.stringify(buildPlan(input)); const before = JSON.stringify(input); assert.equal(a, JSON.stringify(buildPlan(input))); assert.equal(before, JSON.stringify(input));
  assert.equal(buildPlan(input).blocks.find((b) => b.taskId === 'a').score, 0.7);
});

test('validateEdit: fixed overlap, past, strict deadline and prepare-for limit are rejected; soft deadline only warns', () => {
  const fixed = [F('exam', 'Exam', '2026-12-13T10:00', '2026-12-13T12:00'), F('doc', 'Doctor', '2026-12-05T13:00', '2026-12-05T15:00')];
  const task = { id: 'st', title: 'Study', prepareForId: 'exam', strict: false };
  const ok = (start, end, t = task) => validateEdit({ now: '2026-12-04T09:00', fixed, task: t, start, end });
  assert.ok(ok('2026-12-06T09:00', '2026-12-06T11:00').ok);
  assert.ok(!ok('2026-12-05T14:00', '2026-12-05T16:00').ok);
  assert.ok(!ok('2026-12-03T09:00', '2026-12-03T10:00').ok);
  assert.ok(!ok('2026-12-13T09:00', '2026-12-13T11:00').ok);
  const soft = ok('2026-12-06T09:00', '2026-12-06T11:00', { id: 's', title: 'S', windowEnd: '2026-12-05', strict: false });
  assert.ok(soft.ok && soft.warnings.length === 1);
});

test('a dropped slot is not proposed again for that task (but stays free for other tasks)', () => {
  const avoid = [{ taskId: 'a', start: '2026-12-04T09:00', end: '2026-12-04T10:00' }];
  const plan = buildPlan({ now: '2026-12-04T09:00', avoid, tasks: [T({ id: 'a', title: 'A', score: 0.9 }), T({ id: 'b', title: 'B', score: 0.1 })] });
  assert.deepEqual(mine(plan, 'a'), ['12-04T10:00>11:00']); assert.deepEqual(mine(plan, 'b'), ['12-04T09:00>10:00']);
});

test('default waking window starts at 08:00 and routines are limited to 7 days', () => {
  const plan = buildPlan({ now: '2026-12-04T05:00', horizonDays: 14, tasks: [T({ id: 'm', title: 'Reply to mails', durationMin: 30, priority: 'Low', score: 0.1 }), T({ id: 'g', title: 'Gym', durationMin: 45, routine: { type: 'daily' } })] });
  assert.ok(plan.blocks.every((b) => b.start.slice(11) >= '08:00')); // nothing before the waking window
  assert.equal(plan.blocks.filter((b) => b.taskId === 'g').length, 7);
});

test('a leftover shorter than the minimum session is merged into the previous session', () => {
  const plan = buildPlan({ now: '2026-12-04T08:00', horizonDays: 14, tasks: [T({ id: 's', title: 'Study', durationMin: 240, splittable: true, minSession: 45, prefStart: '20:00', prefEnd: '22:00', windowEnd: '2026-12-10' })] });
  const mins = plan.blocks.filter((b) => b.taskId === 's').map((b) => b.minutes);
  assert.equal(mins.reduce((a, b) => a + b, 0), 240);
  assert.ok(mins.every((m) => m >= 45), mins.join(','));
});
