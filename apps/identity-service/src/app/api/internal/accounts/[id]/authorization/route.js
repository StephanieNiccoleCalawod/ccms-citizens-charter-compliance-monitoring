import { isUuid, json, requireServiceKey, route } from 'ccms-shared';
import { getDb } from '../../../../../../lib/data-source.js';
import { providerAllowsAccount } from '../../../../../../lib/account-authorization.js';
import { Account } from '../../../../../../lib/entities/index.js';

export const dynamic = 'force-dynamic';

// GET /internal/accounts/:id/authorization (REV-04 S2) — service-to-service only (x-service-key); the gateway never forwards
// /api/internal. Operations asks, before a transaction-related write, whether the person behind a verified token is still the
// same: active, same role, same office. The id is the token's subject, never a value from the request body.
// An active account answers { active: true, role, office_id, changed_at }. An unknown, malformed or deactivated account answers
// 200 { active: false } and nothing else, so the answer carries no personal data and does not tell the cases apart.
// Login failure throttling is not account deactivation. For a linked Clerk account, query its current provider ban/lock
// state on every check; a missing provider user is inactive, while provider/configuration failures fail closed with 503.
// changed_at is the local account row's update time; provider lock changes do not change that timestamp.
// Never cached: no-store.
export const GET = route(async (request, { params }) => {
  requireServiceKey(request);
  const { id } = await params;
  const headers = { 'cache-control': 'no-store' };
  if (!isUuid(id)) return json({ active: false }, 200, headers);
  const db = await getDb();
  const account = await db.getRepository(Account).findOneBy({ accountId: id });
  if (!account || account.isActive !== true || !(await providerAllowsAccount(db, id))) return json({ active: false }, 200, headers);
  return json({ active: true, role: account.roleKey, office_id: account.officeId ?? null, changed_at: new Date(account.updatedAt).toISOString() }, 200, headers);
});
