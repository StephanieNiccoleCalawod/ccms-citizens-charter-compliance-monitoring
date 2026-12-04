// UAT-06: the caller's own transaction log (Office Staff and Office Head; Operations reports/my-log.js, route
// GET /api/operations/reports/my-log). No office, person or service is picked on this form - the server always
// answers with the signed-in account's own office and own rows; the only input is the date range.
import { formatManilaStamp } from './date-format.js';
import { minutesText } from './insights.js';

export const MAX_LOG_DAYS = 366;
const DAY_MS = 86_400_000;

/** Early feedback on the date range, the same way the server checks it (Operations parseMyLog). */
export function myLogErrors({ from, to }) {
  const errors = {};
  if (!from) errors.from = 'Choose a start date.';
  if (!to) errors.to = 'Choose an end date.';
  if (from && to) {
    if (from > to) errors.from = 'The start date must be on or before the end date.';
    else {
      const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;
      if (days > MAX_LOG_DAYS) errors.to = 'Choose a period of one year or less.';
    }
  }
  return errors;
}

const MY_PART_LABEL = Object.freeze({ STARTED: 'Started', ENDED: 'Ended', STARTED_AND_ENDED: 'Started and ended' });
/** Display label for the Transaction Report's Result column. */
function rowOutcome(row) {
  if (row.status !== 'COMPLETED') return '—';
  if (row.result === 'EARLY' || row.result === 'LATE') {
    const label = row.result === 'EARLY' ? 'Early' : 'Late';
    if (row.standard_unit === 'days' && row.variance_days != null) return `${label} (${row.variance_days} ${row.variance_days === 1 ? 'day' : 'days'})`;
    if (Number.isFinite(row.variance_minutes)) return `${label} (${minutesText(Math.abs(row.variance_minutes))})`;
    return label;
  }
  if (row.result === 'ON_TIME') return 'On time';
  return '—';
}

/** One row, shaped for the table. Carries only the transaction number and the service name - never a client
 * name, e-mail or student number, because the answer this is built from never carries one. */
export function myLogRow(row) {
  return {
    tracking_no: row.tracking_no,
    service_name: row.service_name,
    my_part: MY_PART_LABEL[row.my_part] ?? row.my_part,
    started: formatManilaStamp(row.started_manila),
    ended: formatManilaStamp(row.ended_manila),
    working_time: row.working_minutes != null ? minutesText(row.working_minutes) : '—',
    outcome: rowOutcome(row),
  };
}

export function myLogRows(report) {
  return (report?.transactions ?? []).map(myLogRow);
}

/** Use the report's saved rows so older snapshots display counts matching their Result column. */
export function myLogResultCounts(report) {
  if (!Array.isArray(report?.transactions)) {
    return { early: report?.totals?.early ?? 0, on_time: report?.totals?.on_time ?? 0, late: report?.totals?.late ?? 0 };
  }
  const counts = { early: 0, on_time: 0, late: 0 };
  for (const row of report.transactions) {
    if (row.status !== 'COMPLETED') continue;
    if (row.result === 'EARLY') counts.early += 1;
    else if (row.result === 'ON_TIME') counts.on_time += 1;
    else if (row.result === 'LATE') counts.late += 1;
  }
  return counts;
}

/** "Juan Dela Cruz, Office Staff": the signed-in person's own name and role, read from the server's own answer
 * (header.prepared_by), never typed on the screen. Null name (an account with none on file) still shows the role. */
export function myLogPreparedByText(report) {
  const p = report?.header?.prepared_by;
  if (!p) return null;
  return p.name ? `${p.name}, ${p.role_label ?? p.role ?? ''}`.replace(/, $/, '') : (p.role_label ?? p.role ?? null);
}

/** The "Noted by" title, or null while the setting is off (D3) - the blank signature line still shows either way. */
export function myLogNotedByTitle(report) {
  return report?.header?.noted_by?.title ?? null;
}

/** Whether the "Noted by" line is shown at all (off by default per D3, enabled via REPORT_NOTED_BY_ENABLED). */
export function myLogShowNotedBy(report) {
  return report?.header?.noted_by?.enabled === true;
}
