import { Errors, buildErrorBody, clientIp, createDbStore, createRateLimiter, isUuid, publicLimits } from 'ccms-shared';
import { getDb } from '../data-source.js';
import { likePattern, manilaToday, parsePaging, standardText } from './catalogue-rules.js';
import { listDocumentRows } from './documents.js';

// The public endpoints are limited per client address. The counter lives in a table in this service's
// own Neon database (rate_limit_hits), so it holds across serverless instances.
export const publicLimiter = createRateLimiter({ store: createDbStore(getDb) });

export const RATE_LIMITED = 'Too many requests. Please wait a moment and try again.';

/**
 * Applies the shared limiter per client address. Returns null when allowed, or a ready 429
 * Response (readable message + Retry-After). Needs the `route` wrapper for the correlation id.
 */
export async function limitPublicRequest(request, correlationId) {
  const key = clientIp(request) ?? 'unknown';
  const result = await publicLimiter.check(key, publicLimits());
  if (result.allowed) return null;
  const body = buildErrorBody({ code: 'RATE_LIMITED', message: RATE_LIMITED, correlationId: correlationId });
  return new Response(JSON.stringify(body), {
    status: 429,
    headers: { 'content-type': 'application/json; charset=utf-8', 'retry-after': String(result.retryAfterSeconds) },
  });
}

// Active services with a standard in force today. Only fields safe for citizens are selected.
const PUBLIC_FROM = `
  FROM services s
  JOIN offices o ON o.office_id = s.office_id
  JOIN service_standards st
    ON st.service_id = s.service_id
   AND st.effective_from <= $1::date
   AND (st.effective_to IS NULL OR st.effective_to >= $1::date)
  WHERE s.is_active = true`;

function toPublicSummary(row) {
  return {
    service_id: row.service_id,
    service_name: row.service_name,
    office_name: row.office_name,
    classification: row.classification,
    standard_text: standardText(row.duration_days, row.duration_hours, row.duration_minutes),
    duration_days: row.duration_days,
    duration_hours: row.duration_hours,
    duration_minutes: row.duration_minutes,
  };
}

// Service-First Ticketing: `office_code` is an optional, reliable filter (an office's QR links to
// /queue/take?office=<code>, which this lets the ticket page turn into a real server-side filter instead of a
// name-matching guess). `search` stays exactly as before and the two can combine.
export async function listPublicServices(dataSource, params) {
  const { page, pageSize } = parsePaging(params, { defaultSize: 12, maxSize: 50 });
  const search = params.get('search')?.trim();
  const officeCode = params.get('office_code')?.trim();
  const values = [manilaToday()];
  let filterSql = '';
  if (officeCode) {
    values.push(officeCode);
    filterSql += ` AND lower(o.office_code) = lower($${values.length})`;
  }
  if (search) {
    values.push(likePattern(search));
    filterSql += ` AND (s.service_name ILIKE $${values.length} OR o.office_name ILIKE $${values.length})`;
  }
  const [{ total }] = await dataSource.query(`SELECT count(*)::int AS total ${PUBLIC_FROM}${filterSql}`, values);
  values.push(pageSize, (page - 1) * pageSize);
  const rows = await dataSource.query(
    `SELECT s.service_id, s.service_name, o.office_name, s.classification,
            st.duration_days, st.duration_hours, st.duration_minutes
     ${PUBLIC_FROM}${filterSql} ORDER BY lower(s.service_name), s.service_id LIMIT $${values.length - 1} OFFSET $${values.length}`,
    values,
  );
  return { items: rows.map(toPublicSummary), page, page_size: pageSize, total };
}

export async function getPublicService(dataSource, id) {
  const rows = isUuid(id)
    ? await dataSource.query(
        `SELECT s.service_id, s.service_name, o.office_name, s.classification, s.processing_steps, s.fees,
                s.who_may_avail, st.duration_days, st.duration_hours, st.duration_minutes
         ${PUBLIC_FROM} AND s.service_id = $2`,
        [manilaToday(), id],
      )
    : [];
  if (!rows[0]) throw Errors.notFound('Service not found', 'SERVICE_NOT_FOUND');
  const documents = (await listDocumentRows(dataSource, id)).map((d) => ({
    document_name: d.document_name,
    is_mandatory: d.is_mandatory,
    notes: d.notes ?? null,
  }));
  const { service_id, service_name, office_name, classification, standard_text } = toPublicSummary(rows[0]);
  return {
    service: {
      service_id,
      service_name,
      office_name,
      classification,
      standard_text,
      processing_steps: rows[0].processing_steps ?? null,
      fees: rows[0].fees ?? null,
      who_may_avail: rows[0].who_may_avail ?? null,
      documents,
    },
  };
}
