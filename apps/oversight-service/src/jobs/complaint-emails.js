import { getDb } from '../lib/data-source.js';
import { runComplaintEmailJob } from '../modules/complaints/emails.js';

/** One run of complaint-emails (DEF-10 E): at most 50 due emails. Returns counts only. */
export async function runComplaintEmails(overrides = {}) {
  return runComplaintEmailJob(await getDb(), overrides);
}
