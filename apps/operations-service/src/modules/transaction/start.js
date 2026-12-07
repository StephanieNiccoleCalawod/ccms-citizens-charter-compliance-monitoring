import { randomUUID } from 'node:crypto';
import { Errors, assertOfficeAccess, isUniqueViolation, isUuid, readAllowedClientTypes, recordAudit, toManilaDate, ROLES, hasGrant } from 'ccms-shared';
import { kickAcknowledgements, kickAnalytics, kickOutbox, kickReceipts } from '../../lib/outbox.js';
import { parseRegistryChoice, resolveRegistryChoice } from '../registry/lookup.js';
import { QUEUE_LINK_MESSAGES, lockTicketForStart, markTicketServed, parseQueueTicketChoice } from '../queue/link.js';
import { queueAcknowledgement } from './acknowledgement.js';
import { recordAnalytics } from '../analytics/producer.js';
import { CoreRejectedError, CoreUnavailableError } from './core-client.js';
import { CLIENT_TYPES, MSG, STATUS } from './constants.js';
import { assertWorkingTimeOrConfirmed } from './working-time.js';
import { loadTransactionRow, rowsOf } from './db.js';
import { toTransactionDto } from './dto.js';
import { computeAndStoreResult } from './complete.js';
import { readSettingsRow } from './settings.js';
import { parseBackdate, usDate } from './time.js';
import { requireStaffSwitch } from './switches.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Validates the body of POST /transactions (CC021; CC026 adds started_at, ended_at and backdate_reason).
 * Collects every problem by field name and throws one 400.
 */
export function parseStartInput(body, { now, requireEmail = false }) {
  const details = {};
  const serviceId = typeof body.service_id === 'string' ? body.service_id.trim() : '';
  if (!isUuid(serviceId)) details.service_id = MSG.CHOOSE_SERVICE;
  if (!CLIENT_TYPES.includes(body.client_type)) details.client_type = MSG.CLIENT_TYPE;

  let clientReference = null;
  if (body.client_reference !== undefined && body.client_reference !== null) {
    if (typeof body.client_reference !== 'string') details.client_reference = 'Client reference must be text';
    else if (body.client_reference.trim().length > 100) details.client_reference = 'Client reference must be 100 characters or fewer';
    else clientReference = body.client_reference.trim() || null;
  }
  let clientEmail = null;
  if (body.client_email !== undefined && body.client_email !== null) {
    const email = typeof body.client_email === 'string' ? body.client_email.trim() : null;
    if (email === null || email.length > 254 || (email !== '' && !EMAIL_RE.test(email))) details.client_email = MSG.EMAIL;
    else clientEmail = email || null;
  }
  // "Client has no email": the staff member's explicit statement that the client gave none. Nothing is stored for it: no email on the row
  // already means "no email" (the slip is printed and no receipt mail is sent). With requireEmail, one of the two must be given.
  let clientHasNoEmail = false;
  if (body.client_has_no_email !== undefined && body.client_has_no_email !== null) {
    if (typeof body.client_has_no_email !== 'boolean') details.client_has_no_email = MSG.NO_EMAIL_FLAG;
    else clientHasNoEmail = body.client_has_no_email;
  }
  if (clientHasNoEmail && clientEmail) details.client_has_no_email = MSG.EMAIL_AND_NONE;
  else if (requireEmail && !clientEmail && !clientHasNoEmail && !details.client_email) details.client_email = MSG.EMAIL_OR_NONE;
  if (body.requirements_confirmed !== true) details.requirements_confirmed = MSG.REQUIREMENTS;

  let counterId = null;
  if (body.counter_id !== undefined && body.counter_id !== null && body.counter_id !== '') {
    if (typeof body.counter_id === 'string' && isUuid(body.counter_id.trim())) counterId = body.counter_id.trim();
    else details.counter_id = MSG.COUNTER;
  }

  let backdate = { startedAt: null, endedAt: null, backdateReason: null };
  try {
    backdate = parseBackdate(body, { now });
  } catch (err) {
    Object.assign(details, err.details ?? {});
  }
  // CC044: the registry choice of a Student or Alumni client (re-checked against the registry by the server later).
  const registry = CLIENT_TYPES.includes(body.client_type) ? parseRegistryChoice(body, body.client_type, details) : null;
  // CC040: an optional queue ticket (its stable id); re-checked against the office, the date and its state in the database transaction.
  const queueTicketId = parseQueueTicketChoice(body, details);
  if (Object.keys(details).length) throw Errors.validation('Please correct the highlighted fields', details);
  // CC051: only an explicit true counts. Accepted as confirmOutsideHours (the spec) or confirm_outside_hours.
  const confirmOutsideHours = body.confirmOutsideHours === true || body.confirm_outside_hours === true;
  return { serviceId, clientType: body.client_type, clientReference, clientEmail, clientHasNoEmail, counterId, confirmOutsideHours, registry, queueTicketId, ...backdate };
}

/** Looks the standard in force up in Core (one retry inside the client) and turns Core's answers into Operations errors. */
async function lookUpStandard(core, serviceId, asOf, { backdated }) {
  try {
    return await core.standardAsOf(serviceId, asOf);
  } catch (err) {
    if (err instanceof CoreUnavailableError) throw Errors.unavailable(MSG.CATALOGUE_DOWN, 'CATALOGUE_UNAVAILABLE');
    if (err instanceof CoreRejectedError) {
      if (err.code === 'SERVICE_NOT_FOUND' || (err.status === 404 && err.code !== 'STANDARD_NOT_FOUND')) throw Errors.notFound('Service not found', 'SERVICE_NOT_FOUND');
      if (err.code === 'SERVICE_INACTIVE') throw Errors.conflict('Service inactive', 'SERVICE_INACTIVE');
      if (err.code === 'STANDARD_NOT_FOUND') {
        const message = backdated ? `No standard was in force for this service on ${usDate(asOf)}` : MSG.NO_STANDARD_TODAY;
        throw Errors.conflict(message, 'STANDARD_NOT_IN_FORCE');
      }
      throw Errors.unavailable(MSG.CATALOGUE_DOWN, 'CATALOGUE_UNAVAILABLE');
    }
    throw err;
  }
}

/**
 * CC047: the client type must be one the service allows, by the authoritative Core answer. An older Core that does not send
 * the field yet means all four (rolling deployment); a malformed list fails closed (503), never "everyone".
 * Runs before any write, audit or mail.
 */
export function assertClientTypeAllowed(standard, clientType) {
  const allowed = readAllowedClientTypes(standard.allowed_client_types);
  if (allowed.error) throw Errors.unavailable(MSG.CATALOGUE_DOWN, 'CATALOGUE_UNAVAILABLE');
  if (!allowed.value.includes(clientType)) {
    const message = 'This service is not available to this client type';
    throw Errors.badRequest(message, { client_type: message, allowed_client_types: allowed.value }, 'CLIENT_TYPE_NOT_ALLOWED');
  }
  return allowed.value;
}

function trackingNo(officeCode, manilaDate, sequence) {
  return `${officeCode}-${manilaDate.replaceAll('-', '')}-${String(sequence).padStart(4, '0')}`;
}

function mapUnique(err) {
  if (isUniqueViolation(err, 'transactions_one_open_per_staff_uq')) return Errors.conflict(MSG.OPEN_EXISTS, 'OPEN_TRANSACTION_EXISTS');
  if (isUniqueViolation(err, 'transactions_one_open_per_counter_uq')) return Errors.conflict(MSG.COUNTER_BUSY, 'COUNTER_BUSY');
  // CC040 backstop (the ticket row lock normally refuses the second claim first).
  if (isUniqueViolation(err, 'transactions_queue_ticket_uq') || isUniqueViolation(err, 'queue_tickets_transaction_uq')) {
    return Errors.conflict(QUEUE_LINK_MESSAGES.used, 'QUEUE_TICKET_USED', { queue_ticket_id: QUEUE_LINK_MESSAGES.used });
  }
  return null;
}

/** The starter's labels from Identity, or both empty. Whatever the client does (even throws), a Start goes on. */
async function lookUpStarter(identity, accountId) {
  const none = { name: null, position: null };
  if (!identity) return none;
  try {
    const found = await identity.starterOf(accountId);
    return { name: typeof found?.name === 'string' && found.name ? found.name : null, position: typeof found?.position === 'string' && found.position ? found.position : null };
  } catch {
    return none;
  }
}

/**
 * CC021 Start a transaction (and CC026 when started_at / ended_at are supplied).
 *
 *  1. validate the body (400, nothing else happens);
 *  2. read the settings; ask Core for the standard in force on the Manila date of the start (one retry; if Core cannot
 *     be reached the start is blocked with 503 and nothing is saved, B13);
 *  3. check the office (Office Head / Staff: their own office, else 403);
 *  4. in ONE database transaction: take the next tracking number of that office and Manila date, copy the service,
 *     office, classification and the standard onto the new row, and write the audit event. A failure rolls back the
 *     number as well. started_at is the server time of the request unless the user supplied it.
 * The one-open rules are enforced by two partial unique indexes: one per staff account, one per counter.
 */
export async function startTransaction(dataSource, { core, identity = null, now = () => new Date() }, user, body, { ipAddress } = {}) {
  const requestTime = now();
  // CLIENT_EMAIL_REQUIRED=enabled: the client's email or "Client has no email" must be given (#12). Off until the screen sends the tick.
  const input = parseStartInput(body, { now: requestTime, requireEmail: process.env.CLIENT_EMAIL_REQUIRED === 'enabled' });
  const backdated = input.startedAt !== null;
  if (backdated && !(user.role === ROLES.OFFICE_STAFF && await hasGrant(user, 'RECORD_PAST_TRANSACTIONS'))) await requireStaffSwitch(user, 'STAFF_BACKDATE'); // CC056; S8-52: the granted permission replaces the switch
  const startedAt = input.startedAt ?? requestTime;
  const manilaDate = toManilaDate(startedAt);

  const settings = await readSettingsRow(dataSource);
  if (settings.counters_enabled && !input.counterId) {
    throw Errors.validation(MSG.COUNTER, { counter_id: MSG.COUNTER });
  }

  const standard = await lookUpStandard(core, input.serviceId, manilaDate, { backdated });
  assertOfficeAccess(user, standard.office_id);
  assertClientTypeAllowed(standard, input.clientType);

  // CC044: resolved by the server against the current registry and the Manila date of the submission, before any lock.
  const registry = await resolveRegistryChoice(dataSource, input.clientType, input.registry, { today: toManilaDate(requestTime) });
  // A valid match fills only an empty email; an email typed by the user always wins.
  const clientEmail = input.clientEmail ?? registry.email ?? null;

  // CC051: a Start outside working time needs a confirmation and is flagged; a backdated entry is never flagged.
  const startedOutsideHours = backdated ? false : await assertWorkingTimeOrConfirmed(core, { officeId: standard.office_id, at: requestTime, confirmed: input.confirmOutsideHours });

  // CC046: the starter's position and display name, asked before the database transaction so a slow Identity never holds a
  // lock. Identity down, slow, misconfigured or answering badly = both empty; the start is never blocked.
  const { position: startedByPosition, name: startedByName } = await lookUpStarter(identity, user.id);

  const transactionId = randomUUID();
  const completed = input.endedAt !== null;
  try {
    await dataSource.transaction(async (manager) => {
      let counterId = null;
      if (settings.counters_enabled) {
        const counters = await manager.query('SELECT counter_id, office_id, is_active FROM counters WHERE counter_id = $1', [input.counterId]);
        const counter = counters[0];
        if (!counter || !counter.is_active || String(counter.office_id) !== String(standard.office_id)) {
          throw Errors.validation(MSG.COUNTER, { counter_id: MSG.COUNTER });
        }
        counterId = counter.counter_id;
      }

      // CC040: claim the chosen ticket under its row lock and measure issue -> Start (null when no ticket was chosen).
      const queue = input.queueTicketId
        ? await lockTicketForStart(manager, { ticketId: input.queueTicketId, officeId: standard.office_id, startedAt, requestTime })
        : null;

      const [{ last_seq: sequence }] = rowsOf(
        await manager.query(
          `INSERT INTO tracking_sequences (office_id, seq_date, last_seq) VALUES ($1, $2, 1)
           ON CONFLICT (office_id, seq_date) DO UPDATE SET last_seq = tracking_sequences.last_seq + 1
           RETURNING last_seq`,
          [standard.office_id, manilaDate],
        ),
      );
      const number = trackingNo(standard.office_code, manilaDate, sequence);

      await manager.query(
        `INSERT INTO transactions (
           transaction_id, tracking_no, service_id, service_code, service_name, office_id, office_code, service_classification,
           standard_id, standard_duration_days, standard_duration_hours, standard_duration_minutes, counter_id, client_type,
           client_reference, client_email, started_at, started_by, ended_at, ended_by, status, is_backdated, backdate_reason,
            receipt_email_status, office_name, started_by_position, started_by_name, started_outside_hours,
            registry_student_number, registry_status, registry_miss_reason, registry_miss_note, queue_ticket_id, queue_wait_minutes)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33,$34)`,
        [
          transactionId, number, input.serviceId, standard.service_code, standard.service_name, standard.office_id, standard.office_code,
          standard.classification, standard.standard_id, standard.duration_days, standard.duration_hours, standard.duration_minutes,
          counterId, input.clientType, input.clientReference, clientEmail, startedAt, user.id,
          completed ? input.endedAt : null, completed ? user.id : null,
          completed ? STATUS.COMPLETED : STATUS.IN_PROGRESS, backdated, input.backdateReason,
          completed && clientEmail ? 'PENDING' : 'NONE',
          standard.office_name, startedByPosition, startedByName, startedOutsideHours,
          registry.studentNumber, registry.status, registry.reason, registry.note,
          queue?.ticketId ?? null, queue?.waitMinutes ?? null,
        ],
      );
      if (queue) await markTicketServed(manager, { ticketId: queue.ticketId, transactionId, servedAt: requestTime });

      // The audit trail never carries the citizen's email or reference (personal data).
      await recordAudit(manager, {
        actor: user,
        action: 'TRANSACTION_STARTED',
        entityType: 'transaction',
        entityId: transactionId,
        entityName: number,
        officeId: standard.office_id,
        after: {
          tracking_no: number,
          service_id: input.serviceId,
          service_code: standard.service_code,
          standard_id: standard.standard_id,
          standard_duration_days: standard.duration_days,
          standard_duration_hours: standard.duration_hours,
          standard_duration_minutes: standard.duration_minutes,
          client_type: input.clientType,
          counter_id: counterId,
          requirements_confirmed: true,
          started_outside_hours: startedOutsideHours,
          // CC044: status and reason CODE only; never the student number, name, email or note.
          registry_status: registry.status,
          registry_miss_reason: registry.reason,
          // CC040: the display number and the measured wait (no personal data: the queue holds none).
          queue_ticket_no: queue?.ticketNo ?? null,
          queue_wait_minutes: queue?.waitMinutes ?? null,
        },
        ipAddress,
      });
      // CC049: the acknowledgement email is queued with the Start itself, only when there is an email to send it to.
      if (clientEmail) await queueAcknowledgement(manager, transactionId);
      if (backdated) {
        await recordAudit(manager, {
          actor: user,
          action: 'TRANSACTION_BACKDATED',
          entityType: 'transaction',
          entityId: transactionId,
          entityName: number,
          officeId: standard.office_id,
          after: { field: 'started_at', value: startedAt.toISOString(), reason: input.backdateReason },
          ipAddress,
        });
      }
      // TT2: one analytics snapshot per state the row passes through in this database transaction. A start that is
      // recorded already completed (CC026) emits STARTED (version 1) and COMPLETED (version 2); both carry the row as
      // stored (status COMPLETED), so the higher version is the final snapshot and nothing is reinterpreted.
      await recordAnalytics(manager, transactionId, 'TRANSACTION_STARTED');
      if (completed) await recordAnalytics(manager, transactionId, 'TRANSACTION_COMPLETED');
      if (completed) {
        await recordAudit(manager, {
          actor: user,
          action: 'TRANSACTION_BACKDATED',
          entityType: 'transaction',
          entityId: transactionId,
          entityName: number,
          officeId: standard.office_id,
          after: { field: 'ended_at', value: input.endedAt.toISOString(), reason: input.backdateReason },
          ipAddress,
        });
        await recordAudit(manager, {
          actor: user,
          action: 'TRANSACTION_COMPLETED',
          entityType: 'transaction',
          entityId: transactionId,
          entityName: number,
          officeId: standard.office_id,
          before: { status: STATUS.IN_PROGRESS },
          after: { status: STATUS.COMPLETED, ended_at: input.endedAt.toISOString() },
          ipAddress,
        });
      }
    });
  } catch (err) {
    throw mapUnique(err) ?? err;
  }
  kickOutbox();
  kickAnalytics();
  if (clientEmail) kickAcknowledgements();

  if (completed) {
    // Recorded after the fact in one call: work out the result right away (Core down: it stays pending for the job).
    const row = await loadTransactionRow(dataSource, transactionId);
    await computeAndStoreResult(dataSource, core, row, { actor: user, ipAddress });
    if (clientEmail) kickReceipts();
  }
  return toTransactionDto(await loadTransactionRow(dataSource, transactionId));
}
