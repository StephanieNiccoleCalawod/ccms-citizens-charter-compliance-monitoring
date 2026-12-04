import { AppError, isUuid } from 'ccms-shared';

// Office and service names for a report. Oversight keeps no catalogue, so the names are asked of Core once, when a draft is
// generated, using the caller's own token (Core applies its own rules for that person), and are kept inside the report's figures:
// a published report never changes when an office or service is renamed later.
export function coreBaseUrl(env = process.env) {
  const raw = String(env.CORE_URL ?? env.CORE_SERVICE_URL ?? '').trim().replace(/\/+$/, '');
  if (!raw) return null;
  return raw.endsWith('/api') ? raw : `${raw}/api`;
}

const unavailable = (why) => new AppError(503, 'CORE_UNAVAILABLE', 'The office and service names could not be loaded right now. Nothing was saved. Please try again in a few minutes.', { why });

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

/**
 * { officeName, services: Map(service_id -> service_name) } for one office, or for every office at once when
 * `officeId` is null (Super Admin's "Whole Office" report) - the frontend already shows a null office_id as
 * "Whole Office" (ReportDetail.js's SignatureLines allOffices prop). A service missing from Core's list (for
 * example one that has since been switched off, which only a Super Admin lists) has no name; the report shows it
 * without one.
 */
export async function fetchNames({ officeId, authorization, env = process.env, fetchImpl = fetch }) {
  const base = coreBaseUrl(env);
  if (!base) throw unavailable('CORE_URL is not configured');
  let officeName = null;
  if (officeId) {
    const offices = await getJson(`${base}/offices`, authorization, fetchImpl);
    officeName = (offices.items ?? []).find((item) => String(item.office_id).toLowerCase() === String(officeId).toLowerCase())?.office_name ?? null;
  }
  const services = new Map();
  for (let page = 1; page <= 20; page += 1) {
    const data = await getJson(`${base}/services?page=${page}&page_size=100`, authorization, fetchImpl);
    for (const item of data.items ?? []) {
      if (!officeId || String(item.office_id).toLowerCase() === String(officeId).toLowerCase()) services.set(item.service_id, item.service_name);
    }
    if (page * 100 >= (data.total ?? 0) || (data.items ?? []).length === 0) break;
  }
  return { officeName, services };
}

/**
 * Authoritative list of office IDs from Core (GET /offices). Used for Whole Office submission-window
 * reads and bulk updates so every active/visible office (per caller role) is resolved consistently.
 */
export async function fetchOfficeIds({ authorization, env = process.env, fetchImpl = fetch } = {}) {
  const base = coreBaseUrl(env);
  if (!base) throw unavailable('CORE_URL is not configured');
  const data = await getJson(`${base}/offices`, authorization, fetchImpl);
  return [...new Set((data.items ?? []).map((item) => String(item?.office_id ?? '').toLowerCase()).filter(isUuid))].sort();
}

// Tests replace this (setNamesProvider / setOfficeIdsProvider); production uses fetchNames / fetchOfficeIds.
let provider = fetchNames;
export const setNamesProvider = (fn) => { provider = fn ?? fetchNames; };
export const loadNames = (args) => provider(args);

let officeIdsProvider = fetchOfficeIds;
export const setOfficeIdsProvider = (fn) => { officeIdsProvider = fn ?? fetchOfficeIds; };
export const loadOfficeIds = (args) => officeIdsProvider(args);
