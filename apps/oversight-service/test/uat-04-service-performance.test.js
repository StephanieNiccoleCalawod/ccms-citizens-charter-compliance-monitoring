// UAT-04: per-service performance on the insights overview, with a Service filter. The figures are the KPI module's own.
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';
import { GET as overviewRoute } from '../src/app/api/analytics/insights/overview/route.js';
import { getKpis } from '../src/modules/analytics/kpi.js';
import { buildServicePerformance } from '../src/modules/insights/insights.js';
import { OFFICE_A, OFFICE_B, USERS, call, req, setupTestEnv, tokens } from './helpers.js';

const SVC = '11111111-1111-4111-8111-111111111111';
const SVC2 = '22222222-2222-4222-8222-222222222222';
const OCT = '?period=custom&from=2026-10-01&to=2026-10-31';
const row = (over = {}) => ({
  transaction_id: randomUUID(), office_id: OFFICE_A, service_id: SVC, service_code: 'SVC-1', status: 'COMPLETED',
  elapsed_working_minutes: 100, variance_minutes: -20, is_compliant: true, ended_at: '2026-10-06T03:00:00Z', ...over,
});
const many = (n, over) => Array.from({ length: n }, (_, i) => row(typeof over === 'function' ? over(i) : over));
const late = { is_compliant: false, elapsed_working_minutes: 130, variance_minutes: 10 };
const onTimeNotEarly = { elapsed_working_minutes: 120, variance_minutes: 0 };

describe('UAT-04 buildServicePerformance (pure)', () => {
  const group = (over) => ({
    service_id: SVC, outcomes: { completed: 10 }, results: { on_time: 6, late_total: 4, on_time_rate: 60 },
    early: { count: 3, average_margin_minutes: 15 }, time: { average_minutes: 100, median_minutes: 90, p90_minutes: 140 }, ...over,
  });
  it('rates share one divisor (on time + late); early is part of on time', () => {
    const { services } = buildServicePerformance([group()], { from: '2026-10-01', to: '2026-10-31', now: Date.now() });
    const [s] = services;
    assert.deepEqual([s.judged, s.on_time_rate, s.late_rate, s.early_rate], [10, 60, 40, 30]);
    assert.equal(s.on_time_rate + s.late_rate, 100);
    assert.equal(s.too_few, false);
  });
  it('4 judged is too few; 5 is enough', () => {
    const four = group({ results: { on_time: 3, late_total: 1, on_time_rate: 75 }, early: { count: 1, average_margin_minutes: 5 } });
    const five = group({ results: { on_time: 3, late_total: 2, on_time_rate: 60 }, early: { count: 1, average_margin_minutes: 5 } });
    const { services } = buildServicePerformance([four, { ...five, service_id: SVC2 }], { from: null, to: null, now: Date.now() });
    assert.equal(services.find((s) => s.service_id === SVC).too_few, true);
    assert.equal(services.find((s) => s.service_id === SVC2).too_few, false);
  });
  it('nothing eligible: no service row lets the Dashboard use its existing empty state', () => {
    const { services } = buildServicePerformance([group({ outcomes: { completed: 0 }, results: { on_time: 0, late_total: 0, on_time_rate: null }, early: { count: 0, average_margin_minutes: null } })], { from: null, to: null, now: Date.now() });
    assert.deepEqual(services, []);
  });
  it('every service gets a note for late and early rates', () => {
    const { notes } = buildServicePerformance([group()], { from: '2026-10-01', to: '2026-10-31', now: Date.now() });
    assert.equal(notes.length, 1);
    for (const key of ['late_rate', 'early_rate']) {
      assert.ok(notes[0][key].what_it_shows && notes[0][key].how_it_is_computed.length >= 2 && notes[0][key].method && notes[0][key].data_used, key);
    }
  });
});

describe('UAT-04 insights overview with a service', () => {
  let env;
  before(async () => { env = await setupTestEnv(); });
  after(async () => { await env?.teardown(); });
  beforeEach(async () => { await env.ds.query('DELETE FROM analytics_transactions'); });

  async function seed(rowsIn) {
    for (const [i, r] of rowsIn.entries()) {
      await env.ds.query(
        `INSERT INTO analytics_transactions (transaction_id, tracking_no, office_id, service_id, service_code, classification, client_type, standard_days, standard_hours, standard_minutes,
           started_at, ended_at, status, elapsed_working_minutes, is_compliant, variance_minutes, held_minutes, is_backdated, started_outside_hours, registry_status, started_by_user_id, event_version, is_seeded, received_at)
         VALUES ($1,$2,$3,$4,$5,'SIMPLE','STUDENT',0,2,0,$6,$7,'COMPLETED',$8,$9,$10,0,false,false,'NONE',$11,1,false,now())`,
        [r.transaction_id, `PUP-${i}`, r.office_id, r.service_id, r.service_code, r.started_at ?? '2026-10-05T01:00:00Z', r.ended_at, r.elapsed_working_minutes, r.is_compliant, r.variance_minutes, r.started_by_user_id ?? randomUUID()],
      );
    }
  }
  const get = (token, qs = '') => call(overviewRoute, req('GET', `/analytics/insights/overview${qs}`, { token }));
  // SVC: 10 completed = 6 early, 1 on time without margin, 3 late. SVC2 (same office): 4 completed (too few). Office B: SVC 6 on time.
  const fixture = () => seed([
    ...many(6, {}), ...many(1, onTimeNotEarly), ...many(3, late),
    ...many(4, { service_id: SVC2, service_code: 'SVC-2' }),
    ...many(6, { office_id: OFFICE_B }),
  ]);

  it('every service of the scope is listed with counts, rates, times and the too-few flag', async () => {
    await fixture();
    const { status, body } = await get(tokens.officeHeadA, OCT);
    assert.equal(status, 200);
    assert.equal(body.service_performance.length, 2);
    const s = body.service_performance.find((x) => x.service_id === SVC);
    assert.equal(s.completed, 10);
    assert.deepEqual([s.on_time, s.late, s.early], [7, 3, 6]);
    assert.deepEqual([s.on_time_rate, s.late_rate, s.early_rate], [70, 30, 60]);
    assert.equal(s.average_early_margin_minutes, 20);
    assert.equal(s.too_few, false);
    assert.equal(s.measured, 10);
    assert.equal(typeof s.average_minutes, 'number');
    const lowSample = body.service_performance.find((x) => x.service_id === SVC2);
    assert.deepEqual([lowSample.completed, lowSample.judged, lowSample.on_time, lowSample.late, lowSample.early, lowSample.measured, lowSample.too_few], [4, 4, 4, 0, 4, 4, true]);
    assert.equal(body.min_judged_for_service, 5);
  });

  it('keeps one eligible completion observable', async () => {
    await seed([
      row({ service_id: SVC2, service_code: 'SVC-2', elapsed_working_minutes: 45, is_compliant: false, variance_minutes: 5 }),
    ]);
    const { body } = await get(tokens.officeHeadA, OCT);
    const one = body.service_performance.find((x) => x.service_id === SVC2);
    assert.deepEqual([one.completed, one.judged, one.on_time, one.late, one.early, one.measured, one.average_minutes, one.too_few], [1, 1, 0, 1, 0, 1, 45, true]);
  });

  it('the figures equal the indicator API for the same service and period', async () => {
    await fixture();
    const { body } = await get(tokens.superAdmin, `${OCT}&office_id=${OFFICE_A}`);
    const s = body.service_performance.find((x) => x.service_id === SVC);
    const kpi = await getKpis(env.ds, { id: USERS.adminId, role: 'super_admin', officeId: null },
      { period: 'custom', from: '2026-10-01', to: '2026-10-31', office_id: OFFICE_A, service_id: SVC, group_by: 'service' });
    const g = kpi.groups[0];
    assert.deepEqual([s.on_time, s.late, s.early, s.on_time_rate, s.average_minutes, s.median_minutes, s.p90_minutes],
      [g.results.on_time, g.results.late_total, g.early.count, g.results.on_time_rate, g.time.average_minutes, g.time.median_minutes, g.time.p90_minutes]);
  });

  it('service_id filters the whole overview: figures, heatmap, pulse and scope', async () => {
    await fixture();
    const all = (await get(tokens.officeHeadA, OCT)).body;
    const one = (await get(tokens.officeHeadA, `${OCT}&service_id=${SVC2}`)).body;
    assert.deepEqual(one.service_performance.map((x) => x.service_id), [SVC2]);
    assert.deepEqual(one.heatmap.map((c) => c.service_id), [SVC2]);
    assert.equal(one.pulse.results, 4);
    assert.ok(all.pulse.results > one.pulse.results);
    assert.deepEqual(one.scope, { kind: 'office', office_id: OFFICE_A, service_id: SVC2 });
    assert.equal(all.scope.service_id, undefined);
  });

  it('a bad service id is a 400; a service of another office gives an empty answer, not another office’s numbers', async () => {
    await fixture();
    assert.equal((await get(tokens.officeHeadA, `${OCT}&service_id=nope`)).status, 400);
    await seed(many(6, { office_id: OFFICE_B, service_id: '33333333-3333-4333-8333-333333333333', service_code: 'SVC-B' }));
    const { status, body } = await get(tokens.officeHeadA, `${OCT}&service_id=33333333-3333-4333-8333-333333333333`);
    assert.equal(status, 200);
    assert.deepEqual(body.service_performance, []);
  });

  it('the Office Head sees only their office, the Executive sees no per-staff figures, each figure has a note', async () => {
    await fixture();
    const head = (await get(tokens.officeHeadA, OCT)).body;
    assert.ok(head.service_performance.every((s) => [SVC, SVC2].includes(s.service_id)));
    assert.equal((await get(tokens.officeHeadA, `${OCT}&office_id=${OFFICE_B}`)).status, 403);
    const exec = (await get(tokens.executive, OCT)).body;
    assert.ok(!JSON.stringify(exec.service_performance).includes('user_id'));
    assert.equal(exec.calculations.service_performance.length, exec.service_performance.length);
    assert.ok(exec.calculations.services.every((s) => s.calculations.on_time_rate && s.calculations.average_minutes && s.calculations.median_minutes));
  });

  it('the trend follows the service filter', async () => {
    await fixture();
    const trendOf = (body) => body.pulse.trend.find((t) => t.period === '2026-10')?.value;
    const svc = (await get(tokens.officeHeadA, `${OCT}&service_id=${SVC}`)).body;
    assert.equal(trendOf(svc), 70);
  });
});
