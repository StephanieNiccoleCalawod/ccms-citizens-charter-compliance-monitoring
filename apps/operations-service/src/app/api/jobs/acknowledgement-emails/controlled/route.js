import { cronRoute, Errors, isUuid } from 'ccms-shared';
import { runAcknowledgementEmails } from '../../../../../jobs/receipt-emails.js';

export const dynamic = 'force-dynamic';

// Requires the existing cron bearer secret. No recipient or secret in the URL.
// A missing/invalid target always fails closed; this endpoint never runs a batch.
export const GET = (request) => cronRoute('acknowledgement-emails-controlled', () => {
  const targets = new URL(request.url).searchParams.getAll('transaction_id');
  if (targets.length !== 1 || !isUuid(targets[0])) {
    throw Errors.validation('Exactly one valid transaction ID is required for a controlled acknowledgement run.');
  }
  return runAcknowledgementEmails({ transactionId: targets[0] });
})(request);
