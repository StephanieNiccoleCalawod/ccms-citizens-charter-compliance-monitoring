import { cronRoute, noticeMailboxCheck, OPERATIONS_NOTICE_TYPES } from 'ccms-shared';
import { createIdentityClient } from '../../../../modules/transaction/identity-client.js';
import { runNoticeEmails, noticeTransport } from '../../../../jobs/notice-emails.js';

export const dynamic = 'force-dynamic';
export const POST = noticeMailboxCheck(OPERATIONS_NOTICE_TYPES,
  (query) => createIdentityClient().notificationRecipients(query), () => noticeTransport(process.env));
export const GET = cronRoute('notice-emails', () => runNoticeEmails());
