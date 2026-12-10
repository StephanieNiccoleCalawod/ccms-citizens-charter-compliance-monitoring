// The words of the report sheet as the Reports screen writes them (apps/frontend/src/lib/ui/reports.js), so the Word and Excel
// files read the same as the screen. Display only: dates are shifted by the fixed Asia/Manila offset (UTC+08:00, no daylight saving).
import { includesTransactionDetails, reportFormatLabel } from 'ccms-shared/report-formats';
import { officeReportScope } from 'ccms-shared/report-tables';

export const usDate = (isoDate) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate ?? ''));
  return m ? `${m[2]}/${m[3]}/${m[1]}` : '';
};

export const UNIVERSITY_LINE = 'POLYTECHNIC UNIVERSITY OF THE PHILIPPINES, QUEZON CITY';
export const REPORT_TITLE = 'Office accomplishment report';
export const MAROON = '800000';
export const MAROON_DARK = '4A0808';
export const MAROON_TINT = 'FBF2F2';

const PERIOD_TYPE = { weekly: 'Weekly', monthly: 'Monthly', half_year: 'Half-year', annual: 'Annual', custom: 'Custom dates' };
const STATUS = { PREVIEW: 'Unsaved preview', DRAFT: 'Draft', SAVED: 'Saved', PUBLISHED: 'Published', SUPERSEDED: 'Superseded' };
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

export const versionSentence = (report) => `${report.private_copy ? '-' : report.version ?? '-'} (${statusLabel(report.status)})`;

export function publishedSentence(report) {
  if (!report.published_at) return '';
  return `${report.published_by_name ? `${report.published_by_name}, ` : ''}${formatDateTime(report.published_at)}`;
}

// The notes under the table and the table itself are shared with the screen and the printed page (ccms-shared/report-tables).
export { OFFICE_REPORT_NOTES as REPORT_NOTES } from 'ccms-shared/report-tables';

export function officeExportFacts(report) {
  return [
    ['Report Format', reportFormatLabel(report.figures?.report_format)],
    ...(includesTransactionDetails(report.figures?.report_format) && !Array.isArray(report.figures.detail_records) ? [['Contents', 'Service performance summary only']] : []),
    ['Period', periodSentence(report)],
    ['Date created', formatDateTime(report.generated_at) || '—'],
    ['Version', versionSentence(report)],
    ...(report.private_copy ? [['Copy', 'Private copy']] : []),
    ...(report.published_at ? [['Published', publishedSentence(report)]] : []),
  ];
}

export function officeExportTitle(report) {
  return [[UNIVERSITY_LINE], [REPORT_TITLE], [officeReportScope(report)], ...officeExportFacts(report)];
}
