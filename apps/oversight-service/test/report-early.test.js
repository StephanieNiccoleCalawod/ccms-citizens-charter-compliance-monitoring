import { strict as assert } from 'node:assert';
import { it } from 'node:test';
import { computeKpis } from '../src/modules/analytics/kpi.js';
import { HEAD, reportTable } from '../src/modules/reports/csv.js';
import { officeReportTable } from 'ccms-shared/report-tables';

it('early percentage counts early completions among measured completions, excluding auto-closures', () => {
  const base = { office_id: 'office', service_id: 'service', started_at: '2026-10-01T01:00:00Z', ended_at: '2026-10-01T02:00:00Z', status: 'COMPLETED', outcome: 'GRANTED' };
  const result = computeKpis([{ ...base, is_compliant: true, variance_minutes: -10 }, { ...base, is_compliant: true, variance_minutes: 0 }, { ...base, is_compliant: false, variance_minutes: 20 }, { ...base, status: 'AUTO_CLOSED', ended_at: null, is_compliant: false }], { from: '2026-10-01', to: '2026-10-01' });
  assert.deepEqual(result.totals.finished_early, { count: 1, percent: 33.3 });
  assert.equal(result.totals.results.on_time, 2);
  assert.equal(result.totals.results.late_total, 2);
  assert.deepEqual(computeKpis([], {}).totals.finished_early, { count: 0, percent: null });
});

it('adds detailed early columns while older frozen reports show a dash on screen, in print and in Word', () => {
  const report = { office_name: 'Office', figures: { services: [], total: { results: { on_time: 1, late: 1, late_total: 1, on_time_rate: 50 } } } };
  const early = (r) => officeReportTable(r).rows[0].cells[officeReportTable(r).headings.indexOf('Finished early')];
  assert.deepEqual(officeReportTable(report).headings, ['Service', 'Received', 'On time', 'Late', 'On-time rate', 'Finished early', 'Date created']);
  assert.equal(early(report), '—');
  assert.equal(HEAD[HEAD.indexOf('% finished on time') + 1], 'Finished early');
  assert.equal(HEAD[HEAD.indexOf('% finished on time') + 2], '% finished early');
  report.figures.total.finished_early = { count: 1, percent: 50 };
  assert.equal(early(report), '1 (50%)');
  assert.equal(reportTable(report).rows[0][HEAD.indexOf('Finished early')], 1);
});
