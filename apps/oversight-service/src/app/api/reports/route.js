import { ROLES, json, readJson, requirePermission, route } from 'ccms-shared';
import { requireReportRead } from '../../../lib/switches.js';
import { getDb } from '../../../lib/data-source.js';
import { formatPreviewsEnabled } from '../../../modules/reports/format-validation.js';
import { generateReport, listReports, publishReportPreview, saveExistingReport, saveReportPreview } from '../../../modules/reports/reports.js';

export const dynamic = 'force-dynamic';

// Office Staff may read while the Super Admin's switch STAFF_VIEW_REPORTS is on (CC056) OR they hold an active
// report-access grant (S8-52); they never generate or publish.
const canRead = requirePermission([ROLES.SUPER_ADMIN, ROLES.EXECUTIVE, ROLES.OFFICE_HEAD, ROLES.OFFICE_STAFF]);
// Generate: the Office Head of the office, or a Super Admin (Whole Office or a named office - generateReport itself
// decides which via assertMayManage). Publish is a separate, unchanged permission - see [id]/publish/route.js.
const canGenerate = requirePermission([ROLES.SUPER_ADMIN, ROLES.OFFICE_HEAD]);

export const GET = route(async (request) => {
  const user = await canRead(request);
  await requireReportRead(user);
  const list = await listReports(await getDb(), user, new URL(request.url).searchParams);
  return json({ ...list, format_previews: formatPreviewsEnabled() && [ROLES.SUPER_ADMIN, ROLES.OFFICE_HEAD].includes(user.role) }, 200, { 'cache-control': 'no-store' });
});

export const POST = route(async (request) => {
  const user = await canGenerate(request);
  const body = await readJson(request);
  const report = body.publishPreviewToken
    ? await publishReportPreview(await getDb(), user, body.publishPreviewToken)
    : body.previewToken
    ? await saveReportPreview(await getDb(), user, body.previewToken)
    : body.saveReportId ? await saveExistingReport(await getDb(), user, body.saveReportId)
      : await generateReport(await getDb(), user, body, { authorization: request.headers.get('authorization'), preview: body.preview === true, enableDetailed: body.preview === true && formatPreviewsEnabled() });
  return json(report, 200, { 'cache-control': 'no-store' });
});
