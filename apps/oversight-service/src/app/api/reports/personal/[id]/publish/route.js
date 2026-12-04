import { ROLES, json, readJson, requirePermission, route } from 'ccms-shared';
import { getDb } from '../../../../../../lib/data-source.js';
import { publishPersonalReport } from '../../../../../../modules/reports/personal-reports.js';

export const dynamic = 'force-dynamic';
const canUse = requirePermission([ROLES.OFFICE_STAFF]);

export const POST = route(async (request, { params }) => {
  const user = await canUse(request);
  return json(await publishPersonalReport(await getDb(), user, params.id, await readJson(request)), 200, { 'cache-control': 'no-store' });
});
