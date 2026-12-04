import { strict as assert } from 'node:assert';
import { it } from 'node:test';
import { resolveReportPeriod } from '../src/modules/reports/report-period.js';

const now = new Date('2026-12-03T16:30:00Z'); // December 4 in Manila, still December 3 UTC.
it('caps ongoing presets and leaves past presets intact using Manila today', () => {
  assert.deepEqual(resolveReportPeriod({ period: 'weekly', date: '2026-12-04' }, now), { type: 'weekly', from: '2026-11-30', to: '2026-12-04' });
  assert.deepEqual(resolveReportPeriod({ period: 'half_year', date: '2026-12-04' }, now), { type: 'half_year', from: '2026-07-01', to: '2026-12-04' });
  assert.deepEqual(resolveReportPeriod({ period: 'monthly', date: '2026-10-10' }, now), { type: 'monthly', from: '2026-10-01', to: '2026-10-31' });
});
it('rejects future starts and editable ends, caps current terms and rejects future terms', () => {
  assert.throws(() => resolveReportPeriod({ period: 'weekly', date: '2026-12-05' }, now), /Start date cannot be after today/);
  assert.throws(() => resolveReportPeriod({ period: 'custom', from: '2026-12-01', to: '2026-12-05' }, now), /End date cannot be after today/);
  assert.throws(() => resolveReportPeriod({ period: 'custom', from: '2026-12-05', to: '2026-12-10' }, now, { term: true }), /This academic term has not started yet/);
  assert.deepEqual(resolveReportPeriod({ period: 'custom', from: '2026-08-01', to: '2026-12-20' }, now, { term: true }), { type: 'custom', from: '2026-08-01', to: '2026-12-04' });
});
