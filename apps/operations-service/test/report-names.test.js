import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { after, before, it } from 'node:test';
import { POST } from '../src/app/api/internal/report-names/route.js';
import { SERVICE_KEY, OFFICE_A, OFFICE_B, call, insertTransaction, req, setupTestEnv } from './helpers.js';

let env;
before(async () => { env = await setupTestEnv(); });
after(async () => env?.teardown());

it('requires the service key and returns only requested matching office/service pairs', async () => {
  const service = randomUUID();
  await insertTransaction(env.ds, { office_id: OFFICE_A, service_id: service, office_name: 'Historical office', service_name: 'Historical service' });
  const body = { pairs: [{ office_id: OFFICE_A, service_id: service }, { office_id: OFFICE_B, service_id: service }] };
  assert.equal((await call(POST, req('POST', '/internal/report-names', { body }))).status, 401);
  const result = await call(POST, req('POST', '/internal/report-names', { key: SERVICE_KEY, body }));
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.items, [{ office_id: OFFICE_A, service_id: service, office_name: 'Historical office', service_name: 'Historical service' }]);
  assert.equal((await call(POST, req('POST', '/internal/report-names', { key: SERVICE_KEY, body: { pairs: [{ office_id: 'invalid', service_id: service }] } }))).status, 400);
});
