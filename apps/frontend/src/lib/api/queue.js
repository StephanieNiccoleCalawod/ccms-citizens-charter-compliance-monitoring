// CC039 queue, as the browser calls it through the gateway.
//   Public (no login):
//     GET  /api/catalogue/public/services?search=&office_code=  the services a walk-in may choose (service_id, service_name, office_name)
//     POST /api/operations/queue/public/tickets             { service_id, priority_group?, qr_office_code? },
//                                                            header x-queue-device-token? -> 201 { ticket_no, office_code,
//                                                            office_name, lane, queue_date, issued_at, waiting_ahead };
//                                                            400 by field (incl. QR_OFFICE_MISMATCH); 409 OFFICE_CLOSED or
//                                                            DUPLICATE_DEVICE_TICKET; 429 + Retry-After; 503
//   Staff (Office Head / Office Staff: their office; Super Admin: the office named):
//     GET  /api/operations/queue?office_id=                  { called: [ticket], waiting: [ticket in call order], counts, grace_seconds, now }
//     POST /api/operations/queue/tickets                     { office_id?, priority_group? } -> 201 the issued ticket (same sequence as the public page)
//     POST /api/operations/queue/call-next                   { office_id? } -> { queue_empty, ticket }
//     POST /api/operations/queue/tickets/:id/skip            { version } -> { ticket } (409 SKIP_TOO_EARLY with details.skippable_at)
import { apiFetch, toQuery } from './client.js';
import { OPERATIONS_API } from './operations.js';

export const QUEUE_API = `${OPERATIONS_API}/queue`;
export const PUBLIC_TICKET_API = `${QUEUE_API}/public/tickets`;

export class QueueApiError extends Error {
  constructor(message, { status = 0, code = null, details = null, retryAfterSeconds = null } = {}) {
    super(message);
    this.name = 'QueueApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

async function publicQueueRequest(url, { method = 'GET', body, deviceToken } = {}, fetchImpl = fetch) {
  let response;
  try {
    response = await fetchImpl(url, {
      method,
      cache: 'no-store',
      headers: {
        accept: 'application/json',
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(deviceToken ? { 'x-queue-device-token': deviceToken } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new QueueApiError('Cannot reach the server. Check your connection and try again.');
  }
  if (response.ok) return response.json();
  let payload = null;
  try { payload = await response.json(); } catch { /* not JSON */ }
  const wait = Number(response.headers?.get?.('retry-after'));
  throw new QueueApiError(payload?.error?.message || 'Something went wrong. Please try again in a few minutes.', {
    status: response.status,
    code: payload?.error?.code ?? null,
    details: payload?.error?.details ?? null,
    retryAfterSeconds: Number.isFinite(wait) && wait > 0 ? wait : null,
  });
}

/**
 * Takes queue ticket(s) without an account. Service-First Ticketing: only the chosen service(s) and the optional
 * priority group are ever sent in the body - each office is resolved server-side from the service, never picked by
 * the client. `qrOfficeCode` (from an office's QR, if the page was opened that way) is only ever a cross-check the
 * server validates against each service's real office, never a routing input. `deviceToken` goes as a header, never
 * the body, and is hashed server-side to enforce one active ticket per office per browser.
 */
export async function takeTicket(
  { service_id: serviceId, service_ids: serviceIds, priority_group: group, qr_office_code: qrOfficeCode, device_token: deviceToken },
  fetchImpl = fetch,
) {
  const body = Array.isArray(serviceIds) ? { service_ids: serviceIds } : { service_id: serviceId };
  if (group) body.priority_group = group;
  if (qrOfficeCode) body.qr_office_code = qrOfficeCode;
  return publicQueueRequest(PUBLIC_TICKET_API, { method: 'POST', body, deviceToken }, fetchImpl);
}

/** Reads active queue tickets (WAITING, CALLED, or IN_PROGRESS transaction) associated with this browser's device token today. */
export async function getActivePublicTickets({ device_token: deviceToken } = {}, fetchImpl = fetch) {
  if (!deviceToken) return { visit_id: null, tickets: [] };
  return publicQueueRequest(PUBLIC_TICKET_API, { method: 'GET', deviceToken }, fetchImpl);
}

/** Modifies requested services on existing WAITING tickets (and issues sibling office tickets under the same visit_id). */
export async function updatePublicTickets(
  { service_ids: serviceIds, priority_group: group, visit_id: visitId, qr_office_code: qrOfficeCode, device_token: deviceToken },
  fetchImpl = fetch,
) {
  const body = { service_ids: serviceIds };
  if (group !== undefined) body.priority_group = group || '';
  if (visitId) body.visit_id = visitId;
  if (qrOfficeCode) body.qr_office_code = qrOfficeCode;
  return publicQueueRequest(PUBLIC_TICKET_API, { method: 'PATCH', body, deviceToken }, fetchImpl);
}

/** Cancels an eligible WAITING public ticket for the named office while preserving sibling office tickets and history. */
export async function cancelPublicTicket(
  { ticket_no: ticketNo, visit_id: visitId, device_token: deviceToken },
  fetchImpl = fetch,
) {
  const body = { ticket_no: ticketNo };
  if (visitId) body.visit_id = visitId;
  return publicQueueRequest(PUBLIC_TICKET_API, { method: 'DELETE', body, deviceToken }, fetchImpl);
}

export const getQueueBoard = (officeId, fetcher = apiFetch) => fetcher(`${QUEUE_API}${toQuery({ office_id: officeId })}`);
export const issueStaffTicket = (body, fetcher = apiFetch) => fetcher(`${QUEUE_API}/tickets`, { method: 'POST', body });
export const callNextTicket = (officeId, fetcher = apiFetch) => fetcher(`${QUEUE_API}/call-next`, { method: 'POST', body: officeId ? { office_id: officeId } : {} });
export const skipQueueTicket = (ticketId, version, fetcher = apiFetch) =>
  fetcher(`${QUEUE_API}/tickets/${encodeURIComponent(ticketId)}/skip`, { method: 'POST', body: version ? { version } : {} });
export const cancelStaffQueueTicket = (ticketId, body, fetcher = apiFetch) =>
  fetcher(`${QUEUE_API}/tickets/${encodeURIComponent(ticketId)}/cancel`, { method: 'POST', body });
