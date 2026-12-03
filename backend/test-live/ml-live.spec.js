'use strict';
// Live test: real Python service (worktodo_service) + real Node client. Run: start the service, then
//   $env:ML_SERVICE_URL="http://127.0.0.1:8000"; npm run test:live
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createMlClient } = require('../src/clients/mlClient');

const URL_ = process.env.ML_SERVICE_URL;
const NOW = '2026-12-04T08:00:00';
const req = (tasks, fixed = []) => ({ now: NOW, day_start: '06:00', day_end: '23:00', tasks, fixed });
const task = (id, o = {}) => ({ id, title: id, category_id: 22, priority: 3, importance: 3, remaining_minutes: 60, splittable: false, deadline_type: 'none', created_at: '2026-12-01T09:00:00', ...o });

describe('real Python ranking service', { skip: !URL_ && 'set ML_SERVICE_URL to run' }, () => {
  const client = () => createMlClient({ baseUrl: URL_, timeoutMs: 45000 });
  it('ready', async () => { const r = await client().checkReadiness(); assert.equal(r.ready, true); });
  it('scores every task, ranks 1..n, gives a reason from the decision', async () => {
    const res = await client().rank(req([task('a'), task('b', { priority: 5, deadline: '2026-12-05T18:00:00', deadline_type: 'hard' }), task('c', { priority: 1 })]));
    assert.equal(res.scores.length, 3);
    assert.deepEqual(res.scores.map((s) => s.rank).sort(), [1, 2, 3]);
    for (const s of res.scores) { assert.ok(Number.isFinite(s.score)); assert.ok(typeof s.reason === 'string' && s.reason.length > 0); }
  });
  it('is deterministic for identical input', async () => {
    const r = req([task('a'), task('b', { priority: 4 })]);
    assert.deepEqual((await client().rank(r)).scores, (await client().rank(r)).scores);
  });
  it('rejects malformed input with a 4xx, not a crash', async () => {
    await assert.rejects(client().rank({ now: NOW, tasks: [{ id: 'x' }] }));
  });
});
