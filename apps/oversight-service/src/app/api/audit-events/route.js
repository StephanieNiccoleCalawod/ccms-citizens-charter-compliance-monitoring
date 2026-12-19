import { ROLES, json, requirePermission, requireServiceKey, route } from 'ccms-shared';
import { publishRefresh, signalForAudit } from 'ccms-shared/realtime';
import { background } from '../../../lib/background.js';
import { getDb } from '../../../lib/data-source.js';
import { noticeAccessDecision, noticeCalendarChange } from '../../../modules/notifications/notice-emails.js';
import { listAuditEvents, readAuditBody, storeAuditEvent, validateAuditEvent } from '../../../modules/logs/index.js';

export const dynamic = 'force-dynamic';

// Only the Super Admin and Office Heads read the logs; Office Staff and Executive get 403. Office Heads see their own office only.
const canRead = requirePermission([ROLES.SUPER_ADMIN, ROLES.OFFICE_HEAD], 'campus');

// POST /audit-events — one audit event from another CCMS service (CC005). Service key only: no user token is accepted,
// and the gateway never forwards a browser's POST to this path. 201 { audit_id, stored: true } when stored,
// 200 { audit_id, stored: false } when that audit_id was stored before. Not audited (this is the audit store).
export const POST = route(async (request) => {
  requireServiceKey(request);
  const event = validateAuditEvent(await readAuditBody(request));
  const result = await storeAuditEvent(await getDb(), event);
  // Push: a stored event may be a change the bell shows (a calendar change, an access answer, a published staff report). The signal only says
  // "ask again" and never fails the store; a re-sent event (stored: false) sends nothing.
  if (result.stored) await publishRefresh(signalForAudit(event) ?? {});
  // REV-06: the person whose access request was answered is emailed too, after the response; a failure never changes the answer to the sender.
  const emailStart = process.env.NOTICE_EMAIL_START_AT;
  if (result.stored && (!emailStart || event.occurredAt.getTime() >= Date.parse(emailStart))) {
    const notice = { audit_id: event.auditId, action: event.action, entity_type: event.entityType, entity_id: event.entityId, office_id: event.officeId, before_value: event.beforeValue, after_value: event.afterValue };
    background(async () => {
      const db = await getDb();
      if (event.entityType === 'access_request') await noticeAccessDecision(db, notice);
      else if (event.entityType === 'calendar_exception') await noticeCalendarChange(db, notice);
    });
  }
  return json(result, result.stored ? 201 : 200);
});

// GET /audit-events?actor=&action=&entity_type=&office_id=&from=&to=&page=&page_size= — read-only list (CC019, CC020).
export const GET = route(async (request) => {
  const user = await canRead(request);
  return json(await listAuditEvents(await getDb(), user, new URL(request.url).searchParams));
});
