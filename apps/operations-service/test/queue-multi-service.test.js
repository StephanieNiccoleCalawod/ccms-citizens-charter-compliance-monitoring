// Multi-Service Selection Management: same-office grouping, multi-office visit linking, active ticket lookup,
// safe WAITING ticket service edits (add/soft-remove/replace/add-office), and CALLED/IN_PROGRESS protection.
import { randomUUID } from 'node:crypto';
import { strict as assert } from 'node:assert';
import { after, before, beforeEach, describe, it } from 'node:test';
import { createMemoryStore, createRateLimiter } from 'ccms-shared';
import { GET as publicGetRoute, PATCH as publicPatchRoute, POST as publicPostRoute } from '../src/app/api/queue/public/tickets/route.js';
import { GET as boardRoute } from '../src/app/api/queue/route.js';
import { POST as callNextRoute } from '../src/app/api/queue/call-next/route.js';
import { POST as startTxRoute } from '../src/app/api/transactions/route.js';
import { setQueueLimiter } from '../src/modules/queue/limit.js';
import { OFFICE_A, OFFICE_B, SERVICE_A, SERVICE_B, call, req, resetData, seedCoreServices, setupTestEnv, tokens } from './helpers.js';

const SERVICE_A2 = randomUUID();
const SERVICE_B2 = randomUUID();

let env;
before(async () => {
  env = await setupTestEnv();
  seedCoreServices(env.core);
  env.core.addService({
    service_id: SERVICE_A2,
    office_id: OFFICE_A,
    office_code: 'PUP-OSAS',
    service_code: 'PUP-OSAS-ID-002',
    service_name: 'Student ID Validation',
    classification: 'SIMPLE',
    standards: [{ from: '2025-01-01', to: null, standard_id: randomUUID(), days: 0, hours: 1, minutes: 0 }],
  });
  env.core.addService({
    service_id: SERVICE_B2,
    office_id: OFFICE_B,
    office_code: 'PUP-ACAD',
    service_code: 'PUP-ACAD-CERT-002',
    service_name: 'Good Moral Certificate',
    classification: 'SIMPLE',
    standards: [{ from: '2025-01-01', to: null, standard_id: randomUUID(), days: 1, hours: 0, minutes: 0 }],
  });
});

after(async () => {
  setQueueLimiter(null);
  await env?.teardown();
});

beforeEach(async () => {
  env.core.reset();
  await resetData(env.ds);
  setQueueLimiter(createRateLimiter({ store: createMemoryStore() }));
});

const deviceHeaders = (token = 'device-multi-token-12345', n = 1) => ({
  'x-forwarded-for': `198.51.100.${n}`,
  'x-queue-device-token': token,
});

const postPublic = (body, headers = deviceHeaders()) =>
  call(publicPostRoute, req('POST', '/queue/public/tickets', { body, headers }));
const getPublic = (headers = deviceHeaders()) =>
  call(publicGetRoute, req('GET', '/queue/public/tickets', { headers }));
const patchPublic = (body, headers = deviceHeaders()) =>
  call(publicPatchRoute, req('PATCH', '/queue/public/tickets', { body, headers }));

describe('Multi-service public queue issuance & grouping', () => {
  it('groups multiple services of the same office into one ticket and preserves services + audit', async () => {
    const res = await postPublic({ service_ids: [SERVICE_A, SERVICE_A2], priority_group: 'PWD' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.ticket_id, undefined, 'never expose internal ticket_id publicly');
    assert.equal(res.body.ticket_no, 'PUP-OSAS-001');
    assert.equal(res.body.lane, 'PRIORITY');
    assert.ok(res.body.visit_id);
    assert.equal(res.body.tickets.length, 1);
    assert.deepEqual(
      res.body.tickets[0].services.map((s) => s.service_id).sort(),
      [SERVICE_A, SERVICE_A2].sort(),
    );

    const board = await call(boardRoute, req('GET', `/queue?office_id=${OFFICE_A}`, { token: tokens.officeStaffA }));
    assert.equal(board.status, 200);
    assert.equal(board.body.waiting[0].services.length, 2);

    // Authoritative Core lookup updates service_name by service_id cleanly on queue board reads
    const originalName = env.core.state.services.get(SERVICE_A).service_name;
    env.core.state.services.get(SERVICE_A).service_name = 'Transcript of Records (Official Copy)';
    try {
      const refreshedBoard = await call(boardRoute, req('GET', `/queue?office_id=${OFFICE_A}`, { token: tokens.officeStaffA }));
      assert.ok(refreshedBoard.body.waiting[0].services.some((s) => s.service_name === 'Transcript of Records (Official Copy)'));
    } finally {
      env.core.state.services.get(SERVICE_A).service_name = originalName;
    }

    const audits = await env.ds.query("SELECT payload FROM audit_outbox WHERE payload->>'action' = 'QUEUE_TICKET_ISSUED'");
    assert.equal(audits.length, 1);
    assert.equal(audits[0].payload.actor_role, 'system');
  });

  it('creates separate office-specific tickets linked by shared visit_id for cross-office selections', async () => {
    const res = await postPublic({ service_ids: [SERVICE_A, SERVICE_B, SERVICE_A2] });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.tickets.length, 2);
    assert.equal(res.body.tickets[0].office_code, 'PUP-OSAS');
    assert.deepEqual(res.body.tickets[0].services.map((s) => s.service_id).sort(), [SERVICE_A, SERVICE_A2].sort());
    assert.equal(res.body.tickets[1].office_code, 'PUP-ACAD');
    assert.deepEqual(res.body.tickets[1].services.map((s) => s.service_id), [SERVICE_B]);
    assert.equal(res.body.tickets[0].visit_id, res.body.visit_id);
    assert.equal(res.body.tickets[1].visit_id, res.body.visit_id);

    // Office-specific boards never leak services belonging to sibling tickets of another office
    const [boardA, boardB] = await Promise.all([
      call(boardRoute, req('GET', `/queue?office_id=${OFFICE_A}`, { token: tokens.officeStaffA })),
      call(boardRoute, req('GET', `/queue?office_id=${OFFICE_B}`, { token: tokens.officeHeadB })),
    ]);
    assert.deepEqual(boardA.body.waiting[0].services.map((s) => s.service_id).sort(), [SERVICE_A, SERVICE_A2].sort());
    assert.deepEqual(boardB.body.waiting[0].services.map((s) => s.service_id), [SERVICE_B]);
  });

  it('rejects duplicate service_ids and empty selections', async () => {
    const dup = await postPublic({ service_ids: [SERVICE_A, SERVICE_A] });
    assert.equal(dup.status, 400);
    assert.match(dup.body.error.details.service_ids, /Duplicate services/);

    const empty = await postPublic({ service_ids: [] });
    assert.equal(empty.status, 400);
    assert.match(empty.body.error.details.service_ids, /at least one service/);
  });

  it('returns active tickets for the matching device token only via GET /queue/public/tickets', async () => {
    await postPublic({ service_ids: [SERVICE_A, SERVICE_B] }, deviceHeaders('device-alpha-11111', 2));
    const mine = await getPublic(deviceHeaders('device-alpha-11111', 2));
    assert.equal(mine.status, 200);
    assert.equal(mine.body.tickets.length, 2);
    assert.ok(mine.body.visit_id);

    const other = await getPublic(deviceHeaders('device-beta-22222', 3));
    assert.equal(other.status, 200);
    assert.equal(other.body.tickets.length, 0);
    assert.equal(other.body.visit_id, null);
  });
});

describe('Multi-service WAITING modification & CALLED/IN_PROGRESS protection', () => {
  it('allows adding, soft-removing, replacing services and adding a sibling office on WAITING tickets without duplicates', async () => {
    const issued = await postPublic({ service_ids: [SERVICE_A] });
    assert.equal(issued.status, 201);
    const visitId = issued.body.visit_id;

    // 1. Add second service in same office + service in second office -> updates PUP-OSAS-001 in place and adds PUP-ACAD-001 under same visit_id
    const added = await patchPublic({ visit_id: visitId, service_ids: [SERVICE_A, SERVICE_A2, SERVICE_B] });
    assert.equal(added.status, 200, JSON.stringify(added.body));
    assert.equal(added.body.tickets.length, 2);
    assert.equal(added.body.tickets[0].ticket_no, 'PUP-OSAS-001');
    assert.deepEqual(added.body.tickets[0].services.map((s) => s.service_id).sort(), [SERVICE_A, SERVICE_A2].sort());
    assert.equal(added.body.tickets[1].ticket_no, 'PUP-ACAD-001');
    assert.equal(added.body.tickets[1].visit_id, visitId);

    // 2. Soft-remove SERVICE_A (keep SERVICE_A2) and replace SERVICE_B with SERVICE_B2
    const modified = await patchPublic({ visit_id: visitId, service_ids: [SERVICE_A2, SERVICE_B2] });
    assert.equal(modified.status, 200, JSON.stringify(modified.body));
    assert.equal(modified.body.tickets[0].ticket_no, 'PUP-OSAS-001');
    assert.deepEqual(modified.body.tickets[0].services.map((s) => s.service_id), [SERVICE_A2]);
    assert.equal(modified.body.tickets[1].ticket_no, 'PUP-ACAD-001');
    assert.deepEqual(modified.body.tickets[1].services.map((s) => s.service_id), [SERVICE_B2]);

    // Verify soft removal (no hard delete!) in queue_ticket_services
    const allServiceRows = await env.ds.query('SELECT service_id, removed_at FROM queue_ticket_services');
    assert.equal(allServiceRows.length, 4);
    assert.equal(allServiceRows.filter((r) => r.removed_at !== null).length, 2);

    // 3. Cannot drop all services of an issued WAITING office ticket
    const dropOffice = await patchPublic({ visit_id: visitId, service_ids: [SERVICE_A2] });
    assert.equal(dropOffice.status, 409);
    assert.equal(dropOffice.body.error.code, 'OFFICE_TICKET_REQUIRES_SERVICE');

    const updateAudits = await env.ds.query("SELECT payload FROM audit_outbox WHERE payload->>'action' = 'QUEUE_TICKET_UPDATED'");
    assert.equal(updateAudits.length, 3);
  });

  it('refuses modifying CALLED tickets and tickets with IN_PROGRESS transactions while preserving records', async () => {
    const issued = await postPublic({ service_ids: [SERVICE_A] });
    assert.equal(issued.status, 201);

    // Staff calls PUP-OSAS-001
    const called = await call(callNextRoute, req('POST', '/queue/call-next', { token: tokens.officeStaffA, body: {} }));
    assert.equal(called.status, 200);
    assert.equal(called.body.ticket.ticket_no, 'PUP-OSAS-001');

    // Active lookup marks ticket as non-editable CALLED
    const activeCalled = await getPublic();
    assert.equal(activeCalled.body.tickets[0].processing_state, 'CALLED');
    assert.equal(activeCalled.body.tickets[0].editable, false);

    // Client cannot replace or add services on the CALLED ticket
    const rejectedCalled = await patchPublic({ visit_id: issued.body.visit_id, service_ids: [SERVICE_A, SERVICE_A2] });
    assert.equal(rejectedCalled.status, 409);
    assert.equal(rejectedCalled.body.error.code, 'TICKET_NOT_EDITABLE');

    // Client CAN still add a service for another office while leaving the CALLED office unchanged
    const addedOtherOffice = await patchPublic({ visit_id: issued.body.visit_id, service_ids: [SERVICE_A, SERVICE_B] });
    assert.equal(addedOtherOffice.status, 200);
    assert.equal(addedOtherOffice.body.tickets.length, 2);
    assert.equal(addedOtherOffice.body.tickets[0].editable, false);
    assert.equal(addedOtherOffice.body.tickets[1].editable, true);

    // Staff starts a transaction for PUP-OSAS-001 -> ticket becomes SERVED / IN_PROGRESS
    const started = await call(
      startTxRoute,
      req('POST', '/transactions', {
        token: tokens.officeStaffA,
        body: { client_has_no_email: true,
          service_id: SERVICE_A,
          client_type: 'EMPLOYEE',
          requirements_confirmed: true,
          queue_ticket_id: called.body.ticket.ticket_id,
        },
      }),
    );
    assert.equal(started.status, 201, JSON.stringify(started.body));

    const activeInProgress = await getPublic();
    assert.equal(activeInProgress.body.tickets[0].processing_state, 'IN_PROGRESS');
    assert.equal(activeInProgress.body.tickets[0].editable, false);

    const rejectedTx = await patchPublic({ visit_id: issued.body.visit_id, service_ids: [SERVICE_A2, SERVICE_B] });
    assert.equal(rejectedTx.status, 409);
    assert.equal(rejectedTx.body.error.code, 'TICKET_NOT_EDITABLE');
  });
});
