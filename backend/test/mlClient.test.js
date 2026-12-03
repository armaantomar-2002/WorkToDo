'use strict';
const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { createMlClient, MAX_RESPONSE_BYTES } = require('../src/clients/mlClient');
const { AppError } = require('../src/errors/AppError');
const { startFakePython, sendRaw, respondJson, hang, freePort } = require('../test-support/fakePythonServer');

const open = [];
const fake = async (h) => { const f = await startFakePython(h); open.push(f); return f; };
afterEach(async () => { while (open.length) await open.pop().close(); });
const client = (f, o = {}) => createMlClient({ baseUrl: f.baseUrl, timeoutMs: 2000, retryDelayMs: 10, ...o });
const rejects = async (promise, status, code) => { try { await promise; } catch (e) { assert.ok(e instanceof AppError, `not an AppError: ${e && e.stack}`); assert.equal(e.status, status); assert.equal(e.code, code); return e; } assert.fail('should have rejected'); };
const OK = { engine: 'worktodo-reco-1.0', scores: [{ id: 'a', rank: 1, score: 1.2, reason: 'high priority', reasons: ['high priority'] }] };
const REQ = { now: '2026-12-04T10:00', tasks: [] };

describe('mlClient.rank', () => {
  it('POSTs the payload to /v2/rank with JSON headers and returns the parsed body', async () => {
    const f = await fake({ rank: respondJson(200, OK) });
    assert.deepEqual(await client(f).rank(REQ), OK);
    const r = f.requests[0]; assert.deepEqual([r.method, r.url], ['POST', '/v2/rank']); assert.deepEqual(r.body, REQ); assert.match(r.headers['content-type'], /application\/json/);
  });
  it('a body without a scores list is an invalid response (502)', async () => { const f = await fake({ rank: respondJson(200, { hello: 1 }) }); await rejects(client(f).rank(REQ), 502, 'ml_invalid_response'); });
  it('invalid JSON / unexpected 2xx -> 502 ml_invalid_response', async () => {
    for (const h of [(q, r) => sendRaw(r, 200, '{not json'), respondJson(201, OK)]) { const f = await fake({ rank: h }); await rejects(client(f).rank(REQ), 502, 'ml_invalid_response'); }
  });
  it('Python 4xx (including its 422) -> 502 ml_contract_error, never retried', async () => {
    const f = await fake({ rank: respondJson(422, { error: 'validation_error', errors: [{ field: 'tasks.0.category_id', message: 'x' }] }) });
    await rejects(client(f).rank(REQ), 502, 'ml_contract_error'); assert.equal(f.requests.length, 1);
  });
  it('Python 500 -> 502 ml_service_error and is not retried', async () => { const f = await fake({ rank: respondJson(500, { error: 'internal_error', error_id: 'abc123' }) }); await rejects(client(f).rank(REQ), 502, 'ml_service_error'); assert.equal(f.requests.length, 1); });
  it('cold start: 503 on the first call, success on the retry', async () => {
    let n = 0; const f = await fake({ rank: (q, r, b) => (++n === 1 ? respondJson(503, { error: 'service_unavailable' })(q, r) : respondJson(200, OK)(q, r)) });
    assert.deepEqual(await client(f).rank(REQ), OK); assert.equal(f.requests.length, 2);
  });
  it('still down after the single retry -> 503 ml_service_unavailable', async () => { const f = await fake({ rank: respondJson(503, { error: 'service_unavailable' }) }); await rejects(client(f).rank(REQ), 503, 'ml_service_unavailable'); assert.equal(f.requests.length, 2); });
  it('connection refused -> 503; hang -> 504 timeout (both retried once)', async () => {
    await rejects(client({ baseUrl: `http://127.0.0.1:${await freePort()}` }).rank(REQ), 503, 'ml_service_unavailable');
    const h = await fake({ rank: hang() }); await rejects(client(h, { timeoutMs: 150 }).rank(REQ), 504, 'ml_timeout'); assert.equal(h.requests.length, 2);
  });
  it('redirects are refused', async () => { const f = await fake({ rank: (q, r) => { r.writeHead(302, { location: '/health' }); r.end(); } }); await rejects(client(f).rank(REQ), 502, 'ml_service_error'); });
  it('oversize responses are cut off while reading', async () => {
    const f = await fake({ rank: (q, r) => sendRaw(r, 200, 'x'.repeat(5000), { 'content-type': 'application/json' }) });
    await rejects(client(f, { maxResponseBytes: 1000 }).rank(REQ), 502, 'ml_invalid_response');
    assert.ok(MAX_RESPONSE_BYTES >= 1024 * 1024);
  });
});

describe('mlClient.checkReadiness (never throws, never leaks URLs)', () => {
  const ready = { status: 'ok', ready: true, engine: 'worktodo-reco-1.0', protocol: 'user_disjoint', warnings: [], error: null };
  it('ok', async () => { const f = await fake({ health: respondJson(200, ready) }); assert.deepEqual(await client(f).checkReadiness(), { status: 'ok', ready: true, engine: 'worktodo-reco-1.0' }); assert.equal(f.requests[0].url, '/health'); });
  it('Python 503 not ready -> not_ready with a safe reasonCode (never the message)', async () => {
    const f = await fake({ health: respondJson(503, { status: 'unavailable', ready: false, engine: null, warnings: [], error: { code: 'model_load_failed', message: 'No module named _loss at /srv/secret/path' } }) });
    const r = await client(f).checkReadiness(); assert.deepEqual(r, { status: 'not_ready', ready: false, engine: null, reasonCode: 'model_load_failed' }); assert.ok(!JSON.stringify(r).includes('secret'));
  });
  it('connection refused -> unavailable; hang -> timeout; 500 -> unavailable; wrong shape -> invalid_response', async () => {
    assert.deepEqual(await createMlClient({ baseUrl: `http://127.0.0.1:${await freePort()}`, timeoutMs: 1000 }).checkReadiness(), { status: 'unavailable' });
    const h = await fake({ health: hang() }); assert.deepEqual(await client(h, { timeoutMs: 200 }).checkReadiness(), { status: 'timeout' });
    const s = await fake({ health: respondJson(500, { error: 'internal_error' }) }); assert.deepEqual(await client(s).checkReadiness(), { status: 'unavailable' });
    const w = await fake({ health: respondJson(200, { hello: 1 }) }); assert.deepEqual(await client(w).checkReadiness(), { status: 'invalid_response' });
  });
});

describe('mlClient construction', () => { it('requires a base URL', () => assert.throws(() => createMlClient({ timeoutMs: 1000 }), TypeError)); });
