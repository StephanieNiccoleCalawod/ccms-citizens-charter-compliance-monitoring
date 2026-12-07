import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { GET } from '../src/app/api/analytics/insights/overview/route.js';
import { withDashboardExport } from '../src/modules/insights/dashboard-export.js';
import { OFFICE_A, OFFICE_B, call, req, setupTestEnv, tokens } from './helpers.js';

const SERVICE_A = randomUUID();
const SERVICE_B = randomUUID();
const period = 'period=custom&from=2026-10-01&to=2026-10-31';
const valueAt = (object, path) => path.split('.').reduce((value, key) => value[key], object);

describe('DEF-15 export from the loaded dashboard response', () => {
  let env;
  before(async () => {
    env = await setupTestEnv();
    for (const [i, office, service, compliant, seeded, started] of [
      [1, OFFICE_A, SERVICE_A, true, false, '2026-10-06'],
      [2, OFFICE_A, SERVICE_A, false, true, '2026-10-06'],
      [3, OFFICE_B, SERVICE_B, false, false, '2026-10-06'],
      [4, OFFICE_A, SERVICE_B, true, false, '2026-09-06'],
    ]) {
      await env.ds.query(`INSERT INTO analytics_transactions
        (transaction_id, tracking_no, office_id, service_id, service_code, classification, client_type,
         standard_days, standard_hours, standard_minutes, started_at, ended_at, status, elapsed_working_minutes,
         is_compliant, variance_minutes, held_minutes, is_backdated, started_outside_hours, registry_status, event_version, is_seeded, received_at, started_by_user_id)
        VALUES ($1,$2,$3,$4,'SVC','SIMPLE','EXTERNAL',0,2,0,$5::date,$5::date + interval '3 hours','COMPLETED',100,$6,$7,0,false,false,'NONE',1,$8,now(),$9)`,
      [randomUUID(), `DEF15-${seeded ? 9002 : i}`, office, service, started, compliant, compliant ? -20 : 20, seeded, randomUUID()]);
    }
  });
  after(async () => env?.teardown());
  const overview = (token, extra = '') => call(GET, req('GET', `/analytics/insights/overview?${period}${extra}`, { token }));

  it('every exported value equals its displayed source, for each permitted role and scope', async () => {
    for (const [token, extra, expectedRate] of [
      [tokens.superAdmin, '', 33.3], [tokens.executive, '', 33.3],
      [tokens.officeHeadA, '', 50], [tokens.superAdmin, `&office_id=${OFFICE_A}&service_id=${SERVICE_A}`, 50],
    ]) {
      const r = await overview(token, extra);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(r.body.pulse.on_time_rate, expectedRate);
      const exported = r.body.dashboard_export;
      assert.equal(exported.sample_data, 'included'); // Matches the existing dashboard: both seeded and real rows.
      assert.equal(exported.orientation, 'portrait');
      assert.deepEqual(exported.scope, r.body.scope);
      assert.equal(exported.generated_at, r.body.generated_at);
      assert.match(exported.filename_base, /2026-10-01-2026-10-31-\d{8}$/);
      assert.ok(exported.rows.length > 8);
      for (const row of exported.rows) assert.equal(row.value, valueAt(r.body, row.source_path), row.source_path);
      const csv = exported.csv.trimEnd().split('\r\n').map((line) => [...line.matchAll(/"((?:[^"]|"")*)"/g)].map((match) => match[1].replaceAll('""', '"')));
      assert.equal(csv.length, exported.rows.length + 3);
      for (const [i, row] of exported.rows.entries()) assert.equal(csv[i + 3][5], row.value == null ? '' : String(row.value));
      assert.equal(/client_email|client_reference|complainant|started_by|@/.test(exported.csv), false);
    }
  });

  it('Office Head export includes only their office; changing office is refused', async () => {
    const r = await overview(tokens.officeHeadA);
    assert.equal(r.body.dashboard_export.scope.office_id, OFFICE_A);
    assert.ok(r.body.dashboard_export.rows.every((row) => row.office_id === OFFICE_A));
    assert.equal(JSON.stringify(r.body.dashboard_export).includes(OFFICE_B), false);
    assert.equal((await overview(tokens.officeHeadA, `&office_id=${OFFICE_B}`)).status, 403);
  });

  it('Office Staff receive no export payload and anonymous requests are refused', async () => {
    const r = await overview(tokens.officeStaffA);
    assert.equal(r.status, 200);
    assert.equal('dashboard_export' in r.body, false);
    assert.equal((await overview(null)).status, 401);
  });

  it('exporting the same response never reads the database or copies unlisted personal data', async () => {
    const r = await overview(tokens.superAdmin);
    const { dashboard_export: ignored, ...source } = r.body;
    assert.ok(ignored);
    source.client_email = 'secret@example.test';
    source.pulse.client_email = 'secret@example.test';
    source.charter.services[0].reply = 'Private reply';
    const { dashboard_export: exported } = withDashboardExport(source, { role: 'super_admin' });
    assert.equal(/secret|Private reply/.test(JSON.stringify(exported)), false);
    assert.equal(exported.csv, ignored.csv);
  });
});
