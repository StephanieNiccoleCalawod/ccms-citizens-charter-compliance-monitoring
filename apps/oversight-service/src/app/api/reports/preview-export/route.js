import { Errors, ROLES, readJson, requirePermission, route } from 'ccms-shared';
import { resolveReportPreview } from '../../../../modules/reports/reports.js';
import { getDb } from '../../../../lib/data-source.js';
import { reportFilename, reportToCsv } from '../../../../modules/reports/csv.js';
import { XLSX_CONTENT_TYPE, reportToXlsx } from '../../../../modules/reports/xlsx.js';
import { DOCX_CONTENT_TYPE, reportToDocx } from '../../../../modules/reports/docx.js';

export const dynamic = 'force-dynamic';
const canGenerate = requirePermission([ROLES.SUPER_ADMIN, ROLES.OFFICE_HEAD]);
export const POST = route(async (request) => {
  const actor = await canGenerate(request);
  const { previewToken, format } = await readJson(request);
  if (!['csv', 'xlsx', 'docx'].includes(format)) throw Errors.validation('Choose a valid format.');
  const report = await resolveReportPreview(await getDb(), previewToken, actor);
  const body = format === 'csv' ? reportToCsv(report) : format === 'xlsx' ? await reportToXlsx(report) : await reportToDocx(report);
  const type = format === 'csv' ? 'text/csv; charset=utf-8' : format === 'xlsx' ? XLSX_CONTENT_TYPE : DOCX_CONTENT_TYPE;
  return new Response(body, { headers: { 'content-type': type, 'content-disposition': `attachment; filename="${reportFilename(report, format)}"`, 'cache-control': 'no-store' } });
});
