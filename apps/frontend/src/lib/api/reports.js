// Office reports (CC029 / CC030 / CC031) as the browser calls them, through the gateway (/api/logs/* reaches Oversight):
//   POST /api/logs/reports                       { officeId, periodType, from?, to?, date? } -> the draft (created or refreshed)
//   GET  /api/logs/reports?office_id=&period_type=&status=&page=&page_size=   the list, without figures
//   GET  /api/logs/reports/:id                   one report with its figures
//   DELETE /api/logs/reports/:id                 discard an Office Report while it is still a draft
//   POST /api/logs/reports/:id/publish           { confirm: true } -> published (409 REPORT_NOT_A_DRAFT when it already is)
//   POST /api/logs/reports/:id/new-version       { reason } -> draft n+1 (201)
//   GET  /api/logs/reports/:id/export.csv        UTF-8 with BOM, MM/DD/YYYY
//   POST /api/logs/reports/personal              { from, to, kind?, reportId? } -> Office Staff's own draft (created or resaved)
//   GET  /api/logs/reports/personal               ?kind=&status=&page=&page_size= -> the caller's own saved reports
//   DELETE /api/logs/reports/personal/:id         discard the caller's own draft
//   POST /api/logs/reports/personal/:id/publish   { confirm: true } -> published (409 SUBMISSION_WINDOW_CLOSED for a Transaction Report outside the window)
//   GET  /api/logs/reports/submission-window      ?office_id= -> { office_id, opens_at, closes_at, version }
//   PUT  /api/logs/reports/submission-window      { officeId, opensAt, closesAt, version } -> the saved window
// Who may do what is decided by the server; the screen only follows it.
import { apiFetch, getAccessToken } from '../auth/session.js';
import { WHOLE_OFFICE } from '../ui/reports.js';
import { serviceDetailPeriodParams } from '../ui/service-detail-report.js';
import { toQuery } from './client.js';

export const REPORTS_API = '/api/logs/reports';
const one = (id) => `${REPORTS_API}/${encodeURIComponent(id)}`;
const PERSONAL_REPORTS_API = `${REPORTS_API}/personal`;
export const previewStaffTransactions = ({ from, to, reportFormat }, fetcher = apiFetch) =>
  fetcher(PERSONAL_REPORTS_API, { method: 'POST', body: { kind: 'transaction', preview: true, from, to, reportFormat } });
// UAT-05: GET /api/logs/reports/service-detail?office_id=&service_id=&months=1|3|6 (or period/term/school_year)[&format=csv].
export const SERVICE_DETAIL_API = `${REPORTS_API}/service-detail`;

export const generateReport = (body, fetcher = apiFetch) => fetcher(REPORTS_API, { method: 'POST', body });
export const previewOfficeReport = (body, fetcher = apiFetch) => generateReport({ ...body, preview: true }, fetcher);
export const publishOfficePreview = (publishPreviewToken, fetcher = apiFetch) => generateReport({ publishPreviewToken }, fetcher);
export const saveOfficeReport = (previewToken, fetcher = apiFetch) => generateReport({ previewToken }, fetcher);
export const saveExistingOfficeReport = (saveReportId, fetcher = apiFetch) => generateReport({ saveReportId }, fetcher);
export const listReports = ({ officeId, reportType, periodType, status, page, pageSize } = {}, fetcher = apiFetch) =>
  fetcher(`${REPORTS_API}${toQuery({ office_id: officeId, report_type: reportType, period_type: periodType, status, page, page_size: pageSize })}`);
export const getReport = (id, fetcher = apiFetch) => fetcher(one(id));
export const deleteReport = (id, fetcher = apiFetch) => fetcher(one(id), { method: 'DELETE' });
export function publishSavedSnapshot({ reportId, personal = false, expectedSnapshotId }, fetcher = apiFetch) {
  const path = personal ? `${PERSONAL_REPORTS_API}/${encodeURIComponent(reportId)}` : one(reportId);
  return fetcher(`${path}/publish`, { method: 'POST', body: { confirm: true, ...(expectedSnapshotId !== undefined ? { expectedSnapshotId } : {}) } });
}
export const publishReport = (id, fetcher = apiFetch) => publishSavedSnapshot({ reportId: id }, fetcher);
export const startNewVersion = (id, reason, fetcher = apiFetch) => fetcher(`${one(id)}/new-version`, { method: 'POST', body: { reason } });

const EXPORT_FORMAT_LABEL = Object.freeze({ csv: 'CSV', xlsx: 'Excel file', docx: 'Word document' });

/** Downloads a report as CSV, Excel (.xlsx) or Word (.docx) with the bearer token and the server's filename. */
export async function downloadReportFile(id, format = 'csv', { fetchImpl = fetch, token } = {}) {
  if (!Object.hasOwn(EXPORT_FORMAT_LABEL, format)) throw new Error(`Unsupported report export format: ${format}`);
  const bearer = token ?? (await getAccessToken());
  const response = await fetchImpl(`${one(id)}/export.${format}`, {
    credentials: 'same-origin',
    headers: { authorization: `Bearer ${bearer}` },
  });
  if (!response.ok) {
    const label = EXPORT_FORMAT_LABEL[format];
    const error = new Error(
      response.status === 403
        ? 'You do not have permission to download this report.'
        : `The ${label} could not be downloaded right now. Please try again.`,
    );
    if (response.status !== undefined) error.status = response.status;
    throw error;
  }
  const disposition = response.headers?.get?.('content-disposition') ?? '';
  const filename = /filename="([^"]+)"/.exec(disposition)?.[1] ?? `report.${format}`;
  return { blob: await response.blob(), filename };
}

export async function downloadOfficePreview(previewToken, format, { fetchImpl = fetch, token } = {}) {
  if (!Object.hasOwn(EXPORT_FORMAT_LABEL, format)) throw new Error('Unsupported report export format');
  const bearer = token ?? (await getAccessToken());
  const response = await fetchImpl(`${REPORTS_API}/preview-export`, { method: 'POST', headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' }, body: JSON.stringify({ previewToken, format }) });
  if (!response.ok) { const err = new Error('The report could not be downloaded. Please try again.'); err.status = response.status; throw err; }
  const disposition = response.headers?.get?.('content-disposition') ?? '';
  return { blob: await response.blob(), filename: /filename="([^"]+)"/.exec(disposition)?.[1] ?? `report.${format}` };
}

export const downloadReportCsv = (id, options) => downloadReportFile(id, 'csv', options);
export const downloadReportXlsx = (id, options) => downloadReportFile(id, 'xlsx', options);
export const downloadReportDocx = (id, options) => downloadReportFile(id, 'docx', options);

/** UAT-05: one service, one office, one period - the transaction table, the monthly table and the overall line. */
export const getServiceDetail = ({ officeId, serviceId, period }, fetcher = apiFetch) =>
  fetcher(`${SERVICE_DETAIL_API}${toQuery({ office_id: officeId, service_id: serviceId, ...serviceDetailPeriodParams(period) })}`);

/** The same report as CSV, with the server's own file name; sent with the bearer token (a plain link could not carry it). */
export async function downloadServiceDetailCsv({ officeId, serviceId, period, from, to }, { fetchImpl = fetch, token } = {}) {
  const bearer = token ?? (await getAccessToken());
  const query = toQuery({ office_id: officeId, service_id: serviceId, ...(from && to ? { period: 'custom', from, to } : serviceDetailPeriodParams(period)), format: 'csv' });
  const response = await fetchImpl(`${SERVICE_DETAIL_API}${query}`, { credentials: 'same-origin', headers: { authorization: `Bearer ${bearer}` } });
  if (!response.ok) throw new Error('The CSV could not be downloaded right now. Please try again.');
  const disposition = response.headers.get('content-disposition') ?? '';
  const filename = /filename="([^"]+)"/.exec(disposition)?.[1] ?? 'service-detail.csv';
  return { blob: await response.blob(), filename };
}

// UAT-06: GET /api/operations/reports/my-log?from=&to= - always the caller's own log; no office, person or
// service is ever sent (the server refuses them, see Operations my-log.js).
export const MY_LOG_API = '/api/operations/reports/my-log';
export const getMyLog = ({ from, to }, fetcher = apiFetch) => fetcher(`${MY_LOG_API}${toQuery({ from, to })}`);

/** S8-54: GET /api/operations/reports/people?scope=&whole_office=&office_id=&person_id=&from=&to= (the figures per office, person or every staff member). */
export const getPeopleReport = ({ scope, wholeOffice, officeId, personId, from, to }, fetcher = apiFetch) =>
  fetcher(`/api/operations/reports/people${toQuery({ scope, whole_office: wholeOffice ? 'true' : undefined, office_id: officeId, person_id: personId, from, to })}`);

// Office Staff personal reports (personal_reports): a generated snapshot first saves as DRAFT, and Publish freezes
// that exact snapshot. These requests never accept an office or person id; the server uses the signed-in user
// instead. `kind` tells Report by Person ('person', the default) apart from the Transaction Report ('transaction'
// - window-gated at Publish, see getSubmissionWindow/setSubmissionWindow below); an existing `reportId` resaves
// that exact draft (retry-safe - see the backend's savePersonalDraft) instead of creating a new one.
export const createPersonalReport = ({ from, to, kind, reportId, previewToken } = {}, fetcher = apiFetch) =>
  fetcher(PERSONAL_REPORTS_API, {
    method: 'POST',
    body: previewToken ? { previewToken } : { from, to, ...(kind ? { kind } : {}), ...(reportId ? { reportId } : {}) },
  });
export const listPersonalReports = ({ kind, status, from, to, page, pageSize, metadataOnly } = {}, fetcher = apiFetch) =>
  fetcher(`${PERSONAL_REPORTS_API}${toQuery({ kind, status, from, to, page, page_size: pageSize, metadata_only: metadataOnly || undefined })}`);
export const getPersonalReport = (id, fetcher = apiFetch) => fetcher(`${PERSONAL_REPORTS_API}/${encodeURIComponent(id)}`);
export const deletePersonalReport = (id, fetcher = apiFetch) => fetcher(`${PERSONAL_REPORTS_API}/${encodeURIComponent(id)}`, { method: 'DELETE' });
export const publishPersonalReport = (id, fetcher = apiFetch) => publishSavedSnapshot({ reportId: id, personal: true }, fetcher);

// The staff submission window (Opens at / Closes at, per office): Super Admin (any office, or Whole Office) or
// Office Head (their own office) manage it; Office Staff only reads it, to know when Publish on their own Transaction Report is open.
export const SUBMISSION_WINDOW_API = `${REPORTS_API}/submission-window`;
export const getSubmissionWindow = (officeId, fetcher = apiFetch) =>
  fetcher(`${SUBMISSION_WINDOW_API}${toQuery(officeId === WHOLE_OFFICE ? { whole_office: 'true' } : { office_id: officeId })}`);
export const setSubmissionWindow = ({ officeId, wholeOffice = false, opensAt, closesAt, version }, fetcher = apiFetch) =>
  fetcher(SUBMISSION_WINDOW_API, {
    method: 'PUT',
    body: wholeOffice || officeId === WHOLE_OFFICE
      ? { wholeOffice: true, opensAt, closesAt }
      : { officeId, opensAt, closesAt, version },
  });
