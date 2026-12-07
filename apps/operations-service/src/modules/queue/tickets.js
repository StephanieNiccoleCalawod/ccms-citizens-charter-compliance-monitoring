import { createHash, randomUUID } from 'node:crypto';
import { Errors, ROLES, assertOfficeAccess, isOfficeBound, isUniqueViolation, isUuid, recordAudit, toManilaDate } from 'ccms-shared';
import { kickOutbox } from '../../lib/outbox.js';
import { CoreRejectedError, CoreUnavailableError } from '../transaction/core-client.js';
import { isWithinWorkingTime } from '../transaction/working-time.js';
import { rowsOf } from '../transaction/db.js';

// =================================================================================================================
// CC039 (spec 9.1; K7, K29): the minimum queue. ONE module for both ways of taking a ticket (the public "Take a ticket"
// page and staff issuance), Call next, Skip, the staff queue panel and the read CC059 ("Now serving") builds on.
//
// Numbering   per office (office_id is the sequence scope) and per Manila calendar date of the server's clock, from 001
//             each day: <office_code>-<seq padded to 3> (for example REG-014; past 999 the number simply grows).
//             The number comes from one atomic upsert of queue_sequences in the same database transaction as the ticket
//             insert; UNIQUE (office_id, queue_date, seq) backs it in the database.
// Lanes       PRIORITY for senior citizens, persons with disability and pregnant women (RA 9994, RA 10754); REGULAR for
//             everyone else. Only the lane is stored: the group the person named is checked and then dropped.
// Call order  every WAITING PRIORITY ticket before any WAITING REGULAR ticket; inside a lane, queue_order ascending (first
//             come, first served). callOrderSql / sortForCalling are the one definition of that order.
// Call next   one UPDATE whose target is chosen by a FOR UPDATE SKIP LOCKED subquery: two staff calling at the same moment
//             always get two different tickets, and a ticket is never claimed twice.
// Skip        K29 no-show: allowed once QUEUE_SKIP_GRACE_MS (3 minutes, TEAM DEFAULT) have passed since the recorded call
//             (called_at). The SAME ticket goes back to WAITING at the tail of its lane: same number, same issued_at, same
//             lane, a new queue_order. A later Call next records a fresh called_at. Stale, repeated or late (served) skips
//             are refused under the ticket's row lock.
// Old days    a ticket belongs to its Manila date only. The queue and every action look at today's tickets; yesterday's
//             leftovers are never called, skipped or linked (they stay as records).
// =================================================================================================================

export const QUEUE_SKIP_GRACE_MS = 3 * 60 * 1000;
export const LANES = Object.freeze({ REGULAR: 'REGULAR', PRIORITY: 'PRIORITY' });
export const PRIORITY_GROUPS = Object.freeze(['SENIOR_CITIZEN', 'PWD', 'PREGNANT']);
export const QUEUE_STATUS = Object.freeze({ WAITING: 'WAITING', CALLED: 'CALLED', SERVED: 'SERVED', CANCELLED: 'CANCELLED' });
export const QUEUE_ROLES = Object.freeze([ROLES.SUPER_ADMIN, ROLES.OFFICE_HEAD, ROLES.OFFICE_STAFF]);
export const CANCEL_ACTORS = Object.freeze({ CLIENT: 'CLIENT', STAFF: 'STAFF' });
export const STAFF_CANCEL_REASON_LABELS = Object.freeze({
  ISSUED_BY_MISTAKE: 'Issued by mistake',
  DUPLICATE_TICKET: 'Duplicate ticket',
  CLIENT_NO_LONGER_NEEDS_SERVICE: 'Client no longer needs the service',
  INCORRECT_TICKET_SELECTION: 'Incorrect ticket selection',
  OTHER: 'Other',
});

const ISSUE_FIELDS = new Set(['office_id', 'priority_group']);
const PUBLIC_ISSUE_FIELDS = new Set(['service_id', 'service_ids', 'priority_group', 'qr_office_code']);
const PUBLIC_UPDATE_FIELDS = new Set(['service_ids', 'priority_group', 'visit_id', 'qr_office_code']);
const PUBLIC_CANCEL_FIELDS = new Set(['ticket_no', 'visit_id']);
const STAFF_CANCEL_FIELDS = new Set(['reason', 'reason_code', 'explanation', 'version']);
const CANCEL_REASON_MAX = 500;
const CANCEL_EXPLANATION_MAX = 480;
const MAX_SERVICES_PER_VISIT = 10;
const OFFICE_UNAVAILABLE = 'Tickets cannot be issued right now. Please try again in a few minutes.';
const OFFICE_NOT_ELIGIBLE = 'Choose an office from the list.';
const SERVICE_NOT_ELIGIBLE = 'Choose a service from the list.';
const OFFICE_CLOSED = 'This office is closed right now. Please try again during its working hours.';
const QR_OFFICE_MISMATCH = 'This service is not offered at the scanned office. Please search again.';
const DUPLICATE_SERVICES = 'Duplicate services are not allowed. Each service can only be selected once.';

/** sha256 of the public client's anonymous browser token. The raw token is never stored - only this digest. */
export function hashDeviceToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

/** The display number of a ticket. */
export function ticketNumber(officeCode, seq) {
  return `${officeCode}-${String(seq).padStart(3, '0')}`;
}

/** SQL ORDER BY of the call order (priority lane first, then arrival order inside the lane). */
export const callOrderSql = (alias = '') => `(${alias}lane = 'PRIORITY') DESC, ${alias}queue_order ASC`;

/** The same order in JavaScript, for rows already read. */
export function sortForCalling(tickets) {
  return [...tickets].sort((a, b) => (a.lane === b.lane ? Number(a.queue_order) - Number(b.queue_order) : a.lane === LANES.PRIORITY ? -1 : 1));
}

function parseOptionalLane(group, details) {
  if (group === undefined || group === null || group === '') return LANES.REGULAR;
  if (PRIORITY_GROUPS.includes(group)) return LANES.PRIORITY;
  details.priority_group = 'Choose senior citizen, person with disability, pregnant, or none';
  return LANES.REGULAR;
}

function parseOptionalQrCode(raw, details) {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw === 'string') return raw.trim().toUpperCase();
  details.qr_office_code = 'Invalid office code';
  return null;
}

function parseServiceIdsArray(rawList, details, fieldName = 'service_ids') {
  if (!Array.isArray(rawList) || rawList.length === 0) {
    details[fieldName] = 'Choose at least one service.';
    return [];
  }
  if (rawList.length > MAX_SERVICES_PER_VISIT) {
    details[fieldName] = `You can select at most ${MAX_SERVICES_PER_VISIT} services per visit.`;
    return [];
  }
  const normalized = [];
  for (const item of rawList) {
    if (typeof item === 'string' && isUuid(item.trim())) normalized.push(item.trim().toLowerCase());
    else {
      details[fieldName] = SERVICE_NOT_ELIGIBLE;
      return [];
    }
  }
  if (new Set(normalized).size !== normalized.length) {
    details[fieldName] = DUPLICATE_SERVICES;
    return [];
  }
  return normalized;
}

/**
 * The body of both issuance routes: { office_id, priority_group? }. Nothing else is accepted, so no personal detail can
 * ride along. priority_group is SENIOR_CITIZEN, PWD or PREGNANT (any of them = the priority lane) or absent/null/''.
 * `officeRequired` is false for staff issuance (their own office is the default).
 */
export function parseIssueInput(body, { officeRequired = true } = {}) {
  const details = {};
  for (const key of Object.keys(body ?? {})) if (!ISSUE_FIELDS.has(key)) details[key] = 'This field is not accepted';
  let officeId = null;
  if (body?.office_id !== undefined && body.office_id !== null && body.office_id !== '') {
    if (typeof body.office_id === 'string' && isUuid(body.office_id.trim())) officeId = body.office_id.trim().toLowerCase();
    else details.office_id = OFFICE_NOT_ELIGIBLE;
  } else if (officeRequired) details.office_id = OFFICE_NOT_ELIGIBLE;
  const lane = parseOptionalLane(body?.priority_group, details);
  if (Object.keys(details).length) throw Errors.validation('Please correct the highlighted fields', details);
  return { officeId, lane };
}

/**
 * The body of the PUBLIC issuance route: { service_id | service_ids, priority_group?, qr_office_code? }.
 * Service-First Ticketing - the client picks service(s), never an office; each office is resolved server-side
 * from the service (resolveEligibleService), never trusted from the request.
 */
export function parsePublicIssueInput(body) {
  const details = {};
  for (const key of Object.keys(body ?? {})) if (!PUBLIC_ISSUE_FIELDS.has(key)) details[key] = 'This field is not accepted';
  let serviceIds = [];
  if (body?.service_ids !== undefined) {
    serviceIds = parseServiceIdsArray(body.service_ids, details, 'service_ids');
    if (body?.service_id !== undefined && body.service_id !== null && body.service_id !== '') {
      const single = typeof body.service_id === 'string' && isUuid(body.service_id.trim()) ? body.service_id.trim().toLowerCase() : null;
      if (!single || serviceIds.length !== 1 || serviceIds[0] !== single) {
        details.service_id = 'Use service_ids or service_id, not both.';
      }
    }
  } else if (typeof body?.service_id === 'string' && isUuid(body.service_id.trim())) {
    serviceIds = [body.service_id.trim().toLowerCase()];
  } else {
    details.service_id = SERVICE_NOT_ELIGIBLE;
  }
  const lane = parseOptionalLane(body?.priority_group, details);
  const qrOfficeCode = parseOptionalQrCode(body?.qr_office_code, details);
  if (Object.keys(details).length) throw Errors.validation('Please correct the highlighted fields', details);
  return { serviceId: serviceIds[0], serviceIds, lane, qrOfficeCode };
}

/** Body of PATCH /queue/public/tickets: modifies WAITING ticket services (and/or adds sibling office tickets). */
export function parsePublicUpdateInput(body) {
  const details = {};
  for (const key of Object.keys(body ?? {})) if (!PUBLIC_UPDATE_FIELDS.has(key)) details[key] = 'This field is not accepted';
  const serviceIds = parseServiceIdsArray(body?.service_ids, details, 'service_ids');
  const hasLaneInput = body?.priority_group !== undefined;
  const lane = hasLaneInput ? parseOptionalLane(body.priority_group, details) : null;
  let visitId = null;
  if (body?.visit_id !== undefined && body.visit_id !== null && body.visit_id !== '') {
    if (typeof body.visit_id === 'string' && isUuid(body.visit_id.trim())) visitId = body.visit_id.trim().toLowerCase();
    else details.visit_id = 'Invalid visit reference.';
  }
  const qrOfficeCode = parseOptionalQrCode(body?.qr_office_code, details);
  if (Object.keys(details).length) throw Errors.validation('Please correct the highlighted fields', details);
  return { serviceIds, lane, hasLaneInput, visitId, qrOfficeCode };
}

/** Body or query of DELETE /queue/public/tickets: { ticket_no, visit_id? }. */
export function parsePublicCancelInput(body = {}, searchParams = null) {
  const details = {};
  for (const key of Object.keys(body ?? {})) if (!PUBLIC_CANCEL_FIELDS.has(key)) details[key] = 'This field is not accepted';
  const rawTicketNo = body?.ticket_no ?? searchParams?.get?.('ticket_no');
  let ticketNo = null;
  if (typeof rawTicketNo === 'string' && rawTicketNo.trim().length > 0 && rawTicketNo.trim().length <= 40) {
    ticketNo = rawTicketNo.trim().toUpperCase();
  } else {
    details.ticket_no = 'Ticket number is required.';
  }
  const rawVisitId = body?.visit_id ?? searchParams?.get?.('visit_id');
  let visitId = null;
  if (rawVisitId !== undefined && rawVisitId !== null && rawVisitId !== '') {
    if (typeof rawVisitId === 'string' && isUuid(rawVisitId.trim())) visitId = rawVisitId.trim().toLowerCase();
    else details.visit_id = 'Invalid visit reference.';
  }
  if (Object.keys(details).length) throw Errors.validation('Please correct the highlighted fields', details);
  return { ticketNo, visitId };
}

/** Rejects a ticket whose QR context names a different office than the service actually belongs to. */
export function assertQrOfficeMatches(office, qrOfficeCode) {
  if (qrOfficeCode && office.officeCode?.toUpperCase() !== qrOfficeCode) {
    throw Errors.validation(QR_OFFICE_MISMATCH, { qr_office_code: QR_OFFICE_MISMATCH });
  }
}

/** An office that may issue tickets: it exists in Core and is active. Core down = 503, never a guess. */
export async function resolveEligibleOffice(core, officeId) {
  let office;
  try {
    office = await core.office(officeId);
  } catch (err) {
    if (err instanceof CoreRejectedError && (err.status === 404 || err.status === 400)) {
      throw Errors.validation(OFFICE_NOT_ELIGIBLE, { office_id: OFFICE_NOT_ELIGIBLE });
    }
    if (err instanceof CoreUnavailableError || err instanceof CoreRejectedError) throw Errors.unavailable(OFFICE_UNAVAILABLE, 'QUEUE_UNAVAILABLE');
    throw err;
  }
  if (!office?.is_active || String(office.office_id).toLowerCase() !== officeId || typeof office.office_code !== 'string' || !office.office_code) {
    throw Errors.validation(OFFICE_NOT_ELIGIBLE, { office_id: OFFICE_NOT_ELIGIBLE });
  }
  return { officeId, officeCode: office.office_code, officeName: typeof office.office_name === 'string' ? office.office_name : null };
}

/**
 * Service-First Ticketing: the office a public ticket is for, resolved from the service the client chose - never
 * from a client-supplied office_id. The service and its office must both be active, and the office is then
 * validated through resolveEligibleOffice's own (unchanged) rules. Core down = 503, never a guess.
 */
export async function resolveEligibleService(core, serviceId, errorField = 'service_id') {
  let service;
  try {
    service = await core.service(serviceId);
  } catch (err) {
    if (err instanceof CoreRejectedError && (err.status === 404 || err.status === 400)) {
      throw Errors.validation(SERVICE_NOT_ELIGIBLE, { [errorField]: SERVICE_NOT_ELIGIBLE });
    }
    if (err instanceof CoreUnavailableError || err instanceof CoreRejectedError) throw Errors.unavailable(OFFICE_UNAVAILABLE, 'QUEUE_UNAVAILABLE');
    throw err;
  }
  if (!service.is_active || !service.office_is_active) {
    throw Errors.validation(SERVICE_NOT_ELIGIBLE, { [errorField]: SERVICE_NOT_ELIGIBLE });
  }
  return {
    serviceId: String(service.service_id).toLowerCase(),
    serviceName: typeof service.service_name === 'string' && service.service_name.trim() ? service.service_name.trim() : 'Requested Service',
    officeId: String(service.office_id).toLowerCase(),
    officeCode: service.office_code,
    officeName: service.office_name,
  };
}

/** Refuses a ticket when the office is closed right now, so a client never takes a number nobody will call. */
export async function assertOfficeOpenForTicket(core, { officeId, officeName, now = () => new Date() }) {
  let open;
  try {
    open = await isWithinWorkingTime(core, { officeId, at: now() });
  } catch (err) {
    if (err instanceof CoreUnavailableError || err instanceof CoreRejectedError) throw Errors.unavailable(OFFICE_UNAVAILABLE, 'QUEUE_UNAVAILABLE');
    throw err;
  }
  if (!open) throw Errors.conflict(officeName ? `${officeName} is closed right now. Please try again during its working hours.` : OFFICE_CLOSED, 'OFFICE_CLOSED');
}

/** The office a staff action is for: Office Head / Staff their own (anything else is 403); Super Admin must name one. */
export function queueOfficeFor(actor, requested) {
  const officeId = requested ?? (isOfficeBound(actor.role) ? actor.officeId : null);
  if (!officeId || !isUuid(String(officeId))) throw Errors.validation('Choose an office.', { office_id: 'Choose an office.' });
  assertOfficeAccess(actor, String(officeId).toLowerCase());
  return String(officeId).toLowerCase();
}

function issuedDto(row, officeName, waitingAhead, services = []) {
  return {
    ticket_no: row.ticket_no,
    visit_id: row.visit_id ?? null,
    office_code: row.office_code,
    office_name: officeName,
    lane: row.lane,
    status: row.status,
    processing_state: row.status,
    editable: row.status === QUEUE_STATUS.WAITING,
    cancellable: row.status === QUEUE_STATUS.WAITING,
    queue_date: row.queue_date,
    issued_at: new Date(row.issued_at).toISOString(),
    waiting_ahead: waitingAhead,
    services: services.map((s) => ({ service_id: s.service_id, service_name: s.service_name })),
  };
}

function publicTicketDto(row, { officeName, waitingAhead, services = [], processingState = null }) {
  const effectiveState = processingState ?? (
    row.status === QUEUE_STATUS.WAITING
      ? 'WAITING'
      : row.status === QUEUE_STATUS.CALLED
        ? 'CALLED'
        : row.status === QUEUE_STATUS.CANCELLED
          ? 'CANCELLED'
          : 'IN_PROGRESS'
  );
  return {
    ticket_no: row.ticket_no,
    visit_id: row.visit_id ?? null,
    office_code: row.office_code,
    office_name: officeName,
    lane: row.lane,
    status: row.status,
    processing_state: effectiveState,
    editable: row.status === QUEUE_STATUS.WAITING,
    cancellable: row.status === QUEUE_STATUS.WAITING,
    queue_date: row.queue_date,
    issued_at: new Date(row.issued_at).toISOString(),
    ...(row.cancelled_at ? { cancelled_at: new Date(row.cancelled_at).toISOString() } : {}),
    waiting_ahead: row.status === QUEUE_STATUS.WAITING ? waitingAhead : 0,
    services: services.map((s) => ({ service_id: s.service_id, service_name: s.service_name })),
  };
}

/** A staff view of one ticket (never a name or any personal detail: the queue holds none). */
export function staffTicketDto(row, nowMs, services = []) {
  const calledAt = row.called_at ? new Date(row.called_at) : null;
  const skippableAt = row.status === QUEUE_STATUS.CALLED && calledAt ? new Date(calledAt.getTime() + QUEUE_SKIP_GRACE_MS) : null;
  return {
    ticket_id: row.ticket_id,
    visit_id: row.visit_id ?? null,
    ticket_no: row.ticket_no,
    office_id: row.office_id,
    lane: row.lane,
    status: row.status,
    queue_date: row.queue_date,
    issued_at: new Date(row.issued_at).toISOString(),
    issued_via: row.issued_via,
    called_at: calledAt ? calledAt.toISOString() : null,
    call_count: Number(row.call_count),
    skip_count: Number(row.skip_count),
    skippable_at: skippableAt ? skippableAt.toISOString() : null,
    can_skip: skippableAt ? nowMs >= skippableAt.getTime() : false,
    served_at: row.served_at ? new Date(row.served_at).toISOString() : null,
    cancelled_at: row.cancelled_at ? new Date(row.cancelled_at).toISOString() : null,
    cancelled_via: row.cancelled_via ?? null,
    cancelled_by: row.cancelled_by ?? null,
    cancel_reason: row.cancel_reason ?? null,
    version: Number(row.version),
    services: services.map((s) => ({ service_id: s.service_id, service_name: s.service_name })),
  };
}

const TICKET_COLUMNS = `ticket_id, office_id, office_code, to_char(queue_date, 'YYYY-MM-DD') AS queue_date, seq, ticket_no, lane, status,
  queue_order, issued_at, issued_via, called_at, call_count, skip_count, served_at, transaction_id, version, visit_id,
  cancelled_at, cancelled_via, cancelled_by, cancel_reason`;
const QUALIFIED_TICKET_COLUMNS = `t.ticket_id, t.office_id, t.office_code, to_char(t.queue_date, 'YYYY-MM-DD') AS queue_date, t.seq, t.ticket_no, t.lane, t.status,
  t.queue_order, t.issued_at, t.issued_via, t.called_at, t.call_count, t.skip_count, t.served_at, t.transaction_id, t.version, t.visit_id,
  t.cancelled_at, t.cancelled_via, t.cancelled_by, t.cancel_reason`;

const DEVICE_ACTIVE_CONSTRAINT = 'queue_tickets_device_active_uq';
const DUPLICATE_DEVICE_TICKET = (ticketNo) => `You already have ticket ${ticketNo} active for this office. Please wait for it to be called.`;
const TICKET_LOCKED_MESSAGE = (ticketNo) =>
  `Ticket ${ticketNo} is already being processed. Services on this ticket cannot be modified online — please approach the office staff for assistance.`;
const OFFICE_REQUIRES_SERVICE_MESSAGE = (ticketNo) =>
  `Ticket ${ticketNo} has already been issued and must keep at least one service. Replace its service with another service from the same office, or inform the counter staff.`;

async function readWaitingAhead(manager, { officeId, queueDate, ticketId, lane, queueOrder }) {
  const [{ ahead }] = await manager.query(
    `SELECT count(*)::int AS ahead FROM queue_tickets
      WHERE office_id = $1 AND queue_date = $2 AND status = 'WAITING' AND ticket_id <> $3
        AND ((lane = 'PRIORITY' AND $4::text = 'REGULAR') OR (lane = $4::text AND queue_order < $5))`,
    [officeId, queueDate, ticketId, lane, queueOrder],
  );
  return ahead;
}

async function readActiveServicesByTicketIds(manager, ticketIds) {
  const byTicket = new Map();
  if (!ticketIds.length) return byTicket;
  const rows = await manager.query(
    `SELECT ticket_id, service_id, service_name, added_at
       FROM queue_ticket_services
      WHERE ticket_id = ANY($1::uuid[]) AND removed_at IS NULL
      ORDER BY added_at ASC, lower(service_name) ASC, item_id ASC`,
    [ticketIds],
  );
  for (const row of rows) {
    const list = byTicket.get(row.ticket_id) ?? [];
    list.push({ service_id: row.service_id, service_name: row.service_name });
    byTicket.set(row.ticket_id, list);
  }
  return byTicket;
}

async function insertOfficeTicketInTx(manager, { office, lane, queueDate, issuedAt, actor = null, deviceTokenHash = null, visitId = null, services = [], ipAddress = null, auditAction = null }) {
  const ticketId = randomUUID();
  const [{ last_seq: seq, last_order: order }] = rowsOf(
    await manager.query(
      `INSERT INTO queue_sequences (office_id, queue_date, last_seq, last_order) VALUES ($1, $2, 1, 1)
       ON CONFLICT (office_id, queue_date) DO UPDATE
         SET last_seq = queue_sequences.last_seq + 1, last_order = queue_sequences.last_order + 1
       RETURNING last_seq, last_order`,
      [office.officeId, queueDate],
    ),
  );
  const inserted = rowsOf(
    await manager.query(
      `INSERT INTO queue_tickets (ticket_id, office_id, office_code, queue_date, seq, ticket_no, lane, status, queue_order, issued_at, issued_via, issued_by, device_token_hash, visit_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'WAITING', $8, $9, $10, $11, $12, $13)
       RETURNING ${TICKET_COLUMNS}`,
      [ticketId, office.officeId, office.officeCode, queueDate, seq, ticketNumber(office.officeCode, seq), lane, order, issuedAt,
        actor ? 'STAFF' : 'PUBLIC', actor ? actor.id : null, deviceTokenHash, visitId],
    ),
  )[0];
  for (const svc of services) {
    await manager.query(
      `INSERT INTO queue_ticket_services (item_id, ticket_id, service_id, service_name, added_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [randomUUID(), ticketId, svc.serviceId, svc.serviceName, issuedAt],
    );
  }
  if (auditAction) {
    await recordAudit(manager, {
      actorUserId: actor ? actor.id : null,
      actorRole: actor ? actor.role : 'system',
      action: auditAction,
      entityType: 'queue_ticket',
      entityId: ticketId,
      officeId: office.officeId,
      after: {
        ticket_no: inserted.ticket_no,
        visit_id: visitId,
        lane,
        service_ids: services.map((s) => s.serviceId),
        service_names: services.map((s) => s.serviceName),
      },
      ipAddress,
      occurredAt: issuedAt,
    });
  }
  const waitingAhead = await readWaitingAhead(manager, {
    officeId: office.officeId,
    queueDate,
    ticketId,
    lane,
    queueOrder: order,
  });
  return { row: inserted, waitingAhead };
}

async function resolveAndGroupPublicServices(core, serviceIds, qrOfficeCode, errorField = 'service_id') {
  const resolved = [];
  for (const serviceId of serviceIds) {
    const svc = await resolveEligibleService(core, serviceId, errorField);
    assertQrOfficeMatches(svc, qrOfficeCode);
    resolved.push(svc);
  }
  const groups = new Map();
  for (const svc of resolved) {
    const group = groups.get(svc.officeId) ?? {
      officeId: svc.officeId,
      officeCode: svc.officeCode,
      officeName: svc.officeName,
      services: [],
    };
    group.services.push({ serviceId: svc.serviceId, serviceName: svc.serviceName });
    groups.set(svc.officeId, group);
  }
  return groups;
}

async function resolveOfficeNamesMap(core, officeIds, seedMap = new Map()) {
  const names = new Map(seedMap);
  const missing = [...new Set(officeIds.filter((id) => !names.has(id)))];
  await Promise.all(
    missing.map(async (id) => {
      try {
        const office = await core.office(id);
        if (office?.office_name) names.set(id, office.office_name);
      } catch {
        /* fallback to office_code when Core is unreachable on read */
      }
    }),
  );
  return names;
}

async function loadActiveDeviceRows(manager, queueDate, deviceTokenHash) {
  return manager.query(
    `SELECT ${QUALIFIED_TICKET_COLUMNS}, tx.status AS tx_status
       FROM queue_tickets t
       LEFT JOIN transactions tx ON tx.transaction_id = t.transaction_id
      WHERE t.queue_date = $1
        AND t.device_token_hash = $2
        AND (t.status IN ('WAITING', 'CALLED') OR (t.status = 'SERVED' AND tx.status IN ('IN_PROGRESS', 'ON_HOLD')))
      ORDER BY t.issued_at ASC, t.seq ASC`,
    [queueDate, deviceTokenHash],
  );
}

async function buildPublicVisitDtos(manager, core, rows, queueDate, officeNameHints = new Map()) {
  if (!rows.length) return [];
  const ticketIds = rows.map((r) => r.ticket_id);
  const [servicesByTicket, officeNames] = await Promise.all([
    readActiveServicesByTicketIds(manager, ticketIds),
    resolveOfficeNamesMap(core, rows.map((r) => r.office_id), officeNameHints),
  ]);
  const dtos = [];
  for (const row of rows) {
    const waitingAhead = row.status === QUEUE_STATUS.WAITING
      ? await readWaitingAhead(manager, {
          officeId: row.office_id,
          queueDate,
          ticketId: row.ticket_id,
          lane: row.lane,
          queueOrder: row.queue_order,
        })
      : 0;
    dtos.push(
      publicTicketDto(row, {
        officeName: officeNames.get(row.office_id) ?? row.office_code,
        waitingAhead,
        services: servicesByTicket.get(row.ticket_id) ?? [],
      }),
    );
  }
  return dtos;
}

/**
 * Issues one ticket of `officeId` for today's Manila date. Used by staff issuance and unit helpers.
 */
export async function issueTicket(dataSource, { core, now = () => new Date() }, { officeId, lane, actor = null, deviceTokenHash = null }) {
  const office = await resolveEligibleOffice(core, officeId);
  const issuedAt = now();
  const queueDate = toManilaDate(issuedAt);
  let result;
  try {
    result = await dataSource.transaction((manager) =>
      insertOfficeTicketInTx(manager, { office, lane, queueDate, issuedAt, actor, deviceTokenHash }),
    );
  } catch (err) {
    if (!deviceTokenHash || !isUniqueViolation(err, DEVICE_ACTIVE_CONSTRAINT)) throw err;
    const [existing] = await dataSource.query(
      `SELECT ticket_no FROM queue_tickets
        WHERE office_id = $1 AND queue_date = $2 AND device_token_hash = $3 AND status IN ('WAITING', 'CALLED')`,
      [office.officeId, queueDate, deviceTokenHash],
    );
    throw Errors.conflict(DUPLICATE_DEVICE_TICKET(existing?.ticket_no ?? 'another'), 'DUPLICATE_DEVICE_TICKET', { ticket_no: existing?.ticket_no ?? null });
  }
  return issuedDto(result.row, office.officeName, result.waitingAhead);
}

/**
 * Public multi-service issuance: resolves each service's office via Core, groups same-office services into one ticket,
 * creates separate office-specific tickets linked by `visit_id` when multiple offices are involved, enforces one active
 * ticket per device per office, checks office hours for every target office, and records issuance audits atomically.
 */
export async function issuePublicVisitTickets(
  dataSource,
  { core, now = () => new Date() },
  { serviceIds, lane, qrOfficeCode = null, deviceTokenHash = null, ipAddress = null, errorField = 'service_id' },
) {
  const groups = await resolveAndGroupPublicServices(core, serviceIds, qrOfficeCode, errorField);
  const officeHints = new Map();
  const officesInOrder = [];
  for (const group of groups.values()) {
    const office = await resolveEligibleOffice(core, group.officeId);
    await assertOfficeOpenForTicket(core, { officeId: office.officeId, officeName: office.officeName, now });
    officeHints.set(office.officeId, office.officeName ?? group.officeName ?? office.officeCode);
    officesInOrder.push({ ...group, office });
  }

  const issuedAt = now();
  const queueDate = toManilaDate(issuedAt);
  const sortedOffices = [...officesInOrder].sort((a, b) => a.officeId.localeCompare(b.officeId));
  let outcome;
  try {
    outcome = await dataSource.transaction(async (manager) => {
      let visitId = randomUUID();
      let existingRows = [];
      if (deviceTokenHash) {
        existingRows = await loadActiveDeviceRows(manager, queueDate, deviceTokenHash);
        const targetOfficeIds = new Set(officesInOrder.map((g) => g.officeId));
        const conflict = existingRows.find((r) => targetOfficeIds.has(r.office_id));
        if (conflict) {
          throw Errors.conflict(DUPLICATE_DEVICE_TICKET(conflict.ticket_no), 'DUPLICATE_DEVICE_TICKET', {
            ticket_no: conflict.ticket_no,
            visit_id: conflict.visit_id ?? null,
          });
        }
        const sharedVisitId = existingRows.find((r) => r.visit_id)?.visit_id;
        if (sharedVisitId) visitId = sharedVisitId;
      }

      const insertedByOffice = new Map();
      for (const group of sortedOffices) {
        const res = await insertOfficeTicketInTx(manager, {
          office: group.office,
          lane,
          queueDate,
          issuedAt,
          actor: null,
          deviceTokenHash,
          visitId,
          services: group.services,
          ipAddress,
          auditAction: 'QUEUE_TICKET_ISSUED',
        });
        insertedByOffice.set(group.officeId, res.row);
      }

      const createdRows = officesInOrder.map((g) => insertedByOffice.get(g.officeId));
      const allVisitRows = [...existingRows, ...createdRows];
      const [createdDtos, allVisitDtos] = await Promise.all([
        buildPublicVisitDtos(manager, core, createdRows, queueDate, officeHints),
        buildPublicVisitDtos(manager, core, allVisitRows, queueDate, officeHints),
      ]);
      return { visitId, primary: createdDtos[0], tickets: allVisitDtos };
    });
  } catch (err) {
    if (!deviceTokenHash || !isUniqueViolation(err, DEVICE_ACTIVE_CONSTRAINT)) throw err;
    const [existing] = await dataSource.query(
      `SELECT ticket_no, visit_id FROM queue_tickets
        WHERE office_id = ANY($1::uuid[]) AND queue_date = $2 AND device_token_hash = $3 AND status IN ('WAITING', 'CALLED')
        ORDER BY issued_at ASC LIMIT 1`,
      [officesInOrder.map((g) => g.officeId), queueDate, deviceTokenHash],
    );
    throw Errors.conflict(DUPLICATE_DEVICE_TICKET(existing?.ticket_no ?? 'another'), 'DUPLICATE_DEVICE_TICKET', {
      ticket_no: existing?.ticket_no ?? null,
      visit_id: existing?.visit_id ?? null,
    });
  }
  kickOutbox();
  return {
    ...outcome.primary,
    visit_id: outcome.visitId,
    tickets: outcome.tickets,
  };
}

/** Public active visit lookup for the current browser token today (returns empty when none/no token). */
export async function getActiveDeviceTickets(dataSource, { core, now = () => new Date() }, { deviceTokenHash }) {
  if (!deviceTokenHash) return { visit_id: null, tickets: [] };
  const queueDate = toManilaDate(now());
  const rows = await loadActiveDeviceRows(dataSource, queueDate, deviceTokenHash);
  if (!rows.length) return { visit_id: null, tickets: [] };
  const visitIds = [...new Set(rows.map((r) => r.visit_id).filter(Boolean))];
  let allRows = rows;
  if (visitIds.length) {
    allRows = await dataSource.query(
      `SELECT ${QUALIFIED_TICKET_COLUMNS}, tx.status AS tx_status
         FROM queue_tickets t
         LEFT JOIN transactions tx ON tx.transaction_id = t.transaction_id
        WHERE t.queue_date = $1
          AND (t.device_token_hash = $2 OR t.visit_id = ANY($3::uuid[]))
          AND (t.status IN ('WAITING', 'CALLED') OR (t.status = 'SERVED' AND tx.status IN ('IN_PROGRESS', 'ON_HOLD')))
        ORDER BY t.issued_at ASC, t.seq ASC`,
      [queueDate, deviceTokenHash, visitIds],
    );
  }
  const tickets = await buildPublicVisitDtos(dataSource, core, allRows, queueDate);
  const visitId = allRows.find((r) => r.visit_id)?.visit_id ?? null;
  return { visit_id: visitId, tickets };
}

function sameServiceSelection(currentServices, desiredServices) {
  const currentIds = new Set(currentServices.map((s) => String(s.service_id).toLowerCase()));
  const desiredIds = new Set(desiredServices.map((s) => String(s.serviceId).toLowerCase()));
  if (currentIds.size !== desiredIds.size) return false;
  for (const id of currentIds) if (!desiredIds.has(id)) return false;
  return true;
}

/**
 * Public multi-service update for an existing device visit:
 * - WAITING office tickets can have services added, soft-removed (never hard-deleted), or replaced while keeping >= 1 service.
 * - CALLED or SERVED (IN_PROGRESS / ON_HOLD) office tickets are protected and reject any modification with 409 TICKET_NOT_EDITABLE.
 * - Additional offices not yet holding an active ticket get a new sibling WAITING ticket linked under the same `visit_id`.
 */
export async function updatePublicVisitTickets(
  dataSource,
  { core, now = () => new Date() },
  { serviceIds, lane, hasLaneInput = false, visitId: requestedVisitId = null, qrOfficeCode = null, deviceTokenHash, ipAddress = null },
) {
  if (!deviceTokenHash) {
    throw Errors.validation('Open this ticket on the device used to request it before editing.', { device_token: 'Device token is required.' });
  }
  const desiredByOffice = await resolveAndGroupPublicServices(core, serviceIds, qrOfficeCode, 'service_ids');
  const at = now();
  const queueDate = toManilaDate(at);
  const officeHints = new Map();

  // Pre-check existing active rows before locking so Core office/hours checks happen outside the DB transaction.
  const preExistingRows = await loadActiveDeviceRows(dataSource, queueDate, deviceTokenHash);
  const preExistingOffices = new Map(preExistingRows.map((r) => [r.office_id, r]));
  const preServices = await readActiveServicesByTicketIds(dataSource, preExistingRows.map((r) => r.ticket_id));

  for (const group of desiredByOffice.values()) {
    const existing = preExistingOffices.get(group.officeId);
    const currentServices = existing ? (preServices.get(existing.ticket_id) ?? []) : [];
    const changingExisting = Boolean(existing && existing.status === QUEUE_STATUS.WAITING && !sameServiceSelection(currentServices, group.services));
    if (!existing || changingExisting) {
      const office = await resolveEligibleOffice(core, group.officeId);
      await assertOfficeOpenForTicket(core, { officeId: office.officeId, officeName: office.officeName, now });
      officeHints.set(office.officeId, office.officeName ?? group.officeName ?? office.officeCode);
    } else {
      officeHints.set(group.officeId, group.officeName);
    }
  }

  let result;
  try {
    result = await dataSource.transaction(async (manager) => {
      const lockedTickets = await manager.query(
        `SELECT ${TICKET_COLUMNS} FROM queue_tickets
          WHERE queue_date = $1 AND device_token_hash = $2
          ORDER BY office_id ASC, issued_at ASC FOR UPDATE`,
        [queueDate, deviceTokenHash],
      );
      const txIds = lockedTickets.map((r) => r.transaction_id).filter(Boolean);
      const txStatusById = new Map();
      if (txIds.length) {
        const txRows = await manager.query(
          'SELECT transaction_id, status FROM transactions WHERE transaction_id = ANY($1::uuid[])',
          [txIds],
        );
        for (const tx of txRows) txStatusById.set(tx.transaction_id, tx.status);
      }
      const activeRows = lockedTickets
        .filter((r) => {
          if (r.status === QUEUE_STATUS.WAITING || r.status === QUEUE_STATUS.CALLED) return true;
          if (r.status === QUEUE_STATUS.SERVED && r.transaction_id) {
            const txStatus = txStatusById.get(r.transaction_id);
            return txStatus === 'IN_PROGRESS' || txStatus === 'ON_HOLD';
          }
          return false;
        })
        .sort((a, b) => new Date(a.issued_at) - new Date(b.issued_at) || Number(a.seq) - Number(b.seq));

      if (!activeRows.length) {
        throw Errors.notFound('No active queue ticket was found for this device today.', 'TICKET_NOT_FOUND');
      }

      const visitId = activeRows.find((r) => r.visit_id)?.visit_id ?? randomUUID();
      if (requestedVisitId && requestedVisitId !== visitId) {
        throw Errors.conflict('This visit changed since you opened it. Please refresh.', 'VISIT_MISMATCH');
      }

      const servicesByTicket = await readActiveServicesByTicketIds(manager, activeRows.map((r) => r.ticket_id));

      // Protect CALLED and IN_PROGRESS/SERVED tickets from modification.
      for (const row of activeRows) {
        if (row.status === QUEUE_STATUS.WAITING) continue;
        const currentServices = servicesByTicket.get(row.ticket_id) ?? [];
        const desiredGroup = desiredByOffice.get(row.office_id);
        if (!desiredGroup || !sameServiceSelection(currentServices, desiredGroup.services)) {
          throw Errors.conflict(TICKET_LOCKED_MESSAGE(row.ticket_no), 'TICKET_NOT_EDITABLE', { ticket_no: row.ticket_no });
        }
      }

      // Enforce >= 1 service per already-issued WAITING ticket (never hard-delete or orphan an issued ticket).
      const activeByOffice = new Map();
      for (const row of activeRows) {
        activeByOffice.set(row.office_id, row);
        if (row.status !== QUEUE_STATUS.WAITING) continue;
        const desiredGroup = desiredByOffice.get(row.office_id);
        if (!desiredGroup || desiredGroup.services.length === 0) {
          throw Errors.conflict(OFFICE_REQUIRES_SERVICE_MESSAGE(row.ticket_no), 'OFFICE_TICKET_REQUIRES_SERVICE', { ticket_no: row.ticket_no });
        }
      }

      const newOffices = [...desiredByOffice.values()].filter((g) => !activeByOffice.has(g.officeId));
      const anyWaiting = activeRows.some((r) => r.status === QUEUE_STATUS.WAITING);
      if (!anyWaiting && newOffices.length === 0) {
        const lockedRow = activeRows[0];
        if (hasLaneInput && lane !== lockedRow.lane) {
          throw Errors.conflict(TICKET_LOCKED_MESSAGE(lockedRow.ticket_no), 'TICKET_NOT_EDITABLE', { ticket_no: lockedRow.ticket_no });
        }
      }

      // Update WAITING tickets in deterministic office_id order.
      const waitingToUpdate = activeRows
        .filter((r) => r.status === QUEUE_STATUS.WAITING)
        .sort((a, b) => a.office_id.localeCompare(b.office_id));

      for (const row of waitingToUpdate) {
        const desiredGroup = desiredByOffice.get(row.office_id);
        const currentServices = servicesByTicket.get(row.ticket_id) ?? [];
        const currentIds = new Set(currentServices.map((s) => String(s.service_id).toLowerCase()));
        const desiredIds = new Set(desiredGroup.services.map((s) => s.serviceId));

        const removedIds = [...currentIds].filter((id) => !desiredIds.has(id));
        const addedServices = desiredGroup.services.filter((s) => !currentIds.has(s.serviceId));
        const nextLane = hasLaneInput ? lane : row.lane;
        const laneChanged = nextLane !== row.lane;
        const servicesChanged = removedIds.length > 0 || addedServices.length > 0;

        if (!servicesChanged && !laneChanged && row.visit_id === visitId) continue;

        let nextOrder = row.queue_order;
        if (laneChanged) {
          const [{ last_order: allocatedOrder }] = rowsOf(
            await manager.query(
              'UPDATE queue_sequences SET last_order = last_order + 1 WHERE office_id = $1 AND queue_date = $2 RETURNING last_order',
              [row.office_id, queueDate],
            ),
          );
          nextOrder = allocatedOrder;
        }
        if (removedIds.length) {
          await manager.query(
            `UPDATE queue_ticket_services
                SET removed_at = $2
              WHERE ticket_id = $1 AND removed_at IS NULL AND service_id = ANY($3::uuid[])`,
            [row.ticket_id, at, removedIds],
          );
        }
        for (const svc of addedServices) {
          await manager.query(
            `INSERT INTO queue_ticket_services (item_id, ticket_id, service_id, service_name, added_at)
             VALUES ($1, $2, $3, $4, $5)`,
            [randomUUID(), row.ticket_id, svc.serviceId, svc.serviceName, at],
          );
        }
        await manager.query(
          `UPDATE queue_tickets
              SET visit_id = $2, lane = $3, queue_order = $4, version = version + 1
            WHERE ticket_id = $1`,
          [row.ticket_id, visitId, nextLane, nextOrder],
        );
        if (servicesChanged || laneChanged) {
          await recordAudit(manager, {
            actorUserId: null,
            actorRole: 'system',
            action: 'QUEUE_TICKET_UPDATED',
            entityType: 'queue_ticket',
            entityId: row.ticket_id,
            officeId: row.office_id,
            before: {
              ticket_no: row.ticket_no,
              visit_id: row.visit_id ?? null,
              lane: row.lane,
              service_ids: currentServices.map((s) => String(s.service_id).toLowerCase()),
              service_names: currentServices.map((s) => s.service_name),
            },
            after: {
              ticket_no: row.ticket_no,
              visit_id: visitId,
              lane: nextLane,
              service_ids: desiredGroup.services.map((s) => s.serviceId),
              service_names: desiredGroup.services.map((s) => s.serviceName),
            },
            ipAddress,
            occurredAt: at,
          });
        }
      }

      // Issue new sibling office tickets for newly added offices under the same visit_id.
      const sortedNewOffices = [...newOffices].sort((a, b) => a.officeId.localeCompare(b.officeId));
      const newLane = hasLaneInput ? lane : (activeRows.find((r) => r.status === QUEUE_STATUS.WAITING)?.lane ?? activeRows[0].lane);
      for (const group of sortedNewOffices) {
        const office = await resolveEligibleOffice(core, group.officeId);
        await insertOfficeTicketInTx(manager, {
          office,
          lane: newLane,
          queueDate,
          issuedAt: at,
          actor: null,
          deviceTokenHash,
          visitId,
          services: group.services,
          ipAddress,
          auditAction: 'QUEUE_TICKET_ISSUED',
        });
      }

      const refreshedRows = await manager.query(
        `SELECT ${QUALIFIED_TICKET_COLUMNS}, tx.status AS tx_status
           FROM queue_tickets t
           LEFT JOIN transactions tx ON tx.transaction_id = t.transaction_id
          WHERE t.queue_date = $1
            AND (t.device_token_hash = $2 OR t.visit_id = $3)
            AND (t.status IN ('WAITING', 'CALLED') OR (t.status = 'SERVED' AND tx.status IN ('IN_PROGRESS', 'ON_HOLD')))
          ORDER BY t.issued_at ASC, t.seq ASC`,
        [queueDate, deviceTokenHash, visitId],
      );
      const tickets = await buildPublicVisitDtos(manager, core, refreshedRows, queueDate, officeHints);
      return { visitId, primary: tickets[0], tickets };
    });
  } catch (err) {
    if (!isUniqueViolation(err, DEVICE_ACTIVE_CONSTRAINT)) throw err;
    const [existing] = await dataSource.query(
      `SELECT ticket_no, visit_id FROM queue_tickets
        WHERE queue_date = $1 AND device_token_hash = $2 AND status IN ('WAITING', 'CALLED')
        ORDER BY issued_at ASC LIMIT 1`,
      [queueDate, deviceTokenHash],
    );
    throw Errors.conflict(DUPLICATE_DEVICE_TICKET(existing?.ticket_no ?? 'another'), 'DUPLICATE_DEVICE_TICKET', {
      ticket_no: existing?.ticket_no ?? null,
      visit_id: existing?.visit_id ?? null,
    });
  }
  kickOutbox();
  return {
    ...result.primary,
    visit_id: result.visitId,
    tickets: result.tickets,
  };
}

/** Staff issuance: the same issueTicket, for the caller's authorised office. */
export async function issueTicketAsStaff(dataSource, deps, actor, body) {
  const input = parseIssueInput(body, { officeRequired: false });
  const officeId = queueOfficeFor(actor, input.officeId);
  return issueTicket(dataSource, deps, { officeId, lane: input.lane, actor });
}

/**
 * Call next: the first WAITING ticket of today by the call order becomes CALLED with a fresh called_at. Atomic: the target
 * is locked with SKIP LOCKED, so competing calls take different tickets. An empty queue is a normal answer.
 */
export async function callNextTicket(dataSource, { now = () => new Date() }, actor, body = {}) {
  const officeId = queueOfficeFor(actor, body.office_id ?? null);
  const calledAt = now();
  const queueDate = toManilaDate(calledAt);
  const rows = rowsOf(
    await dataSource.query(
      `UPDATE queue_tickets t
          SET status = 'CALLED', called_at = $3, called_by = $4, call_count = t.call_count + 1, version = t.version + 1
        WHERE t.ticket_id = (
                SELECT ticket_id FROM queue_tickets
                 WHERE office_id = $1 AND queue_date = $2 AND status = 'WAITING'
                 ORDER BY ${callOrderSql()}
                 LIMIT 1
                 FOR UPDATE SKIP LOCKED)
          AND t.status = 'WAITING'
      RETURNING ${TICKET_COLUMNS}`,
      [officeId, queueDate, calledAt, actor.id],
    ),
  );
  let services = [];
  if (rows[0]) {
    const byTicket = await readActiveServicesByTicketIds(dataSource, [rows[0].ticket_id]);
    services = byTicket.get(rows[0].ticket_id) ?? [];
  }
  const ticket = rows[0] ? staffTicketDto(rows[0], calledAt.getTime(), services) : null;
  return { office_id: officeId, queue_date: queueDate, queue_empty: ticket === null, ticket, message: ticket ? null : 'No one is waiting in the queue.' };
}

/** The optional `version` of a Skip body: the version the panel last saw (a different one = the ticket changed since). */
function parseSkipBody(body) {
  if (body?.version === undefined || body.version === null) return { version: null };
  if (!Number.isInteger(body.version) || body.version < 1) throw Errors.validation('Please correct the highlighted fields', { version: 'Must be a whole number' });
  return { version: body.version };
}

/** Shared status-gate check before cancelling a locked ticket row. */
async function assertWaitingForCancellation(manager, ticket, { audience }) {
  if (ticket.status === QUEUE_STATUS.CANCELLED) {
    throw Errors.conflict(
      audience === 'CLIENT' ? `Ticket ${ticket.ticket_no} has already been cancelled.` : 'This ticket has already been cancelled.',
      'TICKET_ALREADY_CANCELLED',
      { ticket_no: ticket.ticket_no },
    );
  }
  if (ticket.status === QUEUE_STATUS.CALLED) {
    throw Errors.conflict(
      audience === 'CLIENT'
        ? `Ticket ${ticket.ticket_no} has already been called. Please approach the office staff at the counter for assistance.`
        : 'This ticket has already been called. Use Skip (no-show) after the 3-minute grace period or Start Transaction instead.',
      'TICKET_ALREADY_CALLED',
      { ticket_no: ticket.ticket_no },
    );
  }
  if (ticket.status === QUEUE_STATUS.SERVED || ticket.transaction_id) {
    let txStatus = null;
    if (ticket.transaction_id) {
      const [tx] = await manager.query('SELECT status FROM transactions WHERE transaction_id = $1', [ticket.transaction_id]);
      txStatus = tx?.status ?? null;
    }
    if (txStatus === 'IN_PROGRESS' || txStatus === 'ON_HOLD') {
      throw Errors.conflict(
        audience === 'CLIENT'
          ? `Transaction processing for ticket ${ticket.ticket_no} has already started. Please approach the office staff for assistance.`
          : 'A transaction has already started for this ticket. Use the transaction cancellation workflow instead.',
        'TICKET_IN_PROGRESS',
        { ticket_no: ticket.ticket_no },
      );
    }
    throw Errors.conflict(
      audience === 'CLIENT'
        ? `Ticket ${ticket.ticket_no} has already been served and cannot be cancelled.`
        : 'Completed queue records cannot be cancelled or removed.',
      'TICKET_ALREADY_SERVED',
      { ticket_no: ticket.ticket_no },
    );
  }
}

/** Records a QUEUE_TICKET_CANCELLED audit event inside the active transaction without hard-deleting any rows. */
async function recordTicketCancellationAudit(manager, { ticket, updated, services, cancelledBy, cancelledVia, reason, ipAddress, at }) {
  const serviceIds = services.map((s) => String(s.service_id).toLowerCase());
  const serviceNames = services.map((s) => s.service_name);
  await recordAudit(manager, {
    actorUserId: cancelledBy ? cancelledBy.id : null,
    actorRole: cancelledBy ? cancelledBy.role : 'system',
    action: 'QUEUE_TICKET_CANCELLED',
    entityType: 'queue_ticket',
    entityId: ticket.ticket_id,
    officeId: ticket.office_id,
    before: {
      ticket_no: ticket.ticket_no,
      visit_id: ticket.visit_id ?? null,
      lane: ticket.lane,
      status: ticket.status,
      service_ids: serviceIds,
      service_names: serviceNames,
    },
    after: {
      ticket_no: updated.ticket_no,
      visit_id: updated.visit_id ?? null,
      lane: updated.lane,
      status: QUEUE_STATUS.CANCELLED,
      actor_type: cancelledVia,
      cancelled_via: cancelledVia,
      cancelled_by: cancelledBy ? cancelledBy.id : null,
      cancel_reason: reason,
      cancelled_at: at.toISOString(),
      service_ids: serviceIds,
      service_names: serviceNames,
    },
    ipAddress,
    occurredAt: at,
  });
}

/**
 * Public client self-cancellation (DELETE /queue/public/tickets):
 * - Scoped strictly to the browser device token (`device_token_hash`) and `ticket_no`.
 * - Only WAITING tickets of today may be cancelled; CALLED, IN_PROGRESS, SERVED, and already CANCELLED refuse cleanly.
 * - Cancels ONLY the named office-specific ticket (never auto-cancelling sibling tickets under the same visit_id).
 * - Transitions status to 'CANCELLED' (no hard deletion; service history preserved) which automatically releases the
 *   per-device-per-office unique active index lock.
 */
export async function cancelPublicTicket(
  dataSource,
  { core, now = () => new Date() },
  { ticketNo, visitId: requestedVisitId = null, deviceTokenHash, ipAddress = null },
) {
  if (!deviceTokenHash) {
    throw Errors.validation('Device token is required to cancel an active ticket.', { device_token: 'Device token is required.' });
  }
  const at = now();
  const queueDate = toManilaDate(at);
  const clientReason = 'Cancelled by client';

  const result = await dataSource.transaction(async (manager) => {
    const [ticket] = await manager.query(
      `SELECT ${TICKET_COLUMNS}
         FROM queue_tickets
        WHERE queue_date = $1 AND device_token_hash = $2 AND upper(ticket_no) = $3
        ORDER BY issued_at DESC
        FOR UPDATE`,
      [queueDate, deviceTokenHash, ticketNo],
    );
    if (!ticket) {
      throw Errors.notFound('Active queue ticket not found for this device.', 'TICKET_NOT_FOUND');
    }
    await assertWaitingForCancellation(manager, ticket, { audience: 'CLIENT' });
    if (requestedVisitId && ticket.visit_id && requestedVisitId !== ticket.visit_id) {
      throw Errors.conflict('This visit changed since you opened it. Please refresh.', 'VISIT_MISMATCH');
    }

    const servicesByTicket = await readActiveServicesByTicketIds(manager, [ticket.ticket_id]);
    const currentServices = servicesByTicket.get(ticket.ticket_id) ?? [];

    const [updated] = rowsOf(
      await manager.query(
        `UPDATE queue_tickets
            SET status = 'CANCELLED',
                cancelled_at = $2,
                cancelled_via = 'CLIENT',
                cancelled_by = NULL,
                cancel_reason = $3,
                version = version + 1
          WHERE ticket_id = $1 AND status = 'WAITING'
          RETURNING ${TICKET_COLUMNS}`,
        [ticket.ticket_id, at, clientReason],
      ),
    );
    if (!updated) {
      throw Errors.conflict('This ticket changed state while cancelling. Please refresh.', 'TICKET_CHANGED');
    }

    await recordTicketCancellationAudit(manager, {
      ticket,
      updated,
      services: currentServices,
      cancelledBy: null,
      cancelledVia: CANCEL_ACTORS.CLIENT,
      reason: clientReason,
      ipAddress,
      at,
    });

    const visitIds = [ticket.visit_id].filter(Boolean);
    const remainingRows = visitIds.length
      ? await manager.query(
          `SELECT ${QUALIFIED_TICKET_COLUMNS}, tx.status AS tx_status
             FROM queue_tickets t
             LEFT JOIN transactions tx ON tx.transaction_id = t.transaction_id
            WHERE t.queue_date = $1
              AND (t.device_token_hash = $2 OR t.visit_id = ANY($3::uuid[]))
              AND (t.status IN ('WAITING', 'CALLED') OR (t.status = 'SERVED' AND tx.status IN ('IN_PROGRESS', 'ON_HOLD')))
            ORDER BY t.issued_at ASC, t.seq ASC`,
          [queueDate, deviceTokenHash, visitIds],
        )
      : await loadActiveDeviceRows(manager, queueDate, deviceTokenHash);

    const officeNames = await resolveOfficeNamesMap(
      core,
      [updated.office_id, ...remainingRows.map((r) => r.office_id)],
    );
    const cancelledDto = publicTicketDto(updated, {
      officeName: officeNames.get(updated.office_id) ?? updated.office_code,
      waitingAhead: 0,
      services: currentServices,
      processingState: 'CANCELLED',
    });
    const remainingDtos = await buildPublicVisitDtos(manager, core, remainingRows, queueDate, officeNames);
    const remainingVisitId = remainingRows.find((r) => r.visit_id)?.visit_id ?? null;

    return {
      cancelled_ticket: cancelledDto,
      visit_id: remainingVisitId,
      tickets: remainingDtos,
    };
  });

  kickOutbox();
  return result;
}

/** Parses and validates a staff queue ticket cancellation body ({ reason_code?, explanation?, reason?, version? }). */
export function parseStaffCancelBody(body = {}) {
  const details = {};
  for (const key of Object.keys(body ?? {})) if (!STAFF_CANCEL_FIELDS.has(key)) details[key] = 'This field is not accepted';

  let version = null;
  if (body?.version !== undefined && body.version !== null) {
    if (!Number.isInteger(body.version) || body.version < 1) details.version = 'Must be a whole number';
    else version = body.version;
  }

  let reason = '';
  const hasReasonCode = body?.reason_code !== undefined && body.reason_code !== null && body.reason_code !== '';
  const explanation = typeof body?.explanation === 'string' ? body.explanation.trim() : '';

  if (hasReasonCode) {
    const code = typeof body.reason_code === 'string' ? body.reason_code.trim().toUpperCase() : '';
    const label = STAFF_CANCEL_REASON_LABELS[code];
    if (!label) {
      details.reason_code = 'Choose a valid cancellation reason.';
    } else if (code === 'OTHER') {
      if (!explanation) {
        details.explanation = 'Enter an explanation when selecting Other.';
        details.reason = 'Enter an explanation when selecting Other.';
      } else if (explanation.length > CANCEL_EXPLANATION_MAX) {
        details.explanation = `Explanation must be ${CANCEL_EXPLANATION_MAX} characters or fewer.`;
      } else {
        reason = `Other: ${explanation}`;
      }
    } else if (explanation) {
      const combined = `${label}: ${explanation}`;
      if (combined.length > CANCEL_REASON_MAX) {
        details.explanation = `Reason details must be ${CANCEL_REASON_MAX} characters or fewer in total.`;
      } else {
        reason = combined;
      }
    } else {
      reason = label;
    }
  } else {
    const rawReason = typeof body?.reason === 'string' ? body.reason.trim() : '';
    if (!rawReason) {
      details.reason = 'Select or enter a reason for cancelling this ticket.';
    } else if (rawReason.toUpperCase() === 'OTHER') {
      if (!explanation) {
        details.explanation = 'Enter an explanation when selecting Other.';
        details.reason = 'Enter an explanation when selecting Other.';
      } else if (explanation.length > CANCEL_EXPLANATION_MAX) {
        details.explanation = `Explanation must be ${CANCEL_EXPLANATION_MAX} characters or fewer.`;
      } else {
        reason = `Other: ${explanation}`;
      }
    } else if (rawReason.length > CANCEL_REASON_MAX) {
      details.reason = `Reason must be ${CANCEL_REASON_MAX} characters or fewer.`;
    } else {
      reason = rawReason;
    }
  }

  if (Object.keys(details).length) throw Errors.validation('Please correct the highlighted fields', details);
  return { reason, version };
}

/**
 * Staff queue ticket removal (POST /queue/tickets/:id/cancel):
 * - Authorized for QUEUE_ROLES scoped to the ticket's office (403 otherwise).
 * - Only WAITING tickets of today may be cancelled; CALLED, IN_PROGRESS, SERVED, and CANCELLED refuse cleanly.
 * - Preserves the record, selected services, visit link, and audit trail while releasing any client device lock.
 */
export async function cancelTicketAsStaff(dataSource, { now = () => new Date() }, actor, ticketId, body = {}, { ipAddress = null } = {}) {
  if (!isUuid(ticketId)) throw Errors.notFound('Ticket not found', 'TICKET_NOT_FOUND');
  const { reason, version } = parseStaffCancelBody(body);
  const at = now();

  const cancelled = await dataSource.transaction(async (manager) => {
    const [ticket] = await manager.query(`SELECT ${TICKET_COLUMNS} FROM queue_tickets WHERE ticket_id = $1 FOR UPDATE`, [ticketId]);
    if (!ticket) throw Errors.notFound('Ticket not found', 'TICKET_NOT_FOUND');
    assertOfficeAccess(actor, ticket.office_id);
    if (ticket.queue_date !== toManilaDate(at)) throw Errors.conflict('This ticket is from an earlier day.', 'TICKET_EXPIRED');
    await assertWaitingForCancellation(manager, ticket, { audience: 'STAFF' });
    if (version !== null && version !== Number(ticket.version)) {
      throw Errors.conflict('This ticket changed since you looked. Refresh the queue.', 'TICKET_CHANGED');
    }

    const byTicket = await readActiveServicesByTicketIds(manager, [ticketId]);
    const currentServices = byTicket.get(ticketId) ?? [];

    const [updated] = rowsOf(
      await manager.query(
        `UPDATE queue_tickets
            SET status = 'CANCELLED',
                cancelled_at = $2,
                cancelled_via = 'STAFF',
                cancelled_by = $3,
                cancel_reason = $4,
                version = version + 1
          WHERE ticket_id = $1 AND status = 'WAITING'
          RETURNING ${TICKET_COLUMNS}`,
        [ticketId, at, actor.id, reason],
      ),
    );
    if (!updated) {
      throw Errors.conflict('This ticket changed state while cancelling. Refresh the queue.', 'TICKET_CHANGED');
    }

    await recordTicketCancellationAudit(manager, {
      ticket,
      updated,
      services: currentServices,
      cancelledBy: actor,
      cancelledVia: CANCEL_ACTORS.STAFF,
      reason,
      ipAddress,
      at,
    });

    return { ticket: staffTicketDto(updated, at.getTime(), currentServices) };
  });

  kickOutbox();
  return cancelled;
}

/**
 * Skip a called ticket that did not come to the counter (K29). Under the ticket's row lock:
 *   not found / other office          404 / 403
 *   not today's ticket                 409 TICKET_EXPIRED
 *   not CALLED (repeated skip, or it was linked at Start in the meantime)   409 TICKET_NOT_CALLED
 *   version given and different        409 TICKET_CHANGED (the panel is stale: it was skipped and called again since)
 *   less than 3:00 since called_at     409 SKIP_TOO_EARLY with details.skippable_at
 * Otherwise the ticket is WAITING again at the tail of its lane (a new queue_order from the office/day counter), keeping
 * its number, issued_at and lane. called_at is cleared; the next call records a new one.
 */
export async function skipTicket(dataSource, { now = () => new Date() }, actor, ticketId, body = {}) {
  if (!isUuid(ticketId)) throw Errors.notFound('Ticket not found', 'TICKET_NOT_FOUND');
  const { version } = parseSkipBody(body);
  const at = now();
  return dataSource.transaction(async (manager) => {
    const [ticket] = await manager.query(`SELECT ${TICKET_COLUMNS} FROM queue_tickets WHERE ticket_id = $1 FOR UPDATE`, [ticketId]);
    if (!ticket) throw Errors.notFound('Ticket not found', 'TICKET_NOT_FOUND');
    assertOfficeAccess(actor, ticket.office_id);
    if (ticket.queue_date !== toManilaDate(at)) throw Errors.conflict('This ticket is from an earlier day.', 'TICKET_EXPIRED');
    if (ticket.status !== QUEUE_STATUS.CALLED) throw Errors.conflict('This ticket is not being called any more.', 'TICKET_NOT_CALLED');
    if (version !== null && version !== Number(ticket.version)) throw Errors.conflict('This ticket changed since you looked. Refresh the queue.', 'TICKET_CHANGED');
    const skippableAt = new Date(new Date(ticket.called_at).getTime() + QUEUE_SKIP_GRACE_MS);
    if (at.getTime() < skippableAt.getTime()) {
      throw Errors.conflict('Skip is available 3 minutes after the ticket was called.', 'SKIP_TOO_EARLY', { skippable_at: skippableAt.toISOString() });
    }
    const [{ last_order: order }] = rowsOf(
      await manager.query(
        'UPDATE queue_sequences SET last_order = last_order + 1 WHERE office_id = $1 AND queue_date = $2 RETURNING last_order',
        [ticket.office_id, ticket.queue_date],
      ),
    );
    const [updated] = rowsOf(
      await manager.query(
        `UPDATE queue_tickets SET status = 'WAITING', queue_order = $2, called_at = NULL, called_by = NULL, skip_count = skip_count + 1,
                last_skipped_at = $3, version = version + 1
          WHERE ticket_id = $1 RETURNING ${TICKET_COLUMNS}`,
        [ticketId, order, at],
      ),
    );
    const byTicket = await readActiveServicesByTicketIds(manager, [ticketId]);
    return { ticket: staffTicketDto(updated, at.getTime(), byTicket.get(ticketId) ?? []) };
  });
}

/** Today's tickets of one office that are not served yet, in call order (WAITING) plus the CALLED ones, newest call first. */
export async function readOpenTickets(manager, officeId, queueDate) {
  const rows = await manager.query(
    `SELECT ${TICKET_COLUMNS} FROM queue_tickets WHERE office_id = $1 AND queue_date = $2 AND status IN ('WAITING', 'CALLED')`,
    [officeId, queueDate],
  );
  const called = rows.filter((r) => r.status === QUEUE_STATUS.CALLED).sort((a, b) => new Date(b.called_at) - new Date(a.called_at) || b.seq - a.seq);
  const waiting = sortForCalling(rows.filter((r) => r.status === QUEUE_STATUS.WAITING));
  return { called, waiting };
}

/** Resolves authoritative Core service names by service_id and enforces matching office ownership on the queue board. */
async function enrichServicesFromCore(core, officeId, servicesByTicket) {
  if (!core || typeof core.service !== 'function' || !servicesByTicket.size) return servicesByTicket;
  const serviceIds = new Set();
  for (const list of servicesByTicket.values()) {
    for (const item of list) {
      if (item?.service_id) serviceIds.add(String(item.service_id).toLowerCase());
    }
  }
  if (!serviceIds.size) return servicesByTicket;

  const resolvedMap = new Map();
  await Promise.all(
    [...serviceIds].map(async (serviceId) => {
      try {
        const svc = await core.service(serviceId);
        if (svc) {
          resolvedMap.set(serviceId, {
            serviceName: typeof svc.service_name === 'string' && svc.service_name.trim() ? svc.service_name.trim() : null,
            officeId: svc.office_id ? String(svc.office_id).toLowerCase() : null,
          });
        }
      } catch {
        /* fallback to persisted queue_ticket_services.service_name when Core is unavailable */
      }
    }),
  );

  const normalizedOffice = String(officeId).toLowerCase();
  const enriched = new Map();
  for (const [ticketId, list] of servicesByTicket.entries()) {
    const nextList = [];
    for (const item of list) {
      const id = item?.service_id ? String(item.service_id).toLowerCase() : null;
      const resolved = id ? resolvedMap.get(id) : null;
      if (resolved?.officeId && resolved.officeId !== normalizedOffice) continue;
      nextList.push({
        service_id: item.service_id,
        service_name: resolved?.serviceName || item.service_name,
      });
    }
    enriched.set(ticketId, nextList);
  }
  return enriched;
}

/** The staff queue panel (and the CC040 ticket picker): called tickets, waiting line in call order, plus today's served & cancelled logs. */
export async function getQueueBoard(dataSource, { core = null, now = () => new Date() } = {}, actor, params) {
  const officeId = queueOfficeFor(actor, params?.get?.('office_id') || null);
  const at = now();
  const queueDate = toManilaDate(at);
  const [{ called, waiting }, [{ served }], [{ cancelled: cancelledCount }], cancelledRows, servedRows] = await Promise.all([
    readOpenTickets(dataSource, officeId, queueDate),
    dataSource.query(
      "SELECT count(*)::int AS served FROM queue_tickets WHERE office_id = $1 AND queue_date = $2 AND status = 'SERVED'",
      [officeId, queueDate],
    ),
    dataSource.query(
      "SELECT count(*)::int AS cancelled FROM queue_tickets WHERE office_id = $1 AND queue_date = $2 AND status = 'CANCELLED'",
      [officeId, queueDate],
    ),
    dataSource.query(
      `SELECT ${TICKET_COLUMNS} FROM queue_tickets
        WHERE office_id = $1 AND queue_date = $2 AND status = 'CANCELLED'
        ORDER BY cancelled_at DESC, seq DESC
        LIMIT 50`,
      [officeId, queueDate],
    ),
    dataSource.query(
      `SELECT ${QUALIFIED_TICKET_COLUMNS}
         FROM queue_tickets t
         LEFT JOIN transactions tx ON tx.transaction_id = t.transaction_id
        WHERE t.office_id = $1
          AND t.queue_date = $2
          AND t.status = 'SERVED'
          AND (tx.transaction_id IS NULL OR tx.status = 'COMPLETED')
        ORDER BY t.served_at DESC, t.seq DESC
        LIMIT 30`,
      [officeId, queueDate],
    ),
  ]);
  const rawServicesByTicket = await readActiveServicesByTicketIds(
    dataSource,
    [...called, ...waiting, ...cancelledRows, ...servedRows].map((r) => r.ticket_id),
  );
  const servicesByTicket = await enrichServicesFromCore(core, officeId, rawServicesByTicket);
  const dto = (r) => staffTicketDto(r, at.getTime(), servicesByTicket.get(r.ticket_id) ?? []);
  return {
    office_id: officeId,
    queue_date: queueDate,
    now: at.toISOString(),
    grace_seconds: QUEUE_SKIP_GRACE_MS / 1000,
    called: called.map(dto),
    waiting: waiting.map(dto),
    cancelled: cancelledRows.map(dto),
    served_recent: servedRows.map(dto),
    counts: {
      waiting: waiting.length,
      waiting_priority: waiting.filter((r) => r.lane === LANES.PRIORITY).length,
      called: called.length,
      served,
      cancelled: cancelledCount,
    },
    queue_empty: waiting.length === 0,
  };
}

/**
 * CC059 handoff ("Now serving", spec 8.5): public, read-only snapshot for the waiting-area TV display.
 * - `called`: all tickets currently CALLED or SERVED with an active (IN_PROGRESS / ON_HOLD) transaction today,
 *   paired with counter window labels (assigned counter when linked to a transaction, else configured office counters / Window N).
 * - `waiting`: full waiting queue in priority-first call order (`position`, `ticket_no`, `lane`, `requeued`).
 * - `current`: the most recently called/active ticket number, or `null` when nobody is currently being served.
 * - `next`: up to the first 3 waiting display numbers for backward compatibility.
 * - `counts`: `{ called, waiting, waiting_priority, waiting_regular, served }`.
 * Public-safe only: never includes ticket_id, transaction_id, user IDs, priority_group, or personal data.
 */
export async function readNowServing(manager, officeId, { now = new Date() } = {}) {
  const at = now instanceof Date ? now : new Date(now);
  const queueDate = toManilaDate(at);
  const [openRows, activeCounters, [{ served }]] = await Promise.all([
    manager.query(
      `SELECT t.ticket_no, t.lane, t.status, t.seq, t.queue_order,
              t.called_at, t.served_at, t.skip_count,
              tx.status AS tx_status, c.counter_id AS tx_counter_id, c.label AS counter_label
         FROM queue_tickets t
         LEFT JOIN transactions tx ON tx.transaction_id = t.transaction_id
         LEFT JOIN counters c ON c.counter_id = tx.counter_id
        WHERE t.office_id = $1
          AND t.queue_date = $2
          AND (
            t.status IN ('WAITING', 'CALLED')
            OR (t.status = 'SERVED' AND tx.status IN ('IN_PROGRESS', 'ON_HOLD'))
          )`,
      [officeId, queueDate],
    ),
    manager.query(
      `SELECT counter_id, label
         FROM counters
        WHERE office_id = $1 AND is_active = true
        ORDER BY lower(label) ASC, counter_id ASC`,
      [officeId],
    ),
    manager.query(
      `SELECT count(*)::int AS served
         FROM queue_tickets t
         LEFT JOIN transactions tx ON tx.transaction_id = t.transaction_id
        WHERE t.office_id = $1
          AND t.queue_date = $2
          AND t.status = 'SERVED'
          AND (tx.transaction_id IS NULL OR tx.status = 'COMPLETED')`,
      [officeId, queueDate],
    ),
  ]);

  const servingRows = openRows
    .filter((r) => r.status === QUEUE_STATUS.CALLED || r.status === QUEUE_STATUS.SERVED)
    .sort((a, b) => {
      const aTime = new Date(a.called_at ?? a.served_at).getTime();
      const bTime = new Date(b.called_at ?? b.served_at).getTime();
      return aTime - bTime || Number(a.seq) - Number(b.seq);
    });

  const usedCounterIds = new Set(servingRows.map((r) => r.tx_counter_id).filter(Boolean));
  const usedLabels = new Set(servingRows.map((r) => r.counter_label).filter(Boolean));
  const availableCounters = activeCounters.filter((c) => !usedCounterIds.has(c.counter_id));
  let fallbackNum = 1;

  const called = servingRows.map((r) => {
    let windowLabel = r.counter_label;
    if (!windowLabel) {
      if (availableCounters.length > 0) {
        const counter = availableCounters.shift();
        windowLabel = counter.label;
      } else {
        while (usedLabels.has(`Window ${fallbackNum}`)) fallbackNum += 1;
        windowLabel = `Window ${fallbackNum}`;
        fallbackNum += 1;
      }
      usedLabels.add(windowLabel);
    }
    return {
      ticket_no: r.ticket_no,
      lane: r.lane,
      window_label: windowLabel,
      state: r.status === QUEUE_STATUS.SERVED ? 'IN_PROGRESS' : 'CALLED',
    };
  });

  const waiting = sortForCalling(openRows.filter((r) => r.status === QUEUE_STATUS.WAITING)).map((r, idx) => ({
    position: idx + 1,
    ticket_no: r.ticket_no,
    lane: r.lane,
    requeued: Number(r.skip_count) > 0,
  }));

  let latestRow = null;
  for (const r of servingRows) {
    if (!latestRow) {
      latestRow = r;
      continue;
    }
    const latestMs = new Date(latestRow.called_at ?? latestRow.served_at).getTime();
    const rowMs = new Date(r.called_at ?? r.served_at).getTime();
    if (rowMs > latestMs || (rowMs === latestMs && Number(r.seq) > Number(latestRow.seq))) {
      latestRow = r;
    }
  }

  const waitingPriority = waiting.filter((w) => w.lane === LANES.PRIORITY).length;
  return {
    queue_date: queueDate,
    server_time: at.toISOString(),
    current: latestRow?.ticket_no ?? null,
    next: waiting.slice(0, 3).map((w) => w.ticket_no),
    called,
    waiting,
    counts: {
      called: called.length,
      waiting: waiting.length,
      waiting_priority: waitingPriority,
      waiting_regular: waiting.length - waitingPriority,
      served,
    },
  };
}
