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

export async function fetchReportOfficeName(officeId, { authorization, env = process.env, fetchImpl = fetch } = {}) {
  const base = coreBaseUrl(env);
  if (!base) throw unavailable('CORE_URL is not configured');
  const offices = await getJson(`${base}/offices`, authorization, fetchImpl);
  if (!Array.isArray(offices?.items)) throw unavailable('invalid office catalogue');
  return offices.items.find((item) => String(item.office_id).toLowerCase() === String(officeId).toLowerCase())?.office_name ?? null;
}

/**
 * { officeName, services: Map(service_id -> service_name) } for one office, or for every office at once when
 * `officeId` is null (Super Admin's "Whole Office" report) - the frontend already shows a null office_id as
 * "Whole Office" (ReportDetail.js's SignatureLines allOffices prop). A service missing from Core's list (for
 * example one that has since been switched off, which only a Super Admin lists) has no name; the report shows it
 * without one.
 */
export async function fetchNames({ officeId, authorization, includeInactive = false, env = process.env, fetchImpl = fetch }) {
  const base = coreBaseUrl(env);
  if (!base) throw unavailable('CORE_URL is not configured');
  const officeName = officeId ? await fetchReportOfficeName(officeId, { authorization, env, fetchImpl }) : null;
  const services = new Map();
  const serviceOffices = new Map();
  for (let page = 1; ; page += 1) {
    const data = await getJson(`${base}/services?page=${page}&page_size=100${includeInactive ? '&status=all' : ''}`, authorization, fetchImpl);
    if (!Array.isArray(data?.items) || !Number.isInteger(data.total) || data.total < 0) throw unavailable('invalid service catalogue');
    for (const item of data.items) {
      if (!officeId || String(item.office_id).toLowerCase() === String(officeId).toLowerCase()) {
        const id = String(item.service_id).toLowerCase();
        services.set(id, item.service_name);
        serviceOffices.set(id, { office_id: item.office_id, office_name: item.office_name ?? null });
      }
    }
    if (page * 100 >= data.total) break;
    if (data.items.length === 0) throw unavailable('incomplete service catalogue');
  }
  return { officeName, services, serviceOffices };
}

/** Historical snapshots only for pairs already selected by the report. */
export async function fetchHistoricalNames(pairs, { env = process.env, fetchImpl = fetch } = {}) {
  if (!pairs.length) return new Map();
  const raw = String(env.OPERATIONS_SERVICE_URL ?? env.OPERATIONS_URL ?? '').trim().replace(/\/+$/, '');
  if (!raw || !env.SERVICE_KEY) throw unavailable('Operations is not configured');
  const base = raw.endsWith('/api') ? raw : `${raw}/api`;
  const found = new Map();
  for (let i = 0; i < pairs.length; i += 100) {
    let response;
    try {
      response = await fetchImpl(`${base}/internal/report-names`, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json', 'x-service-key': env.SERVICE_KEY }, body: JSON.stringify({ pairs: pairs.slice(i, i + 100) }), signal: AbortSignal.timeout(5000) });
    } catch (err) { throw unavailable(err?.name === 'TimeoutError' ? 'Operations timeout' : 'Operations unreachable'); }
    if (!response.ok) throw unavailable(`Operations status ${response.status}`);
    let data;
    try { data = await response.json(); } catch { throw unavailable('unreadable Operations answer'); }
    if (!Array.isArray(data?.items)) throw unavailable('invalid Operations answer');
    for (const item of data.items) found.set(`${String(item.office_id).toLowerCase()}:${String(item.service_id).toLowerCase()}`, item);
  }
  return found;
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
