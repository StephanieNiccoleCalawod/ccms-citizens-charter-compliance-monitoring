import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { DASHBOARD_TABLE_PAGE_SIZE, dashboardPageRows } from '../../src/lib/ui/use-dashboard-table-pagination.js';

const read = (path) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');

describe('Dashboard large-result pagination', () => {
  it('uses twenty rows by default and reports the full filtered total while rendering only the requested page', () => {
    const rows = Array.from({ length: 85 }, (_, index) => ({ id: index + 1 }));
    const first = dashboardPageRows(rows);
    const last = dashboardPageRows(rows, 5, DASHBOARD_TABLE_PAGE_SIZE);
    assert.equal(DASHBOARD_TABLE_PAGE_SIZE, 20);
    assert.deepEqual([first.rows.length, first.rows[0].id, first.rows.at(-1).id, first.total], [20, 1, 20, 85]);
    assert.deepEqual([last.rows.length, last.rows[0].id, last.rows.at(-1).id, last.total], [5, 81, 85, 85]);
  });

  it('clamps a later page after a filtered result gets smaller', () => {
    const filtered = Array.from({ length: 21 }, (_, index) => index + 1);
    const page = dashboardPageRows(filtered, 5, 20);
    assert.deepEqual(page, { rows: [21], page: 2, pageSize: 20, total: 21 });
  });

  it('gives each long dashboard table an independent shared Pager state after filtering and sorting', () => {
    for (const file of [
      'src/components/dashboard/ServicePerformancePanel.js',
      'src/components/dashboard/ServiceCharterPanel.js',
      'src/components/dashboard/UnusualCasesPanel.js',
      'src/components/dashboard/ClientSatisfactionPanel.js',
      'src/components/dashboard/CaseFlagsPanel.js',
      'src/components/dashboard/office-head/ComplianceServiceTab.js',
      'src/components/dashboard/office-head/StaffPerformanceTab.js',
    ]) {
      assert.match(read(file), /useDashboardTablePagination/, file);
    }
    const charter = read('src/components/dashboard/ServiceCharterPanel.js');
    assert.ok(charter.indexOf('sortCharterRows(filterCharterRows') < charter.indexOf('useDashboardTablePagination(servicesList'), 'Charter rows are filtered and sorted before paging');
    assert.match(charter, /pagination=\{charterPager\.pagination\}/);
  });

  it('uses server paging for the dashboard complaints log and resets it after page-size changes', () => {
    const complaints = read('src/components/dashboard/office-head/ComplaintsTab.js');
    assert.match(complaints, /listComplaintsForStaff\(\{ page: logPage, pageSize: logPageSize \}\)/);
    assert.match(complaints, /setLogPageSize\(size\); setLogPage\(1\);/);
    assert.match(complaints, /page: logPage,[\s\S]*total: log\.total/);
  });
});

describe('Dashboard filters and compact insight list', () => {
  it('keeps Office Scope, Period and Service in one responsive filter row before KPI cards', () => {
    const dashboard = read('src/components/dashboard/DashboardAnalytics.js');
    const filters = dashboard.indexOf('data-testid="dashboard-filter-area"');
    assert.ok(filters > dashboard.indexOf('<DashboardHeader'));
    assert.ok(filters < dashboard.indexOf('<ComplianceKpiGrid'));
    // One filter card (DashboardFilters.js): Office scope, the wider Period, Service; the dates sit in the card's own row.
    assert.match(dashboard, /<DashboardFilterPanel[\s\S]*dashboard-office[\s\S]*PERIOD_FIELD[\s\S]*dashboard-period[\s\S]*dashboard-service[\s\S]*<\/DashboardFilterPanel>/);
    assert.match(dashboard, /rangeTestId="dashboard-period-range"/);
    const panel = read('src/components/dashboard/DashboardFilters.js');
    assert.match(panel, /aria-label="Dashboard analytics filters"/);
    assert.doesNotMatch(panel, /Dashboard filters</);
    assert.match(panel, /flex flex-wrap items-start gap-3/);
    assert.match(panel, /data-testid=\{rangeTestId\}/);
  });

  it('shows the first three ordered insights, keeps the full warning count, and exposes the complete current-filter list in an accessible modal', () => {
    const panel = read('src/components/dashboard/KeyInsightsPanel.js');
    assert.match(panel, /const visibleInsights = insights\.slice\(0, 3\)/);
    assert.match(panel, /const warningCount = insights\.filter/);
    assert.match(panel, /View all insights/);
    assert.match(panel, /<Modal[\s\S]*title="All key operational insights"/);
    assert.match(panel, /max-h-\[60vh\][\s\S]*overflow-y-auto/);
    assert.match(panel, /window\.scrollTo\(0, scrollYRef\.current\)/);
  });
});
