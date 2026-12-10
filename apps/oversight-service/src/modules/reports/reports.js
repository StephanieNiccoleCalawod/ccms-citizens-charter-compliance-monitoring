import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { AppError, Errors, ROLES, assertOfficeAccess, isUuid } from 'ccms-shared';
import { loadKpis } from '../analytics/kpi.js';
import { resolveReportPeriod } from './report-period.js';
import { resolveTermQuery } from '../analytics/term-period.js';
import { fetchHistoricalNames, loadNames } from './names.js';
import { withCurrentPublisherNames } from './current-names.js';
import { assertSnapshotCurrent, validateAvailableReportFormat } from './format-validation.js';
import { loadPreview, storePreview } from './preview-store.js';
import { loadReconciledSnapshot } from './detail-snapshot.js';
import { reportRatingSnapshot } from './rating-snapshot.js';
import { historicalReportFormat } from 'ccms-shared/report-formats';

// CC029 / CC030 / CC031: an office's accomplishment report for a period.
//   DRAFT       generated from the KPI module (the same figures as the dashboards); generating again refreshes it.
//   PUBLISHED   frozen. One per office and period. Later backdated, cancelled or auto-closed transactions do not change it.
//   SUPERSEDED  replaced by a newer version (published only with a reason); still readable.
// Who may do what (the server decides): Super Admin any office; Office Head their own office; Executive reads published and
// superseded reports of every office; Office Staff nothing until switch 4 exists (CC056). The Executive's view carries no names
// of staff and no staff ids; a report holds no per-staff figures at all.
export const PERIOD_TYPES = Object.freeze(['weekly', 'monthly', 'half_year', 'annual', 'custom']);
export const ACTION_PUBLISHED = 'REPORT_PUBLISHED';
export const ACTION_DRAFT_DELETED = 'REPORT_DRAFT_DELETED';
const METADATA = `report_id, office_id, office_name, service_id, service_name, period_type, to_char(period_from, 'YYYY-MM-DD') AS period_from,
  to_char(period_to, 'YYYY-MM-DD') AS period_to, version, status, generated_by, generated_at, published_by,
  published_by_name, published_at, supersede_reason, supersedes_report_id, owner_id,
  (SELECT n.report_id FROM reports n WHERE n.supersedes_report_id = r.report_id ORDER BY n.version DESC LIMIT 1) AS replaced_by_report_id,
  (SELECT n.version FROM reports n WHERE n.supersedes_report_id = r.report_id ORDER BY n.version DESC LIMIT 1) AS replaced_by_version`;
const SELECT = `${METADATA}, figures`;
const LIST_COLUMNS = `${METADATA}, figures->>'report_format' AS report_format, figures->>'generated_by_name' AS generated_by_name, figures->'saved_flow' AS saved_flow`;

const rowsOf = (result) => (Array.isArray(result) && Array.isArray(result[0]) ? result[0] : result);
const iso = (value) => (value ? new Date(value).toISOString() : null);
const lower = (value) => (value ? String(value).toLowerCase() : value);

/** The report as the browser gets it. Executive sees the publisher name but no account IDs. */
export function reportDto(row, viewer, { withFigures = true } = {}) {
  const executive = viewer.role === ROLES.EXECUTIVE || viewer.role === ROLES.OFFICE_STAFF; // omit staff identifiers
  const dto = {
    report_id: row.report_id, office_id: row.office_id, office_name: row.office_name,
    service_id: row.service_id, service_name: row.service_name, period_type: row.period_type,
    from: row.period_from, to: row.period_to, version: row.version, status: row.status === 'DRAFT' && (row.figures?.saved_flow ?? row.saved_flow) === true ? 'SAVED' : row.status,
    report_format: historicalReportFormat(row.report_format ?? row.figures?.report_format),
    generated_at: iso(row.generated_at), published_at: iso(row.published_at),
    supersede_reason: row.supersede_reason, supersedes_report_id: row.supersedes_report_id,
    replaced_by_report_id: row.replaced_by_report_id ?? null, replaced_by_version: row.replaced_by_version ?? null,
    // A Super Admin's own saved copy: never official, never published, seen by that Super Admin only.
    private_copy: Boolean(row.owner_id),
  };
  if (viewer.role === ROLES.EXECUTIVE && row.status === 'PUBLISHED') dto.published_by_name = row.published_by_name;
  if (!executive) {
    dto.generated_by = row.generated_by;
    dto.generated_by_name = row.figures?.generated_by_name ?? row.generated_by_name ?? null;
    dto.published_by = row.published_by;
    dto.published_by_name = row.published_by_name;
  }
  if (withFigures) {
    if (executive && row.figures) {
      dto.figures = { ...row.figures };
      delete dto.figures.generated_by_name;
      // Aggregate report access does not confer access to transaction references.
      delete dto.figures.detail_records;
    } else dto.figures = row.figures;
  }
  return dto;
}

async function reportDtos(rows, actor, options) {
  const executive = actor.role === ROLES.EXECUTIVE;
  const values = rows.map((row) => ({ ...reportDto(row, actor, options), ...(executive ? { published_by: row.published_by } : {}) }));
  const resolved = await withCurrentPublisherNames(values);
  if (executive) for (const report of resolved) delete report.published_by;
  return resolved;
}

// generate (Office Report, Whole Office/named office, Super Admin or Office Head) and publish (Office Head only,
// unchanged) are separate permissions - see the Reports-module plan, decision 6. `allowSuperAdmin` is true only
// from generateReport; publishReport always calls this with it false, so Super Admin generating a report never
// implies they can also publish it.
function assertMayManage(actor, officeId, { allowSuperAdmin = false } = {}) {
  if (allowSuperAdmin && actor.role === ROLES.SUPER_ADMIN) return; // any office, or Whole Office (officeId null)
  if (actor.role !== ROLES.OFFICE_HEAD) throw Errors.forbidden();
  assertOfficeAccess(actor, lower(officeId));
}

// serviceId narrows an Office Head's report to one named service in their office ("Whole Service" is serviceId
// null); never offered to Super Admin, whose own scoping is the office itself (Whole Office / a named office).
async function buildFigures(db, { officeId, serviceId = null, period, now, authorization, env, fetchImpl, actor, format = 'summary' }) {
  const snapshot = format === 'summary' ? null : await loadReconciledSnapshot(db, { officeId, serviceId, period, now });
  const [total, byService] = snapshot ? [snapshot.total, snapshot.byService] : await Promise.all([
    loadKpis(db, { officeId, serviceId, groupBy: 'total', period, now }),
    loadKpis(db, { officeId, serviceId, groupBy: 'service', period, now }),
  ]);
  // Open requests from earlier periods are included in the KPI's current pending count, but do not make an
  // otherwise empty period eligible. A completion in the period qualifies even if it started earlier.
  if (!officeId && total.totals.received === 0 && total.totals.outcomes.completed === 0) {
    throw Errors.badRequest('No transactions found for the selected period.', null, 'NO_TRANSACTIONS');
  }
  const names = await loadNames({ officeId, authorization, includeInactive: actor?.role === ROLES.SUPER_ADMIN, env, fetchImpl });
  const pairs = byService.groups.length ? rowsOf(await db.query(`SELECT DISTINCT service_id, office_id FROM analytics_transactions
    WHERE service_id = ANY($3::uuid[]) AND ($4::uuid IS NULL OR office_id = $4::uuid)
      AND ((started_at >= ($1::date::timestamp AT TIME ZONE 'Asia/Manila') AND started_at < (($2::date + 1)::timestamp AT TIME ZONE 'Asia/Manila'))
        OR (status = 'COMPLETED' AND ended_at >= ($1::date::timestamp AT TIME ZONE 'Asia/Manila') AND ended_at < (($2::date + 1)::timestamp AT TIME ZONE 'Asia/Manila'))
        OR status IN ('IN_PROGRESS', 'ON_HOLD'))`, [period.from, period.to, byService.groups.map((g) => g.service_id), officeId])) : [];
  const byId = new Map(pairs.map((p) => [String(p.service_id).toLowerCase(), p]));
  const missing = pairs.filter((p) => {
    const id = String(p.service_id).toLowerCase();
    const info = names.serviceOffices?.get(id);
    return !names.services.get(id) || !info?.office_name;
  });
  const historical = await fetchHistoricalNames(missing, { env, fetchImpl });
  // A named service must actually belong to the office the report is scoped to - never trusted from the client as-is.
  if (serviceId && officeId && ![...names.services.keys()].some((id) => String(id).toLowerCase() === serviceId)) {
    throw Errors.validation('Choose a service in your office.', { serviceId: 'Choose a service in your office.' });
  }
  return {
    office_name: names.officeName || (officeId ? ([...historical.values()].find((item) => String(item.office_id).toLowerCase() === officeId)?.office_name || `Unknown office (${officeId})`) : null),
    service_name: serviceId ? (names.services.get(serviceId) ?? null) : null,
    figures: {
      basis: 'Received counts by start date; results by end date. Auto-closed transactions count as late.',
      generated_for: { from: period.from, to: period.to },
      report_format: format, snapshot_id: randomUUID(),
      ...(format !== 'detailed' ? { ratings: await reportRatingSnapshot({ officeId, serviceId, period, authorization, env, fetchImpl }) } : {}),
      ...(snapshot ? { detail_records: snapshot.detail } : {}),
      total: total.totals,
      services: byService.groups
        .map(({ service_id: id, ...rest }) => {
          const key = String(id).toLowerCase();
          const pair = byId.get(key);
          const info = names.serviceOffices?.get(key);
          const old = pair && historical.get(`${String(pair.office_id).toLowerCase()}:${key}`);
          const oid = pair?.office_id ?? info?.office_id;
          return { service_id: id, service_name: names.services.get(key) || old?.service_name || `Unknown service (${id})`, office_id: oid, office_name: info?.office_name || old?.office_name || (oid ? `Unknown office (${oid})` : 'Unknown office'), ...rest };
        })
        .sort((a, b) => String(a.service_name ?? '~').localeCompare(String(b.service_name ?? '~')) || a.service_id.localeCompare(b.service_id)),
    },
  };
}

// Whole Office is an explicit flag on the wire (wholeOffice: true), never inferred from a missing officeId - the two
// are validated together so a request can never land on one or the other by accident (Reports-module plan, decision 7).
function parseGenerate(body) {
  const officeId = body?.officeId ?? body?.office_id;
  const wholeOffice = body?.wholeOffice === true || body?.whole_office === true;
  if (wholeOffice && officeId) throw Errors.validation('Choose either Whole Office or one office, not both.', { officeId: 'Choose either Whole Office or one office, not both.' });
  if (!wholeOffice && !isUuid(officeId)) throw Errors.validation('Choose an office.', { officeId: 'Choose an office.' });
  const serviceId = body?.serviceId ?? body?.service_id ?? null;
  if (serviceId !== null && serviceId !== undefined && serviceId !== '' && !isUuid(serviceId)) {
    throw Errors.validation('Choose a valid service.', { serviceId: 'Choose a valid service.' });
  }
  const requested = body?.periodType ?? body?.period_type ?? 'half_year';
  if (!PERIOD_TYPES.includes(requested)) throw Errors.validation('Choose weekly, monthly, half-year, annual or custom.', { periodType: 'Choose weekly, monthly, half-year, annual or custom.' });
  return {
    officeId: wholeOffice ? null : officeId.toLowerCase(),
    serviceId: serviceId ? String(serviceId).toLowerCase() : null,
    query: { period: requested, from: body?.from, to: body?.to, date: body?.date },
  };
}

/** POST /reports: creates the draft for the office and period, or refreshes the one that exists. */
export async function generateReport(db, actor, body, { authorization, now = new Date(), env, fetchImpl, preview = false, enableDetailed = false } = {}) {
  const format = validateAvailableReportFormat(body, { enableDetailed });
  // S8-64: a term or a school year becomes custom dates plus a label that is kept inside the report's figures.
  let periodLabel = null;
  const termChoice = body?.term ?? body?.term_code ?? body?.schoolYear ?? body?.school_year;
  if (termChoice) {
    const resolved = await resolveTermQuery({ term: body.term ?? body.term_code, school_year: body.schoolYear ?? body.school_year }, { authorization, env, fetchImpl });
    periodLabel = resolved.label;
    // Keep the selected Office/Service scope while resolving the term to fixed inclusive Manila dates. In
    // particular, `wholeOffice: true` must remain explicit; dropping it would turn a valid Whole Office term
    // report into a missing-office validation failure.
    body = {
      officeId: body.officeId ?? body.office_id,
      wholeOffice: body.wholeOffice ?? body.whole_office,
      serviceId: body.serviceId ?? body.service_id,
      periodType: 'custom',
      from: resolved.query.from,
      to: resolved.query.to,
    };
  }
  const { officeId, serviceId, query } = parseGenerate(body);
  assertMayManage(actor, officeId, { allowSuperAdmin: true });
  if (serviceId && actor.role === ROLES.SUPER_ADMIN) throw Errors.validation('Only an Office Head narrows a report to one service.', { serviceId: 'Only an Office Head narrows a report to one service.' });
  const period = resolveReportPeriod(query, now, { term: Boolean(termChoice) });
  const generated = await buildFigures(db, { officeId, serviceId, period, now, authorization, env, fetchImpl, actor, format });
  if (periodLabel) generated.figures = { ...generated.figures, period_label: periodLabel };
  if (preview) {
    const report = { report_id: null, office_id: officeId, office_name: generated.office_name, service_id: serviceId, service_name: generated.service_name, period_type: period.type, from: period.from, to: period.to, version: null, status: 'PREVIEW', figures: generated.figures, generated_by: actor.id, generated_at: now.toISOString(), published_at: null };
    return { ...report, preview_token: await storePreview(db, actor, report) };
  }
  return persistReport(db, actor, { officeId, serviceId, period, generated, now });
}

export function readReportPreview(token, actor, env = process.env) {
  const [payload, signature, extra] = String(token ?? '').split('.');
  const key = env.SERVICE_KEY;
  if (!key || !payload || !signature || extra) throw Errors.validation('This preview is invalid. Generate it again.');
  const expected = createHmac('sha256', key).update(payload).digest();
  let actual;
  try { actual = Buffer.from(signature, 'base64url'); } catch { throw Errors.validation('This preview is invalid. Generate it again.'); }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw Errors.validation('This preview is invalid. Generate it again.');
  let data;
  try { data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); } catch { throw Errors.validation('This preview is invalid. Generate it again.'); }
  if (data.actor !== actor.id || data.exp < Date.now() || !data.report) throw Errors.validation('This preview has expired. Generate it again.');
  assertMayManage(actor, data.report.office_id, { allowSuperAdmin: true });
  return data.report;
}

// Retain signed previews generated before deployment until their normal expiry.
export async function resolveReportPreview(db, token, actor, env = process.env) {
  if (String(token ?? '').includes('.')) return readReportPreview(token, actor, env);
  const report = await loadPreview(db, actor, token);
  if (report.type === 'personal' || report.status !== 'PREVIEW' || report.generated_by !== actor.id) throw Errors.forbidden();
  assertMayManage(actor, report.office_id, { allowSuperAdmin: true });
  return report;
}

export async function saveReportPreview(db, actor, token, env = process.env) {
  const report = await resolveReportPreview(db, token, actor, env);
  return persistReport(db, actor, { officeId: report.office_id, serviceId: report.service_id, period: { type: report.period_type, from: report.from, to: report.to }, generated: { office_name: report.office_name, service_name: report.service_name, figures: { ...report.figures, saved_flow: true, generated_by_name: actor.fullName ?? null } }, now: new Date(report.generated_at) });
}

/** Persist the signed preview and publish it in the same transaction. */
export async function publishReportPreview(db, actor, token, env = process.env) {
  if (actor.role !== ROLES.OFFICE_HEAD) throw Errors.forbidden();
  const preview = await resolveReportPreview(db, token, actor, env);
  assertMayManage(actor, preview.office_id);
  return db.transaction(async (manager) => {
    const transaction = { query: (...args) => manager.query(...args), transaction: (fn) => fn(manager) };
    const draft = await saveReportPreview(transaction, actor, token, env);
    return publishReport(transaction, actor, draft.report_id, { confirm: true });
  });
}

export async function saveExistingReport(db, actor, id) {
  return db.transaction(async (manager) => {
    const row = await loadRow(manager, id, { forUpdate: true });
    assertMayManage(actor, row.office_id, { allowSuperAdmin: true });
    if (!canRead(actor, row)) throw Errors.notFound('Report not found', 'REPORT_NOT_FOUND');
    if (row.status !== 'DRAFT') throw Errors.conflict('Only an unpublished report can be saved.', 'REPORT_NOT_A_DRAFT');
    await manager.query("UPDATE reports SET figures = jsonb_set(figures, '{saved_flow}', 'true'::jsonb) WHERE report_id = $1 AND status = 'DRAFT'", [row.report_id]);
    return fetchReport(manager, actor, id);
  });
}

async function persistReport(db, actor, { officeId, serviceId, period, generated: input, now }) {
  // Every saved generation keeps its creator's name as it was, next to generated_by (the ID). The list resolves the
  // current name from that ID and falls back to this saved copy when the account can no longer be resolved.
  const generated = { ...input, figures: { ...input.figures, generated_by_name: input.figures?.generated_by_name ?? actor.fullName ?? null } };
  return db.transaction(async (manager) => {
    // office_id/service_id are null-safe here (IS NOT DISTINCT FROM, not =) so a Whole Office/Whole Service report
    // matches its own null key instead of matching nothing - see the Reports-module plan, decision 4.
    const key = [officeId, serviceId, period.type, period.from, period.to];
    // A first save has no draft row to lock yet. Serialize saves for this report's existing unique scope.
    await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [JSON.stringify([...key, actor.role === ROLES.SUPER_ADMIN ? actor.id : null])]);
    if (actor.role === ROLES.SUPER_ADMIN) return persistPrivateCopy(manager, actor, { key, generated, now });
    const [draft] = rowsOf(await manager.query(
      `SELECT report_id FROM reports WHERE office_id IS NOT DISTINCT FROM $1 AND service_id IS NOT DISTINCT FROM $2 AND period_type = $3 AND period_from = $4 AND period_to = $5 AND status = 'DRAFT' AND owner_id IS NULL FOR UPDATE`,
      key,
    ));
    let id;
    if (draft) {
      id = draft.report_id;
      await manager.query(
        `UPDATE reports SET figures = $2::jsonb, office_name = $3, service_name = $4, generated_by = $5, generated_at = $6 WHERE report_id = $1 AND status = 'DRAFT'`,
        [id, JSON.stringify(generated.figures), generated.office_name, generated.service_name, actor.id, now],
      );
    } else {
      const [published] = rowsOf(await manager.query(
        `SELECT report_id, version FROM reports WHERE office_id IS NOT DISTINCT FROM $1 AND service_id IS NOT DISTINCT FROM $2 AND period_type = $3 AND period_from = $4 AND period_to = $5 AND status = 'PUBLISHED'`,
        key,
      ));
      if (published) {
        throw Errors.conflict('This office and period already has a published report. Open it from Reports.', 'REPORT_ALREADY_PUBLISHED', { report_id: published.report_id, version: published.version });
      }
      const [{ next }] = rowsOf(await manager.query(
        `SELECT COALESCE(MAX(version), 0) + 1 AS next FROM reports WHERE office_id IS NOT DISTINCT FROM $1 AND service_id IS NOT DISTINCT FROM $2 AND period_type = $3 AND period_from = $4 AND period_to = $5 AND owner_id IS NULL`,
        key,
      ));
      id = randomUUID();
      await manager.query(
        `INSERT INTO reports (report_id, office_id, office_name, service_id, service_name, period_type, period_from, period_to, version, status, figures, generated_by, generated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'DRAFT', $10::jsonb, $11, $12)`,
        [id, officeId, generated.office_name, serviceId, generated.service_name, period.type, period.from, period.to, next, JSON.stringify(generated.figures), actor.id, now],
      );
    }
    return fetchReport(manager, actor, id);
  });
}

/**
 * A Super Admin's save is their own private copy: one per (owner, office, service, period), refreshed when saved
 * again. It never takes the office's draft slot, never gets an official version number, and a published report
 * for the same period does not block it - the Office Head's official line is untouched.
 */
async function persistPrivateCopy(manager, actor, { key, generated, now }) {
  const [copy] = rowsOf(await manager.query(
    `SELECT report_id FROM reports WHERE owner_id = $6 AND office_id IS NOT DISTINCT FROM $1 AND service_id IS NOT DISTINCT FROM $2 AND period_type = $3 AND period_from = $4 AND period_to = $5 FOR UPDATE`,
    [...key, actor.id],
  ));
  let id;
  if (copy) {
    id = copy.report_id;
    await manager.query(
      `UPDATE reports SET figures = $2::jsonb, office_name = $3, service_name = $4, generated_by = $5, generated_at = $6 WHERE report_id = $1 AND owner_id = $5`,
      [id, JSON.stringify(generated.figures), generated.office_name, generated.service_name, actor.id, now],
    );
  } else {
    id = randomUUID();
    const [officeId, serviceId, periodType, from, to] = key;
    await manager.query(
      `INSERT INTO reports (report_id, office_id, office_name, service_id, service_name, period_type, period_from, period_to, version, status, figures, generated_by, generated_at, owner_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1, 'DRAFT', $9::jsonb, $10, $11, $10)`,
      [id, officeId, generated.office_name, serviceId, generated.service_name, periodType, from, to, JSON.stringify(generated.figures), actor.id, now],
    );
  }
  return fetchReport(manager, actor, id);
}

async function loadRow(db, id, { forUpdate = false } = {}) {
  if (!isUuid(id)) throw Errors.notFound('Report not found', 'REPORT_NOT_FOUND');
  const [row] = rowsOf(await db.query(`SELECT ${SELECT} FROM reports r WHERE report_id = $1${forUpdate ? ' FOR UPDATE' : ''}`, [id]));
  if (!row) throw Errors.notFound('Report not found', 'REPORT_NOT_FOUND');
  return row;
}

/** Who may read this row. A report the person may not read is a 404, never a hint that it exists. */
export function canRead(actor, row) {
  // A private copy (owner_id set) belongs to the Super Admin who saved it and to no one else - not another Super
  // Admin, not the office's Office Head, not the Executive or staff.
  if (row.owner_id) return actor.role === ROLES.SUPER_ADMIN && lower(row.owner_id) === lower(actor.id);
  // Super Admin reads every published/superseded report, plus an older draft they generated themselves before
  // private copies existed (so they can still reopen or delete it). Never an Office Head's unpublished draft.
  if (actor.role === ROLES.SUPER_ADMIN) return row.status !== 'DRAFT' || lower(row.generated_by) === lower(actor.id);
  if (actor.role === ROLES.EXECUTIVE) return row.status === 'PUBLISHED';
  if (actor.role === ROLES.OFFICE_HEAD) return lower(row.office_id) === lower(actor.officeId);
  if (actor.role === ROLES.OFFICE_STAFF) return row.status !== 'DRAFT' && lower(row.office_id) === lower(actor.officeId); // the route has already checked the switch
  return false;
}

export async function fetchReport(db, actor, id) {
  const row = await loadRow(db, id);
  if (!canRead(actor, row)) throw Errors.notFound('Report not found', 'REPORT_NOT_FOUND');
  const [report] = await reportDtos([row], actor);
  return report;
}

/** Deletes an unpublished office-report draft only. Published and superseded reports remain immutable. */
export async function deleteReportDraft(db, actor, id) {
  return db.transaction(async (manager) => {
    const row = await loadRow(manager, id, { forUpdate: true });
    if (!canRead(actor, row)) throw Errors.notFound('Report not found', 'REPORT_NOT_FOUND');
    if (actor.role !== ROLES.SUPER_ADMIN && actor.role !== ROLES.OFFICE_HEAD) throw Errors.forbidden();
    if (row.status !== 'DRAFT') {
      throw Errors.conflict('Only a draft report can be deleted.', 'REPORT_NOT_A_DRAFT', { status: row.status });
    }
    const [removed] = rowsOf(await manager.query('SELECT delete_draft_report($1) AS deleted', [row.report_id]));
    if (!removed?.deleted) {
      throw Errors.conflict('This report is no longer a draft and was not deleted.', 'REPORT_NOT_A_DRAFT');
    }
    await manager.query(
      `INSERT INTO audit_log (audit_id, actor_user_id, actor_role, action, entity_type, entity_id, office_id, before_value, after_value, occurred_at)
       VALUES ($1, $2, $3, $4, 'report', $5, $6, $7::jsonb, $8::jsonb, now())`,
      [randomUUID(), actor.id, actor.role, ACTION_DRAFT_DELETED, row.report_id, row.office_id,
        JSON.stringify({ status: 'DRAFT', version: row.version, period_type: row.period_type, from: row.period_from, to: row.period_to }),
        JSON.stringify({ deleted: true })],
    );
    return { report_id: row.report_id, deleted: true };
  });
}

/** GET /reports?office_id=&period_type=&status=&page=&page_size= : newest saved generation first, without figures. */
export async function listReports(db, actor, params) {
  const where = [];
  const values = [];
  const add = (sql, value) => { values.push(value); where.push(sql.replaceAll('?', `$${values.length}`)); };
  if (actor.role === ROLES.EXECUTIVE) where.push(`status = 'PUBLISHED'`);
  else if (actor.role === ROLES.OFFICE_HEAD) { where.push('owner_id IS NULL'); add('office_id = ?::uuid', actor.officeId); }
  else if (actor.role === ROLES.OFFICE_STAFF) { where.push(`status <> 'DRAFT'`); add('office_id = ?::uuid', actor.officeId); }
  // Same rule as canRead: the official line's published/superseded reports, an older draft they made themselves, and their own private copies.
  else if (actor.role === ROLES.SUPER_ADMIN) add(`((owner_id IS NULL AND (status <> 'DRAFT' OR generated_by = ?::uuid)) OR owner_id = ?::uuid)`, actor.id);
  else throw Errors.forbidden();
  const officeId = params.get('office_id');
  const periodType = params.get('period_type');
  const reportType = params.get('report_type');
  const status = params.get('status');
  const details = {};
  if (officeId && !isUuid(officeId)) details.office_id = 'Choose a valid office.';
  if (periodType && !PERIOD_TYPES.includes(periodType)) details.period_type = 'Choose a valid period.';
  if (reportType && !['service_transaction', 'transaction', 'person'].includes(reportType)) details.report_type = 'Choose a valid report type.';
  if (status && !['DRAFT', 'SAVED', 'PUBLISHED', 'SUPERSEDED'].includes(status)) details.status = 'Choose a valid status.';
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
  if (reportType === 'person' && actor.role !== ROLES.SUPER_ADMIN) throw Errors.forbidden();
  if (officeId) {
    if ((actor.role === ROLES.OFFICE_HEAD || actor.role === ROLES.OFFICE_STAFF) && lower(officeId) !== lower(actor.officeId)) throw Errors.forbidden();
    add('office_id = ?::uuid', officeId);
  }
  if (periodType) add('period_type = ?', periodType);
  if (status === 'SAVED') where.push("status = 'DRAFT' AND figures->>'saved_flow' = 'true'");
  else if (status === 'DRAFT') where.push("status = 'DRAFT' AND COALESCE(figures->>'saved_flow', 'false') <> 'true'");
  else if (status) add('status = ?', status);
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  if ((actor.role === ROLES.OFFICE_HEAD || actor.role === ROLES.SUPER_ADMIN) && !periodType) {
    // Filter both kinds before counting and pagination; Office Heads remain scoped to their office.
    const includeOffice = !['transaction', 'person'].includes(reportType);
    const includePersonal = reportType !== 'service_transaction' && (!status || status === 'PUBLISHED');
    const [{ total: officeCount }] = includeOffice
      ? rowsOf(await db.query(`SELECT count(*)::int AS total FROM reports ${clause}`, values))
      : [{ total: 0 }];
    const personalOffice = actor.role === ROLES.OFFICE_HEAD ? actor.officeId ?? null : officeId;
    const filterPersonalOffice = actor.role === ROLES.OFFICE_HEAD || Boolean(officeId);
    const personalKinds = reportType === 'person' ? "kind = 'person'" : reportType === 'transaction' || actor.role !== ROLES.SUPER_ADMIN ? "kind = 'transaction'" : "kind IN ('transaction', 'person')";
    const personalWhere = `${personalKinds} AND status = 'PUBLISHED'${filterPersonalOffice ? ' AND office_id = $1::uuid' : ''}`;
    const personalParams = filterPersonalOffice ? [personalOffice] : [];
    const [{ total: personalCount }] = includePersonal
      ? rowsOf(await db.query(`SELECT count(*)::int AS total FROM personal_reports WHERE ${personalWhere}`, personalParams))
      : [{ total: 0 }];
    // Retain the office query's parameters even when only personal reports are requested.
    const officeClause = includeOffice ? clause : `${clause ? `${clause} AND` : 'WHERE'} 1 = 0`;
    const personalSelectionWhere = `${personalKinds} AND status = 'PUBLISHED'${filterPersonalOffice ? ` AND office_id = $${values.length + 1}::uuid` : ''}`;
    const selectionValues = includePersonal && filterPersonalOffice ? [...values, personalOffice] : values;
    const selection = await db.query(
      `SELECT report_id, source FROM (
          SELECT report_id, generated_at, 'office' AS source FROM reports ${officeClause}
          ${includePersonal ? `UNION ALL SELECT report_id, generated_at, kind AS source FROM personal_reports WHERE ${personalSelectionWhere}` : ''}
        ) combined ORDER BY generated_at DESC NULLS LAST, report_id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      selectionValues,
    );
    const entries = rowsOf(selection);
    const officeIds = entries.filter((row) => row.source === 'office').map((row) => row.report_id);
    const personalIds = entries.filter((row) => row.source === 'transaction' || row.source === 'person').map((row) => row.report_id);
    const officeRows = officeIds.length ? rowsOf(await db.query(`SELECT ${LIST_COLUMNS} FROM reports r WHERE report_id = ANY($1::uuid[])`, [officeIds])) : [];
    const personalRows = personalIds.length ? rowsOf(await db.query(
      `SELECT report_id, office_id, person_id, person_name, kind, figures->>'report_format' AS report_format, status, to_char(period_from, 'YYYY-MM-DD') AS period_from,
        to_char(period_to, 'YYYY-MM-DD') AS period_to, generated_at, published_at FROM personal_reports WHERE report_id = ANY($1::uuid[])`, [personalIds])) : [];
    const officeDtos = await reportDtos(officeRows, actor, { withFigures: false });
    const byId = new Map(officeDtos.map((row) => [row.report_id, row]));
    // Staff snapshots use person_id as their creator and retain the name saved at generation as a fallback.
    const transactionDtos = await withCurrentPublisherNames(personalRows.map((row) => ({ report_id: row.report_id, office_id: row.office_id,
      person_name: row.person_name, kind: row.kind ?? 'transaction', report_format: historicalReportFormat(row.report_format), status: row.status, from: row.period_from, to: row.period_to,
      generated_by: row.person_id, generated_by_name: row.person_name ?? null,
      generated_at: iso(row.generated_at), published_at: iso(row.published_at) })));
    for (const row of transactionDtos) byId.set(row.report_id, row);
    return { items: entries.map((row) => byId.get(row.report_id)).filter(Boolean), total: officeCount + personalCount, page, page_size: pageSize };
  }
  if (reportType === 'transaction' || reportType === 'person') return { items: [], total: 0, page, page_size: pageSize };
  const [{ total }] = rowsOf(await db.query(`SELECT count(*)::int AS total FROM reports ${clause}`, values));
  const rows = rowsOf(await db.query(
    `SELECT ${LIST_COLUMNS} FROM reports r ${clause} ORDER BY generated_at DESC NULLS LAST, report_id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
    values,
  ));
  const items = await reportDtos(rows, actor, { withFigures: false });
  return { items, total, page, page_size: pageSize };
}

async function writeAudit(manager, actor, row, extra = {}) {
  await manager.query(
    `INSERT INTO audit_log (audit_id, actor_user_id, actor_role, action, entity_type, entity_id, entity_name, office_id, before_value, after_value, occurred_at)
     VALUES ($1, $2, $3, $4, 'report', $5, NULL, $6, $7::jsonb, $8::jsonb, now())`,
    [randomUUID(), actor.id, actor.role, ACTION_PUBLISHED, row.report_id, row.office_id,
      JSON.stringify({ status: 'DRAFT' }),
      JSON.stringify({ status: 'PUBLISHED', version: row.version, period_type: row.period_type, from: row.period_from, to: row.period_to, ...extra })],
  );
}

/** POST /reports/:id/publish {confirm: true}: freezes the draft. A second publish for the same office and period is refused. */
export async function publishReport(db, actor, id, body, { now = new Date() } = {}) {
  if (body?.confirm !== true) throw Errors.validation('Confirm that you want to publish this report.', { confirm: 'Confirm that you want to publish this report.' });
  return db.transaction(async (manager) => {
    const row = await loadRow(manager, id, { forUpdate: true });
    assertMayManage(actor, row.office_id); // unchanged: Office Head only, never Super Admin, even though they may have generated it
    // A Super Admin's private copy is never official: to an Office Head it does not exist.
    if (!canRead(actor, row)) throw Errors.notFound('Report not found', 'REPORT_NOT_FOUND');
    if (row.status !== 'DRAFT') {
      throw Errors.conflict('This report is already published.', 'REPORT_NOT_A_DRAFT', { status: row.status });
    }
    assertSnapshotCurrent(body, row.figures);
    const key = [row.office_id, row.service_id, row.period_type, row.period_from, row.period_to];
    if (row.supersedes_report_id) {
      // Version n+1: the version it replaces becomes SUPERSEDED first (only one report per period may be PUBLISHED).
      const [old] = rowsOf(await manager.query(`SELECT report_id, status FROM reports WHERE report_id = $1 FOR UPDATE`, [row.supersedes_report_id]));
      if (!old || old.status !== 'PUBLISHED') throw Errors.conflict('The report this version replaces is no longer published.', 'REPORT_BASE_CHANGED');
      await manager.query(`UPDATE reports SET status = 'SUPERSEDED' WHERE report_id = $1 AND status = 'PUBLISHED'`, [old.report_id]);
    } else {
      const [published] = rowsOf(await manager.query(`SELECT report_id FROM reports WHERE office_id IS NOT DISTINCT FROM $1 AND service_id IS NOT DISTINCT FROM $2 AND period_type = $3 AND period_from = $4 AND period_to = $5 AND status = 'PUBLISHED'`, key));
      if (published) throw Errors.conflict('This office and period already has a published report.', 'REPORT_ALREADY_PUBLISHED', { report_id: published.report_id });
    }
    await manager.query(
      `UPDATE reports SET status = 'PUBLISHED', published_by = $2, published_by_name = $3, published_at = $4 WHERE report_id = $1 AND status = 'DRAFT'`,
      [row.report_id, actor.id, actor.fullName ? String(actor.fullName).slice(0, 200) : null, now],
    );
    await writeAudit(manager, actor, row, row.supersedes_report_id ? { replaces_report_id: row.supersedes_report_id, reason: row.supersede_reason } : {});
    return fetchReport(manager, actor, id);
  });
}

/** POST /reports/:id/new-version {reason}: a draft n+1 of a published report, with fresh figures. Publishing it supersedes n. */
export async function startNewVersion(db, actor, id, body, { authorization, now = new Date() } = {}) {
  const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
  if (!reason || reason.length > 500) {
    throw Errors.validation('Give the reason for the correction (1 to 500 characters).', { reason: 'Give the reason for the correction (1 to 500 characters).' });
  }
  const base = await loadRow(db, id);
  assertMayManage(actor, base.office_id);
  if (base.status !== 'PUBLISHED') throw Errors.conflict('Only the current published report can be corrected.', 'REPORT_NOT_PUBLISHED', { status: base.status });
  const period = { type: base.period_type, from: base.period_from, to: base.period_to };
  const format = historicalReportFormat(base.figures?.report_format);
  if (!format) throw Errors.validation('This report has an unsupported format.');
  const generated = await buildFigures(db, { officeId: lower(base.office_id), serviceId: lower(base.service_id), period, now, authorization, actor, format });
  if (base.figures?.period_label) generated.figures.period_label = base.figures.period_label;
  return db.transaction(async (manager) => {
    const current = await loadRow(manager, id, { forUpdate: true });
    if (current.status !== 'PUBLISHED') throw Errors.conflict('Only the current published report can be corrected.', 'REPORT_NOT_PUBLISHED', { status: current.status });
    const key = [current.office_id, current.service_id, current.period_type, current.period_from, current.period_to];
    const [draft] = rowsOf(await manager.query(`SELECT report_id FROM reports WHERE office_id IS NOT DISTINCT FROM $1 AND service_id IS NOT DISTINCT FROM $2 AND period_type = $3 AND period_from = $4 AND period_to = $5 AND status = 'DRAFT' AND owner_id IS NULL`, key));
    if (draft) throw new AppError(409, 'REPORT_DRAFT_EXISTS', 'A new version is already being prepared for this period.', { report_id: draft.report_id });
    const [{ next }] = rowsOf(await manager.query(`SELECT COALESCE(MAX(version), 0) + 1 AS next FROM reports WHERE office_id IS NOT DISTINCT FROM $1 AND service_id IS NOT DISTINCT FROM $2 AND period_type = $3 AND period_from = $4 AND period_to = $5 AND owner_id IS NULL`, key));
    const newId = randomUUID();
    await manager.query(
      `INSERT INTO reports (report_id, office_id, office_name, service_id, service_name, period_type, period_from, period_to, version, status, figures, generated_by, generated_at, supersede_reason, supersedes_report_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'DRAFT', $10::jsonb, $11, $12, $13, $14)`,
      [newId, current.office_id, generated.office_name ?? current.office_name, current.service_id, generated.service_name ?? current.service_name,
        current.period_type, current.period_from, current.period_to, next, JSON.stringify(generated.figures), actor.id, now, reason, current.report_id],
    );
    return fetchReport(manager, actor, newId);
  });
}
