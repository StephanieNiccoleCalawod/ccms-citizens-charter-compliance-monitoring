import { clientIp, json, readJson, route } from 'ccms-shared';
import { getDb } from '../../../../../lib/data-source.js';
import { runtimeDeps } from '../../../../../modules/transaction/deps.js';
import { readOptionalJson } from '../../../../../modules/transaction/http.js';
import { limitPublicQueueCancel, limitPublicQueueRead, limitTicketRequest } from '../../../../../modules/queue/limit.js';
import {
  cancelPublicTicket,
  getActiveDeviceTickets,
  hashDeviceToken,
  issuePublicVisitTickets,
  parsePublicCancelInput,
  parsePublicIssueInput,
  parsePublicUpdateInput,
  updatePublicVisitTickets,
} from '../../../../../modules/queue/tickets.js';

export const dynamic = 'force-dynamic';

const DEVICE_TOKEN_HEADER = 'x-queue-device-token';
// A reasonable, bounded shape for the client-generated token (e.g. crypto.randomUUID()) - never trusted as a
// secret, just hashed before it ever reaches the database.
const isPlausibleDeviceToken = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{8,128}$/.test(value);

function deviceTokenHashFrom(request) {
  const rawToken = request.headers.get(DEVICE_TOKEN_HEADER);
  return isPlausibleDeviceToken(rawToken) ? hashDeviceToken(rawToken) : null;
}

// GET /queue/public/tickets - read active tickets (WAITING, CALLED, or IN_PROGRESS transaction) for this browser token today.
export const GET = route(async (request, { correlationId }) => {
  const limited = await limitPublicQueueRead(request, correlationId);
  if (limited) return limited;
  const { core, now } = runtimeDeps();
  const deviceTokenHash = deviceTokenHashFrom(request);
  const result = await getActiveDeviceTickets(await getDb(), { core, now }, { deviceTokenHash });
  return json(result, 200, { 'cache-control': 'no-store' });
});

// Service-First Ticketing: POST /queue/public/tickets { service_id | service_ids, priority_group?, qr_office_code? } - "Take a
// ticket" without an account (public through the gateway). The client picks service(s), never an office; the
// office is resolved server-side from each service and must be open right now. Same-office services share one ticket;
// different offices produce linked sibling tickets under a shared visit_id.
export const POST = route(async (request, { correlationId }) => {
  const limited = await limitTicketRequest(request, correlationId);
  if (limited) return limited;
  const { core, now } = runtimeDeps();
  const body = await readJson(request);
  const input = parsePublicIssueInput(body);
  const errorField = body?.service_ids !== undefined ? 'service_ids' : 'service_id';
  const deviceTokenHash = deviceTokenHashFrom(request);
  const result = await issuePublicVisitTickets(
    await getDb(),
    { core, now },
    {
      serviceIds: input.serviceIds,
      lane: input.lane,
      qrOfficeCode: input.qrOfficeCode,
      deviceTokenHash,
      ipAddress: clientIp(request) ?? null,
      errorField,
    },
  );
  return json(result, 201, { 'cache-control': 'no-store' });
});

// PATCH /queue/public/tickets { service_ids, priority_group?, visit_id?, qr_office_code? }
// Modifies services on existing WAITING tickets (and creates sibling tickets for newly added offices under the same visit_id).
// Refuses changes to CALLED or IN_PROGRESS tickets so processing records remain protected.
export const PATCH = route(async (request, { correlationId }) => {
  const limited = await limitTicketRequest(request, correlationId);
  if (limited) return limited;
  const { core, now } = runtimeDeps();
  const input = parsePublicUpdateInput(await readJson(request));
  const deviceTokenHash = deviceTokenHashFrom(request);
  const result = await updatePublicVisitTickets(
    await getDb(),
    { core, now },
    {
      serviceIds: input.serviceIds,
      lane: input.lane,
      hasLaneInput: input.hasLaneInput,
      visitId: input.visitId,
      qrOfficeCode: input.qrOfficeCode,
      deviceTokenHash,
      ipAddress: clientIp(request) ?? null,
    },
  );
  return json(result, 200, { 'cache-control': 'no-store' });
});

// DELETE /queue/public/tickets { ticket_no, visit_id? }
// Client self-cancellation: only eligible WAITING tickets belonging to this device token may be cancelled.
// Releases the per-device-per-office active ticket lock while preserving ticket history and sibling office tickets.
export const DELETE = route(async (request, { correlationId }) => {
  const limited = await limitPublicQueueCancel(request, correlationId);
  if (limited) return limited;
  const { core, now } = runtimeDeps();
  const body = await readOptionalJson(request);
  const input = parsePublicCancelInput(body, new URL(request.url).searchParams);
  const deviceTokenHash = deviceTokenHashFrom(request);
  const result = await cancelPublicTicket(
    await getDb(),
    { core, now },
    {
      ticketNo: input.ticketNo,
      visitId: input.visitId,
      deviceTokenHash,
      ipAddress: clientIp(request) ?? null,
    },
  );
  return json(result, 200, { 'cache-control': 'no-store' });
});
