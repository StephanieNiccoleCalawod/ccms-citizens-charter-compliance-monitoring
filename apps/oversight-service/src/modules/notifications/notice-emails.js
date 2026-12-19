import { createHash, randomUUID } from 'node:crypto';
import { NOTICE_EMAIL_STATUS, NOTICE_TYPES, ROLES, SAFE_RETRY_WINDOW_MS, TransportError, identityBaseUrl, isUuid, GRANTABLE } from 'ccms-shared';
import { getSwitchGate } from '../../lib/switches.js';
import { getComplaintTransport } from '../complaints/emails.js';
import { ACCESS_TEXT, CALENDAR_ACTIONS, GRANT_DESTINATION, calendarSentence, staffReportSentence } from './notifications.js';
import { readVolumeNotices } from './volume.js';

// REV-06 email for every notification, Oversight half: COMPLAINT_RESOLVED and ACCESS_DECISION (Phase 1); COMPLAINT_ACKNOWLEDGED, STAFF_REPORT,
// CALENDAR_CHANGE and BUSY_DAY (Phase 2). Super Admins are told through the bell only (the PM's rule for complaints, kept for the rest).
//
// How it runs
//   1. The event happens (a complaint is resolved; Identity's access answer arrives as an audit event). The event code asks Identity who may be
//      emailed (GET /internal/notification-recipients, service key), queues one notice_emails row per recipient and tries to send it at once,
//      in the background, so it never slows or undoes the event. A row exists once per (recipient, notice key): a second run sends nothing.
//   2. The daily job (jobs/notice-emails.js) is only the safety net: it first looks for recent events that have no row yet (Identity was down at the
//      time, or the setting was missing), then retries the rows that failed for a reason worth a retry.
//   3. Before every send and retry the account is asked of Identity again: still active, still allowed to see this notice, email still on, and
//      the ADDRESS is read from that answer. An address is never stored here and never taken from a request.
// Email text = the same sentence as the bell + a link + how to turn the emails off. Only the complaint reference (never the citizen's name, email
// or contact details) and the permission name appear. SMTP/Resend credentials stay in the environment (see getComplaintTransport).
export const MAX_ATTEMPTS = 5;
const LEASE_MS = 2 * 60_000;
const RETRY_AFTER_MS = 15 * 60_000;
const SWEEP_WINDOW_MS = 48 * 3_600_000;
const SWEEP_LIMIT = 200;
const LOOKUP_TIMEOUT_MS = 3000;
const SEND_STARTED = 'SEND_STARTED';
const rowsOf = (result) => (Array.isArray(result) && Array.isArray(result[0]) ? result[0] : result);
const FOOT = 'This is an automatic message. Please do not reply.';

export const ACCESS_ACTIONS = Object.freeze(Object.keys(ACCESS_TEXT));
const COMPLAINT_ROLES = [ROLES.OFFICE_HEAD, ROLES.OFFICE_STAFF];

// --- Identity: who may be emailed ------------------------------------------------------------------------------------------------------
export class RecipientLookupError extends Error {
  constructor(message) {
    super(message);
    this.name = 'RecipientLookupError';
  }
}

/** { accountId }, { officeId, includeSuperAdmin } or { allOffices: true, includeSuperAdmin } -> [{ account_id, role, office_id, email, email_enabled }]. Throws RecipientLookupError. */
export function createRecipientLookup({ env = process.env, fetchImpl = fetch, timeoutMs = LOOKUP_TIMEOUT_MS } = {}) {
  return async (query) => {
    const base = identityBaseUrl(env);
    if (!base || !env.SERVICE_KEY) throw new RecipientLookupError('Identity is not configured');
    const params = new URLSearchParams();
    if (query.accountId) params.set('account_id', query.accountId);
    else {
      if (query.allOffices) params.set('all_offices', 'true');
      else params.set('office_id', query.officeId);
      if (query.includeSuperAdmin) params.set('include_super_admin', 'true');
    }
    let response;
    try {
      response = await fetchImpl(`${base}/internal/notification-recipients?${params}`, { headers: { accept: 'application/json', 'x-service-key': env.SERVICE_KEY }, signal: AbortSignal.timeout(timeoutMs) });
    } catch {
      throw new RecipientLookupError('Identity could not be reached');
    }
    if (!response.ok) throw new RecipientLookupError(`Identity answered ${response.status}`);
    const body = await response.json().catch(() => null);
    if (!Array.isArray(body?.items)) throw new RecipientLookupError('Identity answered an unexpected body');
    return body.items.filter((item) => isUuid(item?.account_id) && typeof item?.role === 'string' && item.email_enabled && typeof item.email_enabled === 'object');
  };
}

let lookup = null;
const getLookup = () => (lookup ??= createRecipientLookup());
/** Tests only: replace the Identity lookup (null = the real one). */
export const setRecipientLookup = (replacement) => { lookup = replacement; };
let transportOverride = null;
const getTransport = (env) => transportOverride ?? getComplaintTransport(env);
/** Tests only: replace the mail transport (null = the real one). */
export const setNoticeTransport = (replacement) => { transportOverride = replacement; };

// --- the email text ---------------------------------------------------------------------------------------------------------------------
/** The frontend address (PUBLIC_BASE_URL, like Identity). Staff links go here; the citizen's status link keeps using PUBLIC_SITE_URL. */
export const baseUrl = (env = process.env) => String(env.PUBLIC_BASE_URL ?? '').trim().replace(/\/+$/, '') || null;

export function composeNotice(type, { sentence, href }, env = process.env) {
  if (env.NOTICE_EMAIL_START_AT && !(Date.now() >= Date.parse(env.NOTICE_EMAIL_START_AT))) return null;
  const base = baseUrl(env);
  if (!base) return null; // a notice email without a working link is not sent
  const subject = {
    [NOTICE_TYPES.COMPLAINT_RESOLVED]: 'CCMS: complaint resolved',
    [NOTICE_TYPES.COMPLAINT_ACKNOWLEDGED]: 'CCMS: complaint acknowledged',
    [NOTICE_TYPES.ACCESS_DECISION]: 'CCMS: access request update',
    [NOTICE_TYPES.STAFF_REPORT]: 'CCMS: staff report published',
    [NOTICE_TYPES.CALENDAR_CHANGE]: 'CCMS: calendar change',
    [NOTICE_TYPES.BUSY_DAY]: 'CCMS: unusually busy day',
  }[type];
  if (!subject) throw new Error('Unknown notice type');
  return {
    subject,
    text: `${sentence}\n\nOpen CCMS: ${base}${href}\n\nYou can turn these emails off for each type of notice in your notification settings: ${base}/settings/notifications\n\n${FOOT}`,
  };
}

// --- queue and send ---------------------------------------------------------------------------------------------------------------------
export const idempotencyKeyFor = (recipientId, noticeKey) => `notice-${createHash('sha256').update(`${recipientId}|${noticeKey}`).digest('hex')}`;

/** One row per (recipient, key). Returns the id when new, null when it already existed. */
async function insertRow(db, { recipient, key, type, officeId, content, status, now }) {
  const id = randomUUID();
  const rows = rowsOf(await db.query(
    `INSERT INTO notice_emails (notice_email_id, recipient_account_id, notice_key, notice_type, office_id, status, subject, body, idempotency_key, next_retry_at, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10) ON CONFLICT (recipient_account_id, notice_key) DO NOTHING RETURNING notice_email_id`,
    [id, recipient.account_id, key, type, officeId ?? null, status, content.subject, content.text, idempotencyKeyFor(recipient.account_id, key), now],
  ));
  return rows?.length ? id : null;
}

/** Queues one notice for one recipient (as Identity described them) and returns { id, status } or null when it was queued before. */
async function queueFor(db, recipient, spec, { now }) {
  const status = recipient.email_enabled?.[spec.type] === false ? NOTICE_EMAIL_STATUS.SKIPPED_OFF
    : (typeof recipient.email === 'string' && recipient.email.trim() ? NOTICE_EMAIL_STATUS.PENDING : NOTICE_EMAIL_STATUS.NO_EMAIL);
  const id = await insertRow(db, { recipient, key: spec.key, type: spec.type, officeId: spec.officeId, content: spec.content, status, now });
  return id ? { id, status } : null;
}

const claimSql = `UPDATE notice_emails SET attempts = attempts + 1, first_attempt_at = COALESCE(first_attempt_at, $2), last_attempt_at = $2, next_retry_at = $3
  WHERE notice_email_id = $1 AND status = 'PENDING' AND next_retry_at <= $2
  RETURNING notice_email_id, recipient_account_id, notice_type, office_id, subject, body, idempotency_key, attempts, first_attempt_at, last_error_code`;
const settle = (db, id, status, code = null, extra = {}) => db.query(
  'UPDATE notice_emails SET status = $2, last_error_code = $3, provider_message_id = COALESCE($4, provider_message_id), sent_at = COALESCE($5, sent_at), next_retry_at = COALESCE($6, next_retry_at) WHERE notice_email_id = $1',
  [id, status, code, extra.providerMessageId ?? null, extra.sentAt ?? null, extra.retryAt ?? null],
);

const COMPLAINT_TYPES = [NOTICE_TYPES.COMPLAINT_RESOLVED, NOTICE_TYPES.COMPLAINT_ACKNOWLEDGED];
const sameOffice = (a, b) => String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase();

/** May this person still be told about this notice? (Identity said they are active and not the Executive; this is Oversight's own bell rule.) */
async function stillEligible(row, person, gate) {
  if (COMPLAINT_TYPES.includes(row.notice_type)) {
    if (!COMPLAINT_ROLES.includes(person.role) || !row.office_id || !sameOffice(person.office_id, row.office_id)) return false;
    return person.role === ROLES.OFFICE_STAFF ? gate.isEnabledForOffice('STAFF_VIEW_COMPLAINTS', row.office_id) : true;
  }
  if (row.notice_type === NOTICE_TYPES.ACCESS_DECISION) return COMPLAINT_ROLES.includes(person.role); // only Office Head / Office Staff have the access notices
  if (row.notice_type === NOTICE_TYPES.STAFF_REPORT || row.notice_type === NOTICE_TYPES.BUSY_DAY) return person.role === ROLES.OFFICE_HEAD && Boolean(row.office_id) && sameOffice(person.office_id, row.office_id);
  if (row.notice_type === NOTICE_TYPES.CALENDAR_CHANGE) return COMPLAINT_ROLES.includes(person.role) && (!row.office_id || sameOffice(person.office_id, row.office_id));
  return false;
}

/**
 * One attempt for one queued row. Never throws. 'SENT', 'PENDING' (will be retried), 'FAILED' (given up), 'SKIPPED_OFF', 'NO_EMAIL',
 * 'SKIPPED' (not due, done, or leased by another worker) or 'NOT_CONFIGURED' (nothing is sent and no attempt is counted).
 */
export async function attemptNotice(db, noticeEmailId, { transport = getTransport(process.env), now = new Date(), gate = getSwitchGate() } = {}) {
  try {
    if (!transport.configured) return 'NOT_CONFIGURED';
    const row = rowsOf(await db.query(claimSql, [noticeEmailId, now, new Date(now.getTime() + LEASE_MS)]))[0];
    if (!row) return 'SKIPPED';
    // A non-idempotent transport (SMTP) that was started and never recorded: the message may already be delivered. A person reviews it; no resend.
    if (transport.idempotent === false && row.last_error_code === SEND_STARTED) {
      await settle(db, noticeEmailId, NOTICE_EMAIL_STATUS.FAILED, 'UNCERTAIN_OUTCOME');
      return 'FAILED';
    }
    const retry = async (code) => {
      const final = row.attempts >= MAX_ATTEMPTS;
      await settle(db, noticeEmailId, final ? NOTICE_EMAIL_STATUS.FAILED : NOTICE_EMAIL_STATUS.PENDING, code, { retryAt: new Date(now.getTime() + RETRY_AFTER_MS) });
      return final ? 'FAILED' : 'PENDING';
    };
    let person;
    try {
      person = (await getLookup()({ accountId: row.recipient_account_id })).find((item) => item.account_id === row.recipient_account_id);
    } catch {
      return retry('IDENTITY_UNAVAILABLE');
    }
    if (!person || !(await stillEligible(row, person, gate))) {
      await settle(db, noticeEmailId, NOTICE_EMAIL_STATUS.NO_EMAIL, 'NOT_ELIGIBLE');
      return 'NO_EMAIL';
    }
    if (person.email_enabled[row.notice_type] === false) {
      await settle(db, noticeEmailId, NOTICE_EMAIL_STATUS.SKIPPED_OFF, null);
      return 'SKIPPED_OFF';
    }
    const address = typeof person.email === 'string' ? person.email.trim() : '';
    if (!address) {
      await settle(db, noticeEmailId, NOTICE_EMAIL_STATUS.NO_EMAIL, 'NO_EMAIL');
      return 'NO_EMAIL';
    }
    if (transport.idempotent !== false && now.getTime() - new Date(row.first_attempt_at).getTime() > SAFE_RETRY_WINDOW_MS) {
      await settle(db, noticeEmailId, NOTICE_EMAIL_STATUS.FAILED, 'DEDUPE_WINDOW_EXPIRED'); // a new send could be a duplicate: a person reviews it
      return 'FAILED';
    }
    await db.query('UPDATE notice_emails SET last_error_code = $2 WHERE notice_email_id = $1', [noticeEmailId, SEND_STARTED]);
    try {
      const sent = await transport.send({ to: address, subject: row.subject, text: row.body, idempotencyKey: row.idempotency_key });
      await settle(db, noticeEmailId, NOTICE_EMAIL_STATUS.SENT, null, { providerMessageId: sent?.providerMessageId ?? null, sentAt: now });
      return 'SENT';
    } catch (err) {
      const code = String(err?.code ?? 'ERROR').slice(0, 40);
      const final = (err instanceof TransportError && !err.retryable) || row.attempts >= MAX_ATTEMPTS;
      await settle(db, noticeEmailId, final ? NOTICE_EMAIL_STATUS.FAILED : NOTICE_EMAIL_STATUS.PENDING, code, { retryAt: new Date(now.getTime() + RETRY_AFTER_MS) });
      console.warn(`Notice email not sent (${code}).`);
      return final ? 'FAILED' : 'PENDING';
    }
  } catch (err) {
    console.warn('Notice email could not be processed:', err?.message);
    return 'PENDING';
  }
}

async function queueAndSend(db, recipients, spec, options) {
  const out = { queued: 0, existing: 0, results: [] };
  for (const recipient of recipients) {
    const queued = await queueFor(db, recipient, spec, options);
    if (!queued) { out.existing += 1; continue; }
    out.queued += 1;
    out.results.push(queued.status === NOTICE_EMAIL_STATUS.PENDING ? await attemptNotice(db, queued.id, options) : queued.status);
  }
  return out;
}

const skipped = (reason) => ({ queued: 0, existing: 0, results: [], skipped: reason });

// --- Phase 1 events ---------------------------------------------------------------------------------------------------------------------
const COMPLAINT_WORDS = { [NOTICE_TYPES.COMPLAINT_RESOLVED]: ['RESOLVED', 'resolved'], [NOTICE_TYPES.COMPLAINT_ACKNOWLEDGED]: ['ACKNOWLEDGED', 'acknowledged'] };

/** "Complaint <reference> was resolved|acknowledged." to the Office Head and Office Staff of the complaint's office (staff only while their complaints switch is on; never Super Admin). Never throws. */
async function noticeComplaint(db, type, complaint, { now = new Date(), env = process.env, gate = getSwitchGate(), transport = getTransport(env) } = {}) {
  try {
    if (!complaint?.complaint_id || !complaint.office_id) return skipped('NO_COMPLAINT');
    const [keyWord, word] = COMPLAINT_WORDS[type];
    const content = composeNotice(type, { sentence: `Complaint ${complaint.reference} was ${word}.`, href: '/complaints' }, env);
    if (!content) return skipped('NO_BASE_URL');
    let people;
    try {
      people = await getLookup()({ officeId: complaint.office_id, includeSuperAdmin: false });
    } catch {
      return skipped('IDENTITY_UNAVAILABLE'); // the daily job finds this complaint again
    }
    const staffOn = await gate.isEnabledForOffice('STAFF_VIEW_COMPLAINTS', complaint.office_id);
    const recipients = people.filter((p) => p.role === ROLES.OFFICE_HEAD || (p.role === ROLES.OFFICE_STAFF && staffOn));
    return await queueAndSend(db, recipients, { type, key: `complaint:${complaint.complaint_id}:${keyWord}`, officeId: complaint.office_id, content }, { now, gate, transport });
  } catch (err) {
    console.warn('Notice emails for a complaint could not be queued:', err?.message);
    return skipped('ERROR');
  }
}
export const noticeComplaintResolved = (db, complaint, options) => noticeComplaint(db, NOTICE_TYPES.COMPLAINT_RESOLVED, complaint, options);
export const noticeComplaintAcknowledged = (db, complaint, options) => noticeComplaint(db, NOTICE_TYPES.COMPLAINT_ACKNOWLEDGED, complaint, options);

/** The answer to an access request, from Identity's audit event ({ audit_id, action, after_value }), to the person who asked and nobody else. Never throws. */
export async function noticeAccessDecision(db, event, { now = new Date(), env = process.env, gate = getSwitchGate(), transport = getTransport(env) } = {}) {
  try {
    const action = event?.action;
    const info = event?.after_value ?? event?.afterValue ?? null;
    const auditId = event?.audit_id ?? event?.auditId;
    if (!ACCESS_ACTIONS.includes(action) || (event.entity_type ?? event.entityType) !== 'access_request' || !isUuid(auditId) || !isUuid(info?.account_id)) return skipped('NOT_AN_ACCESS_ANSWER');
    const what = GRANTABLE[info.permission_key]?.label ?? 'an extra permission';
    const dest = action === 'ACCESS_GRANTED' ? GRANT_DESTINATION[info.permission_key] ?? null : null;
    const content = composeNotice(NOTICE_TYPES.ACCESS_DECISION, { sentence: ACCESS_TEXT[action](what, info, dest), href: dest?.href ?? '/access' }, env);
    if (!content) return skipped('NO_BASE_URL');
    let people;
    try {
      people = await getLookup()({ accountId: info.account_id });
    } catch {
      return skipped('IDENTITY_UNAVAILABLE');
    }
    const recipients = people.filter((p) => p.account_id === info.account_id && COMPLAINT_ROLES.includes(p.role));
    return await queueAndSend(db, recipients, { type: NOTICE_TYPES.ACCESS_DECISION, key: `access:${auditId}`, officeId: people[0]?.office_id ?? null, content }, { now, gate, transport });
  } catch (err) {
    console.warn('Notice emails for an access answer could not be queued:', err?.message);
    return skipped('ERROR');
  }
}

// --- Phase 2 events ---------------------------------------------------------------------------------------------------------------------
/** The office's name for the staff-report sentence, from Core with the service key; null when it cannot be had (the sentence then says "your office"). */
async function officeNameOf(officeId, { env = process.env, fetchImpl = fetch } = {}) {
  const raw = String(env.CORE_URL ?? env.CORE_SERVICE_URL ?? '').trim().replace(/\/+$/, '');
  if (!raw || !env.SERVICE_KEY || !officeId) return null;
  try {
    const response = await fetchImpl(`${raw.endsWith('/api') ? raw : `${raw}/api`}/offices/${officeId}`, { headers: { accept: 'application/json', 'x-service-key': env.SERVICE_KEY }, signal: AbortSignal.timeout(3000) });
    const name = (await response.json())?.office?.office_name;
    return response.ok && typeof name === 'string' && name.trim() ? name.trim() : null;
  } catch {
    return null;
  }
}

/** A published staff report ({ entity_id, office_id, after_value: { person_name, from, to } }) to the Office Head of that office. Never throws. */
export async function noticeStaffReport(db, event, { now = new Date(), env = process.env, gate = getSwitchGate(), transport = getTransport(env), officeName = officeNameOf } = {}) {
  try {
    const entityId = event?.entity_id ?? event?.entityId;
    const officeId = event?.office_id ?? event?.officeId;
    const info = event?.after_value ?? event?.afterValue ?? {};
    if (!isUuid(entityId) || !isUuid(officeId) || !info?.from || !info?.to) return skipped('NOT_A_STAFF_REPORT');
    const name = (await officeName(officeId, { env })) ?? 'your office';
    const content = composeNotice(NOTICE_TYPES.STAFF_REPORT, { sentence: staffReportSentence(info, name), href: `/reports/view?personal=${entityId}` }, env);
    if (!content) return skipped('NO_BASE_URL');
    let people;
    try {
      people = await getLookup()({ officeId, includeSuperAdmin: false });
    } catch {
      return skipped('IDENTITY_UNAVAILABLE');
    }
    return await queueAndSend(db, people.filter((p) => p.role === ROLES.OFFICE_HEAD), { type: NOTICE_TYPES.STAFF_REPORT, key: `staff_report:${entityId}`, officeId, content }, { now, gate, transport });
  } catch (err) {
    console.warn('Notice emails for a staff report could not be queued:', err?.message);
    return skipped('ERROR');
  }
}

/** A calendar holiday, suspension or closure added, changed or removed ({ audit_id, action, office_id, before_value, after_value }): the Office Head and Office Staff of that office, or of every office when it is campus-wide. Never throws. */
export async function noticeCalendarChange(db, event, { now = new Date(), env = process.env, gate = getSwitchGate(), transport = getTransport(env) } = {}) {
  try {
    const auditId = event?.audit_id ?? event?.auditId;
    const row = { action: event?.action, office_id: event?.office_id ?? event?.officeId ?? null, before_value: event?.before_value ?? event?.beforeValue ?? null, after_value: event?.after_value ?? event?.afterValue ?? null };
    if (!CALENDAR_ACTIONS.includes(row.action) || (event.entity_type ?? event.entityType) !== 'calendar_exception' || !isUuid(auditId)) return skipped('NOT_A_CALENDAR_CHANGE');
    const content = composeNotice(NOTICE_TYPES.CALENDAR_CHANGE, { sentence: calendarSentence(row), href: '/calendar' }, env);
    if (!content) return skipped('NO_BASE_URL');
    let people;
    try {
      people = await getLookup()(row.office_id ? { officeId: row.office_id, includeSuperAdmin: false } : { allOffices: true, includeSuperAdmin: false });
    } catch {
      return skipped('IDENTITY_UNAVAILABLE');
    }
    const recipients = people.filter((p) => COMPLAINT_ROLES.includes(p.role) && p.office_id);
    return await queueAndSend(db, recipients, { type: NOTICE_TYPES.CALENDAR_CHANGE, key: `calendar:${auditId}`, officeId: row.office_id, content }, { now, gate, transport });
  } catch (err) {
    console.warn('Notice emails for a calendar change could not be queued:', err?.message);
    return skipped('ERROR');
  }
}

/** Unusually busy day (the bell's rule, computed from the analytics store) to the Office Head of each office that has one today. officeId null = every office. Never throws. */
export async function noticeBusyDay(db, officeId = null, { now = new Date(), env = process.env, gate = getSwitchGate(), transport = getTransport(env) } = {}) {
  const total = { queued: 0, existing: 0, results: [] };
  try {
    const cutoff = Date.parse(env.NOTICE_EMAIL_START_AT);
    const existing = new Set(Number.isFinite(cutoff) && now.getTime() - cutoff < 86400000
      ? (await readVolumeNotices(db, { officeId, now: new Date(cutoff) })).map((item) => item.key) : []);
    for (const notice of await readVolumeNotices(db, { officeId, now })) {
      if (existing.has(notice.key)) continue;
      const content = composeNotice(NOTICE_TYPES.BUSY_DAY, { sentence: notice.text, href: '/' }, env);
      if (!content) return skipped('NO_BASE_URL');
      let people;
      try {
        people = await getLookup()({ officeId: notice.office_id, includeSuperAdmin: false });
      } catch {
        return skipped('IDENTITY_UNAVAILABLE');
      }
      const done = await queueAndSend(db, people.filter((p) => p.role === ROLES.OFFICE_HEAD), { type: NOTICE_TYPES.BUSY_DAY, key: notice.key, officeId: notice.office_id, content }, { now, gate, transport });
      total.queued += done.queued;
      total.existing += done.existing;
      total.results.push(...done.results);
    }
    return total;
  } catch (err) {
    console.warn('Notice emails for a busy day could not be queued:', err?.message);
    return skipped('ERROR');
  }
}

const busyChecked = new Map(); // office id -> time of the last check (per instance; the unique row is what prevents a second email)
const BUSY_CHECK_EVERY_MS = 10 * 60_000;
/** After analytics events arrive: check each office they touch for an unusually busy day, at most once per office every ten minutes. Never throws. */
export async function checkBusyDays(db, officeIds, options = {}) {
  const now = options.now ?? new Date();
  for (const officeId of [...new Set(officeIds)].filter((id) => isUuid(id))) {
    const last = busyChecked.get(officeId);
    if (last && now.getTime() - last < BUSY_CHECK_EVERY_MS) continue;
    busyChecked.set(officeId, now.getTime());
    await noticeBusyDay(db, officeId, options);
  }
}
/** Tests only. */
export const resetBusyChecks = () => busyChecked.clear();

// --- the daily job ----------------------------------------------------------------------------------------------------------------------
/** Recent events that have no notice row at all (Identity was down, or PUBLIC_BASE_URL was not set). Only a complaint resolved by a person (it has its COMPLAINT_RESOLVED audit entry) is announced, never a seeded demo complaint. */
export async function sweepRecentNotices(db, { now = new Date(), env = process.env, gate = getSwitchGate(), transport = getTransport(env) } = {}) {
  const cutoff = env.NOTICE_EMAIL_START_AT ? Date.parse(env.NOTICE_EMAIL_START_AT) : 0;
  const since = new Date(Math.max(now.getTime() - SWEEP_WINDOW_MS, cutoff));
  const summary = { complaints: 0, access: 0, acknowledged: 0, calendar: 0, staff_reports: 0, busy_days: 0 };
  const complaints = rowsOf(await db.query(
    `SELECT c.complaint_id, c.reference, c.office_id FROM complaints c
      WHERE c.status = 'RESOLVED' AND c.resolved_at >= $1
        AND EXISTS (SELECT 1 FROM audit_log a WHERE a.entity_type = 'complaint' AND a.action = 'COMPLAINT_RESOLVED' AND a.entity_id = c.complaint_id::text)
        AND NOT EXISTS (SELECT 1 FROM notice_emails n WHERE n.notice_key = 'complaint:' || c.complaint_id::text || ':RESOLVED')
      ORDER BY c.resolved_at LIMIT ${SWEEP_LIMIT}`, [since]));
  for (const complaint of complaints) {
    const result = await noticeComplaintResolved(db, complaint, { now, env, gate, transport });
    if (result.queued) summary.complaints += 1;
  }
  const answers = rowsOf(await db.query(
    `SELECT a.audit_id, a.action, a.entity_type, a.after_value FROM audit_log a
      WHERE a.entity_type = 'access_request' AND a.action = ANY($2::text[]) AND a.occurred_at >= $1
        AND NOT EXISTS (SELECT 1 FROM notice_emails n WHERE n.notice_key = 'access:' || a.audit_id::text)
      ORDER BY a.occurred_at LIMIT ${SWEEP_LIMIT}`, [since, ACCESS_ACTIONS]));
  for (const answer of answers) {
    const result = await noticeAccessDecision(db, answer, { now, env, gate, transport });
    if (result.queued) summary.access += 1;
  }
  const acknowledged = rowsOf(await db.query(
    `SELECT c.complaint_id, c.reference, c.office_id FROM complaints c
      WHERE c.status = 'ACKNOWLEDGED' AND c.acknowledged_at >= $1
        AND EXISTS (SELECT 1 FROM audit_log a WHERE a.entity_type = 'complaint' AND a.action = 'COMPLAINT_ACKNOWLEDGED' AND a.entity_id = c.complaint_id::text)
        AND NOT EXISTS (SELECT 1 FROM notice_emails n WHERE n.notice_key = 'complaint:' || c.complaint_id::text || ':ACKNOWLEDGED')
      ORDER BY c.acknowledged_at LIMIT ${SWEEP_LIMIT}`, [since]));
  for (const complaint of acknowledged) {
    const result = await noticeComplaintAcknowledged(db, complaint, { now, env, gate, transport });
    if (result.queued) summary.acknowledged += 1;
  }
  const calendar = rowsOf(await db.query(
    `SELECT a.audit_id, a.action, a.entity_type, a.office_id, a.before_value, a.after_value FROM audit_log a
      WHERE a.entity_type = 'calendar_exception' AND a.action = ANY($2::text[]) AND a.occurred_at >= $1
        AND NOT EXISTS (SELECT 1 FROM notice_emails n WHERE n.notice_key = 'calendar:' || a.audit_id::text)
      ORDER BY a.occurred_at LIMIT ${SWEEP_LIMIT}`, [since, CALENDAR_ACTIONS]));
  for (const change of calendar) {
    const result = await noticeCalendarChange(db, change, { now, env, gate, transport });
    if (result.queued) summary.calendar += 1;
  }
  const reports = rowsOf(await db.query(
    `SELECT a.entity_id, a.office_id, a.after_value FROM audit_log a
      WHERE a.entity_type = 'personal_report' AND a.action = 'STAFF_REPORT_PUBLISHED' AND a.occurred_at >= $1
        AND NOT EXISTS (SELECT 1 FROM notice_emails n WHERE n.notice_key = 'staff_report:' || a.entity_id)
      ORDER BY a.occurred_at LIMIT ${SWEEP_LIMIT}`, [since]));
  for (const report of reports) {
    const result = await noticeStaffReport(db, report, { now, env, gate, transport });
    if (result.queued) summary.staff_reports += 1;
  }
  summary.busy_days = (await noticeBusyDay(db, null, { now, env, gate, transport })).queued ?? 0;
  return summary;
}

/** The cron job: sweep, then send the PENDING rows that are due (at most `limit`). Counts only; never an address, a reference or a name. */
export async function runNoticeEmailJob(db, { now = new Date(), env = process.env, limit = 50, gate = getSwitchGate(), transport = getTransport(env) } = {}) {
  const summary = { swept_complaints: 0, swept_access: 0, swept_other: 0, due: 0, sent: 0, pending: 0, failed: 0, skipped: 0, not_configured: 0 };
  if (!transport.configured) return { ...summary, not_configured: 1 };
  const swept = await sweepRecentNotices(db, { now, env, gate, transport });
  summary.swept_complaints = swept.complaints;
  summary.swept_access = swept.access;
  summary.swept_other = swept.acknowledged + swept.calendar + swept.staff_reports + swept.busy_days;
  const due = rowsOf(await db.query("SELECT notice_email_id FROM notice_emails WHERE status = 'PENDING' AND next_retry_at <= $1 ORDER BY next_retry_at LIMIT $2", [now, limit]));
  summary.due = due.length;
  for (const { notice_email_id: id } of due) {
    const result = await attemptNotice(db, id, { transport, now, gate });
    if (result === 'SENT') summary.sent += 1;
    else if (result === 'FAILED') summary.failed += 1;
    else if (result === 'PENDING') summary.pending += 1;
    else summary.skipped += 1;
  }
  return summary;
}
