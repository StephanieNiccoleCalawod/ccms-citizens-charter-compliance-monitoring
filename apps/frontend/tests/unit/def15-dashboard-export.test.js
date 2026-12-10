// DEF-15: dashboard Export built only from the overview on screen (pure helper + source checks).
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { ROLES } from 'ccms-shared/roles';
import { withDashboardExport } from '../../../oversight-service/src/modules/insights/dashboard-export.js';
import {
  EXPORT_TITLE, NOT_INCLUDED, STALE_MESSAGE, canExportDashboard, csvFile, exportAvailability, exportRequestKey,
  freezeSnapshot, printSheet, printValue, valueAtPath, withRequestKey,
} from '../../src/lib/ui/dashboard-export.js';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const OFFICE = '11111111-1111-4111-8111-111111111111';
const SVC = 'a0000000-0000-4000-8000-000000000001';

// An overview in the server's shape, with zero, false and null values on purpose.
const overview = (over = {}) => ({
  generated_at: '2026-12-10T02:00:00.000Z', from: '2026-07-01', to: '2026-12-10', period: 'half_year', period_label: null,
  scope: { kind: 'office', office_id: OFFICE, service_id: null },
  pulse: { open_now: 0, oldest_open_age_minutes: null, completed_today: 3, received_today: 4, on_time_rate: 87.5, previous_on_time_rate: null, results: 8, previous_results: 0, trend: [{ period: '2026-11', value: 80 }, { period: '2026-12', value: null }] },
  service_performance: [{ service_id: SVC, office_id: OFFICE, completed: 8, judged: 8, on_time: 7, on_time_rate: 87.5, late: 1, late_rate: 12.5, early: 0, early_rate: 0, average_early_margin_minutes: null, measured: 8, average_minutes: 40, median_minutes: 35, p90_minutes: 60, too_few: false }],
  heatmap: [{ service_id: SVC, office_id: OFFICE, completed: 8, late: 1, late_rate: 12.5, too_few: true }],
  compliance_heatmap: { rows: [{ office_id: OFFICE, cells: [{ period: '2026-12', value: 87.5 }] }] },
  charter: { services: [{ service_id: SVC, office_id: OFFICE, completed: 8, late: 1, late_rate: 12.5, limit_minutes: 60, median_minutes: 35, p90_minutes: 60, p90_share_of_limit: 1 }] },
  ...over,
});
const loaded = (role = ROLES.OFFICE_HEAD, key = 'k') => withRequestKey(withDashboardExport(overview(), { role }), key);

describe('DEF-15 who sees Export', () => {
  it('Super Admin, Executive and Office Head; not Office Staff', () => {
    for (const role of [ROLES.SUPER_ADMIN, ROLES.EXECUTIVE, ROLES.OFFICE_HEAD]) assert.equal(canExportDashboard(role), true, role);
    assert.equal(canExportDashboard(ROLES.OFFICE_STAFF), false);
    assert.equal(exportAvailability({ role: ROLES.OFFICE_STAFF, overview: loaded(), requestKey: 'k' }).show, false);
  });
});

describe('DEF-15 figures equal the screen', () => {
  it('every row value equals the value at its source_path in the captured overview', () => {
    const data = loaded();
    const snap = freezeSnapshot(data);
    assert.ok(snap.rows.length > 20);
    for (const row of snap.rows) assert.deepEqual(row.value, valueAtPath(data, row.source_path), row.source_path);
  });
  it('the CSV is the server text as is, named after filename_base', () => {
    const data = loaded();
    const file = csvFile(freezeSnapshot(data));
    assert.equal(file.content, data.dashboard_export.csv);
    assert.equal(file.name, `${data.dashboard_export.filename_base}.csv`);
  });
  it('the CSV and the print sheet show the same rows and values', () => {
    const snap = freezeSnapshot(loaded());
    const sheet = printSheet(snap, { offices: { [OFFICE]: 'Admin' }, services: { [SVC]: 'Clearance' } });
    const printed = sheet.sections.flatMap((s) => s.rows);
    assert.equal(printed.length, snap.rows.length);
    const csvLines = snap.csv.trim().split('\r\n').slice(3);
    printed.forEach((row, i) => {
      const csvValue = csvLines[i].split(',').at(-1).replace(/^"|"$/g, '');
      assert.equal(csvValue, row.raw === null ? '' : String(row.raw), row.source);
      assert.equal(row.value, printValue(row.raw));
    });
    assert.equal(sheet.title, EXPORT_TITLE);
    assert.equal(sheet.documentTitle, snap.filename_base);
    assert.ok(sheet.notes.some((n) => NOT_INCLUDED.every((p) => n.includes(p))), 'lists the panels not included');
  });
  it('the period column uses the dashboard names; a month stays as is', () => {
    const sheet = printSheet(freezeSnapshot(loaded()));
    const periods = new Set(sheet.sections.flatMap((s) => s.rows.map((r) => r.period)));
    assert.ok(periods.has('This half-year') && periods.has('2026-12') && !periods.has('half_year'));
  });
  it('zero, false and null stay distinct', () => {
    assert.deepEqual([printValue(0), printValue(false), printValue(null)], ['0', 'No', 'No data']);
    const snap = freezeSnapshot(loaded());
    const value = (path) => snap.rows.find((r) => r.source_path === path).value;
    assert.equal(value('pulse.open_now'), 0);
    assert.equal(value('pulse.previous_on_time_rate'), null);
    assert.equal(value('service_performance.0.too_few'), false);
  });
  it('an Office Head export has their office only', () => {
    const snap = freezeSnapshot(loaded());
    assert.ok(snap.rows.every((r) => r.office_id === OFFICE));
  });
  it('no personal data: only numbers, true/false or empty values', () => {
    for (const row of freezeSnapshot(loaded()).rows) assert.ok(row.value === null || typeof row.value === 'number' || typeof row.value === 'boolean', row.source_path);
  });
});

describe('DEF-15 stale filters and polling', () => {
  it('Export is disabled while the screen shows the previous filter\'s figures', () => {
    const before = exportRequestKey({ period: 'half_year', officeId: '' });
    const after = exportRequestKey({ period: 'month', officeId: '' });
    const data = loaded(ROLES.SUPER_ADMIN, before);
    assert.deepEqual(exportAvailability({ role: ROLES.SUPER_ADMIN, overview: data, requestKey: before }), { show: true, enabled: true, reason: '' });
    const stale = exportAvailability({ role: ROLES.SUPER_ADMIN, overview: data, requestKey: after });
    assert.equal(stale.enabled, false);
    assert.equal(stale.reason, STALE_MESSAGE);
  });
  it('a poll that replaces the overview does not change a snapshot already taken', () => {
    const first = loaded();
    const snap = freezeSnapshot(first);
    const csvBefore = snap.csv;
    const next = withDashboardExport(overview({ pulse: { ...overview().pulse, open_now: 9 } }), { role: ROLES.OFFICE_HEAD });
    first.dashboard_export = next.dashboard_export; // what a refresh does to the data the screen holds
    assert.equal(snap.csv, csvBefore);
    assert.equal(snap.rows.find((r) => r.source_path === 'pulse.open_now').value, 0);
    assert.ok(Object.isFrozen(snap) && Object.isFrozen(snap.rows[0]));
  });
  it('a response without dashboard_export cannot be exported', () => {
    const plain = withRequestKey(overview(), 'k');
    assert.equal(exportAvailability({ role: ROLES.OFFICE_HEAD, overview: plain, requestKey: 'k' }).enabled, false);
  });
});

describe('DEF-15 wiring (source checks)', () => {
  it('both dashboards tag the response with the request key and show the menu', () => {
    for (const f of ['src/components/dashboard/DashboardAnalytics.js', 'src/components/dashboard/office-head/OfficeHeadDashboard.js']) {
      const src = read(f);
      assert.match(src, /withRequestKey\(data, requestKey\)/, f);
      assert.match(src, /<DashboardExportMenu[\s\S]*?role=\{user\.role\}/, f);
    }
  });
  it('the menu reuses DownloadReportMenu labelled Export with CSV and Print only; Reports keep their four formats', () => {
    const menu = read('src/components/dashboard/DashboardExportMenu.js');
    assert.ok(menu.includes('label={EXPORT_LABEL}') && menu.includes('onCsv={exportCsv}') && menu.includes('onPrint={exportPrint}'));
    assert.doesNotMatch(menu, /onXlsx|onDocx|fetch\(|apiFetch/);
    assert.ok(menu.includes('className="report-print-area hidden'));
    const shared = read('src/components/reports/DownloadReportMenu.js');
    assert.ok(shared.includes("label = 'Download report'"));
    for (const item of ['Download CSV (.csv)', 'Download Excel (.xlsx)', 'Download Word (.docx)', 'Print / Save as PDF']) assert.ok(shared.includes(item), item);
  });
});
