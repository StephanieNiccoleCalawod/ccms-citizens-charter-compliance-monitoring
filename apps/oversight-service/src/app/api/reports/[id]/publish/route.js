import { ROLES, json, readJson, requirePermission, route } from 'ccms-shared';
import { getDb } from '../../../../../lib/data-source.js';
import { publishReport } from '../../../../../modules/reports/reports.js';

export const dynamic = 'force-dynamic';
// Only the Office Head publishes (CC030), with no review or approval step.
const canPublish = requirePermission([ROLES.OFFICE_HEAD]);

export const POST = route(async (request, { params }) => {
  const user = await canPublish(request);
  return json(await publishReport(await getDb(), user, params.id, await readJson(request)), 200, { 'cache-control': 'no-store' });
});
