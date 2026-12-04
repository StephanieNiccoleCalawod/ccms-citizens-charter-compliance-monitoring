// UAT-06: the caller's own transaction log (Office Staff and Office Head; Operations reports/my-log.js, route
// GET /api/operations/reports/my-log). No office, person or service is picked on this form - the server always
// answers with the signed-in account's own office and own rows; the only input is the date range.
import { reportDateErrors } from './report-dates.js';

export const MAX_LOG_DAYS = 366;
const DAY_MS = 86_400_000;

/** Early feedback on the date range, the same way the server checks it (Operations parseMyLog). */
export function myLogErrors({ from, to, today }) {
  const errors = reportDateErrors({ from, to, ...(today ? { today } : {}) });
  if (from && to) {
    if (!errors.from && !errors.to) {
      const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1;
      if (days > MAX_LOG_DAYS) errors.to = 'Choose a period of one year or less.';
    }
  }
  return errors;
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
