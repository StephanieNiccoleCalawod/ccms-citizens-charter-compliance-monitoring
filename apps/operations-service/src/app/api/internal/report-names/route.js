import { Errors, isUuid, json, readJson, requireServiceKey, route } from 'ccms-shared';
import { getDb } from '../../../../lib/data-source.js';

export const dynamic = 'force-dynamic';

// Trusted service callers provide only the office/service pairs already present in an authorized report.
export const POST = route(async (request) => {
  requireServiceKey(request);
  const body = await readJson(request);
  if (!Array.isArray(body?.pairs) || body.pairs.length > 100 || body.pairs.some((p) => !isUuid(p?.office_id) || !isUuid(p?.service_id))) {
    throw Errors.validation('Provide up to 100 valid office and service pairs.');
  }
  if (!body.pairs.length) return json({ items: [] });
  const rows = await (await getDb()).query(`SELECT DISTINCT ON (t.office_id, t.service_id)
      t.office_id, t.service_id, t.office_name, t.service_name
    FROM transactions t JOIN jsonb_to_recordset($1::jsonb) AS wanted(office_id uuid, service_id uuid)
      ON t.office_id = wanted.office_id AND t.service_id = wanted.service_id
    ORDER BY t.office_id, t.service_id, t.started_at DESC, t.transaction_id DESC`, [JSON.stringify(body.pairs)]);
  return json({ items: rows }, 200, { 'cache-control': 'no-store' });
});
