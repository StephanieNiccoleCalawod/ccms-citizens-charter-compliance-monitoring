// REV-01 (final revisions, December 14, 2026): the exportable visual report, built from the Dashboard's own answers and charts.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { ROLES } from 'ccms-shared/roles';
import {
  DEFAULT_PERIOD,
  VISUAL_REPORT_PATH,
  canViewVisualReport,
  generatedByText,
  isCampusReportRole,
  readVisualReportQuery,
  reportOfficeText,
  reportServiceText,
  visualReportFileTitle,
  visualReportHref,
} from '../../src/lib/ui/visual-report.js';

const read = (p) => readFileSync(new URL(`../../src/${p}`, import.meta.url), 'utf8');
const OFFICE = '3f2c7a10-1111-4222-8333-444455556666';
const SERVICE = '9a1b2c3d-1111-4222-8333-444455556666';

describe('who gets the visual report, and for which office', () => {
  it('the Dashboard Export roles: Super Admin, Executive and Office Head; never Office Staff', () => {
    for (const role of [ROLES.SUPER_ADMIN, ROLES.EXECUTIVE, ROLES.OFFICE_HEAD]) assert.equal(canViewVisualReport(role), true, role);
    assert.equal(canViewVisualReport(ROLES.OFFICE_STAFF), false);
    assert.equal(isCampusReportRole(ROLES.OFFICE_HEAD), false);
  });

  it('an Office Head who puts another office in the address still gets their own office', () => {
    const search = `period=monthly&office=${OFFICE}&service=${SERVICE}`;
    assert.deepEqual(readVisualReportQuery(search, ROLES.OFFICE_HEAD), { period: 'monthly', officeId: '', serviceId: SERVICE });
    assert.deepEqual(readVisualReportQuery(search, ROLES.EXECUTIVE), { period: 'monthly', officeId: OFFICE, serviceId: SERVICE });
  });

  it('a missing or odd value falls back to the Dashboard defaults (this half-year, whole campus, all services)', () => {
    assert.deepEqual(readVisualReportQuery('', ROLES.SUPER_ADMIN), { period: DEFAULT_PERIOD, officeId: '', serviceId: '' });
    assert.deepEqual(readVisualReportQuery('period=<x>&office=a%20b&service=;drop', ROLES.SUPER_ADMIN), { period: DEFAULT_PERIOD, officeId: '', serviceId: '' });
  });

  it('the Dashboard links to the report with its own filters', () => {
    assert.equal(visualReportHref({ period: 'annual', officeId: OFFICE, serviceId: SERVICE }), `${VISUAL_REPORT_PATH}?period=annual&office=${OFFICE}&service=${SERVICE}`);
    assert.equal(visualReportHref(), `${VISUAL_REPORT_PATH}?period=half_year`);
    const round = readVisualReportQuery(visualReportHref({ period: 'weekly', officeId: OFFICE }).split('?')[1], ROLES.SUPER_ADMIN);
    assert.deepEqual(round, { period: 'weekly', officeId: OFFICE, serviceId: '' });
  });
});

describe('the header', () => {
  it('names the office, the service and who generated it', () => {
    const names = { offices: { [OFFICE]: 'Registrar' }, services: { [SERVICE]: 'TOR' } };
    assert.equal(reportOfficeText({ officeId: '', names }), 'All offices');
    assert.equal(reportOfficeText({ officeId: OFFICE, names }), 'Registrar');
    assert.equal(reportServiceText({ serviceId: SERVICE, names }), 'TOR');
    assert.equal(reportServiceText({ serviceId: '', names }), 'All services');
    assert.equal(generatedByText({ fullName: 'Ana Cruz', role: 'executive' }, { executive: 'Executive' }), 'Ana Cruz (Executive)');
    assert.equal(visualReportFileTitle({ officeText: 'All offices', periodText: 'Jul 1 - Dec 31, 2026', generatedAt: 'Dec 18, 2026 9:00 AM' }).includes('/'), false);
  });
});

describe('built from the Dashboard (source checks)', () => {
  const report = read('components/dashboard/VisualReport.js');

  it('uses the same requests and view models as the Dashboard - no calculation of its own', () => {
    for (const call of ['getInsightsOverview({ period, ...periodRange, officeId: selectedOffice, serviceId })', 'fetchOfficeModels(modelOffice)', 'dashboardKpis(', 'dashboardTrendPulse(', 'dashboardComplianceHeatmap(', 'dashboardLateRisk(', 'dashboardKeyInsights(']) {
      assert.ok(report.includes(call), call);
    }
    assert.ok(report.includes("groupBy: 'total'"), 'the Office Head key figures are the same totals as their Dashboard row');
  });

  it('has the header, every chart in order, the notes and the signature lines', () => {
    const order = ['visual-report-header', 'visual-report-kpis', 'visual-report-trend', 'visual-report-heatmap', 'visual-report-satisfaction', 'visual-report-risk', 'visual-report-notes', 'visual-report-signatures'];
    const at = order.map((id) => report.indexOf(id));
    assert.ok(at.every((i) => i > -1), JSON.stringify(at));
    assert.deepEqual([...at].sort((a, b) => a - b), at);
    for (const part of ['<ComplianceKpiGrid', '<ComplianceTrendChart', '<ComplianceHeatmap', '<ClientSatisfactionPanel', '<LateRiskPanel', '<KeyInsightsPanel', '<SignatureLines', '<ReportPrintLayout landscape />']) assert.ok(report.includes(part), part);
  });

  it('prints whole charts with figures under them, and leaves out the queue and the forecast', () => {
    assert.match(report, /break-inside: avoid/);
    assert.ok(report.includes('visual-report-trend-table') && report.includes('visual-report-heatmap-table'));
    assert.ok(!/queue|RequestForecast|forecast_error|forecastError/i.test(report.replace(/forecast,|forecast \?\?|forecast:|, forecast|models\?\.forecast/g, '')));
    assert.ok(report.includes('paginate={false}'), 'every satisfaction row, not the first table page');
  });

  it('is offered from the Dashboard Export menu (with the filters on screen) and the Reports page', () => {
    assert.ok(read('components/reports/DownloadReportMenu.js').includes("{ label: 'Download visual report (PDF)', onSelect: onVisual }"));
    assert.ok(read('components/dashboard/DashboardExportMenu.js').includes('onVisual={visualHref ? () => router.push(visualHref) : undefined}'));
    assert.ok(read('components/dashboard/DashboardAnalytics.js').includes("visualHref={visualReportHref({ period, officeId: isCampusRole ? selectedOfficeId : '', serviceId: activeServiceId })}"));
    assert.ok(read('components/dashboard/office-head/OfficeHeadDashboard.js').includes('visualHref={visualReportHref({ period, serviceId: activeServiceId })}'));
    assert.ok(read('components/reports/ReportsPage.js').includes('data-testid="report-visual"'));
    assert.match(read('app/reports/visual/page.js'), /allowedRoles=\{VISUAL_REPORT_ROLES\}/);
  });
});
