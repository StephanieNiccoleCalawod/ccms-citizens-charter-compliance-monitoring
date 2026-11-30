import { ROLES, json, readJson, requirePermission, route } from 'ccms-shared';
import { getDb } from '../../../../lib/data-source.js';
import { createPersonalReport, listPersonalReports } from '../../../../modules/reports/personal-reports.js';
import { requirePersonalReportRead } from '../../../../lib/switches.js';

export const dynamic = 'force-dynamic';
const staffOnly = requirePermission([ROLES.OFFICE_STAFF]);

// A staff member's own persisted personal reports. Access still requires the office's report switch or their
// approved REPORTS_PER_PERSON grant; the route never accepts a person or office id from the browser.
export const GET = route(async (request) => {
  const user = await staffOnly(request);
  await requirePersonalReportRead(user);
  return json(await listPersonalReports(await getDb(), user, new URL(request.url).searchParams), 200, { 'cache-control': 'no-store' });
});

export const POST = route(async (request) => {
  const user = await staffOnly(request);
  await requirePersonalReportRead(user);
  return json(await createPersonalReport(await getDb(), user, await readJson(request), { authorization: request.headers.get('authorization') }), 201, { 'cache-control': 'no-store' });
});
