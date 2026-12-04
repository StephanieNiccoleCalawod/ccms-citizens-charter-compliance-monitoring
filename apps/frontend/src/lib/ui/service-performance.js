// UAT-04: the dashboard's Service filter and its per-service performance table (Oversight insights.js,
// buildServicePerformance()). The figures, the rates and the "too few to judge" cut-off all come from the
// overview answer itself (service_performance[], with its own min_judged_for_service) - never guessed again on
// the screen, so the table can never disagree with the service that computed it.
import { combineCalculations } from './calculation.js';
import { minutesText } from './insights.js';

const numberOrNull = (value) => (value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));
const pct = (value) => {
  const n = numberOrNull(value);
  return n === null ? null : `${Math.round(n * 10) / 10}%`;
};
const count = (value) => numberOrNull(value);

/** A real observed result, e.g. "8 of 10 (80%)"; null means no eligible classified completion exists. */
function observedRate(numerator, denominator, suppliedRate) {
  const n = count(numerator);
  const total = count(denominator);
  if (n === null || total === null || total <= 0) return null;
  const rate = count(suppliedRate) ?? ((n / total) * 100);
  return `${n} of ${total} (${pct(rate)})`;
}

const measuredTime = (minutes) => (numberOrNull(minutes) === null ? null : minutesText(minutes));

/** "5 measured": how many completions the average time is based on (the server's measured count, the same count
 * the Service Detail report's overall line uses), or null when the answer does not carry one or none was measured. */
export function measuredCountText(measured) {
  const n = count(measured);
  return n === null || n <= 0 ? null : `${n} measured`;
}

/**
 * The Service dropdown's own options: every active service of the chosen office, by name, "All services" not
 * included (the caller adds that one fixed option). With no office chosen yet (Whole campus), every active
 * service shows, campus-wide, so the filter still means something before an office is picked.
 */
export function serviceFilterOptions(services = [], officeId = '') {
  const scoped = officeId
    ? services.filter((s) => String(s?.office_id ?? '').toLowerCase() === String(officeId).toLowerCase())
    : services;
  return [...scoped]
    .filter((s) => s?.service_id)
    .sort((a, b) => String(a.service_name ?? '').localeCompare(String(b.service_name ?? '')))
    .map((s) => ({
      value: s.service_id,
      label: (typeof s.service_name === 'string' && s.service_name.trim()) ? s.service_name : 'Service',
    }));
}

/** A service id still valid for the current office scope, or '' (back to "All services") - e.g. after the office changes. */
export function reconcileServiceSelection(selectedServiceId, options) {
  return selectedServiceId && options.some((o) => o.value === selectedServiceId) ? selectedServiceId : '';
}

/** People read names, not codes: the service's catalogue name, or a plain fallback if the catalogue has not loaded yet. */
function serviceLabel(row, names) {
  const name = names?.services?.[row.service_id];
  if (typeof name === 'string' && name.trim()) return name;
  return 'Service';
}

/**
 * The per-service performance rows, shaped for the table. too_few mirrors the server's own flag exactly (its
 * MIN_CELL_COMPLETED, 5 at the time of writing - never the dashboard's own, stricter low-sample constant used by
 * the Charter and heatmap panels, which is a separate, already-published figure this task does not touch). A
 * low-sample row still exposes the observed count, percentage and valid working-time average; its separate
 * "Too few to judge" badge makes clear that CCCMS has not made a compliance judgement from that observation.
 */
export function buildServicePerformanceRows(overview, names = {}) {
  return (overview?.service_performance ?? []).map((row) => {
    const tooFew = Boolean(row.too_few);
    return {
      service_id: row.service_id,
      service_name: serviceLabel(row, names),
      completed: Number(row.completed) || 0,
      judged: Number(row.judged) || 0,
      tooFew,
      onTimeRate: observedRate(row.on_time, row.judged, row.on_time_rate),
      lateRate: observedRate(row.late, row.judged, row.late_rate),
      earlyRate: observedRate(row.early, row.judged, row.early_rate),
      averageTime: measuredTime(row.average_minutes),
      // UAT-04 = UAT-05: the average is the mean working time of these measured completions (client R1).
      measured: count(row.measured),
      averageBasis: measuredTime(row.average_minutes) === null ? null : measuredCountText(row.measured),
    };
  });
}

/** The threshold itself, in words, for the panel's helper text ("Fewer than 5 judged transactions..."). */
export function minJudgedText(overview) {
  const n = Number(overview?.min_judged_for_service);
  return Number.isFinite(n) && n > 0 ? n : 5;
}

/** The S8-46 calculation note for one service's rate column (overview.calculations.service_performance is a flat
 * [{ service_id, late_rate, early_rate }] list, not nested under its own "calculations" key like the office/service
 * KPI groups are, so this does not reuse findGroupCalculation). */
export function findServicePerformanceCalculation(list, serviceId, key) {
  if (!Array.isArray(list)) return null;
  const row = list.find((c) => c?.service_id === serviceId);
  return row?.[key] ?? null;
}

/**
 * The "How is this calculated?" note for the Late or Early column, as one explanation for the whole table (the
 * steps are the same for every service; only the counts differ) - the same combineCalculations() a chart made of
 * many parts already uses elsewhere (lib/api/analytics.js). Oversight only generates notes for late_rate and
 * early_rate on this answer; on-time rate and average time have none yet, so this never fabricates one for them.
 */
export function servicePerformanceColumnCalculation(overview, key) {
  const notes = overview?.calculations?.service_performance;
  return combineCalculations(Array.isArray(notes) ? notes.map((n) => n?.[key]) : []);
}
