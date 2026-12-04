import { Errors } from 'ccms-shared';
import { foldName, isRegistryExpired } from './lookup.js';

const FOLDED_NAME = "lower(regexp_replace(normalize(full_name, NFD), '[̀-ͯ]', '', 'g'))";
const STATUS = { STUDENT: 'ENROLLED', ENROLLED: 'ENROLLED', ALUMNI: 'ALUMNI' };

export function parseDirectoryQuery(params) {
  const details = {};
  for (const key of params.keys()) {
    if (!['q', 'program', 'status', 'page', 'page_size'].includes(key)) details[key] = 'Unknown parameter';
    if (params.getAll(key).length > 1) details[key] = 'Give one value';
  }
  const q = (params.get('q') ?? '').normalize('NFC').trim();
  const program = (params.get('program') ?? '').trim().toUpperCase();
  const rawStatus = params.get('status') ?? '';
  const status = rawStatus ? STATUS[rawStatus] : null;
  const pageText = params.get('page') ?? '1';
  const sizeText = params.get('page_size') ?? '50';
  const page = Number(pageText);
  const pageSize = Number(sizeText);
  if (q.length > 100 || /[\u0000-\u001f\u007f]/.test(q)) details.q = 'Use at most 100 characters';
  if (program && !/^[A-Z0-9-]{2,20}$/.test(program)) details.program = 'Invalid program code';
  if (rawStatus && !status) details.status = 'Status must be STUDENT, ENROLLED or ALUMNI';
  if (!/^\d+$/.test(pageText) || !Number.isSafeInteger(page) || page < 1 || page > 100000) details.page = 'Page must be from 1 to 100000';
  if (!/^\d+$/.test(sizeText) || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) details.page_size = 'Page size must be from 1 to 100';
  if (Object.keys(details).length) throw Errors.validation('Please correct the directory filters', details);
  return { q, needle: foldName(q), program: program || null, status, page, pageSize };
}

/** Administrator browsing; filters are applied before pagination. Never returns email. */
export async function listRegistryDirectory(db, filters, { today }) {
  const { q, needle, program, status, page, pageSize } = filters;
  const [result] = await db.query(
    `WITH matching AS MATERIALIZED (
       SELECT student_number, full_name, program, year_level, status, valid_until::text AS valid_until,
              ${FOLDED_NAME} AS folded
         FROM registry_people
        WHERE ($3::text IS NULL OR program = $3) AND ($4::text IS NULL OR status = $4)
          AND ($1 = '' OR student_number = $1 OR strpos(${FOLDED_NAME}, $2) > 0)
     ), page_rows AS (
       SELECT * FROM matching
        ORDER BY folded COLLATE "C", student_number COLLATE "C"
        LIMIT $5 OFFSET $6
     )
     SELECT (SELECT count(*)::int FROM matching) AS total,
            coalesce((SELECT jsonb_agg(to_jsonb(p) - 'folded' ORDER BY folded COLLATE "C", student_number COLLATE "C") FROM page_rows p), '[]'::jsonb) AS items`,
    [q, needle, program, status, pageSize, (page - 1) * pageSize],
  );
  return {
    items: result.items.map(row => ({ ...row, is_expired: isRegistryExpired(row, today) })),
    total: result.total, page, page_size: pageSize,
  };
}
