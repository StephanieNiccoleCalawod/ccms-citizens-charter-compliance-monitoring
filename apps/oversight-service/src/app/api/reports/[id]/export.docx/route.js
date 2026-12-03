import { route } from 'ccms-shared';
import { reportFilename } from '../../../../../modules/reports/csv.js';
import { DOCX_CONTENT_TYPE, reportToDocx } from '../../../../../modules/reports/docx.js';
import { loadReportForExport } from '../../../../../modules/reports/export-access.js';

export const dynamic = 'force-dynamic';

// GET /reports/:id/export.docx (UAT-08): the main figures as a Word file. Same access rule as the CSV.
export const GET = route(async (request, { params }) => {
  const report = await loadReportForExport(request, (await params).id);
  return new Response(await reportToDocx(report), {
    status: 200,
    headers: { 'content-type': DOCX_CONTENT_TYPE, 'content-disposition': `attachment; filename="${reportFilename(report, 'docx')}"`, 'cache-control': 'no-store' },
  });
});
