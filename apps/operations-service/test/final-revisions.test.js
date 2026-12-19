import { issueRatingCode, rateWithCode } from '../src/modules/ratings/ratings.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';
import { POST as start } from '../src/app/api/transactions/route.js';
import { POST as complete } from '../src/app/api/transactions/[id]/complete/route.js';
import { POST as hold } from '../src/app/api/transactions/[id]/hold/route.js';
import { POST as resume } from '../src/app/api/transactions/[id]/resume/route.js';
import { POST as cancel } from '../src/app/api/transactions/[id]/cancel/route.js';
import { POST as upload, DELETE as remove } from '../src/app/api/transactions/[id]/receipt/route.js';
import { GET as detail } from '../src/app/api/transactions/[id]/route.js';
import { GET as ratingCode } from '../src/app/api/transactions/[id]/rating-code/route.js';
import { createIdentityClient } from '../src/modules/transaction/identity-client.js';
import { setAuthorizationClient } from '../src/modules/transaction/write-access.js';
import { USERS, OFFICE_A, OFFICE_B, SERVICE_A, tokens, call, ctx, req, setupTestEnv, seedCoreServices, resetData, insertTransaction } from './helpers.js';

let env;
const body = () => ({ service_id: SERVICE_A, client_type: 'EMPLOYEE', requirements_confirmed: true, client_has_no_email: true });
const startRequest = (key, value = body(), token = tokens.officeStaffA) => req('POST', '/transactions', { token, body: value, headers: { 'idempotency-key': key } });
before(async () => { env = await setupTestEnv(); seedCoreServices(env.core); });
after(async () => env?.teardown());
beforeEach(async () => {
  await resetData(env.ds); env.core.reset();
  env.accountStates.set(USERS.staffA, { active: true, role: 'office_staff', office_id: OFFICE_A });
  setAuthorizationClient({ authorizationOf: async (id) => env.accountStates.get(id) ?? { active: false } });
});
const count = async (table) => Number((await env.ds.query(`SELECT count(*)::int AS n FROM ${table}`))[0].n);

describe('Final revisions transaction protection', () => {
  it('REV-03: Super Admin gets 403 on every write and rating-code access, while transaction detail remains readable', async () => {
    const row = await insertTransaction(env.ds, { started_by: USERS.staffA });
    const id = row.transaction_id;
    assert.equal((await call(start, startRequest(randomUUID(), body(), tokens.superAdmin))).status, 403);
    for (const [handler, method, action] of [[complete, 'POST', 'complete'], [hold, 'POST', 'hold'], [resume, 'POST', 'resume'], [cancel, 'POST', 'cancel'], [upload, 'POST', 'receipt'], [remove, 'DELETE', 'receipt'], [ratingCode, 'GET', 'rating-code']]) {
      assert.equal((await call(handler, req(method, `/transactions/${id}/${action}`, { token: tokens.superAdmin, ...(method === 'POST' ? { body: {} } : {}) }), ctx(id))).status, 403, action);
    }
    assert.equal((await call(detail, req('GET', `/transactions/${id}`, { token: tokens.superAdmin }), ctx(id))).status, 200);
    assert.equal(await count('audit_outbox'), 0);
  });
  it('S1: starter, office, status and compliance body fields cannot change server-owned values', async () => {
    const response = await call(start, startRequest(randomUUID(), { ...body(), started_by: USERS.adminId, office_id: OFFICE_B, status: 'COMPLETED', compliance: true }));
    assert.equal(response.status, 201, JSON.stringify(response.body));
    assert.equal(response.body.started_by, USERS.staffA); assert.equal(response.body.office_id, OFFICE_A);
    assert.equal(response.body.status, 'IN_PROGRESS'); assert.equal(response.body.is_compliant, null);
  });
  it('S2: the same old token is refused immediately after deactivation, role change or office change', async () => {
    for (const change of [{ active: false }, { active: true, role: 'office_head', office_id: OFFICE_A }, { active: true, role: 'office_staff', office_id: OFFICE_B }]) {
      env.accountStates.set(USERS.staffA, change);
      assert.equal((await call(start, startRequest(randomUUID()))).status, 403);
    }
    assert.equal(await count('transactions'), 0); assert.equal(await count('audit_outbox'), 0);
  });
  it('S2: Identity failure fails closed before any transaction, audit, analytics or replay result', async () => {
    setAuthorizationClient({ authorizationOf: async () => { throw new Error('dependency offline'); } });
    const response = await call(start, startRequest(randomUUID()));
    assert.equal(response.status, 503);
    for (const table of ['transactions', 'audit_outbox', 'analytics_outbox', 'transaction_write_requests']) assert.equal(await count(table), 0);
  });
  it('S3: concurrent identical starts produce one transaction, audit and tracking sequence; changed payload conflicts', async () => {
    const key = randomUUID();
    const responses = await Promise.all([1, 2].map(() => call(start, startRequest(key))));
    assert.deepEqual(responses.map((r) => r.status), [201, 201], JSON.stringify(responses.map((r) => r.body)));
    assert.deepEqual(responses[0].body, responses[1].body);
    assert.equal(await count('transactions'), 1); assert.equal(await count('transaction_write_requests'), 1);
    assert.equal((await env.ds.query("SELECT count(*)::int n FROM audit_outbox WHERE payload->>'action'='TRANSACTION_STARTED'"))[0].n, 1);
    assert.equal((await call(start, startRequest(key, { ...body(), client_reference: 'different' }))).status, 409);
  });
  it('S3/S4: complete replay returns the first result; parallel completes with different keys have one winner', async () => {
    const row = await insertTransaction(env.ds, { started_by: USERS.staffA });
    const id = row.transaction_id; const key = randomUUID();
    const finish = (k) => call(complete, req('POST', `/transactions/${id}/complete`, { token: tokens.officeStaffA, body: {}, headers: { 'idempotency-key': k } }), ctx(id));
    const results = await Promise.all([finish(key), finish(key)]);
    assert.deepEqual(results.map((r) => r.status), [200, 200], JSON.stringify(results.map((r) => r.body)));
    assert.deepEqual(results[0].body, results[1].body);
    assert.equal((await env.ds.query("SELECT count(*)::int n FROM audit_outbox WHERE payload->>'action'='TRANSACTION_COMPLETED'"))[0].n, 1);
    await resetData(env.ds);
    const next = await insertTransaction(env.ds, { started_by: USERS.staffA });
    const race = await Promise.all([1, 2].map(() => call(complete, req('POST', `/transactions/${next.transaction_id}/complete`, { token: tokens.officeStaffA, body: {}, headers: { 'idempotency-key': randomUUID() } }), ctx(next.transaction_id))));
    assert.deepEqual(race.map((r) => r.status).sort(), [200, 409], JSON.stringify(race.map((r) => r.body)));
  });
  it('S4: a simultaneous hold and complete produce one transition and a 409 for the loser', async () => {
    await env.ds.query('UPDATE transaction_settings SET hold_enabled = true');
    const { transaction_id: id } = await insertTransaction(env.ds, { started_by: USERS.staffA });
    const write = (handler, action, data) => call(handler, req('POST', `/transactions/${id}/${action}`, {
      token: tokens.officeStaffA, body: data, headers: { 'idempotency-key': randomUUID() },
    }), ctx(id));
    const results = await Promise.all([write(hold, 'hold', { reason: 'Waiting for review' }), write(complete, 'complete', {})]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    const [row] = await env.ds.query('SELECT status FROM transactions WHERE transaction_id=$1', [id]);
    assert.equal(row.status, results[0].status === 200 ? 'ON_HOLD' : 'COMPLETED');
    const events = await env.ds.query("SELECT payload->>'action' AS action FROM audit_outbox WHERE payload->>'action' IN ('TRANSACTION_HELD','TRANSACTION_COMPLETED')");
    assert.deepEqual(events, [{ action: row.status === 'ON_HOLD' ? 'TRANSACTION_HELD' : 'TRANSACTION_COMPLETED' }]);
  });
  it('S5: hold, resume, complete, cancel and receipt writes cannot modify a finished transaction', async () => {
    for (const status of ['COMPLETED', 'CANCELLED']) {
      const row = await insertTransaction(env.ds, { started_by: USERS.staffA, status, ended_at: status === 'COMPLETED' ? new Date() : null, cancel_reason: status === 'CANCELLED' ? 'Client withdrew' : null });
      const id = row.transaction_id;
      await env.ds.query('UPDATE transaction_settings SET hold_enabled = true');
      for (const [handler, action, actor] of [[hold, 'hold', tokens.officeStaffA], [resume, 'resume', tokens.officeStaffA], [complete, 'complete', tokens.officeStaffA], [cancel, 'cancel', tokens.officeHeadA]]) {
        assert.equal((await call(handler, req('POST', `/transactions/${id}/${action}`, { token: actor, body: { reason: 'Valid reason' } }), ctx(id))).status, 409, action);
      }
      const form = new FormData();
      form.append('file', new File([Buffer.from('89504e470d0a1a0a00000000', 'hex')], 'receipt.png', { type: 'image/png' }));
      form.append('or_number', 'TEST-001'); form.append('amount', '1'); form.append('receipt_date', '2026-12-01');
      assert.equal((await call(upload, new Request(`http://localhost/api/transactions/${id}/receipt`, { method: 'POST', headers: { authorization: `Bearer ${tokens.officeStaffA}` }, body: form }), ctx(id))).status, 409);
      assert.equal((await call(remove, req('DELETE', `/transactions/${id}/receipt`, { token: tokens.officeStaffA }), ctx(id))).status, 409);
    }
    assert.equal(await count('audit_outbox'), 0);
  });
  it('S3: a request key cannot replay another office response after its actor moves offices', async () => {
    const key = randomUUID();
    const first = await call(start, startRequest(key, body(), tokens.officeHeadA));
    assert.equal(first.status, 201);
    env.accountStates.set(USERS.headA, { active: true, role: 'office_head', office_id: OFFICE_B });
    try {
      const moved = await env.keys.signToken({ sub: USERS.headA, role: 'office_head', office_id: OFFICE_B });
      const replay = await call(start, startRequest(key, body(), moved));
      assert.equal(replay.status, 409);
      assert.equal(replay.body.transaction_id, undefined);
    } finally { env.accountStates.set(USERS.headA, { active: true, role: 'office_head', office_id: OFFICE_A }); }
  });
  it('S3: a failed replay-result save rolls back the business change, audit and analytics together', async () => {
    await env.ds.query('ALTER TABLE transaction_write_requests ADD CONSTRAINT final_revision_refuse CHECK (false)');
    try {
      assert.equal((await call(start, startRequest(randomUUID()))).status, 500);
      for (const table of ['transactions', 'tracking_sequences', 'audit_outbox', 'analytics_outbox', 'transaction_write_requests']) assert.equal(await count(table), 0);
    } finally { await env.ds.query('ALTER TABLE transaction_write_requests DROP CONSTRAINT final_revision_refuse'); }
  });
  it('S7: the thirty-first transaction write in a minute is refused for that user', async () => {
    for (let i = 0; i < 30; i += 1) assert.equal((await call(start, startRequest(randomUUID(), {}))).status, 400);
    assert.equal((await call(start, startRequest(randomUUID(), {}))).status, 429);
    const id = randomUUID();
    for (const [handler, action, method] of [[complete, 'complete'], [hold, 'hold'], [resume, 'resume'], [upload, 'receipt'], [remove, 'receipt', 'DELETE']]) {
      const request = req(method ?? 'POST', `/transactions/${id}/${action}`, { token: tokens.officeStaffA });
      assert.equal((await call(handler, request, ctx(id))).status, 429, action);
    }
    assert.equal((await call(start, startRequest(randomUUID(), {}, tokens.officeStaffA2))).status, 400);
    for (let i = 0; i < 30; i += 1) assert.equal((await call(start, startRequest(randomUUID(), {}, tokens.officeHeadA))).status, 400);
    const request = req('POST', `/transactions/${id}/cancel`, { token: tokens.officeHeadA, body: { reason: 'Test' } });
    assert.equal((await call(cancel, request, ctx(id))).status, 429);
    assert.equal(await count('transactions'), 0);
  });
  it('S10: expired and used rating codes are refused without disclosing personal data', async () => {
    const row = await insertTransaction(env.ds, { status: 'COMPLETED', ended_at: new Date() });
    const code = await issueRatingCode(env.ds, row);
    await env.ds.query("UPDATE service_ratings SET issued_at=now()-interval '31 days' WHERE transaction_id=$1", [row.transaction_id]);
    await assert.rejects(rateWithCode(env.ds, { code, stars: 5 }), { status: 409 });
    await env.ds.query('UPDATE service_ratings SET issued_at=now() WHERE transaction_id=$1', [row.transaction_id]);
    assert.equal((await rateWithCode(env.ds, { code, stars: 5 })).rated, true);
    await assert.rejects(rateWithCode(env.ds, { code, stars: 5 }), { status: 409 });
  });

});
describe('S2 Identity client failures', () => {
  it('does not trust wrong keys, failed HTTP replies, malformed data or a network failure', async () => {
    for (const fetchImpl of [async () => new Response('{}', { status: 401 }), async () => new Response('{}', { status: 503 }), async () => Response.json({ active: 'true' }), async () => Response.json({ active: true, role: 'office_staff', office_id: null, changed_at: new Date().toISOString() }), async () => { throw new Error('offline'); }]) {
      await assert.rejects(createIdentityClient({ baseUrl: 'https://identity.test/api', serviceKey: 'test-only', fetchImpl }).authorizationOf(USERS.staffA), { status: 503 });
    }
  });
});
