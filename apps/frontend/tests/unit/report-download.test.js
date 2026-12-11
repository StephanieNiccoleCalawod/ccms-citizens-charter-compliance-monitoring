import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unzipSync, strFromU8 } from 'fflate';
import { peopleReportTable, transactionReportTable } from 'ccms-shared/report-tables';
import { exportBlob, exportCsv, personExport, serviceDetailExport, transactionExport } from '../../src/lib/ui/report-download.js';

async function files(data, format) {
  const blob = await exportBlob(data, format);
  const all = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  return Object.fromEntries(Object.entries(all).map(([name, bytes]) => [name, name.endsWith('.xml') ? strFromU8(bytes) : bytes]));
}
const xml = async (data, format, path) => (await files(data, format))[path];
const OFFICE_NAMES = new Map([['o1', 'Registrar'], ['o2', 'Accounting Office']]);

test('Report by Person, all offices: Office then Person in every format, sorted by office then person, "—" for no records, detail kept in CSV/Excel only', async () => {
  const report = { scope: 'office', office_id: null, from: '2026-12-01', to: '2026-12-04', generated_at: '2026-12-04T10:00:00Z', items: [
    { person_id: 'a', person_name: 'Ana Cruz', office_id: 'o2', handled: 0 },
    { person_id: 'b', person_name: 'Ben Cruz', office_id: 'o1', handled: 1, on_time: 0, on_time_percent: 0, early: 0, early_percent: 0, late: 1, median_working_minutes: 0, paused_minutes: 0, cancelled: 0, auto_closed: 0, open: 0 },
  ] };
  const data = personExport(report, { generatedBy: 'Head', status: 'DRAFT', officeNames: OFFICE_NAMES });
  // CSV/Excel: the detailed list (Office, Person, Handled, Finished on time, Finished early, ..., Typical processing time, ...).
  assert.deepEqual(data.headings, ['Office', 'Person', 'Handled', 'Finished on time', 'Finished early', 'Finished late', 'Typical processing time', 'Paused time', 'Closed automatically', 'Cancelled', 'Open now', 'Rating (answers)', 'Complaints']);
  assert.deepEqual(data.rows.map((r) => r.slice(0, 7)), [['Accounting Office', 'Ana Cruz', '—', '—', '—', '—', '—'], ['Registrar', 'Ben Cruz', '1', '0 (0%)', '0 (0%)', '1', '0 min']]);
  // Print/Word/screen: the shared eight-column table.
  assert.deepEqual(data.table.headings, ['Office', 'Person', 'Handled', 'Finished on time', 'Finished early', 'Finished late', 'Rating (answers)', 'Complaints']);
  assert.deepEqual(data.table, peopleReportTable(report, { officeNames: OFFICE_NAMES }));
  for (const text of [exportCsv(data), await xml(data, 'xlsx', 'xl/sharedStrings.xml'), await xml(data, 'docx', 'word/document.xml')]) {
    for (const value of ['Staff Accomplishment Report', 'All offices', 'Ana Cruz', 'Ben Cruz', 'Accounting Office', 'Registrar', 'Draft', 'Date created', '12/04/2026 6:00 PM']) assert.ok(text.includes(value), value);
    assert.ok(text.indexOf('Ana Cruz') < text.indexOf('Ben Cruz'), 'Accounting Office before Registrar');
    assert.ok(!text.includes('Generated:'), 'the header says Date created');
  }
  assert.ok(exportCsv(data).includes('Typical processing time'));
  const word = await files(data, 'docx');
  assert.ok(!word['word/document.xml'].includes('Typical processing time'), 'Word has the print columns only');
  assert.match(word['word/document.xml'], /w:orient="portrait"/);
  assert.match(word['word/document.xml'], /<w:tblHeader\/>/, 'the maroon heading row repeats on later pages');
  assert.match(word['word/document.xml'], /w:fill="800000"/);
  const header = Object.entries(word).find(([n]) => /^word\/header\d*\.xml$/.test(n))[1];
  const footer = Object.entries(word).find(([n]) => /^word\/footer\d*\.xml$/.test(n))[1];
  assert.ok(header.includes('POLYTECHNIC UNIVERSITY OF THE PHILIPPINES') && header.includes('QUEZON CITY CAMPUS'), 'PUP letterhead');
  assert.ok(footer.includes('quezoncity@pup.edu.ph'), 'PUP footer');
  assert.ok(word['word/document.xml'].includes('Super Admin'), 'all offices: prepared by the Super Admin, as in print');
});

test('Report by Person, one office: no Office column; the office is in the header', () => {
  const report = { scope: 'all_staff', office_id: 'o1', from: '2026-12-01', to: '2026-12-04', items: [{ person_id: 'b', person_name: 'Ben', office_id: 'o1', handled: 2, on_time: 2, on_time_percent: 100, early: 1, early_percent: 50, late: 0 }] };
  const data = personExport(report, { officeName: 'Registrar', generatedBy: 'Head' });
  assert.deepEqual(data.table.headings, ['Person', 'Handled', 'Finished on time', 'Finished early', 'Finished late', 'Rating (answers)', 'Complaints']);
  assert.deepEqual(data.table.rows[0].cells, ['Ben', '2', '2 (100%)', '1 (50%)', '0', '—', '—']);
  assert.equal(data.subtitle, 'Every staff member, Registrar');
});

test('Transaction Report: the same five columns in CSV, Excel and Word, with Date created, totals, period and draft label', async () => {
  const report = { header: { title: 'Transaction Report', from: '2026-12-01', to: '2026-12-04', generated_at: '2026-12-04T10:00:00Z' }, totals: { transactions: 2, completed: 2 },
    transactions: [
      { tracking_no: 'TX-1', service_name: 'Registration', status: 'COMPLETED', result: 'EARLY', variance_minutes: -10, working_minutes: 0, created_manila: '2026-12-02 09:00', started_manila: '2026-12-02 09:00', ended_manila: '2026-12-02 09:00' },
      { tracking_no: 'TX-2', service_name: 'Back-dated paper entry', status: 'COMPLETED', result: 'LATE', variance_minutes: 75, working_minutes: 135, created_manila: null, started_manila: '2026-12-01 08:00', ended_manila: '2026-12-01 10:15' },
    ] };
  const data = transactionExport(report, { officeName: 'Registrar', status: 'DRAFT' });
  assert.deepEqual(data.headings, ['Tracking number', 'Service', 'Date created', 'Working time', 'Result']);
  assert.deepEqual(data.table, transactionReportTable(report));
  assert.deepEqual(data.rows[1], ['TX-2', 'Back-dated paper entry', '—', '2 h 15 min', 'Late']);
  assert.ok(data.rows.every((r) => r.length === 5));
  for (const text of [exportCsv(data), await xml(data, 'xlsx', 'xl/sharedStrings.xml'), await xml(data, 'docx', 'word/document.xml')]) {
    for (const value of ['Registrar', 'Draft', 'Transactions', 'TX-1', 'Registration', '0 min', 'Early', 'Date created', '12/02/2026 9:00 AM']) assert.ok(text.includes(value), value);
    for (const gone of ['Started', 'Ended', '12/01/2026 8:00 AM', '(10 min)', '(1 h 15 min)']) assert.ok(!text.includes(gone), gone);
  }
  assert.ok(exportCsv(data).includes('Transactions: 2'));
});

test('service detail Excel and Word exports contain both transaction and monthly tables', async () => {
  const data = serviceDetailExport({ header: { office_name: 'Registrar', service_name: 'Enrollment', from: '2026-12-01', to: '2026-12-04' }, transactions: [{ tracking_no: 'TX-1', result_label: 'On time', working_minutes: 10 }], monthly: [{ label: 'December 2026', transactions: 1, on_time: 1, early: 0, late: 0 }] });
  for (const [format, file] of [['xlsx', 'xl/sharedStrings.xml'], ['docx', 'word/document.xml']]) {
    const text = await xml(data, format, file);
    for (const value of ['TX-1', 'Monthly average', 'December 2026']) assert.ok(text.includes(value), `${format}: ${value}`);
  }
});

for (const report_format of ['detailed', 'combined']) {
  test('staff ' + report_format + ' downloads contain the complete authorized snapshot', async () => {
    const transactions = Array.from({ length: 81 }, (_, i) => ({
      tracking_no: 'TRACK-' + String(i).padStart(4, '0'), service_name: i % 2 ? 'Enrollment' : 'Clearance',
      status: 'COMPLETED', result: 'EARLY', working_minutes: 7, outcome: 'GRANTED', citizen_name: 'Excluded citizen field',
    }));
    const report = { report_format, transactions, header: {}, totals: { transactions: 81, completed: 81, early: 81, on_time: 0, late: 0 } };
    const data = transactionExport(report, { officeName: 'Registrar', status: 'PUBLISHED' });
    const workbook = await files(data, 'xlsx');
    const document = await files(data, 'docx');
    for (const content of [exportCsv(data), workbook['xl/sharedStrings.xml'], document['word/document.xml']]) {
      assert.equal(content.includes('Service Performance Summary'), report_format === 'combined');
      for (const value of ['Detailed Transaction Records', 'Performance summary', 'Published', 'Granted']) assert.ok(content.includes(value));
      assert.ok(!content.includes('Charter deadline'));
      for (const { tracking_no } of transactions) assert.ok(content.includes(tracking_no));
      assert.ok(!content.includes('Excluded citizen field'));
    }
    assert.match(document['word/document.xml'], /w:orient="landscape"/);
    assert.ok(document['word/document.xml'].lastIndexOf('TRACK-') < document['word/document.xml'].indexOf('Prepared by'));
    assert.match(document['word/footer1.xml'], />NUMPAGES</);
    assert.match(workbook['xl/styles.xml'], /800000/);
    assert.ok(exportCsv(transactionExport({ ...report, transactions: [] })).includes('No transactions in this period.'));
  });
}
