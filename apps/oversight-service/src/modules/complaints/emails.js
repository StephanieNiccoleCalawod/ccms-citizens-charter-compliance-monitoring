import { createHash, randomUUID } from 'node:crypto';
import { SAFE_RETRY_WINDOW_MS, TransportError, createIdempotentMailTransport, idempotentMailConfig, toManilaDate } from 'ccms-shared';
import { getMailer } from '../../lib/mailer.js';

// DEF-10 E: the complaint emails (received, acknowledged, resolved), queued in complaint_emails and sent through the same idempotent
// transport Operations uses for acknowledgements (Resend, one stable key per complaint and kind, ccms-shared/idempotent-mail).
// A failed email NEVER blocks a filing, an acknowledgement or a resolution: the row stays PENDING and the cron job retries it, and the
// result (SENT, PENDING, FAILED, NO_ADDRESS) is kept so the Office Head and Super Admin can see "The citizen could not be emailed."
// The recipient is read from the complaint at send time (never copied, never a typed-in address). The reply text is NEVER in an email.
// Nothing here writes a reference to a log: errors are stored and logged as short codes only.
export const EMAIL_KINDS = Object.freeze(['RECEIVED', 'ACKNOWLEDGED', 'RESOLVED']);
export const MAX_ATTEMPTS = 5;
const LEASE_MS = 2 * 60_000; // a claimed row is not claimed again by another worker for this long
const RETRY_AFTER_MS = 15 * 60_000;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const rowsOf = (result) => (Array.isArray(result) && Array.isArray(result[0]) ? result[0] : result);
const writtenDate = (value) => {
  const day = value ? toManilaDate(value) : '';
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? `${MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8, 10))}, ${day.slice(0, 4)}` : '';
};
const NEW_FORMAT = /^CMP-\d{8}(?:-[A-HJKMNP-Z2-9]{4}){4}$/;

/** The address of the public status page, from PUBLIC_SITE_URL. The reference goes after # so browsers never send it to a server. */
export function statusLink(reference, env = process.env) {
  const base = String(env.PUBLIC_SITE_URL ?? '').trim().replace(/\/+$/, '');
  return base ? `${base}/complaint/status#ref=${reference}` : null;
}

const FOOT = 'This is an automatic message. Please do not reply.';

/** Subject and plain text of one email. Plain text, no name beyond a greeting, never the reply. */
export function composeEmail(kind, { reference, dueAt = null }, env = process.env) {
  const link = statusLink(reference, env);
  if (kind === 'RECEIVED') {
    return {
      subject: `Your CCMS complaint ${reference}`,
      text: `Your complaint has been received.\n\nReference number: ${reference}\n\nKeep this number. It is the only way to check this complaint online, and it usually cannot be recovered. You can check the status of your complaint at any time on the CCMS website, without signing in.${link ? `\n\nCheck the status: ${link}` : ''}\n\n${FOOT}`,
    };
  }
  if (kind === 'ACKNOWLEDGED') {
    const due = writtenDate(dueAt);
    return {
      subject: `Your complaint ${reference} was acknowledged`,
      text: `Your complaint ${reference} was acknowledged by the office.${due ? `\n\nThe office should reply by ${due}.` : ''}${link ? `\n\nCheck the status: ${link}` : ''}\n\n${FOOT}`,
    };
  }
  if (kind === 'RESOLVED') {
    // Only a new-format reference unlocks the reply on the status page; an old 6-character one shows the status only.
    const opens = NEW_FORMAT.test(reference);
    return {
      subject: `Your complaint ${reference} was resolved`,
      text: `Your complaint ${reference} was resolved.\n\n${opens ? `${link ? `Read the office's reply here: ${link}` : 'Open the complaint status page on the CCMS website and enter your reference number to read the office’s reply.'}\n\nFor your privacy, the reply is not written in this email.` : `${link ? `Check the status: ${link}` : 'You can check the status on the CCMS website.'}`}\n\n${FOOT}`,
    };
  }
  throw new Error('Unknown complaint email kind');
}

/** Recovery email (DEF-10 D): the references filed with this address, as secure links. `items` = [{ reference }]. */
export function composeRecoveryEmail(items, env = process.env) {
  const lines = items.map((item) => (statusLink(item.reference, env) ? `${item.reference}\n${statusLink(item.reference, env)}` : item.reference));
  return {
    subject: 'Your CCMS complaint reference numbers',
    text: `You asked us to send the reference numbers of the complaints filed with this email address.\n\n${lines.join('\n\n')}\n\nIf you did not ask for this, you can ignore this message.\n\n${FOOT}`,
  };
}

/** The env the transport is built from. SMTP_HOST smtp.resend.com with SMTP_PASS (the Resend key) turns the Resend HTTP sender on, so one set of values serves both. */
export function complaintMailEnv(env = process.env) {
  const resendHost = /(^|\.)resend\.com$/i.test(String(env.SMTP_HOST ?? '').trim());
  return {
    ...env,
    ACK_EMAIL_PROVIDER: env.ACK_EMAIL_PROVIDER || (resendHost ? 'resend' : ''),
    RESEND_API_KEY: env.RESEND_API_KEY || (resendHost ? env.SMTP_PASS : ''),
    ACK_EMAIL_FROM: env.ACK_EMAIL_FROM || env.EMAIL_FROM || '',
  };
}

/** An old-style mailer { configured, send({ to, subject, text }) } as a transport. SMTP has no idempotency, so a retry after a lost reply could send twice. */
export function smtpTransport(mailer) {
  return {
    configured: Boolean(mailer?.configured),
    provider: 'smtp',
    idempotent: false,
    async send({ to, subject, text }) {
      try {
        await mailer.send({ to, subject, text });
        return { providerMessageId: null };
      } catch (err) {
        const code = Number.isInteger(err?.code) ? err.code : null;
        throw new TransportError(code ? `SMTP_${code}` : 'SMTP', 'The mail server did not take the message', { retryable: !(code >= 500 && code < 600) });
      }
    },
  };
}

/** Resend over HTTP with an idempotency key when configured; otherwise the SMTP mailer; otherwise not configured (rows stay PENDING). */
export function getComplaintTransport(env = process.env) {
  const idempotent = createIdempotentMailTransport(idempotentMailConfig(complaintMailEnv(env)));
  if (idempotent.configured) return { ...idempotent, idempotent: true, send: idempotent.send };
  const smtp = smtpTransport(getMailer());
  return smtp.configured ? smtp : { configured: false, idempotent: true, async send() { throw new TransportError('NOT_CONFIGURED', 'Not configured', { retryable: true }); } };
}

export const emailKey = (complaintId, kind) => `complaint:${complaintId}:${kind}`;

/** Queues one email. Run it in the same transaction as the status change. A complaint without an address is stored as NO_ADDRESS (nothing to send). */
export async function queueEmail(db, complaint, kind, { now = new Date(), env = process.env } = {}) {
  const { subject, text } = composeEmail(kind, { reference: complaint.reference, dueAt: complaint.due_at ?? null }, env);
  const status = complaint.complainant_email ? 'PENDING' : 'NO_ADDRESS';
  const id = randomUUID();
  const rows = rowsOf(await db.query(
    `INSERT INTO complaint_emails (email_id, complaint_id, kind, status, subject, body, idempotency_key, next_attempt_at, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8) ON CONFLICT (complaint_id, kind) DO NOTHING RETURNING email_id`,
    [id, complaint.complaint_id, kind, status, subject, text, emailKey(complaint.complaint_id, kind), now],
  ));
  return rows?.length ? { emailId: id, status } : null;
}

const claimSql = `UPDATE complaint_emails SET attempts = attempts + 1, first_attempt_at = COALESCE(first_attempt_at, $2), next_attempt_at = $3
  WHERE email_id = $1 AND status = 'PENDING' AND next_attempt_at <= $2
  RETURNING email_id, complaint_id, subject, body, idempotency_key, attempts, first_attempt_at`;

/**
 * One attempt for one queued email. Never throws: the result is 'SENT', 'PENDING' (will be retried), 'FAILED' (given up), 'NO_ADDRESS',
 * 'SKIPPED' (already handled or leased by another worker) or 'NOT_CONFIGURED' (nothing is sent and no attempt is counted).
 */
export async function attemptEmail(db, emailId, { transport = getComplaintTransport(), now = new Date() } = {}) {
  try {
    if (!transport.configured) return 'NOT_CONFIGURED';
    const claimed = rowsOf(await db.query(claimSql, [emailId, now, new Date(now.getTime() + LEASE_MS)]))[0];
    if (!claimed) return 'SKIPPED';
    const [target] = rowsOf(await db.query('SELECT complainant_email FROM complaints WHERE complaint_id = $1', [claimed.complaint_id]));
    if (!target?.complainant_email) {
      await db.query("UPDATE complaint_emails SET status = 'NO_ADDRESS' WHERE email_id = $1", [emailId]);
      return 'NO_ADDRESS';
    }
    if (transport.idempotent !== false && now.getTime() - new Date(claimed.first_attempt_at).getTime() > SAFE_RETRY_WINDOW_MS) {
      // Past the provider's safe window: a new send could be a duplicate. A person reviews it.
      await db.query("UPDATE complaint_emails SET status = 'FAILED', last_error = 'DEDUPE_WINDOW_EXPIRED' WHERE email_id = $1", [emailId]);
      return 'FAILED';
    }
    try {
      const sent = await transport.send({ to: target.complainant_email, subject: claimed.subject, text: claimed.body, idempotencyKey: claimed.idempotency_key });
      await db.query("UPDATE complaint_emails SET status = 'SENT', sent_at = $2, last_error = NULL, provider_message_id = $3 WHERE email_id = $1", [emailId, now, sent?.providerMessageId ?? null]);
      return 'SENT';
    } catch (err) {
      const code = String(err?.code ?? 'ERROR').slice(0, 40);
      const final = err instanceof TransportError ? !err.retryable || claimed.attempts >= MAX_ATTEMPTS : claimed.attempts >= MAX_ATTEMPTS;
      await db.query('UPDATE complaint_emails SET status = $2, last_error = $3, next_attempt_at = $4 WHERE email_id = $1', [emailId, final ? 'FAILED' : 'PENDING', code, new Date(now.getTime() + RETRY_AFTER_MS)]);
      console.warn(`Complaint email not sent (${code}).`);
      return final ? 'FAILED' : 'PENDING';
    }
  } catch (err) {
    console.warn('Complaint email could not be processed:', err?.message);
    return 'PENDING';
  }
}

/** Queue and try once, for use after a filing, acknowledgement or resolution. Never throws. */
export async function queueAndSend(db, complaint, kind, options = {}) {
  try {
    const queued = await queueEmail(db, complaint, kind, options);
    if (!queued) return 'SKIPPED';
    if (queued.status === 'NO_ADDRESS') return 'NO_ADDRESS';
    return await attemptEmail(db, queued.emailId, options);
  } catch (err) {
    console.warn('Complaint email could not be queued:', err?.message);
    return 'PENDING';
  }
}

/** The cron job: sends the PENDING rows that are due (at most `limit` per run). Counts only; never a reference or an address. */
export async function runComplaintEmailJob(db, { transport = getComplaintTransport(), now = new Date(), limit = 50 } = {}) {
  const summary = { due: 0, sent: 0, pending: 0, failed: 0, skipped: 0, not_configured: 0 };
  if (!transport.configured) return { ...summary, not_configured: 1 };
  const due = rowsOf(await db.query("SELECT email_id FROM complaint_emails WHERE status = 'PENDING' AND next_attempt_at <= $1 ORDER BY next_attempt_at LIMIT $2", [now, limit]));
  summary.due = due.length;
  for (const { email_id: emailId } of due) {
    const result = await attemptEmail(db, emailId, { transport, now });
    if (result === 'SENT') summary.sent += 1;
    else if (result === 'FAILED') summary.failed += 1;
    else if (result === 'PENDING') summary.pending += 1;
    else summary.skipped += 1;
  }
  return summary;
}

/** { [complaint_id]: { RECEIVED: 'SENT', ... } } for the handlers' view. */
export async function emailStatuses(db, complaintIds) {
  const out = {};
  if (!complaintIds.length) return out;
  const rows = rowsOf(await db.query('SELECT complaint_id, kind, status FROM complaint_emails WHERE complaint_id = ANY($1::uuid[])', [complaintIds]));
  for (const row of rows) (out[row.complaint_id] ??= {})[row.kind] = row.status;
  return out;
}

/** What the Office Head and Super Admin see: each email's result, and one flag for "The citizen could not be emailed." */
export function emailDelivery(byKind = {}, hasAddress = true) {
  const pick = (kind) => byKind[kind] ?? null;
  return {
    received: pick('RECEIVED'),
    acknowledged: pick('ACKNOWLEDGED'),
    resolved: pick('RESOLVED'),
    could_not_email: hasAddress && Object.values(byKind).includes('FAILED'),
    no_address: !hasAddress,
  };
}

export const hashOf = (value) => createHash('sha256').update(String(value)).digest('hex');
