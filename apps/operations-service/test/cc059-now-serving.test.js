// Sprint 7 CC059: the public "Now serving" read for a waiting-area TV. The database is real.
import { strict as assert } from 'node:assert';
import { after, before, beforeEach, describe, it } from 'node:test';
import { createMemoryStore, createRateLimiter } from 'ccms-shared';
import { GET as nowServingRoute } from '../src/app/api/queue/public/now-serving/route.js';
import { POST as startRoute } from '../src/app/api/transactions/route.js';
import { POST as completeRoute } from '../src/app/api/transactions/[id]/complete/route.js';
import { setNowServingLimiter } from '../src/modules/queue/now-serving.js';
import { callNextTicket, issueTicket } from '../src/modules/queue/tickets.js';
import { createCounter } from '../src/modules/transaction/counters.js';
import { createCoreClient } from '../src/modules/transaction/core-client.js';
import { OFFICE_A, OFFICE_B, SERVICE_A, USERS, admin, call, ctx, req, resetData, seedCoreServices, setupTestEnv, staff, tokens } from './helpers.js';

let env;
let core;
before(async () => { env = await setupTestEnv(); seedCoreServices(env.core); core = createCoreClient(); });
after(async () => { setNowServingLimiter(null); await env?.teardown(); });
beforeEach(async () => { env.core.reset(); await resetData(env.ds); setNowServingLimiter(createRateLimiter({ store: createMemoryStore() })); });

const now = () => new Date();
const issue = (office = OFFICE_A, lane = 'REGULAR') => issueTicket(env.ds, { core, now }, { officeId: office, lane, actor: null });
const view = (query = `?office_id=${OFFICE_A}`, headers = { 'x-forwarded-for': '203.0.113.5' }) => call(nowServingRoute, req('GET', `/queue/public/now-serving${query}`, { headers }));

describe('CC059 public read', () => {
  it('AC1: gives current called tickets, full waiting order, counts, and follows "Call next" on the next read', async () => {
    assert.deepEqual((await view()).body.next, []);
    assert.deepEqual((await view()).body.called, []);
    for (let i = 0; i < 5; i += 1) await issue();
    const before = (await view()).body;
    assert.equal(before.current, null);
    assert.deepEqual(before.next, ['PUP-OSAS-001', 'PUP-OSAS-002', 'PUP-OSAS-003']);
    assert.equal(before.waiting.length, 5);
    assert.equal(before.counts.waiting, 5);
    await callNextTicket(env.ds, { now }, staff(USERS.staffA), {});
    const after = (await view()).body;
    assert.equal(after.current, 'PUP-OSAS-001');
    assert.deepEqual(after.next, ['PUP-OSAS-002', 'PUP-OSAS-003', 'PUP-OSAS-004']);
    assert.deepEqual(after.called, [{ ticket_no: 'PUP-OSAS-001', lane: 'REGULAR', window_label: 'Window 1', state: 'CALLED' }]);
    assert.equal(after.waiting.length, 4);
    assert.deepEqual(after.waiting[0], { position: 1, ticket_no: 'PUP-OSAS-002', lane: 'REGULAR', requeued: false });
    assert.equal(after.waiting[3].position, 4);
  });

  it('AC2: works without a token and carries public display fields only, never cached or leaking personal info', async () => {
    await issue(OFFICE_A, 'PRIORITY');
    await callNextTicket(env.ds, { now }, staff(USERS.staffA), {});
    const res = await view();
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(Object.keys(res.body).sort(), ['called', 'counts', 'current', 'next', 'queue_date', 'server_time', 'waiting']);
    assert.ok(res.body.called.every((c) => /^PUP-[A-Z]+-\d{3,}$/.test(c.ticket_no)));
    assert.ok(!/token|email|name|ticket_id|transaction_id|visit_id|called_by|issued_by|senior|pwd|pregnant/i.test(JSON.stringify(res.body)));
  });

  it('returns multiple simultaneously CALLED tickets with distinct window labels and full priority-first waiting order', async () => {
    await createCounter(env.ds, core, admin(), { office_id: OFFICE_A, label: 'Window 1' });
    await createCounter(env.ds, core, admin(), { office_id: OFFICE_A, label: 'Window 2' });
    await issue(OFFICE_A, 'REGULAR');
    await issue(OFFICE_A, 'PRIORITY');
    await issue(OFFICE_A, 'REGULAR');
    await issue(OFFICE_A, 'PRIORITY');
    await issue(OFFICE_A, 'REGULAR');
    await issue(OFFICE_A, 'REGULAR');
    await callNextTicket(env.ds, { now }, staff(USERS.staffA), {});
    await callNextTicket(env.ds, { now }, staff(USERS.staffA), {});
    const body = (await view()).body;
    assert.equal(body.called.length, 2);
    assert.deepEqual(body.called.map((c) => c.ticket_no), ['PUP-OSAS-002', 'PUP-OSAS-004']);
    assert.deepEqual(body.called.map((c) => c.window_label), ['Window 1', 'Window 2']);
    assert.equal(body.counts.waiting, 4);
    assert.equal(body.counts.waiting_priority, 0);
    assert.equal(body.counts.waiting_regular, 4);
    assert.deepEqual(body.waiting.map((w) => w.ticket_no), ['PUP-OSAS-001', 'PUP-OSAS-003', 'PUP-OSAS-005', 'PUP-OSAS-006']);
  });

  it('shows ticket while linked transaction is IN_PROGRESS with its counter label and removes it once COMPLETED', async () => {
    const c2 = await createCounter(env.ds, core, admin(), { office_id: OFFICE_A, label: 'Counter B' });
    await env.ds.query('UPDATE transaction_settings SET counters_enabled = true');
    await issue(OFFICE_A, 'REGULAR');
    const calledRes = await callNextTicket(env.ds, { now }, staff(USERS.staffA), {});
    const started = await call(
      startRoute,
      req('POST', '/transactions', {
        token: tokens.officeStaffA,
        body: { client_has_no_email: true,
          service_id: SERVICE_A,
          client_type: 'EMPLOYEE',
          requirements_confirmed: true,
          counter_id: c2.counter_id,
          queue_ticket_id: calledRes.ticket.ticket_id,
          confirm_outside_hours: true,
        },
      }),
    );
    assert.equal(started.status, 201, JSON.stringify(started.body));

    const during = (await view()).body;
    assert.equal(during.current, 'PUP-OSAS-001');
    assert.deepEqual(during.called, [{ ticket_no: 'PUP-OSAS-001', lane: 'REGULAR', window_label: 'Counter B', state: 'IN_PROGRESS' }]);
    assert.equal(during.counts.served, 0);

    const completed = await call(
      completeRoute,
      req('POST', `/transactions/${started.body.transaction_id}/complete`, { token: tokens.officeStaffA, body: {} }),
      ctx(started.body.transaction_id),
    );
    assert.equal(completed.status, 200, JSON.stringify(completed.body));

    const afterDone = (await view()).body;
    assert.equal(afterDone.current, null);
    assert.deepEqual(afterDone.called, []);
    assert.equal(afterDone.counts.served, 1);
  });

  it('shows one office only', async () => {
    await issue(OFFICE_A);
    await issue(OFFICE_B);
    const a = (await view(`?office_id=${OFFICE_A}`)).body;
    const b = (await view(`?office_id=${OFFICE_B}`)).body;
    assert.deepEqual([a.next, b.next], [['PUP-OSAS-001'], ['PUP-ACAD-001']]);
  });

  it('refuses a missing or malformed office, and is read-only', async () => {
    assert.equal((await view('')).status, 400);
    assert.equal((await view('?office_id=nope')).status, 400);
    assert.equal(typeof (await import('../src/app/api/queue/public/now-serving/route.js')).POST, 'undefined');
  });

  it('answers 429 with Retry-After when the limiter says so', async () => {
    setNowServingLimiter({ check: async () => ({ allowed: false, retryAfterSeconds: 7 }) });
    const res = await view();
    assert.equal(res.status, 429);
    assert.equal(res.headers.get('retry-after'), '7');
  });
});
