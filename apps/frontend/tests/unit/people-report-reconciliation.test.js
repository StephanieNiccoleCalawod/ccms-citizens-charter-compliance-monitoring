import assert from 'node:assert/strict';
import { test } from 'node:test';
import { peopleCsv, peopleDisplayRows, peopleRows } from '../../src/lib/ui/people-report.js';

test('screen, print and CSV retain the anonymous history row that reconciles office totals', () => {
  const report = { from: '2026-10-01', to: '2026-10-31', totals: { handled: 3 }, items: [
    { person_id: 'current', person_name: 'Current staff', handled: 2 },
    { person_id: null, person_name: 'Other or former handlers', handled: 1 },
  ] };
  for (const rows of [peopleRows(report), peopleDisplayRows(report)]) {
    assert.equal(rows.length, 2);
    assert.equal(rows.reduce((sum, row) => sum + Number(row.handled), 0), report.totals.handled);
    assert.equal(rows.find((row) => row.key === 'other').label, 'Other or former handlers');
  }
  assert.match(peopleCsv(report), /Other or former handlers,1,/);
});
