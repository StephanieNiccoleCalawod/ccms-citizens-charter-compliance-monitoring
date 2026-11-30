import { ROLES, json, requirePermission, route } from 'ccms-shared';
import { getDb } from '../../../../../lib/data-source.js';
import { fetchPersonalReport } from '../../../../../modules/reports/personal-reports.js';
import { requirePersonalReportRead } from '../../../../../lib/switches.js';

export const dynamic = 'force-dynamic';
const staffOnly = requirePermission([ROLES.OFFICE_STAFF]);

export const GET = route(async (request, { params }) => {
  const user = await staffOnly(request);
  await requirePersonalReportRead(user);
  return json(await fetchPersonalReport(await getDb(), user, (await params).id), 200, { 'cache-control': 'no-store' });
});
