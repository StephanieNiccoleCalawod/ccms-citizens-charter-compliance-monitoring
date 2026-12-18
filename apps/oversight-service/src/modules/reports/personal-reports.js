import { randomUUID } from 'node:crypto';
import { AppError, Errors, ROLES, isUuid, serviceApiBase, toManilaDate } from 'ccms-shared';
import { historicalReportFormat, includesTransactionDetails } from 'ccms-shared/report-formats';
import { fetchReportOfficeName } from './names.js';
import { isWindowOpen } from './submission-window.js';
import { assertSnapshotCurrent, validateAvailableReportFormat } from './format-validation.js';
import { loadPreview, storePreview } from './preview-store.js';
import { background } from '../../lib/background.js';
import { noticeStaffReport } from '../notifications/notice-emails.js';

// Personal reports (personal_reports table): a snapshot belonging to exactly one person, first kept as a DRAFT,
// then frozen by that same person through Publish. Two independent features share this table, told apart by `kind`:
//   'person'       Report by Person - the caller's own scope=person figures from Operations' /reports/people.
//                   Unrestricted by any submission window (unchanged from before this feature existed).
//   'transaction'  the Office Staff Transaction Report - the caller's own figures from Operations' /reports/my-log.
//                   Publish only succeeds while the caller's office has an open submission window (see
//                   submission-window.js); Save as draft never checks it.
// Both kinds reuse Operations' own scoping (my-log.js/people.js already pin every query to the caller), so this
// module never sends an office_id or person_id Operations would have to trust - only the caller's own bearer token.
const rowsOf = (result) => (Array.isArray(result) && Array.isArray(result[0]) ? result[0] : result);
const lower = (v) => (v ? String(v).toLowerCase() : v);
const iso = (v) => (v ? new Date(v).toISOString() : null);
const unavailable = (why) => new AppError(503, 'OPERATIONS_UNAVAILABLE', 'The figures could not be loaded right now. Nothing was saved. Please try again in a few minutes.', { why });

async function getJson(url, authorization, fetchImpl) {
  let response;
  try {
    response = await fetchImpl(url, { headers: { accept: 'application/json', authorization }, signal: AbortSignal.timeout(5000) });
  } catch (err) {
    throw unavailable(err?.name === 'TimeoutError' ? 'timeout' : 'unreachable');
  }
  if (!response.ok) throw unavailable(`status ${response.status}`);
  try {
    return await response.json();
  } catch {
    throw unavailable('unreadable answer');
  }
}

/** The Transaction Report's own figures: GET /reports/my-log on Operations, already scoped server-side to the caller. */
export async function fetchMyLog({ from, to, authorization, env = process.env, fetchImpl = fetch }) {
  const base = serviceApiBase(env.OPERATIONS_SERVICE_URL);
  if (!base) throw unavailable('OPERATIONS_SERVICE_URL is not configured');
  return getJson(`${base}/reports/my-log?${new URLSearchParams({ from, to })}`, authorization, fetchImpl);
}

/** Report by Person's own figures (always scope=person, the caller themselves): GET /reports/people on Operations. */
export async function fetchPeopleReport({ officeId, personId, from, to, authorization, env = process.env, fetchImpl = fetch }) {
  const base = serviceApiBase(env.OPERATIONS_SERVICE_URL);
  if (!base) throw unavailable('OPERATIONS_SERVICE_URL is not configured');
  const qs = new URLSearchParams({ scope: 'person', office_id: officeId, person_id: personId, from, to });
  return getJson(`${base}/reports/people?${qs}`, authorization, fetchImpl);
}

const METADATA = `report_id, office_id, person_id, person_name, kind, to_char(period_from, 'YYYY-MM-DD') AS period_from,
  to_char(period_to, 'YYYY-MM-DD') AS period_to, status, generated_at, published_at, figures->>'report_format' AS report_format`;
const SELECT = `${METADATA}, figures`;

function mayUseOwnReport(row, actor) {
  return actor.role === ROLES.OFFICE_STAFF && row && lower(row.person_id) === lower(actor.id)
    && (!includesTransactionDetails(row.report_format ?? row.figures?.report_format) || lower(row.office_id) === lower(actor.officeId));
}

function personalDto(row) {
  return {
    report_id: row.report_id, office_id: row.office_id, person_id: row.person_id, person_name: row.person_name,
    kind: row.kind, from: row.period_from, to: row.period_to, status: row.status, figures: row.figures,
    ...(row.kind === 'transaction' ? { report_format: historicalReportFormat(row.report_format ?? row.figures?.report_format) } : {}),
    generated_at: iso(row.generated_at), published_at: iso(row.published_at),
  };
}

function normalizeDate(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  const parsed = new Date(`${trimmed}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== trimmed) return null;
  return trimmed;
}

/** The date range and which kind of personal report this is; an explicit reportId resaves that exact record. */
function parsePersonalGenerate(body, now = new Date()) {
  const from = normalizeDate(body?.from);
  const to = normalizeDate(body?.to);
  const today = toManilaDate(now);
  if (from && from > today) throw Errors.validation('Start date cannot be after today.', { from: 'Start date cannot be after today.' });
  if (to && to > today) throw Errors.validation('End date cannot be after today.', { to: 'End date cannot be after today.' });
  if (!from || !to || from > to) throw Errors.validation('Choose a valid date range.', { from: 'Choose a valid date range.' });
  const kind = body?.kind === 'transaction' ? 'transaction' : 'person';
  const reportIdRaw = body?.reportId ?? body?.report_id ?? null;
  if (reportIdRaw !== null && reportIdRaw !== undefined && reportIdRaw !== '' && !isUuid(reportIdRaw)) {
    throw Errors.notFound('Report not found', 'REPORT_NOT_FOUND');
  }
  return { from, to, kind, reportId: reportIdRaw ? String(reportIdRaw).toLowerCase() : null };
}

// Tests replace these (setMyLogProvider/setPeopleReportProvider, mirroring names.js's setNamesProvider); production uses the real HTTP calls.
let myLogProvider = fetchMyLog;
let peopleReportProvider = fetchPeopleReport;
export const setMyLogProvider = (fn) => { myLogProvider = fn ?? fetchMyLog; };
export const setPeopleReportProvider = (fn) => { peopleReportProvider = fn ?? fetchPeopleReport; };

async function buildPersonalFigures(actor, { kind, from, to, authorization }) {
  if (kind === 'transaction') {
    const report = await myLogProvider({ from, to, authorization });
    return { figures: report, officeId: lower(report?.header?.office_id) ?? lower(actor.officeId) };
  }
  const report = await peopleReportProvider({ officeId: actor.officeId, personId: actor.id, from, to, authorization });
  return { figures: report, officeId: lower(actor.officeId) };
}

/** Build a server-owned personal snapshot; a client cannot substitute transaction data. */
export async function previewPersonalReport(db, actor, body, { authorization, now = new Date(), enableDetailed = false } = {}) {
  if (actor.role !== ROLES.OFFICE_STAFF) throw Errors.forbidden();
  const format = validateAvailableReportFormat(body, { enableDetailed });
  const { from, to, kind } = parsePersonalGenerate(body, now);
  const { figures, officeId } = await buildPersonalFigures(actor, { kind, from, to, authorization });
  if (!officeId || lower(officeId) !== lower(actor.officeId)) throw Errors.forbidden();
  const officeName = await fetchReportOfficeName(officeId, { authorization }).catch(() => null);
  const stamped = figures?.header ? { ...figures, header: { ...figures.header, office_name: officeName, generated_at: figures.header.generated_at ?? now.toISOString() } } : figures;
  const snapshot = { type: 'personal', actor_id: actor.id, office_id: officeId, kind, from, to,
    generated_at: stamped?.header?.generated_at ?? now.toISOString(), figures: { ...stamped, report_format: format, snapshot_id: randomUUID() } };
  const token = await storePreview(db, actor, snapshot);
  return { ...snapshot, preview_token: token };
}

/**
 * POST /reports/personal: saves (or re-saves) one of the caller's own draft snapshots.
 *   no reportId   the first save for this (person, kind, period) - atomic ON CONFLICT ensures concurrent multi-tab
 *                 saves converge on the same DRAFT row rather than failing or creating duplicates, enforced by
 *                 unique index (person_id, kind, period_from, period_to) WHERE status='DRAFT'.
 *   a reportId    updates that exact draft row; if its dates move onto another draft for the same (person, kind,
 *                 period_from, period_to), returns 409 PERSONAL_REPORT_DRAFT_EXISTS naming the existing draft.
 */
export async function savePersonalDraft(db, actor, body, { authorization, now = new Date(), enableDetailed = false } = {}) {
  if (actor.role !== ROLES.OFFICE_STAFF) throw Errors.forbidden();
  let preview = null;
  if (body?.previewToken) {
    preview = await loadPreview(db, actor, body.previewToken);
    if (preview.type !== 'personal' || lower(preview.actor_id) !== lower(actor.id) || lower(preview.office_id) !== lower(actor.officeId)) throw Errors.forbidden();
  }
  const request = preview ? { ...body, from: preview.from, to: preview.to, kind: preview.kind, reportFormat: preview.figures?.report_format } : body;
  const format = validateAvailableReportFormat(request, { enableDetailed });
  const { from, to, kind, reportId } = parsePersonalGenerate(request, now);
  const { figures, officeId } = preview ? { figures: preview.figures, officeId: preview.office_id } : await buildPersonalFigures(actor, { kind, from, to, authorization });
  const stampedFiguresBase = figures?.header
    ? { ...figures, header: { ...figures.header, generated_at: figures.header.generated_at ?? now.toISOString() } }
    : figures;
  const stampedFigures = kind === 'transaction' ? { ...stampedFiguresBase, report_format: format, snapshot_id: preview?.figures?.snapshot_id ?? randomUUID() } : stampedFiguresBase;
  const generatedAt = preview ? new Date(preview.generated_at) : now;
  try {
    return await db.transaction(async (manager) => {
      if (preview?.figures?.snapshot_id && !reportId) {
        // A retry may arrive after this exact draft has already been published.
        const [stored] = rowsOf(await manager.query(
          `SELECT ${SELECT} FROM personal_reports WHERE person_id = $1 AND office_id = $2 AND kind = $3
             AND period_from = $4 AND period_to = $5 AND figures->>'snapshot_id' = $6 FOR UPDATE`,
          [actor.id, officeId, kind, from, to, preview.figures.snapshot_id],
        ));
        if (stored) return personalDto(stored);
      }
      if (reportId) {
        const [row] = rowsOf(await manager.query(`SELECT person_id, office_id, kind, status, figures->>'report_format' AS report_format FROM personal_reports WHERE report_id = $1 FOR UPDATE`, [reportId]));
        if (!mayUseOwnReport(row, actor) || row.kind !== kind) throw Errors.notFound('Report not found', 'REPORT_NOT_FOUND');
        if (row.status !== 'DRAFT') throw Errors.conflict('This report is already published.', 'REPORT_NOT_A_DRAFT', { status: row.status });
        const [conflict] = rowsOf(await manager.query(
          `SELECT report_id FROM personal_reports
           WHERE person_id = $1 AND kind = $2 AND period_from = $3 AND period_to = $4 AND status = 'DRAFT' AND report_id <> $5
           FOR UPDATE`,
          [actor.id, kind, from, to, reportId],
        ));
        if (conflict) {
          throw Errors.conflict(
            'You already have a draft for those exact dates.',
            'PERSONAL_REPORT_DRAFT_EXISTS',
            { existing_report_id: conflict.report_id, from, to, kind },
          );
        }
        const [updated] = rowsOf(await manager.query(
          `UPDATE personal_reports
           SET office_id = $2, person_name = $3, period_from = $4, period_to = $5, figures = $6::jsonb, generated_at = $7
           WHERE report_id = $1
           RETURNING ${SELECT}`,
          [reportId, officeId, actor.fullName ?? null, from, to, JSON.stringify(stampedFigures), generatedAt],
        ));
        return personalDto(updated);
      }

      const [saved] = rowsOf(await manager.query(
        `INSERT INTO personal_reports (report_id, office_id, person_id, person_name, kind, period_from, period_to, status, figures, generated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'DRAFT', $8::jsonb, $9)
         ON CONFLICT (person_id, kind, period_from, period_to) WHERE status = 'DRAFT'
         DO UPDATE SET office_id = EXCLUDED.office_id, person_name = EXCLUDED.person_name, figures = EXCLUDED.figures, generated_at = EXCLUDED.generated_at
         WHERE personal_reports.office_id = EXCLUDED.office_id OR COALESCE(personal_reports.figures->>'report_format', 'summary') = 'summary'
         RETURNING ${SELECT}`,
        [randomUUID(), officeId, actor.id, actor.fullName ?? null, kind, from, to, JSON.stringify(stampedFigures), generatedAt],
      ));
      if (!saved) throw Errors.forbidden();
      return personalDto(saved);
    });
  } catch (err) {
    if (reportId && err?.code === '23505') {
      const [winner] = rowsOf(await db.query(
        `SELECT report_id FROM personal_reports WHERE person_id = $1 AND kind = $2 AND period_from = $3 AND period_to = $4 AND status = 'DRAFT'`,
        [actor.id, kind, from, to],
      ));
      throw Errors.conflict(
        'You already have a draft for those exact dates.',
        'PERSONAL_REPORT_DRAFT_EXISTS',
        { existing_report_id: winner?.report_id ?? null, from, to, kind },
      );
    }
    throw err;
  }
}

export async function fetchPersonalReport(db, actor, id) {
  if (!isUuid(id)) throw Errors.notFound('Report not found', 'REPORT_NOT_FOUND');
  const [row] = rowsOf(await db.query(`SELECT ${SELECT} FROM personal_reports WHERE report_id = $1`, [id]));
  const owner = mayUseOwnReport(row, actor);
  const recipient = row?.status === 'PUBLISHED' &&
    (actor.role === ROLES.SUPER_ADMIN || (row.kind === 'transaction' && actor.role === ROLES.OFFICE_HEAD && actor.officeId && lower(row.office_id) === lower(actor.officeId)));
  if (!row || (!owner && !recipient)) throw Errors.notFound('Report not found', 'REPORT_NOT_FOUND');
  return personalDto(row);
}

/** An Office Staff member may discard only their own unpublished personal-report draft. */
export async function deletePersonalReportDraft(db, actor, id) {
  if (!isUuid(id)) throw Errors.notFound('Report not found', 'REPORT_NOT_FOUND');
  return db.transaction(async (manager) => {
    const [row] = rowsOf(await manager.query(`SELECT ${SELECT} FROM personal_reports WHERE report_id = $1 FOR UPDATE`, [id]));
    if (!mayUseOwnReport(row, actor)) throw Errors.notFound('Report not found', 'REPORT_NOT_FOUND');
    if (row.status !== 'DRAFT') {
      throw Errors.conflict('Only a draft report can be deleted.', 'REPORT_NOT_A_DRAFT', { status: row.status });
    }
    const [removed] = rowsOf(await manager.query('SELECT delete_personal_draft_report($1) AS deleted', [id]));
    if (!removed?.deleted) {
      throw Errors.conflict('This report is no longer a draft and was not deleted.', 'REPORT_NOT_A_DRAFT');
    }
    await manager.query(
      `INSERT INTO audit_log (audit_id, actor_user_id, actor_role, action, entity_type, entity_id, office_id, before_value, after_value, occurred_at)
       VALUES ($1, $2, $3, 'STAFF_REPORT_DRAFT_DELETED', 'personal_report', $4, $5, $6::jsonb, $7::jsonb, now())`,
      [randomUUID(), actor.id, actor.role, id, row.office_id,
        JSON.stringify({ status: 'DRAFT', kind: row.kind, from: row.period_from, to: row.period_to }),
        JSON.stringify({ deleted: true })],
    );
    return { report_id: id, deleted: true };
  });
}

/** GET /reports/personal?kind=&status=&page=&page_size= : the caller's own, newest saved generation first. */
export async function listPersonalReports(db, actor, params) {
  const staff = actor.role === ROLES.OFFICE_STAFF;
  if (!staff && actor.role !== ROLES.OFFICE_HEAD && actor.role !== ROLES.SUPER_ADMIN) throw Errors.forbidden();
  const where = staff ? ['person_id = $1'] : ["kind = 'transaction'", "status = 'PUBLISHED'"];
  const values = staff ? [actor.id, actor.officeId ?? null] : [];
  if (staff) where.push("(office_id = $2::uuid OR COALESCE(figures->>'report_format', 'summary') = 'summary')");
  if (actor.role === ROLES.OFFICE_HEAD) {
    values.push(actor.officeId ?? null);
    where.push(`office_id = $${values.length}::uuid`);
  }
  const kind = params.get('kind');
  if (kind) {
    if (!['person', 'transaction'].includes(kind)) throw Errors.validation('Choose a valid kind.', { kind: 'Choose a valid kind.' });
    values.push(kind);
    where.push(`kind = $${values.length}`);
  }
  const status = params.get('status');
  if (status) {
    if (!['DRAFT', 'PUBLISHED'].includes(status)) throw Errors.validation('Choose a valid status.', { status: 'Choose a valid status.' });
    values.push(status);
    where.push(`status = $${values.length}`);
  }
  const fromParam = params.get('from');
  const toParam = params.get('to');
  const normFrom = fromParam ? normalizeDate(fromParam) : null;
  const normTo = toParam ? normalizeDate(toParam) : null;
  if ((fromParam && !normFrom) || (toParam && !normTo) || (normFrom && normTo && normFrom > normTo)) {
    throw Errors.validation('Choose a valid date range.', { from: 'Choose a valid date range.' });
  }
  if (normFrom) {
    values.push(normFrom);
    where.push(`period_from = $${values.length}`);
  }
  if (normTo) {
    values.push(normTo);
    where.push(`period_to = $${values.length}`);
  }
  const details = {};
  const num = (name, fallback, max) => {
    const raw = params.get(name);
    if (raw === null || raw === '') return fallback;
    const n = /^\d+$/.test(raw) ? Number(raw) : NaN;
    if (!Number.isInteger(n) || n < 1 || n > max) { details[name] = `${name} must be a whole number from 1 to ${max}`; return fallback; }
    return n;
  };
  const page = num('page', 1, 1_000_000);
  const pageSize = num('page_size', 20, 100);
  if (Object.keys(details).length) throw Errors.validation('Please correct the highlighted fields', details);
  const clause = `WHERE ${where.join(' AND ')}`;
  const [{ total }] = rowsOf(await db.query(`SELECT count(*)::int AS total FROM personal_reports ${clause}`, values));
  const columns = params.get('metadata_only') === 'true' ? METADATA : SELECT;
  const rows = rowsOf(await db.query(
    `SELECT ${columns} FROM personal_reports ${clause} ORDER BY generated_at DESC NULLS LAST, report_id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
    values,
  ));
  return { items: rows.map(personalDto), total, page, page_size: pageSize };
}

/**
 * POST /reports/personal/:id/publish {confirm: true}: freezes the draft.
 *   kind 'transaction'   only while the caller's office has an open submission window (checked here, inside the
 *                         same transaction as the status flip, so a window that closes mid-preview is still caught).
 *   kind 'person'         never window-checked - Report by Person keeps its existing, unrestricted behaviour.
 * Retry-safe: if the row is already PUBLISHED and still owned by the caller, this returns it as success instead of
 * erroring, so a retried Publish after a lost response never fails or double-processes.
 */
export async function publishPersonalReport(db, actor, id, body, { now = new Date() } = {}) {
  if (body?.confirm !== true) throw Errors.validation('Confirm that you want to publish this report.', { confirm: 'Confirm that you want to publish this report.' });
  if (!isUuid(id)) throw Errors.notFound('Report not found', 'REPORT_NOT_FOUND');
  let notice = null;
  const published = await db.transaction(async (manager) => {
    const [row] = rowsOf(await manager.query(`SELECT ${SELECT} FROM personal_reports WHERE report_id = $1 FOR UPDATE`, [id]));
    if (!mayUseOwnReport(row, actor)) throw Errors.notFound('Report not found', 'REPORT_NOT_FOUND');
    assertSnapshotCurrent(body, row.figures);
    if (row.status === 'PUBLISHED') return personalDto(row); // idempotent: the owner's own retry after a lost response, not an error
    if (row.kind === 'transaction' && !(await isWindowOpen(manager, row.office_id, now))) {
      throw new AppError(409, 'SUBMISSION_WINDOW_CLOSED', 'Submissions are closed right now. Your draft has been kept - you can publish it once the window opens again.');
    }
    try {
      await manager.query(`UPDATE personal_reports SET status = 'PUBLISHED', published_at = $2 WHERE report_id = $1`, [id, now]);
    } catch (err) {
      if (err.code === '23505') throw Errors.conflict('You already published a report for this period.', 'PERSONAL_REPORT_ALREADY_PUBLISHED');
      throw err;
    }
    if (row.kind === 'transaction') {
      const afterValue = { status: 'PUBLISHED', person_name: row.person_name, from: row.period_from, to: row.period_to };
      await manager.query(
        `INSERT INTO audit_log (audit_id, actor_user_id, actor_role, action, entity_type, entity_id, office_id, before_value, after_value, occurred_at)
         VALUES ($1, $2, $3, 'STAFF_REPORT_PUBLISHED', 'personal_report', $4, $5, $6::jsonb, $7::jsonb, $8)`,
        [randomUUID(), actor.id, actor.role, id, row.office_id, JSON.stringify({ status: 'DRAFT' }), JSON.stringify(afterValue), now],
      );
      notice = { entity_id: id, office_id: row.office_id, after_value: afterValue };
    }
    const [updated] = rowsOf(await manager.query(`SELECT ${SELECT} FROM personal_reports WHERE report_id = $1`, [id]));
    return personalDto(updated);
  });
  // REV-06: the Office Head is emailed after the report is safely published; never blocks or undoes it.
  if (notice) background(() => noticeStaffReport(db, notice, { now }));
  return published;
}
