import { cronRoute } from 'ccms-shared';
import { runNoticeEmails } from '../../../../jobs/notice-emails.js';

export const dynamic = 'force-dynamic';
export const GET = cronRoute('notice-emails', () => runNoticeEmails());
