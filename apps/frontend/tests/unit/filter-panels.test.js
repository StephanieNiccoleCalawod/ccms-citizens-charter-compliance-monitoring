import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

const read = (path) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8').replaceAll('\r\n', '\n');

const PAGES = {
  Transactions: 'src/app/transactions/page.js',
  Accounts: 'src/app/accounts/page.js',
  Offices: 'src/app/offices/page.js',
  Logs: 'src/app/logs/page.js',
  Services: 'src/app/services/page.js',
  'Holidays & suspensions': 'src/app/calendar/Holidays.js',
};

describe('the shared Clear filters button', () => {
  const button = read('src/components/forms/ClearFiltersButton.js');
  it('is one outlined maroon button with the text "Clear filters" and no icon', () => {
    assert.ok(button.includes('btn border border-maroon-800 bg-transparent text-maroon-800 hover:bg-maroon-50'));
    assert.ok(button.includes('Clear filters') && !button.includes('<svg'));
    assert.ok(button.includes('onClick={onClick}') && button.includes('disabled={disabled}'));
  });
});

describe('every admin filter panel works the same way (source checks, not a browser)', () => {
  const filterBar = read('src/components/forms/FilterBar.js');

  for (const [name, file] of Object.entries(PAGES)) {
    it(`${name}: no Apply or Search button, uses the shared FilterBar and Clear filters button, with no mt-[21px] spacer hack`, () => {
      const page = read(file);
      assert.ok(!page.includes('Apply filters'));
      assert.ok(page.includes("import FilterBar from '../../components/forms/FilterBar.js'"));
      assert.ok(page.includes('<FilterBar'));
      assert.ok(filterBar.includes('<ClearFiltersButton'));
      assert.ok(filterBar.includes('card p-5 sm:p-6'), 'shared FilterBar provides panel padding');
      assert.ok(!page.includes('border border-maroon-800 bg-transparent'), 'no page keeps its own copy of the button style');
      assert.ok(!page.includes('mt-[21px]'), 'no arbitrary margin spacer hack');
    });
  }

  it('Clear filters only shows while something differs from the default, and puts everything back to the default', () => {
    const offices = read('src/app/offices/page.js');
    assert.ok(offices.includes("dirty={Boolean(search.trim() || status !== 'active')}"));
    assert.ok(offices.includes("setSearch('');\n          setStatus('active');"));
    const accounts = read('src/app/accounts/page.js');
    // CC046's position search was folded into the one Search box (the service already matches q against the position too).
    assert.ok(accounts.includes("dirty={Boolean(filters.q.trim() || filters.role || filters.office_id || filters.status !== 'active')}"));
    assert.ok(accounts.includes("setFilters({ ...NO_FILTERS });\n          setAppliedQuery('');\n          setPage(1);"));
    assert.ok(accounts.includes("const NO_FILTERS = { q: '', role: '', office_id: '', status: 'active' };"));
    const services = read('src/app/services/page.js');
    assert.ok(services.includes("applied.search.trim() || applied.office_id || applied.classification || applied.status !== 'active'"));
    assert.ok(services.includes("applyFilters({ search: '', office_id: '', classification: '', status: 'active' })"));
    const holidays = read('src/app/calendar/Holidays.js');
    assert.ok(holidays.includes('dirty={Boolean(filters.search.trim() || filters.type || appliesFilter)}'));
    assert.ok(holidays.includes("setFilters({ search: '', type: '', applies_to: '' })"));
    assert.ok(read('src/app/logs/page.js').includes('dirty={filtered}'));
    assert.ok(read('src/app/transactions/page.js').includes('dirty={filtered}'));
  });

  it('a filter change goes back to page 1', () => {
    assert.ok(read('src/app/services/page.js').includes('setPage(1);'));
    assert.ok(read('src/app/accounts/page.js').includes("if (key !== 'q') setPage(1);"), 'the search box restarts at page 1 after its own pause');
    assert.ok(read('src/app/transactions/page.js').includes('run(next, 1, pageSize)'));
    assert.ok(read('src/app/logs/page.js').includes('// A new search or date range always starts again at page 1.'));
  });

  it('the text search waits for a short pause (400 ms; Accounts 300 ms) and Enter or leaving the field applies at once', () => {
    for (const file of ['src/app/services/page.js', 'src/app/logs/page.js', 'src/app/transactions/page.js']) {
      const page = read(file);
      assert.ok(page.includes('setTimeout(() =>') && page.includes(', 400);') && page.includes('clearTimeout(timer)'), file);
      assert.ok(page.includes('onBlur='), file);
    }
    assert.ok(read('src/app/accounts/page.js').includes('}, 300);'));
  });

  it('no duplicate request when nothing changed, and an older answer never replaces a newer one', () => {
    const services = read('src/app/services/page.js');
    assert.ok(services.includes('if (sameFilters(next, applied)) return;'));
    assert.ok(services.includes('if (request !== latestRequest.current) return;'));
    for (const file of ['src/app/accounts/page.js', 'src/app/logs/page.js', 'src/app/transactions/page.js']) {
      assert.ok(/latest(Request)?\.current/.test(read(file)), file);
    }
  });

  it('the dropdowns in these panels share the select arrow', () => {
    assert.equal([...read('src/app/calendar/Holidays.js').matchAll(/id="holiday-(type|month)" className="input select-chevron"/g)].length, 2);
    assert.ok(read('src/app/offices/page.js').includes('id="office-status" className="input select-chevron"'));
    assert.equal([...read('src/app/services/page.js').matchAll(/className="input select-chevron"/g)].length, 3);
    assert.equal([...read('src/app/accounts/page.js').matchAll(/id="filter-(role|office|status)" className="input select-chevron"/g)].length, 3);
  });

  it('the Holidays filters are client-side, so only the Holidays tab is affected and no request is made', () => {
    const holidays = read('src/app/calendar/Holidays.js');
    assert.ok(holidays.includes("useState({ search: '', type: '', applies_to: '' })"));
    assert.ok(!read('src/app/calendar/page.js').includes('setFilters'));
  });
});

describe('the Services filter row and its default status (source checks, not a browser)', () => {
  const page = read('src/app/services/page.js');
  it('Status starts as Active, All is listed first, and Clear filters goes back to Active and is hidden while Active is the only setting', () => {
    assert.ok(page.includes("useState({ search: '', office_id: '', classification: '', status: 'active' })"));
    assert.ok(page.includes("applied.status !== 'active'"));
    assert.ok(page.includes("applyFilters({ search: '', office_id: '', classification: '', status: 'active' })"));
    assert.ok(page.indexOf('<option value="all">All</option>') < page.indexOf('<option value="active">Active</option>'));
  });
  it('the fields are narrow enough that Clear filters and + Add Service fit on the same row on a laptop', () => {
    for (const width of ['sm:w-64', 'sm:w-52', 'sm:w-40', 'sm:w-32']) assert.ok(page.includes(width), width);
    assert.ok(read('src/components/forms/FilterBar.js').includes('flex flex-wrap'));
  });
});

describe('Phase 3 global SearchInput and FilterBar adoption', () => {
  it('migrated Registry, LateRisk, ServiceLateRateMatrix, RegistryPicker and PublicDirectory to shared SearchInput', () => {
    for (const file of [
      'src/app/registry/RegistryOverview.js',
      'src/components/analytics/LateRiskSection.js',
      'src/components/dashboard/ServiceLateRateMatrix.js',
      'src/components/transactions/RegistryPicker.js',
      'src/components/public/PublicDirectory.js',
      'src/components/account/ClerkAccessPanel.js',
      'src/components/account/RolesMatrix.js',
    ]) {
      assert.ok(read(file).includes('<SearchInput'), file);
    }
  });

  it('uses FilterBar across Registry and ClerkAccessPanel as well as admin modules', () => {
    for (const file of [
      'src/app/registry/RegistryOverview.js',
      'src/components/account/ClerkAccessPanel.js',
      'src/components/reports/ReportsPage.js',
      'src/components/complaints/ComplaintsPage.js',
    ]) {
      assert.ok(read(file).includes('<FilterBar'), file);
    }
  });

  it('puts Office scope, Period and Service in one responsive row above the KPI cards (not in a FilterBar card)', () => {
    const file = read('src/components/dashboard/DashboardAnalytics.js');
    assert.ok(!file.includes('<FilterBar'), 'no shared FilterBar card on the Dashboard');
    const header = file.indexOf('<DashboardHeader');
    const filters = file.indexOf('data-testid="dashboard-filter-area"');
    const kpis = file.indexOf('<ComplianceKpiGrid');
    assert.ok(header >= 0 && filters > header && kpis > filters, 'scope, filters, then KPI cards');
    assert.match(file, /flex flex-wrap items-start gap-3/);
    assert.match(file, /w-\[200px\]/);
    assert.match(file, /w-\[170px\]/);
    assert.match(file, /w-\[220px\]/);
    assert.ok(file.includes('dashboard-period') && file.includes('dashboard-service') && file.includes('dashboard-office'), 'Period, Service, and Office scope controls are still there');
    assert.match(file, /data-testid="dashboard-period-range"/);
  });
});

describe('the chance-of-finishing-late toolbar', () => {
  it('uses the shared full-width filter panel and standard search field', () => {
    const lateRisk = read('src/components/analytics/LateRiskSection.js');
    const toolbar = lateRisk.slice(lateRisk.indexOf('<FilterBar\n        label="Deadline risk controls"'), lateRisk.indexOf('{!activeOfficeId ?'));
    assert.ok(toolbar.includes('data-testid="late-risk-toolbar"'));
    assert.ok(toolbar.includes('<label htmlFor="late-risk-search" className="label">Search</label>'));
    assert.ok(toolbar.includes('<SearchInput') && !toolbar.includes('customPlaceholder='), 'uses the standard search field');
    assert.ok(toolbar.includes('w-full sm:w-56') && toolbar.includes('w-full sm:w-48'), 'fields stack on narrow screens');
    assert.ok(!toolbar.includes('w-fit'), 'the panel is not constrained to its controls');
    const filterBar = read('src/components/forms/FilterBar.js');
    assert.match(filterBar, /className=\{`card p-5 sm:p-6/);
    assert.match(filterBar, /flex flex-wrap/);

    const riskSelect = read('src/components/analytics/RiskLevelDropdown.js');
    assert.ok(riskSelect.includes('flex w-full items-center'), 'the selector fills its responsive toolbar slot');
    assert.ok(!riskSelect.includes('sm:w-56'), 'the selector does not override the 180 px desktop slot');
  });
});
