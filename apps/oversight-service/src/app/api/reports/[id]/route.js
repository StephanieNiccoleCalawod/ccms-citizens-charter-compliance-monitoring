import { ROLES, json, requirePermission, route } from 'ccms-shared';
import { requireReportRead } from '../../../../lib/switches.js';
import { getDb } from '../../../../lib/data-source.js';
import { deleteReportDraft, fetchReport } from '../../../../modules/reports/reports.js';

export const dynamic = 'force-dynamic';
const canRead = requirePermission([ROLES.SUPER_ADMIN, ROLES.EXECUTIVE, ROLES.OFFICE_HEAD, ROLES.OFFICE_STAFF]);
const canDelete = requirePermission([ROLES.SUPER_ADMIN, ROLES.OFFICE_HEAD]);

export const GET = route(async (request, { params }) => {
  const user = await canRead(request);
  await requireReportRead(user);
  return json(await fetchReport(await getDb(), user, params.id), 200, { 'cache-control': 'no-store' });
});

export const DELETE = route(async (request, { params }) => {
  const user = await canDelete(request);
  return json(await deleteReportDraft(await getDb(), user, params.id), 200, { 'cache-control': 'no-store' });
});
