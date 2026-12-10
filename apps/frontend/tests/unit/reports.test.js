// CC029 / CC030 / CC031 reports page: rules and source checks (not a browser).
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { ROLES } from 'ccms-shared/roles';
import { REPORTS_API, createPersonalReport, deletePersonalReport, deleteReport, downloadReportCsv, downloadReportDocx, downloadReportXlsx, generateReport, getPersonalReport, getSubmissionWindow, listPersonalReports, listReports, publishPersonalReport, publishReport, setSubmissionWindow, startNewVersion } from '../../src/lib/api/reports.js';
import { appNavForRole } from '../../src/lib/auth/permissions.js';
import { DEFAULT_PERIOD_TYPE, PERIOD_TYPES_WITH_TERM, WHOLE_OFFICE, WHOLE_OFFICE_WINDOW_HINT, WHOLE_SERVICE, buildGenerateBody, canManageReports, failureMessage, generateErrors, periodBounds, periodText, reasonError, reportActions, reportStatusLabel, submissionWindowErrors, submissionWindowStatus, versionBanner } from '../../src/lib/ui/reports.js';
import { staffAccessFrom } from '../../src/lib/ui/account.js';
import { OFFICE_REPORT_NOTES, officeReportTable } from 'ccms-shared/report-tables';

const read = (path) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');

const REPORT = {
  report_id: 'r1', status: 'PUBLISHED', version: 2, from: '2026-07-01', to: '2026-12-31',
  figures: { services: [{ service_id: 's1', service_name: 'Good Moral', received: 10, results: { on_time: 7, late_total: 2, late_auto_closed: 1, on_time_rate: 77.8 }, cancelled: 1, auto_closed: 1, pending: { count: 0 }, not_in_registry: 0 }], total: { received: 10, results: { on_time: 7, late_total: 2, late_auto_closed: 1, on_time_rate: 77.8 }, cancelled: 1, auto_closed: 1, pending: { count: 0 }, not_in_registry: 0 } },
};

describe('reports calls', () => {
  it('use the right addresses, methods and bodies', async () => {
    const calls = [];
    const f = async (path, options) => { calls.push([path, options]); return {}; };
    await generateReport({ officeId: 'o' }, f);
    await listReports({ officeId: 'o', periodType: 'monthly', status: 'DRAFT', page: 2, pageSize: 20 }, f);
    await publishReport('a b', f);
    await startNewVersion('r1', 'Fix', f);
    await createPersonalReport({ from: '2026-11-01', to: '2026-11-30' }, f);
    await listPersonalReports({ kind: 'transaction', status: 'DRAFT', from: '2026-11-01', to: '2026-11-30', page: 2, pageSize: 20 }, f);
    await getPersonalReport('draft 1', f);
    await publishPersonalReport('draft 1', f);
    await getSubmissionWindow('office-1', f);
    await getSubmissionWindow(WHOLE_OFFICE, f);
    await setSubmissionWindow({ officeId: 'office-1', opensAt: '2026-01-01T00:00:00+08:00', closesAt: '2026-01-02T00:00:00+08:00', version: 2 }, f);
    await setSubmissionWindow({ wholeOffice: true, opensAt: '2026-01-01T00:00:00+08:00', closesAt: '2026-01-02T00:00:00+08:00' }, f);
    await deleteReport('a b', f);
    await deletePersonalReport('draft 1', f);
    assert.deepEqual(calls[0], [REPORTS_API, { method: 'POST', body: { officeId: 'o' } }]);
    assert.equal(calls[1][0], `${REPORTS_API}?office_id=o&period_type=monthly&status=DRAFT&page=2&page_size=20`);
    assert.deepEqual(calls[2], [`${REPORTS_API}/a%20b/publish`, { method: 'POST', body: { confirm: true } }]);
    assert.deepEqual(calls[3], [`${REPORTS_API}/r1/new-version`, { method: 'POST', body: { reason: 'Fix' } }]);
    assert.deepEqual(calls[4], [`${REPORTS_API}/personal`, { method: 'POST', body: { from: '2026-11-01', to: '2026-11-30' } }]);
    assert.equal(calls[5][0], `${REPORTS_API}/personal?kind=transaction&status=DRAFT&from=2026-11-01&to=2026-11-30&page=2&page_size=20`);
    assert.deepEqual(calls[6], [`${REPORTS_API}/personal/draft%201`, undefined]);
    assert.deepEqual(calls[7], [`${REPORTS_API}/personal/draft%201/publish`, { method: 'POST', body: { confirm: true } }]);
    assert.deepEqual(calls[8], [`${REPORTS_API}/submission-window?office_id=office-1`, undefined]);
    assert.deepEqual(calls[9], [`${REPORTS_API}/submission-window?whole_office=true`, undefined]);
    assert.deepEqual(calls[10], [`${REPORTS_API}/submission-window`, { method: 'PUT', body: { officeId: 'office-1', opensAt: '2026-01-01T00:00:00+08:00', closesAt: '2026-01-02T00:00:00+08:00', version: 2 } }]);
    assert.deepEqual(calls[11], [`${REPORTS_API}/submission-window`, { method: 'PUT', body: { wholeOffice: true, opensAt: '2026-01-01T00:00:00+08:00', closesAt: '2026-01-02T00:00:00+08:00' } }]);
    assert.deepEqual(calls[12], [`${REPORTS_API}/a%20b`, { method: 'DELETE' }]);
    assert.deepEqual(calls[13], [`${REPORTS_API}/personal/draft%201`, { method: 'DELETE' }]);
  });
  it('the CSV is fetched with the bearer token and keeps the server file name', async () => {
    let seen;
    const fetchImpl = async (url, init) => { seen = [url, init.headers.authorization]; return { ok: true, headers: new Headers({ 'content-disposition': 'attachment; filename="report-x.csv"' }), blob: async () => new Blob(['a']) }; };
    const out = await downloadReportCsv('r1', { fetchImpl, token: 'tok' });
    assert.deepEqual(seen, ['/api/logs/reports/r1/export.csv', 'Bearer tok']);
    assert.equal(out.filename, 'report-x.csv');
    await assert.rejects(downloadReportCsv('r1', { fetchImpl: async () => ({ ok: false }), token: 't' }));
  });
  it('downloads each format from its matching export endpoint', async () => {
    for (const [format, download] of [['csv', downloadReportCsv], ['xlsx', downloadReportXlsx], ['docx', downloadReportDocx]]) {
      let requested;
      const fetchImpl = async (url) => { requested = url; return { ok: true, headers: new Headers(), blob: async () => new Blob([format]) }; };
      const result = await download('report-id', { fetchImpl, token: 'token' });
      assert.equal(requested, `${REPORTS_API}/report-id/export.${format}`);
      assert.equal(result.filename, `report.${format}`);
      assert.equal(await result.blob.text(), format);
    }
  });
});

describe('reports rules', () => {
  it('validates the optional format and preserves it for standard, custom and academic periods', () => {
    assert.throws(() => buildGenerateBody({ officeId: 'o', reportFormat: 'unknown' }), /Invalid report format/);
    for (const periodType of ['weekly', 'custom', 'term:semester1', 'year:2026-2027']) {
      assert.equal(buildGenerateBody({ officeId: 'o', periodType, reportFormat: 'combined' }).reportFormat, 'combined');
    }
    assert.ok(!('reportFormat' in buildGenerateBody({ officeId: 'o' })));
  });
  it('defaults to half-year and sends the selected date for a monthly draft', () => {
    assert.deepEqual(buildGenerateBody({ officeId: 'o' }), { officeId: 'o', periodType: 'half_year' });
    assert.deepEqual(buildGenerateBody({ officeId: 'o', periodType: 'monthly', date: '' }), { officeId: 'o', periodType: 'monthly' });
    assert.deepEqual(buildGenerateBody({ officeId: 'o', periodType: 'monthly', date: '2026-10-01' }), { officeId: 'o', periodType: 'monthly', date: '2026-10-01' });
    assert.deepEqual(buildGenerateBody({ officeId: 'o', periodType: 'custom', from: '2026-01-01', to: '2026-02-01', date: 'x' }), { officeId: 'o', periodType: 'custom', from: '2026-01-01', to: '2026-02-01' });
  });
  it('offers the six requested period choices (without School year), keeps Whole Office explicit, and never sends Whole Service as an id', () => {
    assert.equal(DEFAULT_PERIOD_TYPE, 'half_year');
    assert.deepEqual(PERIOD_TYPES_WITH_TERM.map((item) => item.value), ['weekly', 'monthly', 'half_year', 'annual', 'custom', 'academic_term']);
    assert.deepEqual(buildGenerateBody({ officeId: WHOLE_OFFICE, serviceId: WHOLE_SERVICE, periodType: 'monthly', date: '2026-02-12' }), {
      wholeOffice: true, periodType: 'monthly', date: '2026-02-12',
    });
    assert.deepEqual(buildGenerateBody({ officeId: 'o', serviceId: 's', periodType: 'term:2026-1S' }), { officeId: 'o', serviceId: 's', term: '2026-1S' });
  });
  it('calculates inclusive calendar bounds, including February 29 in a leap year', () => {
    assert.deepEqual(periodBounds('weekly', '2026-11-25'), { from: '2026-11-23', to: '2026-11-29' });
    assert.deepEqual(periodBounds('monthly', '2028-02-15'), { from: '2028-02-01', to: '2028-02-29' });
    assert.deepEqual(periodBounds('half_year', '2026-10-15'), { from: '2026-07-01', to: '2026-12-31' });
  });
  it('asks for an office, and for ordered dates on a custom period', () => {
    assert.ok(generateErrors({ officeId: '', periodType: 'half_year' }).officeId);
    assert.ok(generateErrors({ officeId: 'o', periodType: 'custom', from: '2026-03-01', to: '2026-02-01' }).from);
    assert.deepEqual(generateErrors({ officeId: 'o', periodType: 'half_year' }), {});
  });
  it('a correction needs a reason of at most 500 characters', () => {
    assert.ok(reasonError(''));
    assert.ok(reasonError('x'.repeat(501)));
    assert.equal(reasonError('Counted a cancelled one'), '');
  });
  it('only Super Admin and Office Head manage; nobody else gets publish or correct', () => {
    for (const role of [ROLES.SUPER_ADMIN, ROLES.OFFICE_HEAD]) assert.equal(canManageReports(role), true);
    for (const role of [ROLES.EXECUTIVE, ROLES.OFFICE_STAFF]) {
      assert.equal(canManageReports(role), false);
      const a = reportActions({ status: 'DRAFT' }, role);
      assert.equal(a.publish, false); assert.equal(a.correct, false); assert.equal(a.csv, true);
    }
    assert.equal(reportActions({ status: 'DRAFT' }, ROLES.OFFICE_HEAD).publish, true);
    assert.equal(reportActions({ status: 'PUBLISHED' }, ROLES.OFFICE_HEAD).correct, false);
    assert.equal(reportActions({ status: 'PUBLISHED' }, ROLES.OFFICE_HEAD).publish, false);
    // The Super Admin generates, saves its own copy and downloads; it never publishes or corrects.
    const admin = reportActions({ status: 'PUBLISHED' }, ROLES.SUPER_ADMIN);
    assert.equal(admin.publish, false); assert.equal(admin.correct, false); assert.equal(admin.csv, true);
    assert.equal(reportActions({ status: 'DRAFT', private_copy: true }, ROLES.SUPER_ADMIN).publish, false);
  });
  it('a Super Admin private copy reads as "My copy"', () => {
    assert.equal(reportStatusLabel({ status: 'SAVED', private_copy: true }), 'My copy');
    assert.equal(reportStatusLabel({ status: 'SAVED' }), 'Saved');
    assert.equal(reportStatusLabel({ status: 'PREVIEW' }), 'Unsaved preview');
  });
  it('the superseded banner names the new version; a correction draft shows its reason', () => {
    assert.equal(versionBanner({ status: 'SUPERSEDED', replaced_by_version: 3, replaced_by_report_id: 'x' }).text, 'Replaced by version 3');
    assert.match(versionBanner({ status: 'DRAFT', supersedes_report_id: 'p', supersede_reason: 'Typo' }).text, /Typo/);
    assert.equal(versionBanner({ status: 'PUBLISHED' }), null);
  });
  it('the figures table has one row per service and a total, with the seven shared columns', () => {
    const { headings, rows } = officeReportTable({ ...REPORT, office_id: 'o1', generated_at: '2026-12-04T14:58:00Z' });
    assert.deepEqual(headings, ['Service', 'Received', 'On time', 'Late', 'On-time rate', 'Finished early', 'Date created']);
    assert.equal(rows.length, 2);
    assert.equal(rows[1].total, true);
    assert.deepEqual(rows[0].cells, ['Good Moral', '10', '7', '2', '77.8%', '—', '12/04/2026'], 'no stored early figure (older report): —');
    assert.equal(officeReportTable({ figures: { services: [], total: { results: {} } } }).rows[0].cells[4], 'No rate yet');
    assert.equal(periodText(REPORT), 'July 1 – December 31, 2026');
  });
  it('server codes become plain sentences', () => {
    assert.match(failureMessage({ code: 'REPORT_ALREADY_PUBLISHED' }), /already has a published report/);
    assert.match(failureMessage({ code: 'CORE_UNAVAILABLE' }), /Nothing was saved/);
    assert.equal(failureMessage({ code: 'NO_TRANSACTIONS' }), 'No transactions found for the selected period.');
    const combined = officeReportTable({ office_id: null, figures: { services: [{ service_id: 's', office_name: 'Office A', service_name: 'Certificate', received: 1 }], total: { received: 1 } } }).rows;
    assert.equal(combined[0].cells[0], 'Office A');
    assert.equal(combined[1].cells[0], 'Certificate');
    assert.equal(combined[1].cells[1], combined[2].cells[1]);
    assert.match(failureMessage({ status: 403 }), /permission/);
  });

  it('keeps office selection explicit and exposes inline validation on submit', () => {
    const page = read('src/components/reports/ReportsPage.js');
    assert.equal(generateErrors({ officeId: '', periodType: 'weekly', dateRequired: true }).officeId, 'Choose an office.');
    assert.equal(generateErrors({ officeId: WHOLE_OFFICE, periodType: 'weekly', from: '2026-11-30', to: '2026-12-06', dateRequired: true }).officeId, undefined);
    assert.match(page, /setShowFieldErrors\(true\)/);
    assert.match(page, /const first = ids\[Object\.keys\(fieldErrors\)\[0\]\];\s*document\.getElementById\(first\)\?\.focus\(\);\s*showInvalidForm\(\{ title: 'Unable to generate report', focus: first \}\);/);
    assert.match(page, /FieldError id="rf-office-error"/);
    assert.match(page, /disabled=\{generating\} data-testid="report-generate-confirm"/);
  });
  it('states why a Transaction Report cannot publish until its Manila submission window is open', () => {
    assert.match(submissionWindowStatus(null), /No submission window/);
    assert.match(submissionWindowStatus({ opens_at: '2030-01-02T00:00:00.000Z', closes_at: '2030-01-03T00:00:00.000Z' }, new Date('2030-01-01T00:00:00.000Z')), /open/);
    assert.match(submissionWindowStatus({ opens_at: '2030-01-01T00:00:00.000Z', closes_at: '2030-01-02T00:00:00.000Z' }, new Date('2030-01-02T00:00:00.000Z')), /closed/);
    assert.equal(submissionWindowStatus({ opens_at: '2030-01-01T00:00:00.000Z', closes_at: '2030-01-02T00:00:00.000Z' }, new Date('2030-01-01T12:00:00.000Z')), null);
  });

  it('validates submission window in Asia/Manila time and requires Closes at after Opens at', () => {
    assert.equal(WHOLE_OFFICE_WINDOW_HINT, 'This schedule will apply to all offices.');
    const missing = submissionWindowErrors({ officeId: WHOLE_OFFICE, opensAt: '', closesAt: '' });
    assert.equal(missing.valid, false);
    assert.ok(missing.requiredError);

    const inverted = submissionWindowErrors({ officeId: 'o1', opensAt: '2026-08-10T09:00', closesAt: '2026-08-10T09:00' });
    assert.equal(inverted.valid, false);
    assert.equal(inverted.rangeError, 'Closing time must be after opening time.');

    const ok = submissionWindowErrors({ officeId: WHOLE_OFFICE, opensAt: '2026-08-01T08:00', closesAt: '2026-08-10T17:00' });
    assert.equal(ok.valid, true);
    assert.equal(ok.opensIso, '2026-08-01T08:00:00+08:00');
    assert.equal(ok.closesIso, '2026-08-10T17:00:00+08:00');
  });
});

describe('reports menu and screens', () => {
  it('UAT-06: Office Staff always get the Reports item now (their own transaction log needs no switch at all); access.reports still decides only whether the page also offers Report by Person inside it', () => {
    const has = (access) => appNavForRole(ROLES.OFFICE_STAFF, access).some((i) => i.href === '/reports');
    assert.equal(has({}), true);
    assert.equal(has({ reports: false }), true);
    assert.equal(has({ reports: true }), true);
    for (const role of [ROLES.SUPER_ADMIN, ROLES.OFFICE_HEAD, ROLES.EXECUTIVE]) assert.ok(appNavForRole(role).some((i) => i.href === '/reports'), role);
  });
  it('staffAccessFrom reads the switches from "What I can do" and treats anything unclear as no', () => {
    const me = { what_i_can_do: [{ switch_key: 'STAFF_VIEW_REPORTS', switch_on: true }, { switch_key: 'STAFF_VIEW_COMPLAINTS', switch_on: false }] };
    assert.deepEqual(staffAccessFrom(me), { reports: true, complaints: false });
    assert.deepEqual(staffAccessFrom(undefined), { reports: false, complaints: false });
  });
  it('the figures use the shared table; report actions are a menu and only drafts offer deletion; print hides the page chrome', () => {
    const page = read('src/components/reports/ReportsPage.js');
    const detail = read('src/components/reports/ReportDetail.js');
    assert.ok(!/<table|<thead|<th[ >]/.test(page) && !/<table|<thead|<th[ >]/.test(detail), 'tables only through the shared components');
    assert.match(page, /<RowActionMenu/);
    assert.match(page, /\['DRAFT', 'SAVED'\]\.includes\(report\.status\)/);
    assert.match(page, /label: 'Delete', danger: true/);
    assert.match(page, /<ConfirmDialog/);
    assert.match(page, /header: 'Generated'/);
    assert.match(page, /<DateTimeCell value=\{r\.generated_at\} \/>/);
    assert.match(page, /resetListToFirstPage\(\)/);
    assert.match(read('src\/components\/reports\/ReportView.js'), /resetReportsListToFirstPage\(true\)/);
    assert.match(read('src\/components\/reports\/ReportView.js'), /resetReportsListToFirstPage\(\);/);
    assert.doesNotMatch(detail, /delete|Delete/);
    assert.match(detail, /print:hidden/);
    assert.match(read('src/app/globals.css'), /\.report-print-area/);
  });
  it('Executive sees the publisher while Office Staff sees only the date', () => {
    const page = read('src/components/reports/ReportDetail.js');
    assert.match(page, /role !== ROLES\.OFFICE_STAFF \? publishedByText\(report\) : formatDateTime\(report\.published_at\)/);
  });
  it('Office Staff get a personal-only list and save/publish their own Transaction Report through the server, not a file upload', () => {
    const page = read('src/components/reports/ReportsPage.js');
    const view = read('src/components/reports/ReportView.js');
    assert.match(page, /personalOnly=\{user\.role === ROLES\.OFFICE_STAFF\}/);
    assert.match(page, /listPersonalReports/);
    assert.match(page, /kind: 'staff-transaction'/);
    assert.match(view, /data-testid="transaction-report-save-draft"/);
    assert.match(view, /data-testid="transaction-report-publish"/);
    assert.match(view, /data-testid="transaction-report-publish-status"/);
    assert.match(view, /createPersonalReport\(\{ previewToken: report\.preview_token \}\)/);
    assert.match(view, /publishSavedSnapshot\(\{ reportId: active\.reportId, personal: true, expectedSnapshotId: report\.snapshot_id/);
    assert.match(view, /submissionWindowStatus/);
    assert.doesNotMatch(view, /transaction-submission-window/);
    assert.doesNotMatch(view, /Staff submission window/);
    assert.match(view, /data-testid="transaction-report-open-existing-draft"/);
    assert.match(view, /useSearchParams/);
    assert.match(page, /\/reports\/view\?personal=/);
    assert.match(read('src/app/reports/view/page.js'), /Suspense/);
    assert.doesNotMatch(view, /FormData|<input[^>]+type="file"/);
  });

  it('puts submission-window management in a modal opened by an outlined maroon action on the left of Generate Report', () => {
    const page = read('src/components/reports/ReportsPage.js');
    const form = read('src/components/reports/SubmissionWindowPanel.js');
    const css = read('src/app/globals.css');
    assert.match(page, /variant="outline"/);
    assert.match(page, /Manage submission window/);
    assert.match(page, /justify-end gap-2/);
    assert.ok(
      page.indexOf('data-testid="manage-submission-window"') < page.indexOf('data-testid="report-generate"'),
      'Manage submission window sits to the left of Generate Report in the right-aligned toolbar group',
    );
    assert.match(page, /title="Staff report submission window"/);
    assert.match(page, /onSaved=\{\(\) => \{ setSubmissionWindowSaving\(false\); setSubmissionWindowModalOpen\(false\); \}\}/);
    assert.doesNotMatch(page, /\{manage \? <SubmissionWindowPanel/);
    assert.match(css, /@utility btn-outline \{\s*@apply btn border border-pup-maroon bg-transparent text-pup-maroon/s);
    assert.match(form, /getSubmissionWindow\(officeId\)/);
    assert.match(form, /isSuperAdmin \? \(/);
    assert.match(form, /<option value="">Choose an office<\/option>\s*<option value=\{WHOLE_OFFICE\}>All Offices<\/option>/);
    assert.match(form, /WHOLE_OFFICE_WINDOW_HINT/);
    assert.match(form, /data-testid="sw-office-readonly"/);
    assert.match(form, /grid grid-cols-1 gap-4 sm:grid-cols-2/);
    assert.match(form, /<div className="flex justify-end pt-2" data-testid="sw-actions-row">/);
    assert.match(form, /onSaved\?\.\(updated\)/);
    assert.match(form, /setError\(failureMessage\(failure\)\)/);
  });
});

describe('the on-screen report and the official printed document are separate layouts', () => {
  const detail = read('src/components/reports/ReportDetail.js');
  const css = read('src/app/globals.css');

  it('uses the shared download menu with each existing action and print dialog', () => {
    const menu = read('src/components/reports/DownloadReportMenu.js');
    assert.match(detail, /<DownloadReportMenu/);
    for (const handler of ['doCsv', 'doXlsx', 'doDocx']) assert.ok(detail.includes(handler));
    for (const label of ['Download CSV (.csv)', 'Download Excel (.xlsx)', 'Download Word (.docx)', 'Print / Save as PDF']) assert.ok(menu.includes(label));
    assert.match(menu, /window\.print/);
  });

  it('the on-screen page has a clean header (title, office, status badge, period, version, generated) and is hidden from print', () => {
    assert.match(detail, /print:hidden" data-testid="report-page-header"/);
    assert.match(detail, /title-page/);
    assert.match(detail, /<StatusBadge variant=\{report\.status\}/);
    assert.match(detail, /print:hidden" data-testid="report-onscreen-body"/);
  });

  it('the figures table is one component reused by both layouts, not a second calculation', () => {
    const occurrences = [...detail.matchAll(/<FiguresTable report=\{report\}(?: printable)? \/>/g)];
    assert.equal(occurrences.length, 2, 'FiguresTable is rendered once on screen and once in the print document');
  });

  it('report notes are a collapsible <details> on screen only; the printed document ends the table with one Service rating line and no notes list', () => {
    assert.match(detail, /<details[^>]*data-testid="report-notes"/);
    assert.equal([...detail.matchAll(/<ReportNotesList report=\{report\} \/>/g)].length, 1);
    const sheet = detail.slice(detail.indexOf('data-testid="report-sheet"'));
    assert.doesNotMatch(sheet, /ReportNotesList|list-disc/);
    // Table, then the rating line, then the signatures - nothing between them.
    assert.match(sheet, /<FiguresTable report=\{report\} \/>\s*(?:\{\/\*[\s\S]*?\*\/\}\s*)?<RatingsSection [^>]*compact \/>\s*<SignatureLines/);
  });

  it('the official document is hidden on screen and shown only for print, via the same .report-print-area the print stylesheet already targets', () => {
    assert.match(detail, /className="report-print-area hidden card space-y-4 p-6 print:block"/);
  });

  it('the printed document keeps the shared PUP letterhead, full metadata, the figures table and the signature section', () => {
    const sheet = detail.slice(detail.indexOf('data-testid="report-sheet"'));
    assert.match(sheet, /<FiguresTable report=\{report\} \/>/, 'the same table as on screen (one shared column definition)');
    assert.match(sheet, /Date created: /);
    assert.doesNotMatch(detail, /Generated: /);
    assert.match(sheet, /<RatingsSection snapshot=\{ratings\} officeId=\{report\.office_id\} serviceId=\{report\.service_id\} from=\{report\.from\} to=\{report\.to\} compact \/>/, "service ratings as one compact line in print, for the report's office, service and period");
    assert.match(detail, /serviceId=\{report\.service_id\} from=\{report\.from\} to=\{report\.to\}/, "ratings use the report's own service and dates");
    assert.match(sheet, /<SignatureLines allOffices=\{report\.office_id === null\} \/>/);
    // The letterhead itself is mounted once in layout.js (not inside each report), so it keeps repeating on
    // every printed page in Chrome instead of only the first - see globals.css for why.
    const layout = read('src/app/layout.js');
    assert.match(layout, /<PrintLetterhead \/>/);
    const letterhead = read('src/components/print/PrintLetterhead.js');
    assert.match(letterhead, /pup-logo\.png/);
    assert.match(letterhead, /OLYTECHNIC.*NIVERSITY OF THE.*HILIPPINES/);
  });

  it('supports portrait printing without min-width table clipping', () => {
    assert.match(css, /@page\s*\{[^}]*size:\s*portrait;/);
    assert.match(css, /\.report-print-area table,\s*\n\s*\.doc-print-area table\s*\{[^}]*min-width:\s*0 !important;/);
  });

  it('the shared @page has no margin, so Chrome has no room left to draw its own date/title/URL/page-number text', () => {
    assert.match(css, /@page\s*\{[^}]*margin:\s*0;/);
    assert.doesNotMatch(css, /@page\s*\{[^}]*margin:\s*10mm;/);
  });

  it('the printed page keeps its own left/right margins from padding, not the (now zero) @page margin', () => {
    assert.match(css, /\.report-print-area,\s*\n\s*\.doc-print-area\s*\{[^}]*padding-left:\s*10mm !important;[^}]*padding-right:\s*10mm !important;/s);
  });

  it('the letterhead divider is inset and light gray', () => {
    assert.match(css, /\.print-footer::before\s*\{[^}]*left:\s*10mm;[^}]*right:\s*10mm;[^}]*border-bottom:\s*0\.5pt solid #A6A6A6;/s);
    assert.doesNotMatch(css, /border-bottom:\s*1\.5pt solid #800000;/);
  });

  it('printed report content is Arial 11pt, with the report title bold', () => {
    assert.match(css, /\.report-print-area,\s*\n\s*\.doc-print-area\s*\{\s*\n\s*font-family:\s*Arial, Helvetica, sans-serif !important;\s*\n\s*font-size:\s*11pt !important;/);
    assert.match(css, /\.report-print-area h1, \.report-print-area h2, \.report-print-area h3,\s*\n\s*\.doc-print-area h1, \.doc-print-area h2, \.doc-print-area h3 \{[^}]*font-weight:\s*700 !important;/s);
  });

  it('the figures table gets fixed print column widths (from the shared definition) and type size instead of being shrunk to fit', () => {
    assert.match(css, /\.report-print-area table\.report-grid \{\s*table-layout: fixed;/);
    assert.match(css, /\.report-print-area table\.report-grid th \{[^}]*letter-spacing: 0;[^}]*overflow-wrap: normal;/, 'headings wrap only between words');
    assert.deepEqual(officeReportTable({ figures: { total: {} } }).columns.map((c) => c.width), [30, 10, 9, 8, 11, 14, 18]);
  });

  it('uses View in the three-dot row action menu; the printed table leaves auto-closed, open and registry figures to CSV/Excel and says so', () => {
    const page = read('src/components/reports/ReportsPage.js');
    assert.match(page, /label: 'View', onSelect: \(\) => open\(report\)/);
    assert.match(page, /data-testid=\{`report-actions-\$\{report\.report_id\}`\}/);
    const { headings } = officeReportTable({ figures: { services: [], total: {} } });
    for (const heading of ['Late (auto-closed)', 'Auto-closed (unclaimed)', 'Open now', 'Not in student registry', 'Queue wait']) assert.ok(!headings.includes(heading), heading);
    assert.match(detail, /OFFICE_REPORT_NOTES\.map/);
    assert.ok(OFFICE_REPORT_NOTES.some((n) => /CSV and Excel downloads/.test(n)));
    assert.ok(OFFICE_REPORT_NOTES.includes('Received includes cancelled and still-open transactions.'));
  });
});
