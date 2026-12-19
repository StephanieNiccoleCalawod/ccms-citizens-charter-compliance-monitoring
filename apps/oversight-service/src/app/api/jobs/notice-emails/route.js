import { cronRoute, noticeMailboxCheck, OVERSIGHT_NOTICE_TYPES } from 'ccms-shared';
import { createRecipientLookup } from '../../../../modules/notifications/notice-emails.js';
import { getComplaintTransport } from '../../../../modules/complaints/emails.js';
import { runNoticeEmails } from '../../../../jobs/notice-emails.js';

export const dynamic = 'force-dynamic';
export const POST = noticeMailboxCheck(OVERSIGHT_NOTICE_TYPES,
  (query) => createRecipientLookup()(query), () => getComplaintTransport());

// REV-06: "Authorization: Bearer $CRON_SECRET" only (the gateway never forwards /api/jobs). The safety net behind the notice emails that are sent
// right after the event: it queues the recent events that missed their row and retries the rows that failed for a reason worth a retry.
// Answers counts only.
export const GET = cronRoute('notice-emails', () => runNoticeEmails());
