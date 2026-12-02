import { ROLES, json, requirePermission, route } from 'ccms-shared';
import { getDb } from '../../../../lib/data-source.js';
import { getServiceDetail, serviceDetailFilename, serviceDetailToCsv } from '../../../../modules/reports/service-detail.js';

export const dynamic = 'force-dynamic';
// UAT-05: GET /reports/service-detail?office_id=&service_id=&months=1|3|6 (or period / from / to / term / school_year)[&format=csv].
// Computed on demand, nothing stored. The Office Head (own office) and the Super Admin only.
const canRead = requirePermission([ROLES.SUPER_ADMIN, ROLES.OFFICE_HEAD]);

export const GET = route(async (request) => {
  const user = await canRead(request);
  const params = new URL(request.url).searchParams;
  const report = await getServiceDetail(await getDb(), user, params, { authorization: request.headers.get('authorization') });
  if (params.get('format') === 'csv') {
    return new Response(serviceDetailToCsv(report), {
      status: 200,
      headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${serviceDetailFilename(report)}"`, 'cache-control': 'no-store' },
    });
  }
  return json(report, 200, { 'cache-control': 'no-store' });
});
