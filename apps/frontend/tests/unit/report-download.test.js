import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unzipSync, strFromU8 } from 'fflate';
import { exportBlob, exportCsv, personExport, serviceDetailExport, transactionExport } from '../../src/lib/ui/report-download.js';

async function xml(data, format, path) {
  const blob = await exportBlob(data, format);
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  return strFromU8(files[path]);
}

test('person exports retain displayed row order, scope, dates, and empty and zero metrics', async () => {
  const report = { scope: 'office', office_id: null, from: '2026-12-01', to: '2026-12-04', generated_at: '2026-12-04T10:00:00Z', items: [
    { person_id: 'a', person_name: 'Ana Cruz', handled: 0 },
    { person_id: 'b', person_name: 'Ben Cruz', handled: 1, on_time: 0, on_time_percent: 0, late: 1, median_working_minutes: 0, paused_minutes: 0, cancelled: 0, auto_closed: 0, open: 0 },
  ] };
  const data = personExport(report, { generatedBy: 'Head', status: 'DRAFT' });
  assert.deepEqual(data.rows.map((r) => [r[0], r[1], r[2], r[5]]), [['Ana Cruz', '-', '-', '-'], ['Ben Cruz', '1', '0 (0%)', '0 min']]);
  for (const text of [exportCsv(data), await xml(data, 'xlsx', 'xl/sharedStrings.xml'), await xml(data, 'docx', 'word/document.xml')]) {
    for (const value of ['Staff Accomplishment Report', 'All offices', 'Ana Cruz', 'Ben Cruz', 'Draft']) assert.ok(text.includes(value), value);
    assert.ok(text.indexOf('Ana Cruz') < text.indexOf('Ben Cruz'));
  }
  assert.ok(exportCsv(data).includes('Typical processing time'));
  assert.ok(!(await xml(data, 'docx', 'word/document.xml')).includes('Typical processing time'));
  assert.deepEqual(data.printHeadings, ['Person', 'Handled', 'Finished on time', 'Finished early', 'Finished late', 'Rating (answers)', 'Complaints']);
});

test('transaction exports include preview rows, totals, period, and draft label', async () => {
  const data = transactionExport({ header: { title: 'Transaction Report', from: '2026-12-01', to: '2026-12-04', generated_at: '2026-12-04T10:00:00Z' }, totals: { transactions: 1, completed: 1 }, transactions: [{ tracking_no: 'TX-1', service_name: 'Registration', status: 'COMPLETED', result: 'ON_TIME', working_minutes: 0 }] }, { officeName: 'Registrar', status: 'DRAFT' });
  for (const text of [exportCsv(data), await xml(data, 'xlsx', 'xl/sharedStrings.xml'), await xml(data, 'docx', 'word/document.xml')]) {
    for (const value of ['Registrar', 'Draft', 'Transactions: 1', 'TX-1', 'Registration', '0 min']) assert.ok(text.includes(value), value);
  }
});

test('service detail Excel and Word exports contain both transaction and monthly tables', async () => {
  const data = serviceDetailExport({ header: { office_name: 'Registrar', service_name: 'Enrollment', from: '2026-12-01', to: '2026-12-04' }, transactions: [{ tracking_no: 'TX-1', result_label: 'On time', working_minutes: 10 }], monthly: [{ label: 'December 2026', transactions: 1, on_time: 1, early: 0, late: 0 }] });
  for (const [format, file] of [['xlsx', 'xl/sharedStrings.xml'], ['docx', 'word/document.xml']]) {
    const text = await xml(data, format, file);
    for (const value of ['TX-1', 'Monthly average', 'December 2026']) assert.ok(text.includes(value), `${format}: ${value}`);
  }
});
