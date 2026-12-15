import { Errors, recordAudit, ROLES, hasGrant, toManilaDate } from 'ccms-shared';
import { assertCompletionReceipt, serviceHasFee } from '../receipts/fee-check.js';
import { kickAnalytics, kickOutbox, kickReceipts } from '../../lib/outbox.js';
import { recordAnalytics } from '../analytics/producer.js';
import { DISAPPROVAL_REASON_MAX, MSG, OUTCOMES, STATUS, SYSTEM_ACTOR } from './constants.js';
import { loadTransactionRow, notFound, rowsOf } from './db.js';
import { toTransactionDto } from './dto.js';
import { assertCanAccess } from './access.js';
import { computeCompliance } from './compliance.js';
import { parseBackdate } from './time.js';
import { requireStaffSwitch } from './switches.js';
import { issueRatingCode } from '../ratings/ratings.js';

/**
 * CC050: the outcome of a complete request. Leaving `outcome` out records no outcome (shown as "Not recorded"), so a client
 * that does not ask for it yet keeps working. DISAPPROVED needs a reason (up to 1,000 characters) and the written-notice tick;
 * GRANTED needs neither and ignores both.
 */
export function parseOutcome(body) {
  const raw = body?.outcome;
  if (raw === undefined || raw === null) return { outcome: null, reason: null, noticeGiven: null };
  if (typeof raw !== 'string' || !OUTCOMES.includes(raw)) throw Errors.validation(MSG.OUTCOME, { outcome: MSG.OUTCOME });
  if (raw === 'GRANTED') return { outcome: raw, reason: null, noticeGiven: null };
  const reason = typeof body.disapproval_reason === 'string' ? body.disapproval_reason.trim() : '';
  if (!reason || reason.length > DISAPPROVAL_REASON_MAX) {
    throw Errors.validation(MSG.DISAPPROVAL_REASON, { disapproval_reason: MSG.DISAPPROVAL_REASON });
  }
  if (body.disapproval_notice_given !== true) {
    throw Errors.validation(MSG.DISAPPROVAL_NOTICE, { disapproval_notice_given: MSG.DISAPPROVAL_NOTICE });
  }
  return { outcome: raw, reason, noticeGiven: true };
}

const statusWord = (status) => status.toLowerCase().replace('_', '-');

/**
 * Step 2 and 3 of CC023: ask Core, then write the result once.
 * Step 2 happens between the two short database transactions, so a slow Core never holds a lock. If Core cannot answer
 * (after its one retry) nothing is written and the result stays empty ("Pending computation"); the compute-pending job tries again.
 * Step 3 only writes WHERE elapsed_working_minutes IS NULL, so the job and a request never write twice.
 * `actor` is the user; for the job pass { system: true } and the entry is recorded with actor_role "system".
 * Returns { computed: true } when this call wrote the result.
 */
export async function computeAndStoreResult(dataSource, core, row, { actor, system = false, ipAddress } = {}) {
  let result;
  try {
    result = await computeCompliance(core, {
      startedAt: row.started_at,
      endedAt: row.ended_at,
      heldMinutes: row.held_minutes,
      officeId: row.office_id,
      days: row.standard_duration_days,
      hours: row.standard_duration_hours,
      minutes: row.standard_duration_minutes,
    });
  } catch (err) {
    console.error(JSON.stringify({ level: 'error', message: 'Compliance could not be computed yet', transaction_id: row.transaction_id, error: err?.message }));
    return { computed: false };
  }

  const written = await dataSource.transaction(async (manager) => {
    const rows = rowsOf(
      await manager.query(
        `UPDATE transactions SET elapsed_working_minutes = $1, is_compliant = $2, variance_minutes = $3, version = version + 1
          WHERE transaction_id = $4 AND status = 'COMPLETED' AND elapsed_working_minutes IS NULL RETURNING transaction_id`,
        [result.elapsed, result.isCompliant, result.variance, row.transaction_id],
      ),
    );
    if (!rows[0]) return false;
    // TT2: the snapshot is read back from the updated row inside this transaction (never the stale pre-computation row).
    await recordAnalytics(manager, row.transaction_id, 'TRANSACTION_RESULT_COMPUTED');
    await recordAudit(manager, {
      ...(system ? SYSTEM_ACTOR : { actor }),
      action: 'TRANSACTION_RESULT_COMPUTED',
      entityType: 'transaction',
      entityId: row.transaction_id,
      entityName: row.tracking_no,
      officeId: row.office_id,
      after: { elapsed_working_minutes: result.elapsed, is_compliant: result.isCompliant, variance_minutes: result.variance },
      ipAddress,
    });
    return true;
  });
  if (written) {
    kickOutbox();
    kickAnalytics();
  }
  return { computed: written };
}

/**
 * CC023 Complete a transaction.
 *   Step 1 (database transaction 1): IN_PROGRESS -> COMPLETED with ended_at = the click (server time), guarded by the status,
 *          so a second click, or a cancel at the same moment, gets 409 with the current status. Audited TRANSACTION_COMPLETED.
 *   Step 2/3: computeAndStoreResult. A later compliance/calendar failure leaves the saved end time with a null result.
 *   The initial fee lookup must succeed before Step 1. A later compliance/calendar failure leaves only the result pending.
 * CC026: { ended_at, backdate_reason } records an end time entered by the user (after the fact), which flags the entry.
 * CC024: a transaction with a client email is marked receipt PENDING in step 1 and the email is tried after the response.
 */
export async function completeTransaction(dataSource, { core, now = () => new Date() }, user, id, body, { ipAddress } = {}) {
  const existing = await loadTransactionRow(dataSource, id);
  if (!existing) throw notFound();
  assertCanAccess(user, existing);

  const decision = parseOutcome(body);
  const requestTime = now();
  // Already-completed history is grandfathered. Core is checked before acquiring a database lock.
  const hasFee = existing.status === STATUS.IN_PROGRESS ? await serviceHasFee(core, existing.service_id, toManilaDate(requestTime)) : undefined;
  const backdate = parseBackdate(body ?? {}, { now: requestTime, storedStart: existing.started_at, allowStart: false });
  const endedAt = backdate.endedAt ?? requestTime;
  const backdated = backdate.endedAt !== null;
  if (backdated && !(user.role === ROLES.OFFICE_STAFF && await hasGrant(user, 'RECORD_PAST_TRANSACTIONS'))) await requireStaffSwitch(user, 'STAFF_BACKDATE'); // CC056; S8-52: the granted permission replaces the switch

  const completed = await dataSource.transaction(async (manager) => {
    const [locked] = await manager.query('SELECT status FROM transactions WHERE transaction_id = $1 FOR UPDATE', [id]);
    if (locked?.status === STATUS.IN_PROGRESS) await assertCompletionReceipt(manager, id, hasFee);
    const rows = rowsOf(
      await manager.query(
        `UPDATE transactions
            SET status = 'COMPLETED', ended_at = $1, ended_by = $2, version = version + 1,
                is_backdated = is_backdated OR $3::boolean,
                backdate_reason = CASE WHEN $3::boolean THEN COALESCE(backdate_reason || E'\\n', '') || $4::text ELSE backdate_reason END,
                receipt_email_status = CASE WHEN client_email IS NOT NULL THEN 'PENDING' ELSE receipt_email_status END,
                outcome = $6, disapproval_reason = $7, disapproval_notice_given = $8
          WHERE transaction_id = $5 AND status = 'IN_PROGRESS' AND started_at < $1
          RETURNING *`,
        [endedAt, user.id, backdated, backdate.backdateReason, id, decision.outcome, decision.reason, decision.noticeGiven],
      ),
    );
    if (!rows[0]) return null;
    await recordAnalytics(manager, id, 'TRANSACTION_COMPLETED');
    await issueRatingCode(manager, rows[0]); // CC057: never include the secret code in the audit event
    await recordAudit(manager, { actor: user, action: 'RATING_CODE_ISSUED', entityType: 'transaction', entityId: id,
      entityName: rows[0].tracking_no, officeId: rows[0].office_id,
      before: { status: STATUS.IN_PROGRESS }, after: { status: STATUS.COMPLETED }, ipAddress });
    await recordAudit(manager, {
      actor: user,
      action: 'TRANSACTION_COMPLETED',
      entityType: 'transaction',
      entityId: id,
      entityName: rows[0].tracking_no,
      officeId: rows[0].office_id,
      before: { status: STATUS.IN_PROGRESS },
      // The outcome is recorded; the disapproval reason text is not (TEAM DEFAULT: reasons stay out of the audit log).
      after: { status: STATUS.COMPLETED, ended_at: endedAt.toISOString(), ...(decision.outcome ? { outcome: decision.outcome } : {}) },
      ipAddress,
    });
    if (backdated) {
      await recordAudit(manager, {
        actor: user,
        action: 'TRANSACTION_BACKDATED',
        entityType: 'transaction',
        entityId: id,
        entityName: rows[0].tracking_no,
        officeId: rows[0].office_id,
        after: { field: 'ended_at', value: endedAt.toISOString(), reason: backdate.backdateReason },
        ipAddress,
      });
    }
    return rows[0];
  });

  if (!completed) {
    const current = await loadTransactionRow(dataSource, id);
    if (!current) throw notFound();
    if (current.status === STATUS.IN_PROGRESS) {
      // Still in progress: the only guard left is the time order (a clock that runs behind the start).
      throw Errors.validation(MSG.END_AFTER_START, { ended_at: MSG.END_AFTER_START });
    }
    const message = current.status === STATUS.ON_HOLD ? MSG.RESUME_FIRST : `This transaction is already ${statusWord(current.status)}`;
    throw Errors.conflict(message, 'INVALID_STATE', { status: current.status });
  }
  kickOutbox();
  kickAnalytics();

  await computeAndStoreResult(dataSource, core, completed, { actor: user, ipAddress });
  if (completed.client_email) kickReceipts();
  return toTransactionDto(await loadTransactionRow(dataSource, id));
}
