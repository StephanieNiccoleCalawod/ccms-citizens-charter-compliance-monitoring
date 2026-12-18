import { json, requireServiceKey, route } from 'ccms-shared';
import { getDb } from '../../../../lib/data-source.js';
import { findRecipients, parseRecipientQuery } from '../../../../lib/notification-recipients.js';

export const dynamic = 'force-dynamic';

// GET /internal/notification-recipients?account_id=<id> | ?office_id=<id>[&include_super_admin=true] | ?all_offices=true[&include_super_admin=true] — service-to-service only
// (x-service-key; /api/internal is not reachable through the gateway). REV-06: the people a sending service may email, as
// { items: [{ account_id, role, office_id, email, email_enabled: { TYPE: bool } }] }. Active Super Admin / Office Head / Office Staff only,
// never the Executive; no name, phone or anything else. Never cached.
export const GET = route(async (request) => {
  requireServiceKey(request);
  const query = parseRecipientQuery(new URL(request.url).searchParams);
  return json({ items: await findRecipients(await getDb(), query) }, 200, { 'cache-control': 'no-store' });
});
