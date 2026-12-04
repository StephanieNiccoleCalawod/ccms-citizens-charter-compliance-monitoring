import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { downloadServiceDetailCsv, getServiceDetail } from '../../src/lib/api/reports.js';
import {
  DEFAULT_SERVICE_DETAIL_PERIOD,
  MONTHS_PREFIX,
  SERVICE_DETAIL_PERIOD_CHOICES,
  isMonthsChoice,
  serviceDetailErrors,
  serviceDetailMonthlyRows,
  serviceDetailPeriodParams,
  serviceDetailRows,
} from '../../src/lib/ui/service-detail-report.js';

const read = (path) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');
const OFFICE = 'aaaaaaaa-0000-4000-8000-000000000001';
const SERVICE = 'bbbbbbbb-0000-4000-8000-000000000002';

describe('serviceDetailPeriodParams (UAT-05)', () => {
  it('a months choice becomes { months } (the service\'s 1/3/6-month shortcut)', () => {
    assert.deepEqual(serviceDetailPeriodParams(`${MONTHS_PREFIX}1`), { months: '1' });
    assert.deepEqual(serviceDetailPeriodParams(`${MONTHS_PREFIX}3`), { months: '3' });
    assert.deepEqual(serviceDetailPeriodParams(`${MONTHS_PREFIX}6`), { months: '6' });
  });
  it('a plain period type becomes { period } (half-year, exactly as the office report and the Dashboard send it)', () => {
    assert.deepEqual(serviceDetailPeriodParams('half_year'), { period: 'half_year' });
  });
  it('a term choice becomes { term } (the same convention as periodParams)', () => {
    assert.deepEqual(serviceDetailPeriodParams('term:2026-1S'), { term: '2026-1S' });
  });
  it('isMonthsChoice tells a months choice apart from every other kind', () => {
    assert.equal(isMonthsChoice(`${MONTHS_PREFIX}6`), true);
    assert.equal(isMonthsChoice('half_year'), false);
    assert.equal(isMonthsChoice('term:2026-1S'), false);
    assert.equal(isMonthsChoice(undefined), false);
  });
  it('the period choices are named exactly as the handover text: month, 3 months, 6 months, half-year', () => {
    assert.deepEqual(SERVICE_DETAIL_PERIOD_CHOICES.map((c) => c.label), ['This month', 'Last 3 months', 'Last 6 months', 'This half-year']);
    assert.equal(DEFAULT_SERVICE_DETAIL_PERIOD, `${MONTHS_PREFIX}6`);
  });
});

describe('serviceDetailErrors (UAT-05)', () => {
  it('requires an office, a service and a period', () => {
    assert.deepEqual(Object.keys(serviceDetailErrors({ officeId: '', serviceId: '', period: '' })), ['officeId', 'serviceId', 'period']);
    assert.deepEqual(serviceDetailErrors({ officeId: OFFICE, serviceId: SERVICE, period: `${MONTHS_PREFIX}6` }), {});
  });
});

describe('getServiceDetail / downloadServiceDetailCsv (UAT-05)', () => {
  it('sends office, service and the months shortcut', async () => {
    let seen;
    const fetcher = async (url) => { seen = url; return {}; };
    await getServiceDetail({ officeId: OFFICE, serviceId: SERVICE, period: `${MONTHS_PREFIX}6` }, fetcher);
    assert.match(seen, /\/api\/logs\/reports\/service-detail\?/);
    assert.match(seen, new RegExp(`office_id=${OFFICE}`));
    assert.match(seen, new RegExp(`service_id=${SERVICE}`));
    assert.match(seen, /months=6/);
  });

  it('the CSV download adds format=csv and reads the server\'s own file name', async () => {
    let seenUrl;
    const fetchImpl = async (url) => {
      seenUrl = url;
      return { ok: true, headers: { get: (h) => (h === 'content-disposition' ? 'attachment; filename="CCCMS_ServiceDetail_Clearance_12032026.csv"' : null) }, blob: async () => new Blob(['x']) };
    };
    const { filename } = await downloadServiceDetailCsv({ officeId: OFFICE, serviceId: SERVICE, period: 'half_year' }, { fetchImpl, token: 't' });
    assert.match(seenUrl, /format=csv/);
    assert.equal(filename, 'CCCMS_ServiceDetail_Clearance_12032026.csv');
  });

  it('a failed CSV download gives a plain message, not a thrown fetch error', async () => {
    const fetchImpl = async () => ({ ok: false, headers: { get: () => null } });
    await assert.rejects(
      downloadServiceDetailCsv({ officeId: OFFICE, serviceId: SERVICE, period: 'half_year' }, { fetchImpl, token: 't' }),
      /could not be downloaded/,
    );
  });
});

describe('serviceDetailRows (UAT-05)', () => {
  const minutesReport = {
    header: { standard: { unit: 'minutes', minutes: 60 } },
    transactions: [
      { tracking_no: 'CAMP-ADMIN-CLR-001-9999-0001', started_at: '2026-11-03T01:00:00Z', ended_at: '2026-11-03T02:30:00Z', working_minutes: 90, working_days: null, result: 'ON_TIME', result_label: 'On time' },
      { tracking_no: 'CAMP-ADMIN-CLR-001-9999-0002', started_at: '2026-11-04T01:00:00Z', ended_at: '2026-11-04T06:30:00Z', working_minutes: 330, working_days: null, result: 'LATE', result_label: 'Late' },
    ],
  };
  const daysReport = {
    header: { standard: { unit: 'days', days: 3 } },
    transactions: [
      { tracking_no: 'CAMP-ADMIN-DIP-002-9999-0001', started_at: '2026-11-03T01:00:00Z', ended_at: '2026-11-05T01:00:00Z', working_minutes: 2880, working_days: 2, result: 'EARLY', result_label: 'Early' },
    ],
  };

  it('carries the transaction number and the result, never a client name, e-mail or student number', () => {
    const rows = serviceDetailRows(minutesReport);
    assert.equal(rows[0].tracking_no, 'CAMP-ADMIN-CLR-001-9999-0001');
    assert.equal(rows[0].result_label, 'On time');
    for (const row of rows) {
      assert.ok(!('client_name' in row) && !('email' in row) && !('student_no' in row) && !('reference' in row));
    }
  });

  it('shows the working time in minutes/hours when the service\'s standard is in minutes or hours', () => {
    const rows = serviceDetailRows(minutesReport);
    assert.equal(rows[0].duration, '1 h 30 min');
    assert.equal(rows[1].duration, '5 h 30 min');
  });

  it('shows the day count, not minutes, when the service\'s standard is in days', () => {
    const rows = serviceDetailRows(daysReport);
    assert.equal(rows[0].duration, '2 days');
  });

  it('an empty or missing report gives an empty table, not a crash', () => {
    assert.deepEqual(serviceDetailRows(null), []);
    assert.deepEqual(serviceDetailRows({}), []);
  });
});

describe('serviceDetailMonthlyRows (UAT-05)', () => {
  const report = {
    header: { standard: { unit: 'minutes' } },
    monthly: [
      { month: '2026-10', label: 'October 2026', transactions: 0, on_time: 0, early: 0, late: 0, average_minutes: null },
      { month: '2026-11', label: 'November 2026', transactions: 2, on_time: 2, early: 1, late: 0, average_minutes: 210 },
    ],
    overall: { transactions: 2, on_time: 2, early: 1, late: 0, average_minutes: 210 },
  };

  it('one row per month plus the overall line, last', () => {
    const rows = serviceDetailMonthlyRows(report);
    assert.equal(rows.length, 3);
    assert.equal(rows.at(-1).isOverall, true);
    assert.equal(rows.at(-1).label, 'All months');
  });

  it('an empty month shows zero and no average, not a crash', () => {
    const rows = serviceDetailMonthlyRows(report);
    assert.equal(rows[0].transactions, 0);
    assert.equal(rows[0].average, '—');
  });

  it('a month with transactions shows the average in the right unit', () => {
    const rows = serviceDetailMonthlyRows(report);
    assert.equal(rows[1].average, '3 h 30 min');
  });

  it('a service with no transactions at all in the period gives just the overall zero line', () => {
    const empty = { header: { standard: { unit: 'minutes' } }, monthly: [], overall: { transactions: 0, on_time: 0, early: 0, late: 0, average_minutes: null } };
    const rows = serviceDetailMonthlyRows(empty);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].transactions, 0);
  });
});

describe('wiring: Service Detail Report is not offered in the Generate Report modal', () => {
  const reportsPage = read('src/components/reports/ReportsPage.js');
  const reportView = read('src/components/reports/ReportView.js');

  it('the Report Type selector offers exactly Service Transaction Report and Report by Person', () => {
    assert.match(reportsPage, /\[\{ value: 'office', label: 'Service Transaction Report' \}, \{ value: 'person', label: 'Report by Person' \}\]/);
    assert.doesNotMatch(reportsPage, /Service Detail Report/i);
    assert.doesNotMatch(reportsPage, /service_detail/);
    assert.doesNotMatch(reportsPage, /ServiceDetailReport/);
    assert.doesNotMatch(reportsPage, /service-detail-report-form/);
  });

  it('Service Transaction Report keeps its Service dropdown (Whole Service or a named service) for Office Heads', () => {
    assert.match(reportsPage, /id="rf-service"/);
    assert.match(reportsPage, /placeholder="Whole Service"/);
  });

  it('Office Staff keep the Transaction Report flow', () => {
    assert.match(reportsPage, /\[\{ value: 'my_log', label: 'Transaction Report' \}\]/);
    assert.match(reportsPage, /<MyLogReport/);
  });

  it('ReportView shows the service-detail sheet for that report kind', () => {
    assert.match(reportView, /entry\.kind === 'service-detail'/);
    assert.match(reportView, /import ServiceDetailSheet from '\.\/ServiceDetailSheet\.js';/);
  });
});

describe('wiring: ServiceDetailReport and ServiceDetailSheet (UAT-05)', () => {
  const form = read('src/components/reports/ServiceDetailReport.js');
  const sheet = read('src/components/reports/ServiceDetailSheet.js');

  it('the form calls getServiceDetail with office, service and period, and never a person id', () => {
    assert.match(form, /getServiceDetail\(/);
    assert.doesNotMatch(form, /person_?[Ii]d/);
  });

  it('the Super Admin picks an office; the Office Head\'s is fixed to their own', () => {
    assert.match(form, /ROLES\.SUPER_ADMIN/);
  });

  it('the sheet never prints a client name, e-mail or student number column', () => {
    assert.doesNotMatch(sheet, /client_name|client_email|student_no/);
  });

  it('the sheet has a Download CSV button and the signature block, like the other report sheets', () => {
    assert.match(sheet, /downloadServiceDetailCsv/);
    assert.match(sheet, /<SignatureLines/);
  });

  it('every figure has a working "How is this calculated?" note (S8-46)', () => {
    assert.match(sheet, /import CalculationInfo from '\.\.\/analytics\/CalculationInfo\.js';/);
    assert.match(sheet, /report\.calculations/);
  });
});
