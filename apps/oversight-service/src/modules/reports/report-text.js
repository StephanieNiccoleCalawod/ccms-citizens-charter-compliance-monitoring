// The words of the report sheet as the Reports screen writes them (apps/frontend/src/lib/ui/reports.js), so the Word and Excel
// files read the same as the screen. Display only: dates are shifted by the fixed Asia/Manila offset (UTC+08:00, no daylight saving).
import { usDate } from './csv.js';

export const UNIVERSITY_LINE = 'POLYTECHNIC UNIVERSITY OF THE PHILIPPINES, QUEZON CITY';
export const REPORT_TITLE = 'Office Accomplishment Report';
export const MAROON = '800000';
export const MAROON_DARK = '4A0808';
export const MAROON_TINT = 'FBF2F2';

const PERIOD_TYPE = { weekly: 'Weekly', monthly: 'Monthly', half_year: 'Half-year', annual: 'Annual', custom: 'Custom dates' };
const STATUS = { DRAFT: 'Draft', PUBLISHED: 'Published', SUPERSEDED: 'Superseded' };
const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;

export const statusLabel = (status) => STATUS[status] ?? 'Status not recorded';

/** '2026-11-10T06:05:00Z' -> '11/10/2026 2:05 PM' (Manila). A missing or unreadable value gives ''. */
export function formatDateTime(value) {
  const ms = value ? Date.parse(value) : NaN;
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms + MANILA_OFFSET_MS);
  const pad = (n) => String(n).padStart(2, '0');
  const hours = d.getUTCHours();
  return `${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())}/${d.getUTCFullYear()} ${hours % 12 === 0 ? 12 : hours % 12}:${pad(d.getUTCMinutes())} ${hours >= 12 ? 'PM' : 'AM'}`;
}

const periodDates = (report) => (report.from && report.to ? `${usDate(report.from)} – ${usDate(report.to)}` : '-');

/** "A.Y. 2028–2029 Semester 1 (08/01/2028 – 12/15/2028)" when the period was chosen as a term, else "Monthly, 11/01/2026 – 11/30/2026". */
export function periodSentence(report) {
  const label = report.figures?.period_label;
  return label ? `${String(label).replace(/(\d{4})-(\d{4})/, '$1–$2')} (${periodDates(report)})` : `${PERIOD_TYPE[report.period_type] ?? 'Period not recorded'}, ${periodDates(report)}`;
}

export const versionSentence = (report) => `${report.version ?? '-'} (${statusLabel(report.status)})`;

export function publishedSentence(report) {
  if (!report.published_at) return '';
  return `${report.published_by_name ? `${report.published_by_name}, ` : ''}${formatDateTime(report.published_at)}`;
}

export const REPORT_NOTES = [
  'Received counts transactions by start date; On time and Late count completed transactions by end date.',
  'Late (auto-closed): transactions closed automatically after exceeding the standard; these are included in Late.',
  'Auto-closed (unclaimed): open transactions closed automatically without completion.',
  'Open now: transactions still in progress or on hold when the report was generated. Not in student registry: client references not matched in the student registry.',
  'Queue wait: minutes from taking a queue ticket to the start of the transaction, for transactions started with a ticket. It is not part of compliance.',
];

const num = (v) => (v === null || v === undefined ? '-' : Number(v).toLocaleString('en-PH'));
const queueWait = (b) => {
  const q = b?.queue_wait;
  if (!q) return '-';
  return q.measured ? `${q.average_minutes} min average (${q.measured} measured)` : 'Not measured';
};

export const FIGURE_HEADS = ['Received', 'On time', 'Late', 'Late (auto-closed)', 'On-time rate', 'Cancelled', 'Auto-closed (unclaimed)', 'Open now', 'Not in student registry', 'Queue wait'];

/** The rows of the screen's figures table: label, the ten figures as text, and whether it is the total row. */
export function figureRows(report) {
  const row = (label, b, total) => ({
    label, total,
    cells: [
      num(b.received), num(b.results?.on_time), num(b.results?.late_total), num(b.results?.late_auto_closed),
      b.results?.on_time_rate === null || b.results?.on_time_rate === undefined ? 'No rate yet' : `${b.results.on_time_rate}%`,
      num(b.cancelled), num(b.auto_closed), num(b.pending?.count), num(b.not_in_registry), queueWait(b),
    ],
  });
  const f = report.figures ?? {};
  return [...(f.services ?? []).map((s) => row(s.service_name ?? 'Service (name not available)', s, false)), row('Total (all services)', f.total ?? {}, true)];
}
