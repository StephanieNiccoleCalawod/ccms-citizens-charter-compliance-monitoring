// UAT-05: the Service detail report (Oversight reports/service-detail.js, route GET /reports/service-detail) -
// one service, one office, one period: every completed transaction (number, time in, time out, working time or
// days used, result), then the monthly table and the overall line. No client name, e-mail or student number is
// ever read by this report; rows are identified by the transaction number only.
import { minutesText } from './insights.js';
import { periodParams } from './term-period.js';
import { periodBounds } from './reports.js';
import { effectiveReportRange } from './report-dates.js';

export const MONTHS_PREFIX = 'months:';

// Named exactly as the handover text does: "month, 3 months, 6 months, half-year, or a term". Terms are appended
// by the caller through TermPeriodOptions; school years are no longer offered in report period pickers.
export const SERVICE_DETAIL_PERIOD_CHOICES = Object.freeze([
  { value: `${MONTHS_PREFIX}1`, label: 'This month' },
  { value: `${MONTHS_PREFIX}3`, label: 'Last 3 months' },
  { value: `${MONTHS_PREFIX}6`, label: 'Last 6 months' },
  { value: 'half_year', label: 'This half-year' },
]);
export const DEFAULT_SERVICE_DETAIL_PERIOD = `${MONTHS_PREFIX}6`;

export const isMonthsChoice = (value) => typeof value === 'string' && value.startsWith(MONTHS_PREFIX);

export function serviceDetailRange(period, terms, today) {
  if (isMonthsChoice(period)) {
    const count = Number(period.slice(MONTHS_PREFIX.length));
    if (![1, 3, 6].includes(count)) return null;
    const [year, month] = today.split('-').map(Number);
    const start = new Date(Date.UTC(year, month - count, 1)).toISOString().slice(0, 10);
    const end = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    return effectiveReportRange({ from: start, to: end }, today);
  }
  if (typeof period === 'string' && period.startsWith('term:')) return effectiveReportRange(terms.find((t) => t.code === period.slice(5)), today);
  return effectiveReportRange(periodBounds(period, today), today);
}

/**
 * The query parts for one period choice: { months } for the 1/3/6-month shortcut (Oversight's MONTH_CHOICES),
 * or whatever periodParams() already gives a plain period type or a term ({ period } / { term }) - the same values
 * and the same meaning the office report's own period selector uses.
 */
export function serviceDetailPeriodParams(value) {
  if (isMonthsChoice(value)) return { months: value.slice(MONTHS_PREFIX.length) };
  return periodParams(value);
}

/** Early feedback, the same way the office report's own fields are checked, before the server is asked. */
export function serviceDetailErrors({ officeId, serviceId, period }) {
  const errors = {};
  if (!officeId) errors.officeId = 'Choose an office.';
  if (!serviceId) errors.serviceId = 'Choose a service.';
  if (!period) errors.period = 'Choose a period.';
  return errors;
}

const plural = (n, word) => `${n} ${n === 1 ? word : `${word}s`}`;

/** The working time or the day count of one row, in the service's own standard unit (never both, never guessed
 * from a fixed hours-per-day: office hours differ, exactly as the report's own header.time_basis says). */
function durationText(row, standard) {
  if (standard?.unit === 'days') return row.working_days != null ? plural(row.working_days, 'day') : '—';
  return row.working_minutes != null ? minutesText(row.working_minutes) : '—';
}

/** One transaction row, shaped for the table. Carries only the transaction number, its times and result - never
 * a client name, e-mail or student number, because the report answer itself never carries one. */
export function serviceDetailRow(row, standard) {
  return {
    tracking_no: row.tracking_no,
    started_at: row.started_at,
    ended_at: row.ended_at,
    duration: durationText(row, standard),
    result: row.result,
    result_label: row.result_label,
  };
}

export function serviceDetailRows(report) {
  const standard = report?.header?.standard ?? null;
  return (report?.transactions ?? []).map((row) => serviceDetailRow(row, standard));
}

/** The average of one monthly line (or the overall line), in the service's own standard unit. */
function monthlyAverageText(month, standard) {
  if (standard?.unit === 'days') return month.average_days != null ? plural(month.average_days, 'day') : '—';
  return month.average_minutes != null ? minutesText(month.average_minutes) : '—';
}

export function serviceDetailMonthlyRow(month, standard, { isOverall = false } = {}) {
  return {
    label: isOverall ? 'All months' : month.label,
    isOverall,
    transactions: month.transactions ?? 0,
    onTime: month.on_time ?? 0,
    early: month.early ?? 0,
    late: month.late ?? 0,
    average: monthlyAverageText(month, standard),
  };
}

/** The monthly table's rows, with the overall line appended last. */
export function serviceDetailMonthlyRows(report) {
  const standard = report?.header?.standard ?? null;
  const months = (report?.monthly ?? []).map((m) => serviceDetailMonthlyRow(m, standard));
  return report?.overall ? [...months, serviceDetailMonthlyRow(report.overall, standard, { isOverall: true })] : months;
}
