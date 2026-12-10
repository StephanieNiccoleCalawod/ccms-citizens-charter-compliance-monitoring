import { Errors, ROLES, json, readJson, requirePermission, route } from 'ccms-shared';
import { formatPreviewsEnabled } from '../../../../modules/reports/format-validation.js';
import { getDb } from '../../../../lib/data-source.js';
import { listPersonalReports, previewPersonalReport, savePersonalDraft } from '../../../../modules/reports/personal-reports.js';

export const dynamic = 'force-dynamic';
// Both kinds this table holds (Report by Person and the Transaction Report) belong to Office Staff only - an
// Office Head's own Report by Person stays read-only/unsaved, and they have no personal Transaction Report at all.
const canRead = requirePermission([ROLES.OFFICE_STAFF, ROLES.OFFICE_HEAD, ROLES.SUPER_ADMIN]);
const canUse = requirePermission([ROLES.OFFICE_STAFF]);

export const GET = route(async (request) => {
  const user = await canRead(request);
  const list = await listPersonalReports(await getDb(), user, new URL(request.url).searchParams);
  return json({ ...list, format_previews: formatPreviewsEnabled() && user.role === ROLES.OFFICE_STAFF }, 200, { 'cache-control': 'no-store' });
});

export const POST = route(async (request) => {
  const user = await canUse(request);
  const body = await readJson(request);
  const options = { authorization: request.headers.get('authorization') };
  if (body.preview === true) {
    if (body.kind !== 'transaction') throw Errors.validation('Choose an available transaction report format.');
    const snapshot = await previewPersonalReport(await getDb(), user, body, { ...options, enableDetailed: formatPreviewsEnabled() });
    return json({ ...snapshot.figures, preview_token: snapshot.preview_token }, 200, { 'cache-control': 'no-store' });
  }
  const report = await savePersonalDraft(await getDb(), user, body, { ...options, enableDetailed: Boolean(body.previewToken) });
  return json(report, 200, { 'cache-control': 'no-store' });
});
