import { route } from 'ccms-shared';
import { reportCsvFilename, reportToCsv } from '../../../../../modules/reports/csv.js';
import { loadReportForExport } from '../../../../../modules/reports/export-access.js';

export const dynamic = 'force-dynamic';

// GET /reports/:id/export.csv: UTF-8 with a byte-order mark, one row per service plus a total row, MM/DD/YYYY.
export const GET = route(async (request, { params }) => {
  const report = await loadReportForExport(request, (await params).id);
  const name = reportCsvFilename(report);
  return new Response(reportToCsv(report), {
    status: 200,
    headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'no-store' },
  });
});
