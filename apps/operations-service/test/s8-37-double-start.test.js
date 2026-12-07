// S8-37: a double click on Start (two identical requests at the same moment) records one transaction, never two.
import { strict as assert } from 'node:assert';
import { after, before, beforeEach, describe, it } from 'node:test';
import { POST as startRoute } from '../src/app/api/transactions/route.js';
import { NOT_IN_REGISTRY, SERVICE_A, call, req, resetData, seedCoreServices, setupTestEnv, tokens } from './helpers.js';

let env;
before(async () => {
  env = await setupTestEnv();
  seedCoreServices(env.core);
});
after(async () => env?.teardown());
beforeEach(async () => {
  env.core.reset();
  await resetData(env.ds);
});

const body = { client_has_no_email: false, service_id: SERVICE_A, client_type: 'STUDENT', ...NOT_IN_REGISTRY, client_reference: '2023-00123-QC-0', client_email: 'juan@example.com', requirements_confirmed: true };
const start = () => call(startRoute, req('POST', '/transactions', { token: tokens.officeStaffA, body }));
const rows = async () => (await env.ds.query('SELECT count(*)::int AS n FROM transactions'))[0].n;

describe('S8-37 double click on Start', () => {
  for (const n of [2, 5]) {
    it(`${n} identical requests at once: exactly one is created, the others get 409 and use no tracking number`, async () => {
      const results = await Promise.all(Array.from({ length: n }, start));
      const created = results.filter((r) => r.status === 201);
      const refused = results.filter((r) => r.status === 409);
      assert.equal(created.length, 1, JSON.stringify(results.map((r) => r.status)));
      assert.equal(refused.length, n - 1, JSON.stringify(results.map((r) => [r.status, r.body?.error?.code])));
      for (const r of refused) assert.equal(r.body.error.code, 'OPEN_TRANSACTION_EXISTS');
      assert.equal(await rows(), 1);
      const [{ n: seq }] = await env.ds.query('SELECT coalesce(max(last_seq), 0)::int AS n FROM tracking_sequences');
      assert.equal(seq, 1, 'the refused requests rolled their tracking numbers back');
    });
  }
});
