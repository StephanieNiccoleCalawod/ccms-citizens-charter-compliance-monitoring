// Rules for the Reports page (CC029 / CC030 / CC031), as pure functions (no React, no network, no clock).
import { ROLES } from 'ccms-shared/roles';
import { requestedReportFormat } from 'ccms-shared/report-formats';
import { manilaInstant, manilaIso } from './backdate.js';
import { formatDate, formatDateRange, formatDateTime } from './date-format.js';

export const PERIOD_TYPES = Object.freeze([
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'half_year', label: 'Half-year' },
  { value: 'annual', label: 'Annual' },
  { value: 'custom', label: 'Custom dates' },
]);
export const DEFAULT_PERIOD_TYPE = 'half_year';
// Every report period dropdown (Service Transaction Report and the Transaction Report): the five types above, plus Academic
// term as its own top-level choice - no School year (removed everywhere; Reports-module plan, decision 8).
// Selecting it reveals a second, separate "Academic term" dropdown (AcademicTermSelect.js) rather than nesting
// term options inside this one, the way TermPeriodOptions.js's dashboard/service-detail variant still does.
export const PERIOD_TYPES_WITH_TERM = Object.freeze([...PERIOD_TYPES, { value: 'academic_term', label: 'Academic term' }]);
/** The hint under "From" for a period type that is not Custom dates or a term/school year (those carry their own
 * range already): picking any date there snaps the shown From/To to the week, month, half-year or year it falls
 * in - Oversight only ever computes these four kinds of period from one such date, never an arbitrary range. */
export const PERIOD_ANCHOR_HINT = Object.freeze({
  weekly: 'Pick any date in the week; Monday–Sunday is used.',
  monthly: 'Pick any date in the month; the whole month is used.',
  half_year: 'Pick any date in the half-year; Jan–Jun or Jul–Dec is used.',
  annual: 'Pick any date in the year; the whole year is used.',
});
export const STATUS_LABEL = Object.freeze({ DRAFT: 'Draft', SAVED: 'Saved', PUBLISHED: 'Published', SUPERSEDED: 'Superseded' });

/** The status a person reads for one report. A Super Admin's saved report is their own private copy, never official. */
export function reportStatusLabel(report) {
  if (report?.status === 'PREVIEW') return 'Unsaved preview';
  if (report?.private_copy) return 'My copy';
  return STATUS_LABEL[report?.status] ?? report?.status;
}
export const REASON_MAX = 500;

/** AC-10: printed signature titles under each blank line on a report sheet. No printed names - one place to change
 * either title. "Noted by"'s title is not yet confirmed by the client, so it stays blank until it is. */
export const SIGNATURE_LINES = Object.freeze({
  preparedByLabel: 'Prepared by',
  preparedBy: 'Office Head',
  preparedByAllOffices: 'Super Admin',
  notedByLabel: 'Noted by',
  notedBy: '',
});

// Sentinel values for the Office/Service <select>s: a real, deliberately-chosen option (never a default, never
// confused with the empty "Choose an office"/"Choose a service" placeholder, which is still required/invalid).
export const WHOLE_OFFICE = '__WHOLE__';
export const WHOLE_SERVICE = '__WHOLE__';

export const periodTypeLabel = (value) => PERIOD_TYPES.find((p) => p.value === value)?.label ?? value;
export const periodText = (report) => formatDateRange(report?.from, report?.to) || '-';
/** The period as the report sheet writes it: the term or school year with its dates when it was chosen that way (S8-64). */
export const periodSentence = (report) => {
  const label = report?.figures?.period_label;
  return label ? `${String(label).replace(/(\d{4})-(\d{4})/, '$1–$2')} (${periodText(report)})` : `${periodTypeLabel(report?.period_type)}, ${periodText(report)}`;
};
export const versionText = (report) => `Version ${report?.version ?? '-'}`;

/** "Whole Office" / "<office> · Whole Service" / "<office> · <service>" - the Office/Service scope a report was
 * generated for, shown in the reports list and on the printed sheet header (mirrors ServiceDetailSheet.js's own
 * "<office> · <service>" line). A report with a named office always has a service scope (Whole Service or named);
 * a Whole Office report has no service scope at all. */
export function reportScopeLabel(report) {
  if (!report?.office_id) return 'All Offices';
  const office = report.office_name ?? 'Office';
  const service = report.service_id ? (report.service_name ?? 'Service') : 'Whole Service';
  return `${office} · ${service}`;
}

/** Super Admin and Office Head generate and publish; the Executive only reads (the server enforces the same). */
export const canManageReports = (role) => role === ROLES.SUPER_ADMIN || role === ROLES.OFFICE_HEAD;

export const REPORT_LIST_TYPES = Object.freeze([
  { value: 'service_transaction', label: 'Service Transaction Report' },
  { value: 'transaction', label: 'Transaction Report' },
  { value: 'person', label: 'Report by Person', adminOnly: true },
]);

/** Ignore manager-only filters from a previous session and constrain an Office Head to their own office. */
export function reportListFilters(filters, user) {
  const manage = canManageReports(user?.role);
  const officeId = filters?.officeId || '';
  return {
    status: filters?.status === 'SUPERSEDED' ? '' : (filters?.status || ''),
    officeId: manage && (user.role === ROLES.SUPER_ADMIN || (user.officeId && officeId === user.officeId)) ? officeId : '',
    reportType: manage && REPORT_LIST_TYPES.some((type) => type.value === filters?.reportType && (!type.adminOnly || user.role === ROLES.SUPER_ADMIN)) ? filters.reportType : '',
  };
}

const cleanName = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);
const sameId = (a, b) => Boolean(a && b) && String(a).toLowerCase() === String(b).toLowerCase();

/** The Reports table's primary label: what kind of report a row is. Rows from the office-report table carry no kind. */
export function reportTypeLabel(row) {
  if (row?.kind === 'transaction') return 'Transaction Report';
  if (row?.kind === 'person') return 'Report by Person';
  return 'Service Transaction Report';
}

/**
 * Who the report is about, shown under "Report by Person" only: the one staff member it covers. Never the creator or
 * the publisher, and nothing for office or transaction reports (their subject is the office, or the creator themself).
 */
export function reportSubjectName(row) {
  if (row?.kind !== 'person') return null;
  return cleanName(row.subject_name) ?? cleanName(row.person_name);
}

/**
 * The "Generated by" cell: the creator's full name, resolved from the stored creator ID.
 * 1. The signed-in user's own report: their own current full name (the same ID, so it is verified).
 * 2. Otherwise the name the server sends: Identity's current name for that ID, or the name saved with the report
 *    when the account can no longer be resolved (older reports).
 * 3. Nothing verified: "—". Never "Unknown", and never the subject's or publisher's name.
 */
export function reportCreatorName(row, user) {
  if (sameId(row?.generated_by, user?.id) && cleanName(user?.fullName)) return cleanName(user.fullName);
  return cleanName(row?.generated_by_name) ?? '—';
}

/** A stored UTC timestamp (submission_windows' opens_at/closes_at) as the Asia/Manila wall-clock value a
 * <input type="datetime-local"> shows and edits - the same Manila-is-fixed-and-explicit convention backdate.js's
 * manilaIso uses in reverse. '' for null (no window boundary set yet). */
export function manilaInputFromIso(iso) {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms + 8 * 60 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

export const WHOLE_OFFICE_WINDOW_HINT = 'This schedule will apply to all offices.';

/** Validates the submission-window fields in Asia/Manila time: both dates are required and Closes at must be after Opens at. */
export function submissionWindowErrors({ officeId, opensAt, closesAt }) {
  const opensIso = opensAt ? manilaIso(opensAt) : null;
  const closesIso = closesAt ? manilaIso(closesAt) : null;
  const opensMs = opensAt ? manilaInstant(opensAt) : null;
  const closesMs = closesAt ? manilaInstant(closesAt) : null;
  const requiredError = !opensAt || !closesAt ? 'Enter both an opening and a closing time.' : '';
  const rangeError = opensMs !== null && closesMs !== null && closesMs <= opensMs ? 'Closing time must be after opening time.' : '';
  const valid = Boolean(officeId && opensIso && closesIso) && !requiredError && !rangeError;
  return { opensIso, closesIso, requiredError, rangeError, valid };
}

/** The short status line beside a disabled Publish button: why it is disabled, with the opening/closing time when
 * known. null when the window is open right now (Publish is enabled instead). */
export function submissionWindowStatus(window, now = new Date()) {
  if (!window?.opens_at || !window?.closes_at) return 'No submission window is set for your office.';
  const opens = Date.parse(window.opens_at);
  const closes = Date.parse(window.closes_at);
  const t = now.getTime();
  if (t < opens) return `Submissions open ${formatDateTime(window.opens_at)}.`;
  if (t >= closes) return `Submissions closed ${formatDateTime(window.closes_at)}.`;
  return null;
}
/** Who published, shown to the Office Head and Super Admin only (the Executive's answer does not carry it). */
export const publishedByText = (report) => (report?.published_by_name ? `${report.published_by_name}, ` : '') + (report?.published_at ? formatDateTime(report.published_at) : '');

/**
 * The body of POST /reports from the form. Dates are sent only for a custom period. `officeId`/`serviceId` of
 * WHOLE_OFFICE/WHOLE_SERVICE become `wholeOffice: true` / an omitted serviceId - the explicit flag, never an empty
 * officeId, is what tells the server "every office", so a request can never land on Whole Office by accident.
 */
export function buildGenerateBody({ officeId, serviceId, periodType, from, to, date, reportFormat }) {
  if (reportFormat !== undefined && !requestedReportFormat(reportFormat)) throw new TypeError('Invalid report format');
  const office = officeId === WHOLE_OFFICE ? { wholeOffice: true } : { officeId };
  const service = { ...(serviceId && serviceId !== WHOLE_SERVICE ? { serviceId } : {}), ...(reportFormat !== undefined ? { reportFormat } : {}) };
  // S8-64: a term or a school year ("term:<code>", "year:<yyyy-yyyy>") goes as term / schoolYear; the server turns it into dates.
  if (typeof periodType === 'string' && periodType.startsWith('term:')) return { ...office, ...service, term: periodType.slice(5) };
  if (typeof periodType === 'string' && periodType.startsWith('year:')) return { ...office, ...service, schoolYear: periodType.slice(5) };
  const body = { ...office, ...service, periodType: periodType || DEFAULT_PERIOD_TYPE };
  if (body.periodType === 'custom') { body.from = from; body.to = to; } else if (date) body.date = date;
  return body;
}

/**
 * Early feedback by field, also used to disable Generate Report until the dialog is fillable; the server checks
 * again. `from`/`to` are the computed (for Weekly/Monthly/Half-year/Annual) or chosen (for Custom dates) range -
 * leave them unset when there is none yet. `dateRequired` is true for Weekly/Monthly/Half-year/Annual, where a
 * reference date is required before there is a range at all (a term or school year choice needs neither).
 * `officeId` being WHOLE_OFFICE still satisfies "choose an office" - it is a real, deliberate choice.
 */
export function generateErrors({ officeId, periodType, from, to, dateRequired = false }) {
  const errors = {};
  if (!officeId) errors.officeId = 'Choose an office.';
  if (!periodType) errors.periodType = 'Choose a period.';
  if (periodType === 'custom') {
    if (!from) errors.from = 'Choose a start date.';
    if (!to) errors.to = 'Choose an end date.';
    if (from && to && from > to) errors.from = 'The start date must be on or before the end date.';
  } else if (dateRequired && (!from || !to)) {
    errors.date = 'Choose a reference date.';
  }
  return errors;
}

const DAY_MS = 86_400_000;
const parseUTC = (date) => Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));
const formatUTC = (ms) => new Date(ms).toISOString().slice(0, 10);
const addDays = (date, days) => formatUTC(parseUTC(date) + days * DAY_MS);
const lastDayOfMonth = (year, month) => formatUTC(Date.UTC(year, month, 0));

/**
 * The office report's from/to for a period type and an anchor date (today, or the date someone picked) - the same
 * rule Oversight resolves server-side (periodBounds in oversight-service/analytics/period.js), kept here only so
 * the "before you generate" summary shows the exact range about to be generated. null for Custom dates or a
 * term/school year choice (those carry their own range already - see termPeriodText in term-period.js).
 */
export function periodBounds(type, anchor) {
  if (!formatDate(anchor)) return null;
  const year = Number(anchor.slice(0, 4));
  const month = Number(anchor.slice(5, 7));
  if (type === 'weekly') {
    const weekday = new Date(parseUTC(anchor)).getUTCDay(); // 0 Sunday .. 6 Saturday
    const from = addDays(anchor, -((weekday + 6) % 7));
    return { from, to: addDays(from, 6) };
  }
  if (type === 'monthly') return { from: `${anchor.slice(0, 7)}-01`, to: lastDayOfMonth(year, month) };
  if (type === 'half_year') return month <= 6 ? { from: `${year}-01-01`, to: `${year}-06-30` } : { from: `${year}-07-01`, to: `${year}-12-31` };
  if (type === 'annual') return { from: `${year}-01-01`, to: `${year}-12-31` };
  return null;
}

export function reasonError(reason) {
  const text = String(reason ?? '').trim();
  if (!text) return 'Give the reason for the correction.';
  if (text.length > REASON_MAX) return `The reason must be ${REASON_MAX} characters or fewer.`;
  return '';
}

/** What the detail view offers for a report and a role. */
export function reportActions(report, role) {
  const canExport = Boolean(report);
  return {
    // Only the Office Head publishes or corrects the official report; a Super Admin's private copy is never either.
    publish: role === ROLES.OFFICE_HEAD && report?.status === 'DRAFT' && !report?.private_copy,
      correct: false, // Published versions are final. The correction API is retired.
    csv: canExport,
    xlsx: canExport,
    docx: canExport,
    print: Boolean(report),
  };
}

/** The banner on a superseded report, or on a draft that will replace one. */
export function versionBanner(report) {
  if (report?.status === 'SUPERSEDED' && report.replaced_by_version) return { kind: 'superseded', text: `Replaced by version ${report.replaced_by_version}`, targetId: report.replaced_by_report_id };
  if (report?.status === 'DRAFT' && report.supersedes_report_id) return { kind: 'correction', text: `A correction to the published version. Reason: ${report.supersede_reason ?? ''}`.trim(), targetId: report.supersedes_report_id };
  return null;
}

// The figures table itself (screen, print and Word) is the shared definition in ccms-shared/report-tables.

export function failureMessage(error) {
  const code = error?.code;
  if (code === 'PERSONAL_REPORT_ALREADY_PUBLISHED') return 'You already uploaded a personal report for this period.';
  if (code === 'PERSONAL_REPORT_NOT_A_DRAFT') return 'This personal report is already uploaded.';
  if (code === 'PERSONAL_REPORT_DRAFT_EXISTS') return 'You already have a draft for those exact dates.';
    if (code === 'REPORT_ALREADY_PUBLISHED') return 'This office and period already has a published report. Open it from Reports.';
  if (code === 'REPORT_NOT_A_DRAFT') return 'This report is already published.';
  if (code === 'REPORT_DRAFT_EXISTS') return 'A new version is already being prepared for this period.';
  if (code === 'SUBMISSION_WINDOW_CLOSED') return 'Submissions have closed. Your draft has been kept so you can reopen it later.';
  if (code === 'CORE_UNAVAILABLE') return 'The office and service names could not be loaded right now. Nothing was saved. Please try again in a few minutes.';
  if (code === 'NO_TRANSACTIONS') return 'No transactions found for the selected period.';
  if (error?.status === 403) return 'You do not have permission to do this.';
  if (error?.status === 404) return 'This report could not be found.';
  return error?.message || 'Something went wrong. Please try again in a few minutes.';
}
