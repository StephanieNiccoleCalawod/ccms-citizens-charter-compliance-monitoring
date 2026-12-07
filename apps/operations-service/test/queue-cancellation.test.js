// Client Ticket Cancellation & Staff Queue Ticket Removal:
// - Public client cancellation of WAITING tickets (DELETE /api/queue/public/tickets) with device-lock release,
//   multi-office sibling preservation, service history retention, and backend CALLED/IN_PROGRESS/SERVED/CANCELLED guards.
// - Staff cancellation of WAITING tickets (POST /api/queue/tickets/:id/cancel) with required reason/Other explanation,
//   RBAC & office scope enforcement, audit logging, separate history list, and transaction linking protection.
import { randomUUID } from 'node:crypto';
import { strict as assert } from 'node:assert';
import { after, before, beforeEach, describe, it } from 'node:test';
import { createMemoryStore, createRateLimiter } from 'ccms-shared';
import {
  DELETE as publicDeleteRoute,
  GET as publicGetRoute,
  POST as publicPostRoute,
} from '../src/app/api/queue/public/tickets/route.js';
import { POST as staffCancelRoute } from '../src/app/api/queue/tickets/[id]/cancel/route.js';
import { GET as boardRoute } from '../src/app/api/queue/route.js';
import { POST as callNextRoute } from '../src/app/api/queue/call-next/route.js';
import { POST as skipRoute } from '../src/app/api/queue/tickets/[id]/skip/route.js';
import { POST as startTxRoute } from '../src/app/api/transactions/route.js';
import { POST as completeTxRoute } from '../src/app/api/transactions/[id]/complete/route.js';
import { setQueueLimiter } from '../src/modules/queue/limit.js';
import { readNowServing } from '../src/modules/queue/tickets.js';
import { OFFICE_A, OFFICE_B, SERVICE_A, SERVICE_B, USERS, call, ctx, req, resetData, seedCoreServices, setupTestEnv, tokens } from './helpers.js';

const SERVICE_A2 = randomUUID();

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

const deviceHeaders = (token = 'device-cancel-token-12345', n = 1) => ({
  'x-forwarded-for': `198.51.100.${n}`,
  'x-queue-device-token': token,
});

const postPublic = (body, headers = deviceHeaders()) =>
  call(publicPostRoute, req('POST', '/queue/public/tickets', { body, headers }));
const getPublic = (headers = deviceHeaders()) =>
  call(publicGetRoute, req('GET', '/queue/public/tickets', { headers }));
const deletePublic = (body, headers = deviceHeaders()) =>
  call(publicDeleteRoute, req('DELETE', '/queue/public/tickets', { body, headers }));
const board = (officeId = OFFICE_A, token = tokens.officeStaffA) =>
  call(boardRoute, req('GET', `/queue?office_id=${officeId}`, { token }));

describe('Public client ticket cancellation (WAITING)', () => {
  it('cancels an active WAITING ticket, preserves records & services, releases device protection, and recalculates waiting positions', async () => {
    const first = await postPublic({ service_ids: [SERVICE_A, SERVICE_A2] }, deviceHeaders('dev-one-1111', 1));
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const second = await postPublic({ service_ids: [SERVICE_A] }, deviceHeaders('dev-two-2222', 2));
    assert.equal(second.status, 201);
    assert.equal(second.body.waiting_ahead, 1);

    const cancelled = await deletePublic(
      { ticket_no: first.body.ticket_no, visit_id: first.body.visit_id },
      deviceHeaders('dev-one-1111', 1),
    );
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
    assert.equal(cancelled.headers.get('cache-control'), 'no-store');
    assert.equal(cancelled.body.cancelled_ticket.ticket_no, 'PUP-OSAS-001');
    assert.equal(cancelled.body.cancelled_ticket.status, 'CANCELLED');
    assert.equal(cancelled.body.cancelled_ticket.ticket_id, undefined, 'never expose ticket_id publicly');
    assert.deepEqual(cancelled.body.tickets, []);

    // Record & services are preserved in PostgreSQL (no hard delete).
    const [dbRow] = await env.ds.query('SELECT * FROM queue_tickets WHERE ticket_no = $1', ['PUP-OSAS-001']);
    assert.equal(dbRow.status, 'CANCELLED');
    assert.equal(dbRow.cancelled_via, 'CLIENT');
    assert.equal(dbRow.cancelled_by, null);
    assert.equal(dbRow.cancel_reason, 'Cancelled by client');
    assert.ok(dbRow.cancelled_at);
    const serviceLinks = await env.ds.query('SELECT * FROM queue_ticket_services WHERE ticket_id = $1', [dbRow.ticket_id]);
    assert.equal(serviceLinks.length, 2);

    // Waiting queue & Now Serving recalculated: dev-two moved from 1 ahead to 0 ahead; board keeps Cancelled separate from Served.
    const devTwoActive = await getPublic(deviceHeaders('dev-two-2222', 2));
    assert.equal(devTwoActive.body.tickets[0].ticket_no, 'PUP-OSAS-002');
    assert.equal(devTwoActive.body.tickets[0].waiting_ahead, 0);

    const staffBoard = await board(OFFICE_A);
    assert.equal(staffBoard.body.waiting.length, 1);
    assert.equal(staffBoard.body.waiting[0].ticket_no, 'PUP-OSAS-002');
    assert.equal(staffBoard.body.counts.waiting, 1);
    assert.equal(staffBoard.body.counts.served, 0);
    assert.equal(staffBoard.body.counts.cancelled, 1);
    assert.equal(staffBoard.body.cancelled.length, 1);
    assert.equal(staffBoard.body.cancelled[0].ticket_no, 'PUP-OSAS-001');
    assert.equal(staffBoard.body.cancelled[0].cancelled_via, 'CLIENT');
    assert.equal(staffBoard.body.cancelled[0].services.length, 2);

    const nowServing = await readNowServing(env.ds, OFFICE_A);
    assert.deepEqual(nowServing.waiting.map((w) => w.ticket_no), ['PUP-OSAS-002']);

    // Device restriction released: dev-one can immediately request a new ticket for OFFICE_A.
    const reissued = await postPublic({ service_id: SERVICE_A }, deviceHeaders('dev-one-1111', 1));
    assert.equal(reissued.status, 201, JSON.stringify(reissued.body));
    assert.equal(reissued.body.ticket_no, 'PUP-OSAS-003');

    // Repeat cancellation on already-cancelled PUP-OSAS-001 is rejected.
    const repeat = await deletePublic({ ticket_no: 'PUP-OSAS-001' }, deviceHeaders('dev-one-1111', 1));
    assert.equal(repeat.status, 409);
    assert.equal(repeat.body.error.code, 'TICKET_ALREADY_CANCELLED');

    // Cancelled ticket cannot be linked to start a transaction.
    const linkAttempt = await call(
      startTxRoute,
      req('POST', '/transactions', {
        token: tokens.officeStaffA,
        body: { client_has_no_email: true,
          service_id: SERVICE_A,
          client_type: 'EMPLOYEE',
          requirements_confirmed: true,
          queue_ticket_id: dbRow.ticket_id,
        },
      }),
    );
    assert.equal(linkAttempt.status, 409);
    assert.equal(linkAttempt.body.error.code, 'QUEUE_TICKET_CANCELLED');

    const [audit] = await env.ds.query("SELECT payload FROM audit_outbox WHERE payload->>'action' = 'QUEUE_TICKET_CANCELLED'");
    assert.equal(audit.payload.actor_role, 'system');
    assert.equal(audit.payload.actor_user_id, null);
    assert.equal(audit.payload.after_value.actor_type, 'CLIENT');
    assert.equal(audit.payload.after_value.ticket_no, 'PUP-OSAS-001');
  });

  it('cancelling one office ticket in a multi-office visit preserves sibling office tickets and releases only that office lock', async () => {
    const multi = await postPublic({ service_ids: [SERVICE_A, SERVICE_B] });
    assert.equal(multi.status, 201);
    assert.equal(multi.body.tickets.length, 2);

    const cancelA = await deletePublic({ ticket_no: 'PUP-OSAS-001', visit_id: multi.body.visit_id });
    assert.equal(cancelA.status, 200);
    assert.equal(cancelA.body.visit_id, multi.body.visit_id);
    assert.equal(cancelA.body.tickets.length, 1);
    assert.equal(cancelA.body.tickets[0].ticket_no, 'PUP-ACAD-001');
    assert.equal(cancelA.body.tickets[0].status, 'WAITING');

    // Sibling Office B stays locked by device protection; Office A accepts a new request linked to the same visit_id.
    const boardB = await board(OFFICE_B, tokens.officeHeadB);
    assert.equal(boardB.body.waiting.length, 1);
    assert.equal(boardB.body.counts.cancelled, 0);

    const dupB = await postPublic({ service_id: SERVICE_B });
    assert.equal(dupB.status, 409);
    assert.equal(dupB.body.error.code, 'DUPLICATE_DEVICE_TICKET');

    const newA = await postPublic({ service_id: SERVICE_A2 });
    assert.equal(newA.status, 201);
    assert.equal(newA.body.ticket_no, 'PUP-OSAS-002');
    assert.equal(newA.body.visit_id, multi.body.visit_id);
  });

  it('blocks client cancellation for CALLED, IN_PROGRESS, SERVED, and foreign-device tickets', async () => {
    const issued = await postPublic({ service_id: SERVICE_A });
    assert.equal(issued.status, 201);

    // Other device cannot cancel someone else's ticket
    const foreign = await deletePublic({ ticket_no: issued.body.ticket_no }, deviceHeaders('foreign-device-9999', 5));
    assert.equal(foreign.status, 404);

    // Missing device token is refused
    const noTok = await call(publicDeleteRoute, req('DELETE', '/queue/public/tickets', { body: { ticket_no: issued.body.ticket_no } }));
    assert.equal(noTok.status, 400);

    // Call ticket -> CALLED
    const called = await call(callNextRoute, req('POST', '/queue/call-next', { token: tokens.officeStaffA, body: {} }));
    assert.equal(called.status, 200);

    const calledCancel = await deletePublic({ ticket_no: issued.body.ticket_no });
    assert.equal(calledCancel.status, 409);
    assert.equal(calledCancel.body.error.code, 'TICKET_ALREADY_CALLED');

    // Start transaction -> IN_PROGRESS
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
    assert.equal(started.status, 201);

    const inProgressCancel = await deletePublic({ ticket_no: issued.body.ticket_no });
    assert.equal(inProgressCancel.status, 409);
    assert.equal(inProgressCancel.body.error.code, 'TICKET_IN_PROGRESS');

    // Complete transaction -> SERVED
    const done = await call(
      completeTxRoute,
      req('POST', `/transactions/${started.body.transaction_id}/complete`, { token: tokens.officeStaffA, body: {} }),
      ctx(started.body.transaction_id),
    );
    assert.equal(done.status, 200);

    const servedCancel = await deletePublic({ ticket_no: issued.body.ticket_no });
    assert.equal(servedCancel.status, 409);
    assert.equal(servedCancel.body.error.code, 'TICKET_ALREADY_SERVED');
  });
});

describe('Staff queue ticket cancellation / removal', () => {
  it('requires a reason (and explanation for Other), updates status/audit, and keeps Cancelled separate from Served & Skipped', async () => {
    const publicIssued = await postPublic({ service_ids: [SERVICE_A, SERVICE_A2] }, deviceHeaders('dev-staff-cancel-1111', 3));
    assert.equal(publicIssued.status, 201);

    const b1 = await board(OFFICE_A);
    const ticketId = b1.body.waiting[0].ticket_id;

    // Missing reason refused
    const noReason = await call(
      staffCancelRoute,
      req('POST', `/queue/tickets/${ticketId}/cancel`, { token: tokens.officeStaffA, body: {} }),
      ctx(ticketId),
    );
    assert.equal(noReason.status, 400);

    // Other without explanation refused
    const otherNoNote = await call(
      staffCancelRoute,
      req('POST', `/queue/tickets/${ticketId}/cancel`, { token: tokens.officeStaffA, body: { reason_code: 'OTHER', explanation: '   ' } }),
      ctx(ticketId),
    );
    assert.equal(otherNoNote.status, 400);
    assert.ok(otherNoNote.body.error.details.explanation);

    // Executive and cross-office staff refused (403)
    const execCancel = await call(
      staffCancelRoute,
      req('POST', `/queue/tickets/${ticketId}/cancel`, { token: tokens.executive, body: { reason_code: 'DUPLICATE_TICKET' } }),
      ctx(ticketId),
    );
    assert.equal(execCancel.status, 403);
    const otherOfficeCancel = await call(
      staffCancelRoute,
      req('POST', `/queue/tickets/${ticketId}/cancel`, { token: tokens.officeStaffB, body: { reason_code: 'DUPLICATE_TICKET' } }),
      ctx(ticketId),
    );
    assert.equal(otherOfficeCancel.status, 403);

    // Authorized office staff cancels with Other + explanation
    const cancelled = await call(
      staffCancelRoute,
      req('POST', `/queue/tickets/${ticketId}/cancel`, {
        token: tokens.officeStaffA,
        body: { reason_code: 'OTHER', explanation: 'Visitor requested at wrong counter', version: 1 },
      }),
      ctx(ticketId),
    );
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
    assert.equal(cancelled.body.ticket.status, 'CANCELLED');
    assert.equal(cancelled.body.ticket.cancelled_via, 'STAFF');
    assert.equal(cancelled.body.ticket.cancelled_by, USERS.staffA);
    assert.equal(cancelled.body.ticket.cancel_reason, 'Other: Visitor requested at wrong counter');

    // Device lock released when staff cancels a public ticket too
    const nextPublic = await postPublic({ service_id: SERVICE_A }, deviceHeaders('dev-staff-cancel-1111', 3));
    assert.equal(nextPublic.status, 201);

    const b2 = await board(OFFICE_A, tokens.officeHeadA);
    assert.equal(b2.body.waiting.length, 1);
    assert.equal(b2.body.waiting[0].ticket_no, 'PUP-OSAS-002');
    assert.equal(b2.body.counts.cancelled, 1);
    assert.equal(b2.body.counts.served, 0);
    assert.equal(b2.body.cancelled.length, 1);
    assert.equal(b2.body.cancelled[0].ticket_no, 'PUP-OSAS-001');
    assert.equal(b2.body.cancelled[0].cancel_reason, 'Other: Visitor requested at wrong counter');

    const [audit] = await env.ds.query("SELECT payload FROM audit_outbox WHERE payload->>'action' = 'QUEUE_TICKET_CANCELLED'");
    assert.equal(audit.payload.actor_user_id, USERS.staffA);
    assert.equal(audit.payload.after_value.actor_type, 'STAFF');
  });

  it('refuses staff cancellation for CALLED and started/completed tickets, and handles racing Call next', async () => {
    await postPublic({ service_id: SERVICE_A }, deviceHeaders('dev-race-1111', 4));
    const b1 = await board(OFFICE_A);
    const ticketId = b1.body.waiting[0].ticket_id;

    // Concurrent cancel vs call-next on the same WAITING ticket: only one succeeds.
    const [callRes, cancelRes] = await Promise.all([
      call(callNextRoute, req('POST', '/queue/call-next', { token: tokens.officeStaffA, body: {} })),
      call(
        staffCancelRoute,
        req('POST', `/queue/tickets/${ticketId}/cancel`, { token: tokens.officeHeadA, body: { reason_code: 'ISSUED_BY_MISTAKE' } }),
        ctx(ticketId),
      ),
    ]);
    const callWon = callRes.status === 200 && Boolean(callRes.body.ticket);
    const cancelWon = cancelRes.status === 200;
    assert.ok(callWon !== cancelWon, 'exactly one of concurrent call-next vs staff-cancel succeeds');

    if (callWon) {
      assert.equal(cancelRes.status, 409);
      assert.equal(cancelRes.body.error.code, 'TICKET_ALREADY_CALLED');

      // Start transaction on the called ticket -> IN_PROGRESS refusal on staff cancel
      const started = await call(
        startTxRoute,
        req('POST', '/transactions', {
          token: tokens.officeStaffA,
          body: { client_has_no_email: true, service_id: SERVICE_A, client_type: 'EMPLOYEE', requirements_confirmed: true, queue_ticket_id: ticketId },
        }),
      );
      assert.equal(started.status, 201);

      const inProgCancel = await call(
        staffCancelRoute,
        req('POST', `/queue/tickets/${ticketId}/cancel`, { token: tokens.officeHeadA, body: { reason_code: 'ISSUED_BY_MISTAKE' } }),
        ctx(ticketId),
      );
      assert.equal(inProgCancel.status, 409);
      assert.equal(inProgCancel.body.error.code, 'TICKET_IN_PROGRESS');

      // Also Skip is still refused after IN_PROGRESS
      const skipRes = await call(skipRoute, req('POST', `/queue/tickets/${ticketId}/skip`, { token: tokens.officeStaffA, body: {} }), ctx(ticketId));
      assert.equal(skipRes.status, 409);
    }
  });
});
