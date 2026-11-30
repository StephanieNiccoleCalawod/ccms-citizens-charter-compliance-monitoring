import { ROLES, clientIp, isOfficeBound, json, readJson, route } from 'ccms-shared';
import { createAccount, listAccounts } from '../../../lib/accounts.js';
import { getDb } from '../../../lib/data-source.js';
import { guard } from '../../../lib/guard.js';

export const dynamic = 'force-dynamic';

const superAdminOnly = guard([ROLES.SUPER_ADMIN]);
// S8-22: an Office Head may also read accounts, but only to name their own office's staff on their dashboard
// (never another office) - page_size is left uncapped by the caller below so the dashboard gets every row at once.
const canRead = guard([ROLES.SUPER_ADMIN, ROLES.OFFICE_HEAD]);

// GET /accounts?q=&role=&office_id=&status=&page=&page_size= — Super Admin: campus-wide. Office Head: forced to
// their own office_id regardless of any office_id/q/role/status sent, so they can never list another office.
export const GET = route(async (request) => {
  const user = await canRead(request);
  const params = new URL(request.url).searchParams;
  const result = await listAccounts(await getDb(), isOfficeBound(user.role)
    ? { officeId: user.officeId, status: 'active', page: params.get('page') || undefined, pageSize: params.get('page_size') || undefined }
    : {
      q: params.get('q'),
      role: params.get('role') || undefined,
      officeId: params.get('office_id') || undefined,
      status: params.get('status') || undefined,
      position: params.get('position') || undefined,
      page: params.get('page') || undefined,
      pageSize: params.get('page_size') || undefined,
    });
  return json(result);
});

// POST /accounts — Super Admin only.
export const POST = route(async (request, { correlationId }) => {
  const user = await superAdminOnly(request);
  const account = await createAccount(await getDb(), user, await readJson(request), {
    ipAddress: clientIp(request),
    correlationId,
  });
  return json({ account }, 201);
});
