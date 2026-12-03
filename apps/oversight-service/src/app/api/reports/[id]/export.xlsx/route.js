import { route } from 'ccms-shared';
import { reportFilename } from '../../../../../modules/reports/csv.js';
import { loadReportForExport } from '../../../../../modules/reports/export-access.js';
import { XLSX_CONTENT_TYPE, reportToXlsx } from '../../../../../modules/reports/xlsx.js';

export const dynamic = 'force-dynamic';

// GET /reports/:id/export.xlsx (UAT-08): the CSV table as an Excel file. Same access rule as the CSV.
export const GET = route(async (request, { params }) => {
  const report = await loadReportForExport(request, (await params).id);
  return new Response(await reportToXlsx(report), {
    status: 200,
    headers: { 'content-type': XLSX_CONTENT_TYPE, 'content-disposition': `attachment; filename="${reportFilename(report, 'xlsx')}"`, 'cache-control': 'no-store' },
  });
});
