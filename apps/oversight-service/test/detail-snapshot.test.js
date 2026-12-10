import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { computeKpis } from '../src/modules/analytics/kpi.js';
import { detailSnapshotRows, loadDetailSnapshot } from '../src/modules/reports/detail-snapshot.js';

test('snapshot flags reconcile with KPI date and compliance rules', () => {
  const period = { from: '2026-11-01', to: '2026-11-30' };
  const base = { office_id: 'o', service_id: 's', is_compliant: null, variance_minutes: null };
  const rows = [
    { ...base, tracking_no: '1', started_at: '2026-10-31T15:59:00Z', ended_at: '2026-11-04T00:00:00Z', status: 'COMPLETED', is_compliant: true, variance_minutes: -5 },
    { ...base, tracking_no: '2', started_at: '2026-11-03T00:00:00Z', status: 'AUTO_CLOSED' },
    { ...base, tracking_no: '3', started_at: '2026-11-03T00:00:00Z', ended_at: '2026-12-02T00:00:00Z', status: 'COMPLETED', is_compliant: false },
    { ...base, tracking_no: '4', started_at: '2026-09-01T00:00:00Z', status: 'ON_HOLD' },
    { ...base, tracking_no: '5', started_at: '2026-11-10T00:00:00Z', ended_at: '2026-11-11T00:00:00Z', status: 'COMPLETED', outcome: 'DISAPPROVED', is_compliant: false },
    { ...base, tracking_no: '6', started_at: '2026-11-10T00:00:00Z', status: 'AUTO_CLOSED', is_compliant: true },
    { ...base, tracking_no: '7', started_at: '2026-11-10T00:00:00Z', ended_at: '2026-11-11T00:00:00Z', status: 'COMPLETED', is_compliant: null },
    { ...base, tracking_no: '8', started_at: '2026-11-10T00:00:00Z', status: 'CANCELLED' },
  ];
  const snapshot = detailSnapshotRows(rows, period);
  const kpi = computeKpis(rows, { ...period, now: new Date('2026-12-01T00:00:00Z') }).totals;
  const count = (key) => snapshot.filter((row) => row.counts[key]).length;
  assert.equal(count('received'), kpi.received);
  assert.equal(count('completed'), kpi.outcomes.completed);
  assert.equal(count('on_time'), kpi.results.on_time);
  assert.equal(count('late'), kpi.results.late_total);
  assert.equal(count('early'), kpi.finished_early.count);
  assert.equal(count('pending'), kpi.pending.count);
  assert.equal(snapshot[0].charter_deadline, null);
  assert.equal(snapshot[5].counts.late, false, 'an auto-closed record explicitly marked compliant is not late');
  assert.equal(snapshot[6].counts.on_time, false, 'a completion awaiting a result is not on time');
});

test('snapshot query passes scope and dates without selecting citizen data', async () => {
  let query;
  await loadDetailSnapshot({ query: async (sql, values) => { query = { sql, values }; return []; } },
    { officeId: 'office', serviceId: 'service', period: { from: '2026-01-01', to: '2026-01-31' } });
  assert.deepEqual(query.values, ['2026-01-01', '2026-01-31', 'office', 'service']);
  assert.doesNotMatch(query.sql, /client_name|email/i);
});
