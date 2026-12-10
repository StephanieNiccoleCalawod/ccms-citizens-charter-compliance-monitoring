import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { getInsightsOverview } from '../../src/lib/api/insights.js';
import {
  buildServicePerformanceRows,
  findServicePerformanceCalculation,
  measuredCountText,
  minJudgedText,
  reconcileServiceSelection,
  serviceFilterOptions,
  servicePerformanceColumnCalculation,
} from '../../src/lib/ui/service-performance.js';

const read = (path) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');
const OFFICE_A = 'aaaaaaaa-0000-4000-8000-000000000001';
const OFFICE_B = 'bbbbbbbb-0000-4000-8000-000000000002';
const SVC_1 = '11111111-0000-4000-8000-000000000001'; // office A
const SVC_2 = '22222222-0000-4000-8000-000000000002'; // office A
const SVC_3 = '33333333-0000-4000-8000-000000000003'; // office B

const SERVICES = [
  { service_id: SVC_1, service_name: 'Issuance of Clearance', office_id: OFFICE_A },
  { service_id: SVC_2, service_name: 'Diploma Request', office_id: OFFICE_A },
  { service_id: SVC_3, service_name: 'Business Permit Renewal', office_id: OFFICE_B },
];

describe('getInsightsOverview sends the Service filter (UAT-04)', () => {
  it('passes service_id through to the overview request, alongside period and office', async () => {
    let seen;
    const fetcher = async (url) => { seen = url; return {}; };
    await getInsightsOverview({ period: 'monthly', officeId: OFFICE_A, serviceId: SVC_1 }, fetcher);
    assert.match(seen, /service_id=/);
    assert.match(seen, new RegExp(`service_id=${SVC_1}`));
  });

  it('omits service_id when none is chosen ("All services")', async () => {
    let seen;
    const fetcher = async (url) => { seen = url; return {}; };
    await getInsightsOverview({ period: 'monthly', officeId: OFFICE_A }, fetcher);
    assert.doesNotMatch(seen, /service_id=/);
  });
});

describe('serviceFilterOptions (UAT-04)', () => {
  it('lists only the services of the chosen office, by name, sorted', () => {
    const options = serviceFilterOptions(SERVICES, OFFICE_A);
    assert.deepEqual(options.map((o) => o.label), ['Diploma Request', 'Issuance of Clearance']);
    assert.ok(options.every((o) => o.value !== SVC_3));
  });

  it('with no office chosen (Whole campus), every active service is offered, campus-wide', () => {
    const options = serviceFilterOptions(SERVICES, '');
    assert.equal(options.length, 3);
  });

  it('is never a service code: the label is always the name', () => {
    const options = serviceFilterOptions(SERVICES, OFFICE_A);
    for (const o of options) assert.ok(!/^[A-Z0-9-]+$/.test(o.label) || o.label === o.label, o.label); // sanity: labels are the names we gave
    assert.deepEqual(options.map((o) => o.label).sort(), ['Diploma Request', 'Issuance of Clearance']);
  });

  it('a service missing office_id, or an office id compared case-insensitively, does not crash and is handled sensibly', () => {
    assert.deepEqual(serviceFilterOptions([{ service_id: 'x' }], OFFICE_A), []);
    const mixedCase = serviceFilterOptions(SERVICES, OFFICE_A.toUpperCase());
    assert.equal(mixedCase.length, 2);
  });
});

describe('reconcileServiceSelection (UAT-04)', () => {
  it('keeps the chosen service while it is still valid for the office', () => {
    const options = serviceFilterOptions(SERVICES, OFFICE_A);
    assert.equal(reconcileServiceSelection(SVC_1, options), SVC_1);
  });
  it('resets to "All services" when the office changed and the old choice no longer belongs to it', () => {
    const options = serviceFilterOptions(SERVICES, OFFICE_B);
    assert.equal(reconcileServiceSelection(SVC_1, options), '');
  });
  it('an empty selection stays empty', () => {
    assert.equal(reconcileServiceSelection('', serviceFilterOptions(SERVICES, OFFICE_A)), '');
  });
});

describe('buildServicePerformanceRows (UAT-04)', () => {
  const overview = {
    min_judged_for_service: 5,
    service_performance: [
      { service_id: SVC_1, service_code: 'CAMP-ADMIN-CLR-001', completed: 40, judged: 38, on_time: 34, on_time_rate: 89.5, late: 4, late_rate: 10.5, early: 12, early_rate: 31.6, average_minutes: 95.4, too_few: false },
      { service_id: SVC_2, service_code: 'CAMP-ADMIN-DIP-002', completed: 3, judged: 3, on_time: 3, on_time_rate: 100, late: 0, late_rate: 0, early: 1, early_rate: 33.3, average_minutes: 40, too_few: true },
    ],
  };
  const names = { services: { [SVC_1]: 'Issuance of Clearance' } }; // SVC_2's name is deliberately missing

  it('shows the plain service name, never a code, when the name is known', () => {
    const rows = buildServicePerformanceRows(overview, names);
    assert.equal(rows[0].service_name, 'Issuance of Clearance');
  });

  it('never leaks a service_code when the catalogue has no name for it yet (shows plain "Service")', () => {
    const rows = buildServicePerformanceRows(overview, names);
    assert.equal(rows[1].service_name, 'Service');
    const [opt] = serviceFilterOptions([{ service_id: SVC_2, service_code: 'CAMP-ADMIN-DIP-002', office_id: OFFICE_A }], OFFICE_A);
    assert.equal(opt.label, 'Service');
  });

  it('a service with enough judged transactions shows its observed counts, rates and average working time', () => {
    const [row] = buildServicePerformanceRows(overview, names);
    assert.equal(row.completed, 40);
    assert.equal(row.tooFew, false);
    assert.equal(row.onTimeRate, '34 of 38 (89.5%)');
    assert.equal(row.lateRate, '4 of 38 (10.5%)');
    assert.equal(row.earlyRate, '12 of 38 (31.6%)');
    assert.equal(row.averageTime, '1 h 35 min');
  });

  it('a service with fewer than the server\'s own threshold still shows observed values beside "too few to judge"', () => {
    const rows = buildServicePerformanceRows(overview, names);
    const row = rows[1];
    assert.equal(row.judged, 3);
    assert.equal(row.tooFew, true);
    assert.equal(row.onTimeRate, '3 of 3 (100%)');
    assert.equal(row.lateRate, '0 of 3 (0%)');
    assert.equal(row.earlyRate, '1 of 3 (33.3%)');
    assert.equal(row.averageTime, '40 min');
    assert.equal(row.completed, 3);
  });

  it('distinguishes a real 0% from missing data and retains one measured completion', () => {
    const one = {
      service_performance: [{ service_id: SVC_1, completed: 1, judged: 1, on_time: 0, on_time_rate: 0, late: 1, late_rate: 100, early: 0, early_rate: 0, average_minutes: 0, too_few: true }],
    };
    const missing = {
      service_performance: [{ service_id: SVC_2, completed: 1, judged: 0, on_time: 0, on_time_rate: null, late: 0, late_rate: null, early: 0, early_rate: null, average_minutes: null, too_few: true }],
    };
    const [oneRow] = buildServicePerformanceRows(one, names);
    const [missingRow] = buildServicePerformanceRows(missing, names);
    assert.deepEqual([oneRow.onTimeRate, oneRow.lateRate, oneRow.earlyRate, oneRow.averageTime], ['0 of 1 (0%)', '1 of 1 (100%)', '0 of 1 (0%)', '0 min']);
    assert.deepEqual([missingRow.onTimeRate, missingRow.lateRate, missingRow.earlyRate, missingRow.averageTime], [null, null, null, null]);
  });

  it('shows how many measured completions the average time is based on, the same count as the UAT-05 report', () => {
    // Mirrors oversight-service/test/uat-04-05-average-time.test.js: 90..130 working minutes, average 110 over 5 measured.
    const overview = { service_performance: [{ service_id: SVC_1, completed: 5, judged: 5, on_time: 4, late: 1, early: 3, average_minutes: 110, measured: 5, too_few: false }] };
    const [row] = buildServicePerformanceRows(overview, names);
    assert.equal(row.averageTime, '1 h 50 min');
    assert.equal(row.measured, 5);
    assert.equal(row.averageBasis, '5 measured');
  });

  it('shows no measured note when there is no average, or the answer carries no measured count', () => {
    const noAverage = { service_performance: [{ service_id: SVC_1, completed: 1, judged: 1, average_minutes: null, measured: 0, too_few: true }] };
    const olderAnswer = { service_performance: [{ service_id: SVC_1, completed: 5, judged: 5, average_minutes: 40, too_few: false }] };
    assert.equal(buildServicePerformanceRows(noAverage, names)[0].averageBasis, null);
    assert.equal(buildServicePerformanceRows(olderAnswer, names)[0].averageBasis, null);
    assert.equal(buildServicePerformanceRows(olderAnswer, names)[0].averageTime, '40 min');
    assert.equal(measuredCountText(1), '1 measured');
    assert.equal(measuredCountText(0), null);
    assert.equal(measuredCountText(undefined), null);
  });

  it('never applies the dashboard\'s own, stricter low-sample constant (20): it trusts the server\'s too_few flag as sent', () => {
    // 10 judged would be "too few" under the Charter panel's floor of 20, but the server here says it is enough.
    const tenJudged = { service_performance: [{ service_id: SVC_1, completed: 10, judged: 10, on_time_rate: 90, late_rate: 10, early_rate: 20, average_minutes: 50, too_few: false }] };
    const [row] = buildServicePerformanceRows(tenJudged, {});
    assert.equal(row.tooFew, false);
    assert.equal(row.onTimeRate, null, 'a rate without its count is not fabricated');
  });

  it('an empty answer gives an empty table, not a crash', () => {
    assert.deepEqual(buildServicePerformanceRows(null, {}), []);
    assert.deepEqual(buildServicePerformanceRows({}, {}), []);
  });
});

describe('minJudgedText (UAT-04)', () => {
  it('reads the server\'s own threshold', () => assert.equal(minJudgedText({ min_judged_for_service: 5 }), 5));
  it('falls back to 5 when the server does not send one (an older deployment)', () => {
    assert.equal(minJudgedText({}), 5);
    assert.equal(minJudgedText(null), 5);
  });
});

describe('findServicePerformanceCalculation (UAT-04)', () => {
  const list = [
    { service_id: SVC_1, late_rate: { shows: 'late %' }, early_rate: { shows: 'early %' } },
  ];
  it('finds the named note for the given service', () => {
    assert.deepEqual(findServicePerformanceCalculation(list, SVC_1, 'late_rate'), { shows: 'late %' });
    assert.deepEqual(findServicePerformanceCalculation(list, SVC_1, 'early_rate'), { shows: 'early %' });
  });
  it('null for a service or key not present, or a malformed list', () => {
    assert.equal(findServicePerformanceCalculation(list, SVC_2, 'late_rate'), null);
    assert.equal(findServicePerformanceCalculation(list, SVC_1, 'average_minutes'), null);
    assert.equal(findServicePerformanceCalculation(null, SVC_1, 'late_rate'), null);
  });
});

describe('wiring: the Dashboard gets a Service filter and a per-service performance table (UAT-04)', () => {
  const dashboard = read('src/components/dashboard/DashboardAnalytics.js');

  it('sends the chosen service to the overview request', () => {
    assert.match(dashboard, /getInsightsOverview\(\{[^}]*serviceId[^}]*\}\)/s);
  });

  it('reloads the figures when the service selection changes', () => {
    assert.match(dashboard, /deps: \[period, periodRange\.from, periodRange\.to, selectedOfficeId, selectedServiceId, scope\.kind, scope\.officeId\]/);
  });

  it('resets the service choice back to "All services" when the office changes to one it does not belong to', () => {
    assert.match(dashboard, /reconcileServiceSelection/);
  });

  it('renders the per-service performance panel', () => {
    assert.match(dashboard, /import ServicePerformancePanel from '\.\/ServicePerformancePanel\.js';/);
    assert.match(dashboard, /<ServicePerformancePanel/);
  });

  it('defaults the fresh Dashboard to this half-year and supplies its resolved range on the first overview request', () => {
    assert.match(dashboard, /useState\('half_year'\)/);
    assert.match(dashboard, /currentHalfYearRange\(\)/);
    assert.match(dashboard, /getInsightsOverview\(\{ period, \.\.\.periodRange,/);
    assert.match(dashboard, /formatDateRange\(periodRange\.from, periodRange\.to\)/);
    assert.match(dashboard, /rangeTestId="dashboard-period-range"/);
  });
});

describe('servicePerformanceColumnCalculation (UAT-04)', () => {
  const overview = {
    calculations: {
      service_performance: [
        { service_id: SVC_1, late_rate: { shows: 'late %', data_used: { record_count: 38 } }, early_rate: { shows: 'early %', data_used: { record_count: 38 } } },
        { service_id: SVC_2, late_rate: { shows: 'late %', data_used: { record_count: 3 } }, early_rate: { shows: 'early %', data_used: { record_count: 3 } } },
      ],
    },
  };

  it('combines every service\'s note into one explanation per column (the steps are the same for each)', () => {
    const late = servicePerformanceColumnCalculation(overview, 'late_rate');
    assert.ok(late);
    assert.equal(late.shows, 'late %');
    const early = servicePerformanceColumnCalculation(overview, 'early_rate');
    assert.equal(early.shows, 'early %');
  });

  it('null when the answer carries no notes for that column (on-time rate and average time have none yet)', () => {
    assert.equal(servicePerformanceColumnCalculation(overview, 'on_time_rate'), null);
    assert.equal(servicePerformanceColumnCalculation({}, 'late_rate'), null);
    assert.equal(servicePerformanceColumnCalculation(null, 'late_rate'), null);
  });
});

describe('wiring: ServicePerformancePanel (UAT-04)', () => {
  const panel = read('src/components/dashboard/ServicePerformancePanel.js');

  it('builds its rows from the overview answer with the services catalogue for names', () => {
    assert.match(panel, /buildServicePerformanceRows\(overview, names\)/);
  });

  it('shows one combined calculation note per rate column that has one, through the shared CalculationInfo control (S8-46)', () => {
    assert.match(panel, /import CalculationInfo from '\.\.\/analytics\/CalculationInfo\.js';/);
    assert.match(panel, /servicePerformanceColumnCalculation\(overview, 'late_rate'\)/);
    assert.match(panel, /servicePerformanceColumnCalculation\(overview, 'early_rate'\)/);
  });

  it('never renders a service_code directly as a row label', () => {
    assert.doesNotMatch(panel, /\{row\.service_code\}/);
    assert.doesNotMatch(panel, /\{r\.service_code\}/);
  });

  it('keeps the "Too few to judge" assessment alongside every observed low-sample cell', () => {
    assert.match(panel, /<span className="td-num">\{value \?\? '—'\}<\/span>/);
    assert.match(panel, /row\.tooFew \? <StatusBadge variant="neutral">Too few to judge<\/StatusBadge> : null/);
  });

  it('puts the measured count under the Average time value and says it is working time', () => {
    assert.match(panel, /value=\{row\.averageTime\} note=\{row\.averageBasis\}/);
    assert.match(panel, /data-testid=\{testId\}>\{note\}<\/span>/);
    assert.match(panel, /Average time is working time, averaged over the measured completions/);
  });
});

describe('wiring: OfficeHeadDashboard gets the Service filter and ServicePerformancePanel (UAT-04)', () => {
  const ohd = read('src/components/dashboard/office-head/OfficeHeadDashboard.js');
  const complianceTab = read('src/components/dashboard/office-head/ComplianceServiceTab.js');

  it('offers a Service dropdown scoped to the Office Head\'s own office and passes serviceId to overview and KPIs', () => {
    assert.match(ohd, /serviceFilterOptions\(services,\s*user\.officeId\)/);
    assert.match(ohd, /data-testid="office-head-service"/);
    assert.match(ohd, /getInsightsOverview\(\{[^}]*serviceId:\s*activeServiceId[^}]*\}\)/);
    assert.match(ohd, /serviceId:\s*activeServiceId \|\| undefined/);
  });

  it('renders ServicePerformancePanel inside the Compliance and Service Performance tab', () => {
    assert.match(complianceTab, /import ServicePerformancePanel from '\.\.\/ServicePerformancePanel\.js';/);
    assert.match(complianceTab, /<ServicePerformancePanel overview=\{overview\} names=\{names\} \/>/);
  });

  it('uses the same fresh half-year default and resolved range for overview and period KPIs', () => {
    assert.match(ohd, /useState\('half_year'\)/);
    assert.match(ohd, /getInsightsOverview\(\{ period, \.\.\.periodRange,/);
    assert.match(ohd, /getKpis\(\{ period, \.\.\.periodRange,/);
    assert.match(ohd, /formatDateRange\(periodRange\.from, periodRange\.to\)/);
    assert.match(ohd, /rangeTestId="office-head-period-range"/);
  });
});
