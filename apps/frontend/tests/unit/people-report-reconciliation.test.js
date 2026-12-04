import assert from 'node:assert/strict';
import { test } from 'node:test';
import { peopleReportTable } from 'ccms-shared/report-tables';
import { personExport } from '../../src/lib/ui/report-download.js';
import { peopleCsv, peopleRows } from '../../src/lib/ui/people-report.js';

// The screen, the printed page and the Word file share one table (ccms-shared/report-tables, peopleReportTable); the CSV and
// Excel use its detailed list. All of them keep the anonymous history row, so the person rows add up to the office totals.
test('screen, print and CSV retain the anonymous history row that reconciles office totals', () => {
  const report = { scope: 'office', office_id: 'o1', from: '2026-10-01', to: '2026-10-31', totals: { handled: 3 }, items: [
    { person_id: 'current', person_name: 'Current staff', handled: 2 },
    { person_id: null, person_name: 'Other or former handlers', handled: 1 },
  ] };
  const rows = peopleRows(report);
  assert.equal(rows.length, 2);
  assert.equal(rows.reduce((sum, row) => sum + Number(row.handled), 0), report.totals.handled);
  assert.equal(rows.find((row) => row.key === 'other').label, 'Other or former handlers');

  const table = peopleReportTable(report);
  for (const view of [table, table.detail]) {
    assert.equal(view.rows.length, 2);
    const handled = view.headings.indexOf('Handled');
    assert.equal(view.rows.reduce((sum, row) => sum + Number(row.cells[handled]), 0), report.totals.handled);
    assert.equal(view.rows.at(-1).cells[0], 'Other or former handlers');
  }
  const download = personExport(report, {});
  assert.ok(download.rows.some((cells) => cells.includes('Other or former handlers')), 'CSV and Excel rows');
  assert.match(peopleCsv(report), /Other or former handlers,1,/);
});
