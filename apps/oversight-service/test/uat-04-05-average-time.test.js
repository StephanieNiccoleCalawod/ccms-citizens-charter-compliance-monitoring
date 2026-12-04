// UAT-04 and UAT-05 show the same average time for one service and period (client R1: the average time per service, not only the percentage).
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';
import { GET as overviewRoute } from '../src/app/api/analytics/insights/overview/route.js';
import { GET as detailRoute } from '../src/app/api/reports/service-detail/route.js';
import { setNamesProvider } from '../src/modules/reports/names.js';
import { OFFICE_A, OFFICE_B, call, req, setupTestEnv, tokens } from './helpers.js';

const SVC = '11111111-1111-4111-8111-111111111111';
const SVC2 = '22222222-2222-4222-8222-222222222222';
const PERIOD = 'period=custom&from=2026-10-01&to=2026-10-31';

describe('average time per service: UAT-04 table equals the UAT-05 report', () => {
  let env;
  before(async () => {
    env = await setupTestEnv();
    setNamesProvider(async () => ({ officeName: 'Registrar', services: new Map([[SVC, 'Transcript of Records'], [SVC2, 'Other']]) }));
  });
  after(async () => { setNamesProvider(null); await env?.teardown(); });
  beforeEach(async () => { await env.ds.query('DELETE FROM analytics_transactions'); });

  async function seed(list) {
    for (const [i, r] of list.entries()) {
      await env.ds.query(
        `INSERT INTO analytics_transactions (transaction_id, tracking_no, office_id, service_id, service_code, classification, client_type, standard_days, standard_hours, standard_minutes,
           started_at, ended_at, status, elapsed_working_minutes, is_compliant, variance_minutes, held_minutes, is_backdated, started_outside_hours, registry_status, started_by_user_id, event_version, is_seeded, received_at)
         VALUES ($1,$2,$3,$4,'S','SIMPLE','STUDENT',0,2,0,$5,$6,'COMPLETED',$7,$8,$9,0,false,false,'NONE',$10,1,false,now())`,
        [randomUUID(), `PUP-${i}`, r.office_id ?? OFFICE_A, r.service_id ?? SVC, '2026-10-05T01:00:00Z', r.ended_at ?? '2026-10-06T03:00:00Z',
          r.minutes, r.is_compliant ?? true, r.variance ?? 0, randomUUID()],
      );
    }
  }

  it('the same minutes for the same service, and another service or office never changes it', async () => {
    // SVC in Office A: 90, 100, 110, 120, 130 working minutes, so the average is 110 (one late). The others must not leak in.
    await seed([
      { minutes: 90, variance: -30 }, { minutes: 100, variance: -20 }, { minutes: 110, variance: -10 },
      { minutes: 120, variance: 0 }, { minutes: 130, variance: 10, is_compliant: false },
      { minutes: 500, service_id: SVC2 }, { minutes: 700, office_id: OFFICE_B },
    ]);
    const overview = await call(overviewRoute, req('GET', `/analytics/insights/overview?${PERIOD}&office_id=${OFFICE_A}`, { token: tokens.superAdmin }));
    const detail = await call(detailRoute, req('GET', `/reports/service-detail?office_id=${OFFICE_A}&service_id=${SVC}&${PERIOD}`, { token: tokens.superAdmin }));
    assert.equal(overview.status, 200);
    assert.equal(detail.status, 200);
    const row = overview.body.service_performance.find((s) => s.service_id === SVC);
    assert.equal(row.average_minutes, 110);
    assert.equal(row.measured, 5);
    assert.equal(detail.body.overall.average_minutes, row.average_minutes);
    assert.equal(detail.body.overall.transactions, row.completed);
  });
});
