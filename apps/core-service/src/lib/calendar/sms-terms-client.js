// Flow 2 (reader only): the academic terms ACMS (formerly SMS) owns. GET {ACMS origin}/api/v1/terms with `Authorization: Bearer <key>`.
// Off unless SMS_TERMS_ENABLED=true. Nothing is stored here. With the switch on, the Academic terms tab shows these terms,
// read-only (the PM decided that SMS owns the terms, 11/06/2026), and Core refuses to add or edit its own terms.
//
// The reply is what the ACMS code (requirements-service, term.controller.ts) sends: { statusCode, count, data: [term] }, a term being
// term_code, academic_year, semester_number (1-3), semester_label, display_label, start_date, end_date, status.
// Statuses ACMS has: UPCOMING, ACTIVE, CLOSED, ARCHIVED and DELETED (a soft delete: the row stays, with deleted_at). GET /api/v1/terms
// accepts a signed-in user, the CCMS service key (CCMS_SERVICE_TOKEN on their side; Authorization: Bearer, X-API-Key or X-Service-Token)
// or the FMS key, read only. A CCMS service key is also sent the DELETED terms; a signed-in user is not.
// ACMS (12/05/2026) also sends catalogue-level `revision` (epoch ms), `catalogue_revision` (the same counter), `watermark` (ISO); ACMS says both come from
// MAX(updated_at), but they are read as two counters and never required to be equal and `total_count`. A removal is a term with status DELETED. A term that is merely missing from an answer is NOT a
// removal, and a DELETED term is never returned as a live term: callers that read `terms` never see one.
import { toManilaDate } from 'ccms-shared';
import { smsTermCode } from './sms-snapshot.js';

export const termsEnabled = (env = process.env) => String(env.SMS_TERMS_ENABLED ?? '').toLowerCase() === 'true';

/** The statuses ACMS stores (a CHECK in its database). Anything else is refused, and is never read as ACTIVE. */
export const SMS_TERM_STATUSES = Object.freeze(['UPCOMING', 'ACTIVE', 'CLOSED', 'ARCHIVED', 'DELETED']);

/** An error with a fixed code and a fixed message: nothing from the service (no body, header or key) is ever put in it. */
const smsError = (code, message) => Object.assign(new Error(`${code}: ${message}`), { code });

const isRealDate = (text) => {
  const [y, m, d] = text.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
};

/**
 * A date ACMS sent, as a Manila 'YYYY-MM-DD'. null when it is empty. A plain date must be a real calendar date. A timestamp (what a
 * database DATE becomes when it is turned to JSON) is read in Manila time, so 2026-08-31T16:00:00.000Z is September 1, never cut.
 * Returns undefined for anything else.
 */
export function readSmsDate(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return isRealDate(text) ? text : undefined;
  if (/^\d{4}-\d{2}-\d{2}T/.test(text)) {
    if (!isRealDate(text.slice(0, 10))) return undefined;
    const ms = Date.parse(text);
    return Number.isNaN(ms) ? undefined : toManilaDate(new Date(ms));
  }
  return undefined;
}

/** An instant ACMS sent (UTC ISO-8601), as an ISO string, or null when it is empty or not a real instant. */
export function readSmsInstant(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(value.trim())) return null;
  if (!isRealDate(value.trim().slice(0, 10)) || !/(?:Z|[+-]\d{2}:\d{2})$/.test(value.trim())) return null;
  const ms = Date.parse(value.trim());
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

/** One term as the rest of Core reads it. Returns { term } or { reason } with a fixed reason. */
export function normalizeTerm(term) {
  if (!term || typeof term !== 'object' || Array.isArray(term)) return { reason: 'a term is not an object' };
  const code = typeof term.term_code === 'string' ? term.term_code.trim() : '';
  if (!code) return { reason: 'a term has no term_code' };
  const status = typeof term.status === 'string' ? term.status.trim().toUpperCase() : '';
  if (!SMS_TERM_STATUSES.includes(status)) return { reason: 'a term has a status ACMS does not define' };
  const semesterNumber = term.semester_number ?? null;
  if (semesterNumber !== null && ![1, 2, 3].includes(semesterNumber)) return { reason: 'a term has a semester_number outside 1 to 3' };
  const startDate = readSmsDate(term.start_date);
  const endDate = readSmsDate(term.end_date);
  if (startDate === undefined || endDate === undefined) return { reason: 'a term has a date that is not a real date' };
  if (startDate && endDate && startDate > endDate) return { reason: 'a term starts after it ends' };
  let deletedAt = null;
  if (status === 'DELETED') {
    deletedAt = readSmsInstant(term.deleted_at);
    if (!deletedAt) return { reason: 'a DELETED term has no valid deleted_at' };
  } else if (term.deleted_at !== null && term.deleted_at !== undefined && term.deleted_at !== '') {
    return { reason: 'a term that is not DELETED carries deleted_at' };
  }
  return {
    term: {
      termCode: smsTermCode(code) ?? code,
      academicYear: term.academic_year ?? null,
      semesterNumber,
      semesterLabel: term.semester_label ?? null,
      displayLabel: term.display_label ?? null,
      startDate,
      endDate,
      status,
      ...(deletedAt ? { deletedAt } : {}),
    },
  };
}

/**
 * Checks a whole answer before anything is used. Returns
 *   { terms, deleted, revision, watermark, versioned }
 * terms: the live terms (never a DELETED one); deleted: the DELETED terms ACMS sent (with deletedAt); revision and watermark:
 * ACMS's catalogue-level values, null when it did not send them; versioned: true only when both were sent. They are two counters:
 * they are never required to be equal, and no sequence is made up from them.
 * Throws a coded error:
 *   INVALID_RESPONSE: not the envelope (or a list), a bad term, a repeated term code, two ACTIVE terms that overlap,
 *     or revision and catalogue_revision (the same counter) that differ, or a revision or watermark that is not valid;
 *   INCOMPLETE_RESPONSE: `count` or `total_count` is sent and is not the number of terms (the answer was cut short).
 * A real empty catalogue ({ count: 0, data: [] }) is valid and gives empty lists.
 */
export function parseSmsCatalogue(body) {
  let list;
  let revision = null;
  let watermark = null;
  if (Array.isArray(body)) list = body;
  else if (body && typeof body === 'object' && Array.isArray(body.data)) {
    if (body.statusCode !== undefined && body.statusCode !== 200) throw smsError('INVALID_RESPONSE', 'the answer carries a statusCode other than 200');
    for (const field of ['count', 'total_count']) {
      if (body[field] !== undefined && (!Number.isInteger(body[field]) || body[field] !== body.data.length)) {
        throw smsError('INCOMPLETE_RESPONSE', `${field} does not match the number of terms`);
      }
    }
    const isRevision = (v) => Number.isSafeInteger(v) && v >= 0;
    if (body.revision !== undefined && !isRevision(body.revision)) throw smsError('INVALID_RESPONSE', 'revision is not a whole number');
    if (body.catalogue_revision !== undefined && !isRevision(body.catalogue_revision)) throw smsError('INVALID_RESPONSE', 'catalogue_revision is not a whole number');
    if (body.revision !== undefined && body.catalogue_revision !== undefined && body.revision !== body.catalogue_revision) {
      throw smsError('INVALID_RESPONSE', 'revision and catalogue_revision disagree');
    }
    revision = body.revision ?? body.catalogue_revision ?? null;
    if (body.watermark !== undefined && body.watermark !== null) {
      watermark = readSmsInstant(body.watermark);
      if (!watermark) throw smsError('INVALID_RESPONSE', 'watermark is not a real timestamp');
    }
    list = body.data;
  } else throw smsError('INVALID_RESPONSE', 'the answer is not { data: [terms] }');

  const terms = [];
  const deleted = [];
  const seen = new Set();
  for (const raw of list) {
    const { term, reason } = normalizeTerm(raw);
    if (reason) throw smsError('INVALID_RESPONSE', reason);
    const key = term.termCode.toUpperCase();
    if (seen.has(key)) throw smsError('INVALID_RESPONSE', 'the same term_code is listed twice');
    seen.add(key);
    (term.status === 'DELETED' ? deleted : terms).push(term);
  }

  // ACMS does not stop two overlapping ACTIVE terms on every path; Core must not act on them. A DELETED term is not judged.
  const active = terms.filter((t) => t.status === 'ACTIVE' && t.startDate && t.endDate);
  for (let i = 0; i < active.length; i += 1) {
    for (let j = i + 1; j < active.length; j += 1) {
      if (active[i].startDate <= active[j].endDate && active[j].startDate <= active[i].endDate) {
        throw smsError('INVALID_RESPONSE', 'two ACTIVE terms overlap');
      }
    }
  }
  const complete = !Array.isArray(body) && body.count === list.length && body.total_count === list.length
    && body.complete !== false && !body.nextCursor && !body.next_cursor && !body.next_page && !body.has_more
    && body.pagination == null;
  return { terms, deleted, revision, watermark, versioned: revision !== null && watermark !== null, complete };
}

/** The live terms of a checked answer (what callers have always read). */
export const validateSmsCatalogue = (body) => parseSmsCatalogue(body).terms;

/** The state the screen and the import report for a failure. Fixed words only. */
export const stateForError = (error) => (error?.code === 'KEY_REJECTED' || error?.code === 'FORBIDDEN' ? 'KEY_REJECTED' : 'UNAVAILABLE');

/**
 * Reads the whole catalogue. Returns { skipped: true, reason } when off or not configured. Otherwise
 * { skipped: false, terms, deleted, revision, watermark, versioned } (see parseSmsCatalogue) or throws a coded error:
 * KEY_REJECTED (401), FORBIDDEN (403), SERVICE_ERROR (any other failed status), TIMEOUT, INVALID_RESPONSE, INCOMPLETE_RESPONSE.
 * A failed read is never an empty catalogue and never a removal.
 */
export async function fetchSmsCatalogue({ env = process.env, fetchImpl = fetch, timeoutMs = 5000 } = {}) {
  if (!termsEnabled(env)) return { skipped: true, reason: 'SMS_TERMS_ENABLED is not true', terms: [] };
  const base = (env.SMS_URL || env.AUDIT_URL || '').trim();
  const token = (env.SMS_SERVICE_TOKEN || env.SMS_CALENDAR_TOKEN || '').trim();
  if (!base || !token) return { skipped: true, reason: 'SMS_URL and the SMS key are required', terms: [] };
  let response;
  try {
    response = await fetchImpl(`${new URL(base).origin}/api/v1/terms`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') throw smsError('TIMEOUT', 'ACMS did not answer in time');
    throw error;
  }
  if (response.status === 401) throw smsError('KEY_REJECTED', 'SMS refused our key (401)');
  if (response.status === 403) throw smsError('FORBIDDEN', 'SMS does not allow our key to read terms (403)');
  if (!response.ok) throw smsError('SERVICE_ERROR', `SMS responded ${response.status}`);
  let body;
  try {
    body = await response.json();
  } catch {
    throw smsError('INVALID_RESPONSE', 'the answer is not valid JSON');
  }
  return { skipped: false, ...parseSmsCatalogue(body) };
}

/** The live terms only: { skipped, terms }. The shape the screen and the import have always had; DELETED terms are not in it. */
export async function fetchSmsTerms(options = {}) {
  const result = await fetchSmsCatalogue(options);
  return result.skipped ? result : { skipped: false, terms: result.terms };
}

/** Fixed text for a term the Terms tab shows: the screen never prints anything the service sent besides these fields. */
export function toTermRow(term) {
  return {
    term_code: term.termCode,
    term_name: term.displayLabel || term.termCode,
    academic_year: term.academicYear ?? null, // S8-64: lets a report or dashboard pick a whole school year
    start_date: term.startDate,
    end_date: term.endDate,
    status: term.status,
  };
}

/**
 * What GET /terms/sms answers (the Academic terms tab). enabled=false: the tab keeps its own list. Otherwise state is one of
 * OK, NOT_CONFIGURED, KEY_REJECTED, UNAVAILABLE; no error text from SMS is passed on.
 */
export async function readTermsForScreen({ env = process.env, fetchImpl = fetch } = {}) {
  if (!termsEnabled(env)) return { enabled: false, state: 'OFF', items: [] };
  try {
    const result = await fetchSmsTerms({ env, fetchImpl });
    if (result.skipped) return { enabled: true, state: 'NOT_CONFIGURED', items: [] };
    return { enabled: true, state: 'OK', items: result.terms.map(toTermRow).sort((a, b) => String(a.start_date).localeCompare(String(b.start_date))) };
  } catch (error) {
    return { enabled: true, state: stateForError(error), items: [] };
  }
}
