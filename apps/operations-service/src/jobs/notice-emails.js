import { NOTICE_TYPES, OPERATIONS_NOTICE_TYPES, SAFE_RETRY_WINDOW_MS, createIdempotentMailTransport } from 'ccms-shared';
import { getDb } from '../lib/data-source.js';
import { createMailer, mailerConfig } from '../lib/mailer.js';
import { createIdentityClient } from '../modules/transaction/identity-client.js';
import { canNotify, deliveryStatus, frontendOrigin, scanOffice } from '../modules/notifications/notice-scan.js';

const RETRY_MS = 15 * 60_000;
const LEASE_MS = 2 * 60_000;
const MAX_ATTEMPTS = 5;
const rowsOf = (result) => Array.isArray(result[0]) ? result[0] : result;

export function noticeTransport(env) {
  const provider = env.NOTICE_EMAIL_PROVIDER ?? 'smtp';
  if (provider === 'smtp') return { ...createMailer(mailerConfig(env)), provider };
  return createIdempotentMailTransport({ provider, apiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM });
}

// A short atomic lease, committed BEFORE I/O. A crashed sender must not let another
// SMTP worker blindly send the same message after a lost acceptance response.
async function attempt(db, row, { identity, transport, now }) {
  const id = row.notice_email_id;
  const [claimed] = rowsOf(await db.query(`UPDATE notice_emails SET next_retry_at=$3
    WHERE notice_email_id=$1 AND status='PENDING' AND next_retry_at <= $2
    RETURNING *`, [id, now, new Date(now.getTime() + LEASE_MS)]));
  if (!claimed) return 'busy';
  const finish = async (status, code = null) => {
    await db.query(`UPDATE notice_emails SET status=$2, last_error_code=$3,
      sent_at=CASE WHEN $2='SENT' THEN $4::timestamptz END, next_retry_at=$5
      WHERE notice_email_id=$1 AND status='PENDING' AND next_retry_at=$6`,
    [id, status, code, now, status === 'PENDING' ? new Date(now.getTime() + RETRY_MS) : null, claimed.next_retry_at]);
    return status;
  };
  if (claimed.provider && claimed.provider !== transport.provider) return finish('FAILED', 'PROVIDER_CHANGED');
  if (claimed.last_error_code === 'SEND_STARTED' && claimed.provider === 'smtp') return finish('FAILED', 'SMTP_UNCERTAIN');
  if (claimed.attempts >= MAX_ATTEMPTS) return finish('FAILED', 'ATTEMPTS_EXHAUSTED');
  if (claimed.provider === 'resend' && now - claimed.first_attempt_at >= SAFE_RETRY_WINDOW_MS) {
    return finish('FAILED', 'DEDUPE_WINDOW_EXPIRED');
  }

  let person;
  try {
    [person] = await identity.notificationRecipients({ accountId: claimed.recipient_account_id });
  } catch {
    return finish('PENDING', 'IDENTITY_UNAVAILABLE');
  }
  const [current] = await db.query(`SELECT t.started_by FROM notice_conditions c
    LEFT JOIN transactions t ON t.transaction_id=$3 AND t.office_id=c.office_id AND t.status IN ('IN_PROGRESS','ON_HOLD')
    WHERE c.office_id=$1 AND c.active AND c.condition_key || ':' || c.occurrence=$2
      AND ($3::uuid IS NULL OR t.transaction_id IS NOT NULL)`, [claimed.office_id, claimed.notice_key, claimed.transaction_id]);
  if (!current) return finish('FAILED', 'CLEARED');
  if (person?.account_id !== claimed.recipient_account_id ||
      !canNotify(person, claimed.office_id, claimed.transaction_id, current.started_by)) return finish('FAILED', 'NOT_ELIGIBLE');
  const status = deliveryStatus(person, claimed.notice_type);
  if (status !== 'PENDING') return finish(status);

  const started = rowsOf(await db.query(`UPDATE notice_emails SET attempts=attempts+1, provider=$2,
    first_attempt_at=COALESCE(first_attempt_at,$3), last_attempt_at=$3, last_error_code='SEND_STARTED'
    WHERE notice_email_id=$1 AND status='PENDING' AND next_retry_at=$4 RETURNING attempts`,
  [id, transport.provider, now, claimed.next_retry_at]));
  if (!started.length) return 'busy';
  try {
    await transport.send({
      to: person.email, subject: claimed.subject, text: claimed.body,
      idempotencyKey: `operations-notice:${id}`, messageId: `<notice-${id}@ccms>`,
    });
  } catch (error) {
    if (error.deliveryUncertain) return finish('FAILED', 'SMTP_UNCERTAIN');
    const retry = error.retryable !== false && started[0].attempts < MAX_ATTEMPTS;
    return finish(retry ? 'PENDING' : 'FAILED', 'DELIVERY_FAILED');
  }
  // A DB failure here must preserve SEND_STARTED, not turn a successful send into a normal retry.
  return finish('SENT');
}

export async function runNoticeEmails({
  env = process.env, db, now, identity = createIdentityClient(),
  transport, readRisk, limit = 50,
} = {}) {
  const phase = env.NOTICE_EMAIL_PHASE;
  if (!['phase1', 'all'].includes(phase)) return { disabled: true };
  transport ??= noticeTransport(env);
  if (!transport.configured || !env.PUBLIC_BASE_URL) return { not_configured: true };
  const origin = frontendOrigin(env.PUBLIC_BASE_URL);
  db ??= await getDb();
  // Keep individual leases relative to the actual claim, even after a slow campus scan.
  const scanTime = now ?? new Date();
  const summary = { scanned: 0, queued: 0, sent: 0, skipped: 0, failed: 0, pending: 0, errors: 0 };
  const offices = await db.query(`SELECT DISTINCT office_id FROM transactions WHERE status IN ('IN_PROGRESS','ON_HOLD')
    UNION SELECT office_id FROM notice_conditions WHERE active ORDER BY office_id`);
  const scanned = [];
  for (const { office_id: officeId } of offices) {
    try {
      const queued = await scanOffice(db, officeId, { now: scanTime, identity, readRisk, phase, origin });
      if (queued === null) { summary.skipped++; continue; }
      summary.queued += queued;
      scanned.push(officeId);
    } catch {
      // Isolate a failed office without logging identity responses or provider messages.
      summary.errors++;
    }
  }
  summary.scanned = scanned.length;
  if (!scanned.length) return summary;
  const types = phase === 'all' ? OPERATIONS_NOTICE_TYPES : [NOTICE_TYPES.OVERDUE, NOTICE_TYPES.TIME_80];
  const due = await db.query(`SELECT notice_email_id FROM notice_emails
    WHERE status='PENDING' AND next_retry_at <= $1 AND office_id=ANY($2::uuid[]) AND notice_type=ANY($3::text[])
    ORDER BY next_retry_at, notice_email_id LIMIT $4`, [scanTime, scanned, types, limit]);
  for (let i = 0; i < due.length; i += 5) {
    await Promise.all(due.slice(i, i + 5).map(async (row) => {
      try {
        const result = await attempt(db, row, { identity, transport, now: now ?? new Date() });
        if (result === 'SENT') summary.sent++;
        else if (result === 'PENDING') summary.pending++;
        else if (result === 'FAILED') summary.failed++;
        else summary.skipped++;
      } catch { summary.errors++; }
    }));
  }
  return summary;
}
