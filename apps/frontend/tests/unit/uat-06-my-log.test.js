import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { ROLES } from 'ccms-shared/roles';
import { appNavForRole } from '../../src/lib/auth/permissions.js';
import { getMyLog } from '../../src/lib/api/reports.js';
import { formatManilaStamp } from '../../src/lib/ui/date-format.js';
import {
  MAX_LOG_DAYS, myLogErrors, myLogNotedByTitle, myLogPreparedByText, myLogResultCounts, myLogShowNotedBy,
} from '../../src/lib/ui/my-log.js';
import { transactionReportTable, transactionResultText } from 'ccms-shared/report-tables';

const read = (path) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');

describe('formatManilaStamp (UAT-06)', () => {
  it('a Manila wall-clock stamp with no offset reads as a plain written date and 12-hour time', () => {
    assert.equal(formatManilaStamp('2026-11-24 14:05'), '11/24/2026 2:05 PM');
    assert.equal(formatManilaStamp('2026-01-01 00:00'), '01/01/2026 12:00 AM');
  });
  it('anything else gives "" (never the browser\'s own time zone)', () => {
    assert.equal(formatManilaStamp(''), '');
    assert.equal(formatManilaStamp(null), '');
    assert.equal(formatManilaStamp('2026-11-24T14:05:00Z'), ''); // an ISO date-time is a different shape
    assert.equal(formatManilaStamp('2026-13-40 25:99'), '');
  });
});

describe('myLogErrors (UAT-06)', () => {
  it('requires both dates, start on or before end, and at most a year (mirrors Operations parseMyLog)', () => {
    assert.deepEqual(Object.keys(myLogErrors({ from: '', to: '' })), ['from', 'to']);
    assert.ok(myLogErrors({ from: '2026-12-05', to: '2026-12-01' }).from);
    assert.deepEqual(myLogErrors({ from: '2026-12-01', to: '2026-12-05', today: '2026-12-10' }), {});
    const longTo = new Date(Date.parse('2026-01-01T00:00:00Z') + MAX_LOG_DAYS * 86_400_000).toISOString().slice(0, 10);
    assert.ok(myLogErrors({ from: '2026-01-01', to: longTo }).to);
  });
});

describe('Transaction Report table and result counts (UAT-06)', () => {
  const row = { tracking_no: 'CAMP-ADMIN-CLR-001-9999-0001', service_name: 'Issuance of Clearance', my_part: 'STARTED_AND_ENDED', status: 'COMPLETED', started_manila: '2026-11-24 09:00', ended_manila: '2026-11-24 10:30', result: 'ON_TIME' };

  it('counts saved result classifications exclusively and ignores incomplete or unclassified rows', () => {
    const saved = { totals: { early: 1, on_time: 1, late: 0 }, transactions: [{ ...row, result: 'EARLY' }] };
    assert.deepEqual(myLogResultCounts(saved), { early: 1, on_time: 0, late: 0 });
    saved.transactions.push({ ...row, result: 'ON_TIME' }, { ...row, result: 'LATE' },
      { ...row, status: 'CANCELLED', result: 'LATE' }, { ...row, status: 'IN_PROGRESS', result: 'EARLY' }, { ...row, result: 'PENDING' });
    assert.deepEqual(myLogResultCounts(saved), { early: 1, on_time: 1, late: 1 });
    assert.deepEqual(myLogResultCounts({ totals: { early: 2, on_time: 3, late: 4 } }), { early: 2, on_time: 3, late: 4 });
  });

  // The table itself is the shared definition (ccms-shared/report-tables): the same five columns on screen, in print,
  // Word, CSV and Excel.
  const cells = (r) => transactionReportTable({ transactions: [r] }).rows[0].cells;
  const col = (name) => transactionReportTable({}).headings.indexOf(name);

  it('has exactly the five columns in order and carries the transaction number and service name, never a client field', () => {
    assert.deepEqual(transactionReportTable({}).headings, ['Transaction number', 'Service', 'Date created', 'Working time', 'Result']);
    assert.equal(cells(row).length, 5);
    const shaped = cells(row);
    assert.equal(shaped[0], 'CAMP-ADMIN-CLR-001-9999-0001');
    assert.equal(shaped[1], 'Issuance of Clearance');
    assert.ok(!JSON.stringify(transactionReportTable({ transactions: [row] })).match(/client|email|student/i));
  });

  it('Date created is the stored creation time (Asia/Manila), not the start; a row without one shows an em dash', () => {
    const backdated = { ...row, created_manila: '2026-11-26 14:05', started_manila: '2026-11-20 08:00' };
    assert.equal(cells(backdated)[col('Date created')], '11/26/2026 2:05 PM');
    assert.equal(cells(backdated)[col('Date created')], formatManilaStamp('2026-11-26 14:05'));
    assert.equal(cells(row)[col('Date created')], '—');
    assert.equal(col('Started'), -1);
    assert.equal(col('Ended'), -1);
  });

  it('shows the result as Early, On time or Late only', () => {
    assert.equal(transactionResultText(row), 'On time');
    assert.equal(transactionResultText({ ...row, result: 'LATE' }), 'Late');
    assert.equal(transactionResultText({ ...row, result: 'EARLY' }), 'Early');
    assert.equal(transactionResultText({ ...row, result: 'EARLY', variance_minutes: -10 }), 'Early');
    assert.equal(transactionResultText({ ...row, result: 'LATE', variance_minutes: 75 }), 'Late');
    assert.equal(transactionResultText({ ...row, result: 'LATE', variance_minutes: 960, standard_unit: 'days', variance_days: 2 }), 'Late');
    assert.equal(transactionResultText({ ...row, result: 'ON_TIME', variance_minutes: 0 }), 'On time');
  });

  it('uses an em dash when there is no completed timing result', () => {
    for (const status of ['IN_PROGRESS', 'ON_HOLD', 'CANCELLED']) assert.equal(transactionResultText({ ...row, status }), '—');
    for (const result of [null, 'PENDING', undefined]) assert.equal(transactionResultText({ ...row, result }), '—');
  });

  it('includes formatted working time (and an em dash when not yet measured)', () => {
    assert.equal(cells({ ...row, working_minutes: 150 })[col('Working time')], '2 h 30 min');
    assert.equal(cells({ ...row, working_minutes: null })[col('Working time')], '—');
  });

  it('an empty or missing report gives an empty table, not a crash', () => {
    assert.deepEqual(transactionReportTable(null).rows, []);
    assert.deepEqual(transactionReportTable({}).rows, []);
  });
});

describe('myLogPreparedByText (UAT-06)', () => {
  it('the signed-in person\'s own name and role, read from the server, never typed', () => {
    assert.equal(myLogPreparedByText({ header: { prepared_by: { name: 'Juan Dela Cruz', role: 'OFFICE_STAFF', role_label: 'Office Staff' } } }), 'Juan Dela Cruz, Office Staff');
  });
  it('still shows the role when the account has no name on file', () => {
    assert.equal(myLogPreparedByText({ header: { prepared_by: { name: null, role: 'OFFICE_HEAD', role_label: 'Office Head' } } }), 'Office Head');
  });
  it('null when the header carries none', () => {
    assert.equal(myLogPreparedByText({ header: {} }), null);
    assert.equal(myLogPreparedByText(null), null);
  });
});

describe('myLogNotedByTitle (UAT-06)', () => {
  it('reads the server\'s own title when the setting is on', () => {
    assert.equal(myLogNotedByTitle({ header: { noted_by: { enabled: true, title: 'Administrative Officer' } } }), 'Administrative Officer');
  });
  it('null while the setting is off (D3) - the blank signature line still shows, just with no title', () => {
    assert.equal(myLogNotedByTitle({ header: { noted_by: { enabled: false, title: null } } }), null);
    assert.equal(myLogNotedByTitle({ header: {} }), null);
  });
});

describe('myLogShowNotedBy (UAT-06)', () => {
  it('false while noted_by.enabled is false or missing, true only when enabled', () => {
    assert.equal(myLogShowNotedBy(null), false);
    assert.equal(myLogShowNotedBy({ header: {} }), false);
    assert.equal(myLogShowNotedBy({ header: { noted_by: { enabled: false, title: null } } }), false);
    assert.equal(myLogShowNotedBy({ header: { noted_by: { enabled: true, title: null } } }), true);
  });
});

describe('getMyLog (UAT-06) never sends an office, person or service id', () => {
  it('sends only from/to', async () => {
    let seen;
    const fetcher = async (url) => { seen = url; return {}; };
    await getMyLog({ from: '2026-12-01', to: '2026-12-05' }, fetcher);
    assert.match(seen, /\/api\/operations\/reports\/my-log\?/);
    assert.match(seen, /from=2026-12-01/);
    assert.match(seen, /to=2026-12-05/);
    assert.doesNotMatch(seen, /office_id|person_id|service_id/);
  });
});

describe('wiring: Office Staff always reach the Reports page now (UAT-06)', () => {
  it('reportsNav no longer needs the switch (own log needs none at all)', () => {
    for (const access of [{}, { reports: false }, { reports: true }, undefined]) {
      assert.ok(appNavForRole(ROLES.OFFICE_STAFF, access).some((i) => i.href === '/reports'), JSON.stringify(access));
    }
  });
});

describe('wiring: Transaction Report on the Reports page', () => {
  const reportsPage = read('src/components/reports/ReportsPage.js');
  const reportView = read('src/components/reports/ReportView.js');

  it('gives Office Staff their own Transaction Report and gives Super Admin/Office Head only Service Transaction Report and Report by Person choices', () => {
    assert.match(reportsPage, /import MyLogReport from '\.\/MyLogReport\.js';/);
    assert.match(reportsPage, /staffTransactionReports = user\.role === ROLES\.OFFICE_STAFF/);
    assert.match(reportsPage, /\{ value: 'office', label: 'Service Transaction Report' \}, \{ value: 'person', label: 'Report by Person' \}/);
    assert.match(reportsPage, /\{ value: 'my_log', label: 'Transaction Report' \}/);
    assert.doesNotMatch(reportsPage, /My transaction log/);
  });

  it('always gives Office Staff Generate Report and their own saved-report list, without fetching office reports', () => {
    assert.match(reportsPage, /canGenerateForRole = manage \|\| staffTransactionReports/);
    assert.match(reportsPage, /personalOnly=\{user\.role === ROLES\.OFFICE_STAFF\}/);
    assert.match(reportsPage, /personalOnly \? listPersonalReports/);
    assert.match(reportsPage, /kind: 'staff-transaction'/);
  });

  it('ReportView shows the my-log sheet for that report kind', () => {
    assert.match(reportView, /entry\.kind === 'my-log'/);
    assert.match(reportView, /import MyLogSheet from '\.\/MyLogSheet\.js';/);
  });
});

describe('wiring: MyLogReport and MyLogSheet (UAT-06)', () => {
  const form = read('src/components/reports/MyLogReport.js');
  const sheet = read('src/components/reports/MyLogSheet.js');
  const sig = read('src/components/reports/SignatureLines.js');
  const detail = read('src/components/reports/ReportDetail.js');
  const serviceSheet = read('src/components/reports/ServiceDetailSheet.js');

  it('the form asks for a period and date range, reuses any matching draft, and never adds an office, person or service picker', () => {
    assert.match(form, /listPersonalReports\(\{\s*kind:\s*'transaction',\s*status:\s*'DRAFT',\s*from,\s*to,\s*pageSize:\s*1\s*\}\)/);
    assert.match(form, /getMyLog\(\{\s*from,\s*to\s*\}\)/);
    assert.match(form, /<select[^>]+id="mlr-period"/);
    assert.match(form, /AcademicTermSelect/);
    assert.match(form, /id="mlr-term-from"/);
    assert.doesNotMatch(form, /<select[^>]+(?:office|person|service)/);
  });

  it('the sheet shows Prepared by from the server\'s own answer, and Noted by only while the setting is on', () => {
    assert.match(sheet, /myLogPreparedByText\(report\)/);
    assert.match(sheet, /myLogNotedByTitle\(report\)/);
    assert.match(sheet, /<SignatureLines\s+preparedByText=\{preparedByText\}\s+notedByTitle=\{notedByTitle\}\s+showNotedBy=\{myLogShowNotedBy\(report\)\}/);
    assert.match(sig, /showNotedBy = true/);
    assert.match(sig, /\{showNotedBy \? \(/);
  });

  it('removes duplicate Printed by from ReportDetail, ServiceDetailSheet and MyLogSheet', () => {
    assert.doesNotMatch(detail, /Printed by:/);
    assert.doesNotMatch(serviceSheet, /Printed by:/);
    assert.doesNotMatch(sheet, /Printed by:/);
  });

  it('never prints a client name, e-mail or student number column', () => {
    assert.doesNotMatch(sheet, /client_name|client_email|student_no/);
  });

  it('offers the shared download menu for transaction reports', () => {
    const reportView = read('src/components/reports/ReportView.js');
    assert.match(sheet, /<DownloadReportMenu[^>]*my-log-download-menu/);
    assert.match(reportView, /<DownloadReportMenu[^>]*transaction-report-download-menu/);
  });
});
