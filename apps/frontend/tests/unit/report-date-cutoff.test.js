import { strict as assert } from 'node:assert';
import { it } from 'node:test';
import { effectiveReportRange, reportDateErrors } from '../../src/lib/ui/report-dates.js';
import { periodBounds } from '../../src/lib/ui/reports.js';
import { serviceDetailRange } from '../../src/lib/ui/service-detail-report.js';

const today = '2026-12-04';
it('shows capped week and half-year, while a past period stays unchanged', () => {
  assert.deepEqual(effectiveReportRange(periodBounds('weekly', today), today), { from: '2026-11-30', to: today, shortened: true });
  assert.deepEqual(effectiveReportRange(periodBounds('half_year', today), today), { from: '2026-07-01', to: today, shortened: true });
  assert.deepEqual(effectiveReportRange(periodBounds('monthly', '2026-10-10'), today), { from: '2026-10-01', to: '2026-10-31', shortened: false });
  assert.deepEqual(serviceDetailRange('months:3', [], today), { from: '2026-10-01', to: today, shortened: true });
});
it('reports future input dates and reversed ranges', () => {
  assert.equal(reportDateErrors({ from: '2026-12-05', to: '2026-12-05', today }).from, 'Start date cannot be after today.');
  assert.equal(reportDateErrors({ from: '2026-12-01', to: '2026-12-05', today }).to, 'End date cannot be after today.');
  assert.match(reportDateErrors({ from: '2026-12-03', to: '2026-12-01', today }).from, /on or before/);
});
