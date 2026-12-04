import { ROLES, json, readJson, requirePermission, route } from 'ccms-shared';
import { getDb } from '../../../../lib/data-source.js';
import { listPersonalReports, savePersonalDraft } from '../../../../modules/reports/personal-reports.js';

export const dynamic = 'force-dynamic';
// Both kinds this table holds (Report by Person and the Transaction Report) belong to Office Staff only - an
// Office Head's own Report by Person stays read-only/unsaved, and they have no personal Transaction Report at all.
const canRead = requirePermission([ROLES.OFFICE_STAFF, ROLES.OFFICE_HEAD, ROLES.SUPER_ADMIN]);
const canUse = requirePermission([ROLES.OFFICE_STAFF]);

export const GET = route(async (request) => {
  const user = await canRead(request);
  return json(await listPersonalReports(await getDb(), user, new URL(request.url).searchParams), 200, { 'cache-control': 'no-store' });
});

export const POST = route(async (request) => {
  const user = await canUse(request);
  const report = await savePersonalDraft(await getDb(), user, await readJson(request), { authorization: request.headers.get('authorization') });
  return json(report, 200, { 'cache-control': 'no-store' });
});
