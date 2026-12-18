import { getDb } from '../lib/data-source.js';
import { runNoticeEmailJob } from '../modules/notifications/notice-emails.js';

/** One run of notice-emails (REV-06): find recent events without a notice row, then send or retry at most 50 due rows. Returns counts only. */
export async function runNoticeEmails(overrides = {}) {
  return runNoticeEmailJob(await getDb(), overrides);
}
