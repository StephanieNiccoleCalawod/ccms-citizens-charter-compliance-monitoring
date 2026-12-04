import { strict as assert } from 'node:assert';
import { after, before, it } from 'node:test';
import { PEOPLE_REPORT_SQL } from '../src/modules/reports/people.js';
import { OFFICE_A, USERS, insertTransaction, setupTestEnv } from './helpers.js';

let env;
before(async () => { env = await setupTestEnv(); });
after(async () => env?.teardown());
it('counts early only for measured on-time completions attributed to the starter', async () => {
  const base = { office_id: OFFICE_A, started_by: USERS.staffA, started_at: '2026-10-05T00:00:00Z', ended_at: '2026-10-05T01:00:00Z', status: 'COMPLETED' };
  await insertTransaction(env.ds, { ...base, is_compliant: true, variance_minutes: -10 });
  await insertTransaction(env.ds, { ...base, is_compliant: true, variance_minutes: 0 });
  await insertTransaction(env.ds, { ...base, is_compliant: false, variance_minutes: 10 });
  const rows = await env.ds.query(PEOPLE_REPORT_SQL, [OFFICE_A, '2026-10-01T00:00:00+08:00', '2026-11-01T00:00:00+08:00', null, null]);
  const person = rows.find((r) => r.person_id === USERS.staffA);
  assert.equal(person.early, 1);
  assert.equal(person.on_time, 2);
  assert.equal(person.measured_completed, 3);
});
