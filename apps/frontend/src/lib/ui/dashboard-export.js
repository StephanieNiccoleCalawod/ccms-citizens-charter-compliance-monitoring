// DEF-15: Export (CSV and Print / Save as PDF) of the dashboard overview, built only from the overview response already
// on screen (its `dashboard_export` field, added by Oversight for Super Admin, Executive and Office Head). No fetch, no
// recalculation: the CSV is the server's own text, and the print sheet lists the same rows.
//
// Scope (written down for the PM and BE Dev 1): the server's export covers six overview sections only - Overview,
// Compliance trend, Service performance, Service late rates, Office compliance and Standard comparison. It is labelled
// "Dashboard overview". NOT included: the request forecast, late risk, ratings (client satisfaction), the Office Head
// totals and staff figures, and complaints. They come from other responses; adding them is a follow-up only if the PM
// asks for full coverage.
import { ROLES } from 'ccms-shared/roles';
import { formatDateRange, formatDateTime } from './date-format.js';
import { PERIODS } from './insights.js';

const PERIOD_NAMES = Object.fromEntries(PERIODS);
/** A period as the dashboard names it ("This half-year"); a month such as 2026-12 stays as is. */
export const periodName = (period) => PERIOD_NAMES[period] ?? (period || '');

export const EXPORT_LABEL = 'Export';
export const EXPORT_TITLE = 'Dashboard overview';
export const EXPORT_ROLES = Object.freeze([ROLES.SUPER_ADMIN, ROLES.EXECUTIVE, ROLES.OFFICE_HEAD]);
export const SECTION_ORDER = Object.freeze(['Overview', 'Compliance trend', 'Service performance', 'Service late rates', 'Office compliance', 'Standard comparison']);
export const NOT_INCLUDED = Object.freeze(['Request forecast', 'Late risk', 'Client satisfaction (ratings)', 'Office Head totals and staff figures', 'Complaints']);
export const NOT_INCLUDED_NOTE = `This export covers the dashboard overview only. Not included: ${NOT_INCLUDED.join(', ')}.`;
export const SAMPLE_NOTE = 'Sample transactions are included, as on the dashboard.';
export const STALE_MESSAGE = 'Export is available once the dashboard shows the figures for the filters you chose.';
export const UNAVAILABLE_MESSAGE = 'Export is not available for these figures right now.';

export const canExportDashboard = (role) => EXPORT_ROLES.includes(role);

/** The filters a request was made with. The same key is attached to the response, so a screen still showing the
 *  previous filter's figures (while the new ones load) is never exported under the new filters. */
export function exportRequestKey({ period = '', from = '', to = '', officeId = '', serviceId = '', scopeKind = '', scopeOfficeId = '' } = {}) {
  return JSON.stringify([period || '', from || '', to || '', officeId || '', serviceId || '', scopeKind || '', scopeOfficeId || '']);
}

/** Tags a loaded overview with the key of the request that produced it (a copy; the response itself is untouched). */
export const withRequestKey = (overview, key) => (overview && typeof overview === 'object' ? { ...overview, export_request_key: key } : overview);

/** Whether Export can be used now, and why not. */
export function exportAvailability({ role, overview, requestKey }) {
  if (!canExportDashboard(role)) return { show: false, enabled: false, reason: '' };
  if (!overview) return { show: true, enabled: false, reason: '' };
  if (overview.export_request_key !== requestKey) return { show: true, enabled: false, reason: STALE_MESSAGE };
  const exp = overview.dashboard_export;
  if (!exp || typeof exp.csv !== 'string' || !Array.isArray(exp.rows) || !exp.filename_base) return { show: true, enabled: false, reason: UNAVAILABLE_MESSAGE };
  return { show: true, enabled: true, reason: '' };
}

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
}

/** A frozen copy of the export at click time: a 60-second refresh that replaces the overview cannot change it. */
export function freezeSnapshot(overview) {
  const exp = overview?.dashboard_export;
  if (!exp) return null;
  return deepFreeze(structuredClone(exp));
}

/** The value at a `source_path` such as "service_performance.0.on_time_rate" in the overview. */
export function valueAtPath(overview, path) {
  return String(path).split('.').reduce((node, part) => (node == null ? undefined : node[/^\d+$/.test(part) ? Number(part) : part]), overview);
}

/** The CSV file: the server's text as is, named after filename_base. */
export function csvFile(snapshot) {
  return { name: `${snapshot.filename_base}.csv`, type: 'text/csv;charset=utf-8', content: snapshot.csv };
}

/** One value as printed. Zero, false and null stay distinct. */
export function printValue(value) {
  if (value === null || value === undefined) return 'No data';
  if (value === true) return 'Yes';
  if (value === false) return 'No';
  return String(value);
}

const shortId = (id) => (typeof id === 'string' && id.length > 8 ? `${id.slice(0, 8)}…` : id || '');
const nameOf = (map, id) => (id ? (map?.[id] || shortId(id)) : 'All');

/** The data for the printed sheet: the same rows as the CSV, grouped by section, with office and service names. */
export function printSheet(snapshot, { offices = {}, services = {}, scopeLabel = '' } = {}) {
  const sections = SECTION_ORDER.map((title) => ({
    title,
    rows: snapshot.rows.filter((r) => r.section === title).map((r) => ({
      office: nameOf(offices, r.office_id), service: nameOf(services, r.service_id), period: periodName(r.period), metric: r.metric, value: printValue(r.value), raw: r.value, source: r.source_path,
    })),
  })).filter((s) => s.rows.length > 0);
  const scopeText = scopeLabel || (snapshot.scope?.office_id ? nameOf(offices, snapshot.scope.office_id) : 'Whole campus');
  return {
    title: EXPORT_TITLE,
    documentTitle: snapshot.filename_base,
    facts: [
      ['Scope', scopeText],
      ['Service', snapshot.scope?.service_id ? nameOf(services, snapshot.scope.service_id) : 'All services'],
      ['Period', snapshot.period_label || formatDateRange(snapshot.from, snapshot.to)],
      ['Generated', formatDateTime(snapshot.generated_at)],
    ],
    sections,
    notes: [SAMPLE_NOTE, NOT_INCLUDED_NOTE],
  };
}
