import { randomUUID } from 'node:crypto';
import { AppError, Errors, ROLES, isUuid, isValidManilaDate, serviceApiBase } from 'ccms-shared';

// Personal reports are immutable snapshots from Operations. The browser sends only its date range; Oversight asks
// Operations with the caller's signed token so a person can never submit fabricated figures or another person's work.
const UNAVAILABLE = 'Your personal report cannot be generated right now. Please try again in a few minutes.';
const SELECT = `report_id, office_id, person_id, person_name, to_char(period_from, 'YYYY-MM-DD') AS period_from,
  to_char(period_to, 'YYYY-MM-DD') AS period_to, status, figures, generated_at, published_at`;
const rowsOf = (result) => (Array.isArray(result) && Array.isArray(result[0]) ? result[0] : result);
const lower = (value) => String(value ?? '').toLowerCase();
const iso = (value) => (value ? new Date(value).toISOString() : null);

export const personalReportDto = (row, { withFigures = true } = {}) => ({
  report_id: row.report_id,
  office_id: row.office_id,
  person_id: row.person_id,
  person_name: row.person_name ?? null,
  from: row.period_from,
  to: row.period_to,
  status: row.status,
  generated_at: iso(row.generated_at),
  published_at: iso(row.published_at),
  ...(withFigures ? { report: row.figures } : {}),
});

function assertOwner(actor) {
  if (actor?.role !== ROLES.OFFICE_STAFF || !isUuid(actor?.id) || !isUuid(actor?.officeId)) throw Errors.forbidden();
}

export function parsePersonalReportPeriod(body) {
  const from = body?.from;
  const to = body?.to;
  const details = {};
  if (typeof from !== 'string' || !isValidManilaDate(from)) details.from = 'Choose a valid first date.';
  if (typeof to !== 'string' || !isValidManilaDate(to)) details.to = 'Choose a valid last date.';
  if (!details.from && !details.to && from > to) details.to = 'The last date must not be before the first date.';
  if (Object.keys(details).length) throw Errors.validation('Choose a valid report period.', details);
  return { from, to };
}

/** Read the authoritative, caller-scoped snapshot from Operations. A caller cannot choose the person or office. */
export async function readPersonalSnapshot(actor, period, { authorization, env = process.env, fetchImpl = fetch, now = new Date() } = {}) {
  const base = serviceApiBase(env.OPERATIONS_SERVICE_URL);
  if (!base || !authorization) throw new AppError(503, 'OPERATIONS_UNAVAILABLE', UNAVAILABLE);
  const query = new URLSearchParams({ scope: 'person', office_id: actor.officeId, person_id: actor.id, from: period.from, to: period.to });
  let response;
  try {
    response = await fetchImpl(`${base}/reports/people?${query}`, {
      headers: { accept: 'application/json', authorization }, signal: AbortSignal.timeout(5000),
    });
  } catch {
    throw new AppError(503, 'OPERATIONS_UNAVAILABLE', UNAVAILABLE);
  }
  if (response.status === 401 || response.status === 403) throw Errors.forbidden('You do not have permission to generate this report.');
  if (!response.ok) throw new AppError(503, 'OPERATIONS_UNAVAILABLE', UNAVAILABLE);
  const report = await response.json().catch(() => null);
  if (!report || report.scope !== 'person' || lower(report.office_id) !== lower(actor.officeId) || lower(report.person_id) !== lower(actor.id) ||
      report.from !== period.from || report.to !== period.to || !Array.isArray(report.items)) {
    throw new AppError(503, 'OPERATIONS_UNAVAILABLE', UNAVAILABLE);
  }
  const own = report.items.find((item) => lower(item?.person_id) === lower(actor.id));
  if (!own || !report.items.every((item) => lower(item?.person_id) === lower(actor.id))) {
    throw new AppError(503, 'OPERATIONS_UNAVAILABLE', UNAVAILABLE);
  }
  const name = typeof own.person_name === 'string' ? own.person_name.trim().slice(0, 200) || null : null;
  return { figures: { ...report, generated_at: now.toISOString() }, personName: name };
}

async function loadOwned(db, actor, id, { forUpdate = false } = {}) {
  if (!isUuid(id)) throw Errors.notFound('Personal report not found.', 'PERSONAL_REPORT_NOT_FOUND');
  const [row] = rowsOf(await db.query(
    `SELECT ${SELECT} FROM personal_reports WHERE report_id = $1 AND person_id = $2 AND office_id = $3${forUpdate ? ' FOR UPDATE' : ''}`,
    [id, actor.id, actor.officeId],
  ));
  if (!row) throw Errors.notFound('Personal report not found.', 'PERSONAL_REPORT_NOT_FOUND');
  return row;
}

/** Create a personal draft, or refresh its saved snapshot while it remains a draft. */
export async function createPersonalReport(db, actor, body, options = {}) {
  assertOwner(actor);
  const period = parsePersonalReportPeriod(body);
  const snapshot = await readPersonalSnapshot(actor, period, options);
  const now = options.now ?? new Date();
  return db.transaction(async (manager) => {
    const [draft] = rowsOf(await manager.query(
      `SELECT report_id FROM personal_reports WHERE person_id = $1 AND period_from = $2 AND period_to = $3 AND status = 'DRAFT' FOR UPDATE`,
      [actor.id, period.from, period.to],
    ));
    let id;
    if (draft) {
      id = draft.report_id;
      await manager.query(`UPDATE personal_reports SET figures = $2::jsonb, person_name = $3, generated_at = $4
        WHERE report_id = $1 AND status = 'DRAFT'`, [id, JSON.stringify(snapshot.figures), snapshot.personName, now]);
    } else {
      const [published] = rowsOf(await manager.query(
        `SELECT report_id FROM personal_reports WHERE person_id = $1 AND period_from = $2 AND period_to = $3 AND status = 'PUBLISHED'`,
        [actor.id, period.from, period.to],
      ));
      if (published) throw Errors.conflict('You already uploaded a personal report for this period.', 'PERSONAL_REPORT_ALREADY_PUBLISHED', { report_id: published.report_id });
      id = randomUUID();
      await manager.query(`INSERT INTO personal_reports
        (report_id, office_id, person_id, person_name, period_from, period_to, status, figures, generated_at)
        VALUES ($1, $2, $3, $4, $5, $6, 'DRAFT', $7::jsonb, $8)`,
      [id, actor.officeId, actor.id, snapshot.personName, period.from, period.to, JSON.stringify(snapshot.figures), now]);
    }
    return personalReportDto(await loadOwned(manager, actor, id));
  });
}

/** Only the current Office Staff member can see their own personal report list, including drafts. */
export async function listPersonalReports(db, actor, params) {
  assertOwner(actor);
  if ([...params.keys()].some((key) => !['status', 'page', 'page_size'].includes(key))) {
    throw Errors.validation('Choose valid report filters.');
  }
  const status = params.get('status');
  if (status && !['DRAFT', 'PUBLISHED'].includes(status)) throw Errors.validation('Choose a valid status.', { status: 'Choose a valid status.' });
  const page = Number(params.get('page') ?? 1);
  const pageSize = Number(params.get('page_size') ?? 20);
  if (!Number.isInteger(page) || page < 1 || page > 1_000_000 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    throw Errors.validation('Choose a valid page size.', { page: 'Choose a valid page size.' });
  }
  const values = [actor.id, actor.officeId];
  const filter = status ? ` AND status = $${values.push(status)}` : '';
  const [{ total }] = rowsOf(await db.query(`SELECT count(*)::int AS total FROM personal_reports WHERE person_id = $1 AND office_id = $2${filter}`, values));
  const rows = rowsOf(await db.query(`SELECT ${SELECT} FROM personal_reports WHERE person_id = $1 AND office_id = $2${filter}
    ORDER BY period_from DESC, generated_at DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, values));
  return { items: rows.map((row) => personalReportDto(row, { withFigures: false })), total, page, page_size: pageSize };
}

export async function fetchPersonalReport(db, actor, id) {
  assertOwner(actor);
  return personalReportDto(await loadOwned(db, actor, id));
}

/** Upload means publishing the frozen snapshot already held in the draft; there is no file attachment. */
export async function publishPersonalReport(db, actor, id, body, { now = new Date() } = {}) {
  assertOwner(actor);
  if (body?.confirm !== true) throw Errors.validation('Confirm that you want to upload this report.', { confirm: 'Confirm that you want to upload this report.' });
  return db.transaction(async (manager) => {
    const row = await loadOwned(manager, actor, id, { forUpdate: true });
    if (row.status !== 'DRAFT') throw Errors.conflict('This personal report was already uploaded.', 'PERSONAL_REPORT_NOT_A_DRAFT');
    await manager.query(`UPDATE personal_reports SET status = 'PUBLISHED', published_at = $2 WHERE report_id = $1 AND status = 'DRAFT'`, [row.report_id, now]);
    await manager.query(`INSERT INTO audit_log
      (audit_id, actor_user_id, actor_role, action, entity_type, entity_id, office_id, before_value, after_value, occurred_at)
      VALUES ($1, $2, $3, 'PERSONAL_REPORT_PUBLISHED', 'personal_report', $4, $5, $6::jsonb, $7::jsonb, $8)`,
    [randomUUID(), actor.id, actor.role, row.report_id, row.office_id,
      JSON.stringify({ status: 'DRAFT' }), JSON.stringify({ status: 'PUBLISHED', from: row.period_from, to: row.period_to }), now]);
    return personalReportDto(await loadOwned(manager, actor, id));
  });
}
