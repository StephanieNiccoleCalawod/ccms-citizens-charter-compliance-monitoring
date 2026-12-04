import { ROLES, json, requirePermission, route } from 'ccms-shared';
import { getDb } from '../../../../../lib/data-source.js';
import { deletePersonalReportDraft, fetchPersonalReport } from '../../../../../modules/reports/personal-reports.js';

export const dynamic = 'force-dynamic';
const canUse = requirePermission([ROLES.OFFICE_STAFF, ROLES.OFFICE_HEAD, ROLES.SUPER_ADMIN]);
const canDelete = requirePermission([ROLES.OFFICE_STAFF]);

export const GET = route(async (request, { params }) => {
  const user = await canUse(request);
  return json(await fetchPersonalReport(await getDb(), user, params.id), 200, { 'cache-control': 'no-store' });
});

export const DELETE = route(async (request, { params }) => {
  const user = await canDelete(request);
  return json(await deletePersonalReportDraft(await getDb(), user, params.id), 200, { 'cache-control': 'no-store' });
});
