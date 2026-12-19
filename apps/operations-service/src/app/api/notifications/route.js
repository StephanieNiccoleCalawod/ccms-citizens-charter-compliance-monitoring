import { after } from 'next/server.js';
import { createDbStore, createRateLimiter } from 'ccms-shared';
import { runNoticeEmails } from '../../../jobs/notice-emails.js';
import { ROLES, json, requirePermission, route } from 'ccms-shared';
import { getDb } from '../../../lib/data-source.js';
import { listOperationsNotifications } from '../../../modules/notifications/notifications.js';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// CC055: Super Admin (with ?officeId=), Office Head and Office Staff. The Executive has no bell (403).
// The hosted cron runs daily. While people use the bell, supplement it with
// one campus scan per five minutes across all server instances, after responding.
const scans = createRateLimiter({ store: createDbStore(getDb), failOpen: false });
const canRead = requirePermission([ROLES.SUPER_ADMIN, ROLES.OFFICE_HEAD, ROLES.OFFICE_STAFF]);
export const GET = route(async (request) => {
  const user = await canRead(request);
  if (['phase1', 'all'].includes(process.env.NOTICE_EMAIL_PHASE)) {
    after(async () => {
      try {
        const slot = await scans.check('notice-emails:campus', { limit: 1, windowMs: 300000 });
        if (slot.allowed) await runNoticeEmails();
      } catch { console.warn('Background notice scan unavailable'); }
    });
  }
  return json(await listOperationsNotifications(await getDb(), user, { officeId: new URL(request.url).searchParams.get('officeId') }), 200, { 'cache-control': 'private, no-store' });
});
