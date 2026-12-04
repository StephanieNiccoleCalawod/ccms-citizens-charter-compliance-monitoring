import { Errors, ROLES, assertOfficeAccess, isUuid } from 'ccms-shared';
import { loadOfficeIds } from './names.js';

// The Office Staff submission window: Opens-at/Closes-at per office, during which a staff member may publish their
// own Transaction Report (never Report by Person, which has no window - see personal-reports.js). One configured
// row per office; no row means no window. Super Admin may set any office's window or all offices via Whole Office;
// an Office Head only their own - the route layer already enforces this via requirePermission(roles, 'office'), and
// these functions check it again (defense in depth, the same way every other office-scoped write in this codebase does).
const rowsOf = (result) => (Array.isArray(result) && Array.isArray(result[0]) ? result[0] : result);
const lower = (v) => (v ? String(v).toLowerCase() : v);
const iso = (v) => (v ? new Date(v).toISOString() : null);

function windowDto(officeId, row) {
  return {
    office_id: officeId,
    opens_at: row ? iso(row.opens_at) : null,
    closes_at: row ? iso(row.closes_at) : null,
    version: row ? row.version : 0,
  };
}

function parseBoundaries(body) {
  const opensAtRaw = body?.opensAt ?? body?.opens_at ?? null;
  const closesAtRaw = body?.closesAt ?? body?.closes_at ?? null;
  if (!opensAtRaw || !closesAtRaw) {
    throw Errors.validation('Enter both an opening and a closing time.', {
      opensAt: 'Enter both an opening and a closing time.',
      closesAt: 'Enter both an opening and a closing time.',
    });
  }
  const opensAt = new Date(opensAtRaw);
  const closesAt = new Date(closesAtRaw);
  if (Number.isNaN(opensAt.getTime())) throw Errors.validation('Choose a valid opening time.', { opensAt: 'Choose a valid opening time.' });
  if (Number.isNaN(closesAt.getTime())) throw Errors.validation('Choose a valid closing time.', { closesAt: 'Choose a valid closing time.' });
  if (closesAt.getTime() <= opensAt.getTime()) {
    throw Errors.validation('Closing time must be after opening time.', { closesAt: 'Closing time must be after opening time.' });
  }
  return { opensAt, closesAt };
}

function normalizeOfficeIds(rawIds) {
  return [...new Set((rawIds ?? []).map((id) => String(id ?? '').toLowerCase()).filter(isUuid))].sort();
}

/** GET: any role may read, Office Head/Office Staff only their own office (Super Admin: any office). */
export async function getSubmissionWindow(db, actor, officeId) {
  if (!isUuid(officeId)) throw Errors.validation('Choose a valid office.', { office_id: 'Choose a valid office.' });
  const id = officeId.toLowerCase();
  if (actor.role !== ROLES.SUPER_ADMIN) assertOfficeAccess(actor, id);
  const [row] = rowsOf(await db.query('SELECT opens_at, closes_at, version FROM submission_windows WHERE office_id = $1', [id]));
  return windowDto(id, row);
}

/** GET Whole Office (Super Admin only): returns the shared opens_at/closes_at only when every office matches; otherwise nulls. */
export async function getWholeOfficeSubmissionWindow(db, actor, { authorization, env, fetchImpl } = {}) {
  if (actor.role !== ROLES.SUPER_ADMIN) throw Errors.forbidden();
  const officeIds = normalizeOfficeIds(await loadOfficeIds({ authorization, env, fetchImpl }));
  if (officeIds.length === 0) {
    return { whole_office: true, opens_at: null, closes_at: null, uniform: false, office_count: 0 };
  }
  const rows = rowsOf(
    await db.query('SELECT office_id, opens_at, closes_at, version FROM submission_windows WHERE office_id = ANY($1::uuid[])', [officeIds]),
  );
  if (rows.length !== officeIds.length || rows.some((row) => !row.opens_at || !row.closes_at)) {
    return { whole_office: true, opens_at: null, closes_at: null, uniform: false, office_count: officeIds.length };
  }
  const firstOpens = iso(rows[0].opens_at);
  const firstCloses = iso(rows[0].closes_at);
  const uniform = rows.every((row) => iso(row.opens_at) === firstOpens && iso(row.closes_at) === firstCloses);
  return uniform
    ? { whole_office: true, opens_at: firstOpens, closes_at: firstCloses, uniform: true, office_count: officeIds.length }
    : { whole_office: true, opens_at: null, closes_at: null, uniform: false, office_count: officeIds.length };
}

/** PUT: Super Admin (any office, or Whole Office atomically) or Office Head (their own office only). `version` is optimistic-locked for single-office updates. */
export async function setSubmissionWindow(db, actor, body, { authorization, env, fetchImpl } = {}) {
  const wholeOffice = body?.wholeOffice === true || body?.whole_office === true;
  const officeIdRaw = body?.officeId ?? body?.office_id;
  if (wholeOffice) {
    if (actor.role !== ROLES.SUPER_ADMIN) throw Errors.forbidden();
    if (officeIdRaw) {
      throw Errors.validation('Choose either Whole Office or one office, not both.', {
        officeId: 'Choose either Whole Office or one office, not both.',
      });
    }
    const { opensAt, closesAt } = parseBoundaries(body);
    const uniqueIds = normalizeOfficeIds(await loadOfficeIds({ authorization, env, fetchImpl }));
    if (uniqueIds.length === 0) {
      throw Errors.validation('No offices are available to update.', { officeId: 'No offices are available to update.' });
    }
    await db.transaction(async (manager) => {
      await manager.query(
        `INSERT INTO submission_windows (office_id, opens_at, closes_at, version, updated_by, updated_at)
         SELECT id, $2, $3, 1, $4, now()
         FROM unnest($1::uuid[]) AS t(id)
         ON CONFLICT (office_id) DO UPDATE
         SET opens_at = EXCLUDED.opens_at,
             closes_at = EXCLUDED.closes_at,
             version = submission_windows.version + 1,
             updated_by = EXCLUDED.updated_by,
             updated_at = now()`,
        [uniqueIds, opensAt, closesAt, actor.id],
      );
    });
    return {
      whole_office: true,
      office_ids: uniqueIds,
      updated_count: uniqueIds.length,
      opens_at: opensAt.toISOString(),
      closes_at: closesAt.toISOString(),
    };
  }

  if (!isUuid(officeIdRaw)) throw Errors.validation('Choose a valid office.', { officeId: 'Choose a valid office.' });
  const officeId = officeIdRaw.toLowerCase();
  if (actor.role === ROLES.SUPER_ADMIN) {
    // any office
  } else if (actor.role === ROLES.OFFICE_HEAD) {
    assertOfficeAccess(actor, officeId);
  } else {
    throw Errors.forbidden();
  }
  const { opensAt, closesAt } = parseBoundaries(body);
  const version = Number.isInteger(body?.version) ? body.version : 0;
  return db.transaction(async (manager) => {
    const [existing] = rowsOf(await manager.query('SELECT version FROM submission_windows WHERE office_id = $1 FOR UPDATE', [officeId]));
    if (existing) {
      if (existing.version !== version) throw Errors.conflict('This window was changed by someone else. Reload and try again.', 'SUBMISSION_WINDOW_STALE', { version: existing.version });
      await manager.query(
        'UPDATE submission_windows SET opens_at = $2, closes_at = $3, version = version + 1, updated_by = $4, updated_at = now() WHERE office_id = $1',
        [officeId, opensAt, closesAt, actor.id],
      );
    } else {
      await manager.query(
        'INSERT INTO submission_windows (office_id, opens_at, closes_at, version, updated_by) VALUES ($1, $2, $3, 1, $4)',
        [officeId, opensAt, closesAt, actor.id],
      );
    }
    const [row] = rowsOf(await manager.query('SELECT opens_at, closes_at, version FROM submission_windows WHERE office_id = $1', [officeId]));
    return windowDto(officeId, row);
  });
}

/** Opens_at <= now < closes_at; an unconfigured window (either boundary missing) is always closed. */
export async function isWindowOpen(db, officeId, now = new Date()) {
  const [row] = rowsOf(await db.query('SELECT opens_at, closes_at FROM submission_windows WHERE office_id = $1', [lower(officeId)]));
  if (!row?.opens_at || !row?.closes_at) return false;
  const t = now.getTime();
  return t >= new Date(row.opens_at).getTime() && t < new Date(row.closes_at).getTime();
}
