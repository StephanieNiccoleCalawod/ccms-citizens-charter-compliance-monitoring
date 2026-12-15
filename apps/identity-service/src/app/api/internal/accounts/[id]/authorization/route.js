import { isUuid, json, requireServiceKey, route } from 'ccms-shared';
import { getDb } from '../../../../../../lib/data-source.js';
export const dynamic = 'force-dynamic';
export const GET = route(async (request, { params }) => {
  requireServiceKey(request);
  const { id } = await params;
  const headers = { 'cache-control': 'no-store' };
  if (!isUuid(id)) return json({ active: false }, 200, headers);
  const [account] = await (await getDb()).query(`SELECT a.is_active, a.role_key, a.office_id, a.updated_at,
    EXISTS (SELECT 1 FROM rate_limit_hits h WHERE h.key = 'login:email:' || lower(btrim(a.email))
      AND h.count >= 5 AND h.reset_at > now()) AS locked
    FROM accounts a WHERE a.account_id = $1`, [id]);
  if (!account || !account.is_active || account.locked) return json({ active: false }, 200, headers);
  return json({ active: true, role: account.role_key, office_id: account.office_id, changed_at: new Date(account.updated_at).toISOString() }, 200, headers);
});
