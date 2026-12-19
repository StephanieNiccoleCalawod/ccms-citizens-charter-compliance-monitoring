import { NOTICE_TYPES, ROLES, isUuid } from 'ccms-shared';
import { readLateRisk } from '../analytics/late-risk.js';
import { canReadTransaction } from '../transaction/access.js';
import { notificationsFromRisk } from './notifications.js';

const subjects = {
  OVERDUE: 'CCMS: transaction overdue',
  TIME_80: 'CCMS: 80% of processing time used',
  HIGH_RISK: 'CCMS: high risk of finishing late',
  MANY_HIGH_RISK: 'CCMS: several requests at high risk',
};

// Identity supplies candidates. Apply the same office, owner and summary rules as the bell.
export function canNotify(person, officeId, transactionId, startedBy) {
  if (!isUuid(person?.account_id) || person.active === false) return false;
  if (person.role === ROLES.SUPER_ADMIN) return true; // explicit office-scoped lookup only
  if (person.office_id !== officeId) return false;
  if (person.role === ROLES.OFFICE_HEAD) return true;
  return person.role === ROLES.OFFICE_STAFF && Boolean(transactionId) &&
    canReadTransaction({ id: person.account_id, role: person.role }, { office_id: officeId, started_by: startedBy });
}

export function deliveryStatus(person, type) {
  if (typeof person.email_enabled?.[type] !== 'boolean') throw new Error('Missing notification preference');
  if (!person.email_enabled[type]) return 'SKIPPED_OFF';
  if (typeof person.email !== 'string' || !/^[^\s@<>,;]+@[^\s@<>,;]+$/.test(person.email)) return 'NO_EMAIL';
  return 'PENDING';
}

// Never concatenate a host or content from the job request. Only the bell formatter
// sees transaction data, and only its sentence and the fixed frontend links are saved.
export function frontendOrigin(value) {
  const url = new URL(value);
  if (url.username || url.password || (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))) {
    throw new Error('Invalid PUBLIC_BASE_URL');
  }
  return url.origin;
}

async function recordConditions(manager, officeId, keys) {
  await manager.query(`UPDATE notice_conditions SET active=false
    WHERE office_id=$1 AND active AND NOT (condition_key=ANY($2::text[]))`, [officeId, keys]);
  const rows = await manager.query(`INSERT INTO notice_conditions (office_id, condition_key)
    SELECT $1, unnest($2::text[])
    ON CONFLICT (office_id, condition_key) DO UPDATE
      SET active=true, occurrence=notice_conditions.occurrence + CASE WHEN notice_conditions.active THEN 0 ELSE 1 END
    RETURNING condition_key, occurrence`, [officeId, keys]);
  await manager.query(`UPDATE notice_emails n SET status='FAILED', last_error_code='CLEARED', next_retry_at=NULL
    WHERE office_id=$1 AND status='PENDING' AND last_error_code IS DISTINCT FROM 'SEND_STARTED'
    AND NOT EXISTS (SELECT 1 FROM notice_conditions c WHERE c.office_id=n.office_id AND c.active
        AND n.notice_key=c.condition_key || ':' || c.occurrence)`, [officeId]);
  return new Map(rows.map((r) => [r.condition_key, r.occurrence]));
}

// Serialize transitions per office, never a whole campus. A failed or stale calendar
// read must not manufacture a clear and a fresh occurrence on the next scan.
export async function scanOffice(db, officeId, { now, phase, origin, identity, readRisk = readLateRisk }) {
  const snapshot = await db.transaction(async (manager) => {
    const [lock] = await manager.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1, 1797552000)) AS acquired', [officeId]);
    if (!lock.acquired) return null;
    const actor = { role: ROLES.OFFICE_HEAD, officeId };
    const risk = await readRisk(manager, officeId, actor, { now, resolveNames: false });
    if (risk.stale) return null;
    const open = await manager.query(`SELECT transaction_id, started_by FROM transactions
      WHERE office_id=$1 AND status IN ('IN_PROGRESS','ON_HOLD')`, [officeId]);
    const owners = new Map(open.map((r) => [r.transaction_id, r.started_by]));
    const items = risk.items.filter((r) => owners.has(r.transaction_id));
    const notices = notificationsFromRisk(items, { now, role: actor.role });
    const keys = notices.map((n) => n.transaction_id ? n.key : `many_high_risk:${officeId}`);
    const occurrences = await recordConditions(manager, officeId, keys);
    return { owners, notices, keys, occurrences };
  });
  if (!snapshot) return null;
  const { owners, notices, keys, occurrences } = snapshot;
  const rows = [];
  const enabled = notices.flatMap((notice, i) => {
    // Occurrence zero is reserved for conditions present at rollout. A clear
    // followed by a new occurrence increments it to one and enables delivery.
    if (occurrences.get(keys[i]) === 0) return [];
    const type = notice.kind === 'DEADLINE' ? NOTICE_TYPES.TIME_80 : NOTICE_TYPES[notice.kind];
    if (phase !== 'all' && ![NOTICE_TYPES.OVERDUE, NOTICE_TYPES.TIME_80].includes(type)) return [];
    return [{ type, notice, key: keys[i] }];
  });
  if (!enabled.length) return 0;
  const people = await identity.notificationRecipients({ officeId });
  for (const { type, notice, key } of enabled) {
    for (const person of people) {
      if (!canNotify(person, officeId, notice.transaction_id, owners.get(notice.transaction_id))) continue;
      const status = deliveryStatus(person, type);
      rows.push({
        recipient: person.account_id, tx: notice.transaction_id ?? null, condition: key, occurrence: occurrences.get(key),
        type, status, subject: subjects[type],
        body: `${notice.text}\n\n${origin}${notice.href}\n\nManage notification emails: ${origin}/settings/notifications`,
      });
    }
  }
  if (!rows.length) return 0;
  // Rejoin the still-active occurrence in case another scan overtook the lookup.
  const inserted = await db.query(`INSERT INTO notice_emails
    (recipient_account_id, office_id, transaction_id, notice_key, notice_type, status, subject, body, created_at, next_retry_at)
    SELECT r.recipient, $1, r.tx, r.condition || ':' || r.occurrence, r.type, r.status, r.subject, r.body,
      $3, CASE WHEN r.status='PENDING' THEN $3::timestamptz END
    FROM jsonb_to_recordset($2::jsonb) AS r(recipient uuid, tx uuid, condition text, occurrence int,
      type text, status text, subject text, body text)
    JOIN notice_conditions c ON c.office_id=$1 AND c.condition_key=r.condition AND c.occurrence=r.occurrence AND c.active
    ON CONFLICT (recipient_account_id, notice_key) DO NOTHING RETURNING notice_email_id`,
  [officeId, JSON.stringify(rows), now]);
  return inserted.length;
}
