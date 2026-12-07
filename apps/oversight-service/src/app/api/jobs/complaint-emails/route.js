import { cronRoute } from 'ccms-shared';
import { runComplaintEmails } from '../../../../jobs/complaint-emails.js';

export const dynamic = 'force-dynamic';

// DEF-10 E: "Authorization: Bearer $CRON_SECRET" only (the gateway never forwards /api/jobs). Sends the queued complaint emails that are
// PENDING and due (received, acknowledged, resolved) and retries the ones that failed for a reason worth a retry. Answers counts only.
export const GET = cronRoute('complaint-emails', () => runComplaintEmails());
