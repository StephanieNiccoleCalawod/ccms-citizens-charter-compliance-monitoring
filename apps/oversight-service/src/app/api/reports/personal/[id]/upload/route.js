import { ROLES, json, readJson, requirePermission, route } from 'ccms-shared';
import { getDb } from '../../../../../../lib/data-source.js';
import { publishPersonalReport } from '../../../../../../modules/reports/personal-reports.js';
import { requirePersonalReportRead } from '../../../../../../lib/switches.js';

export const dynamic = 'force-dynamic';
const staffOnly = requirePermission([ROLES.OFFICE_STAFF]);

export const POST = route(async (request, { params }) => {
  const user = await staffOnly(request);
  await requirePersonalReportRead(user);
  return json(await publishPersonalReport(await getDb(), user, (await params).id, await readJson(request)), 200, { 'cache-control': 'no-store' });
});
