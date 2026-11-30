// Service-First Ticketing: GET /internal/services/:id, the service-to-service lookup operations-service uses to
// resolve which office a public queue ticket belongs to, without the staff catalogue detail (standards, fees, etc).
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { ROLES, setDataSource, setDefaultVerifier } from 'ccms-shared';
import { createTestDatabase, createTestKeys } from 'ccms-shared/testing';
import { POST as postOffice } from '../src/app/api/offices/route.js';
import { PATCH as deactivateOffice } from '../src/app/api/offices/[id]/deactivate/route.js';
import { POST as postService } from '../src/app/api/services/route.js';
import { PATCH as deactivateService } from '../src/app/api/services/[id]/deactivate/route.js';
import { GET as internalService } from '../src/app/api/internal/services/[id]/route.js';
import { afterSync } from '../src/lib/after-sync.js';
import { entities } from '../src/lib/entities/index.js';
import { updateCatalogueSettings } from '../src/lib/catalogue/settings.js';

const SERVICE_KEY = 'test-internal-key-0123456789';
let testDb;
let ds;
let keys;
let superAdmin;
let registrar;
let service;

before(async () => {
  process.env.SERVICE_KEY = SERVICE_KEY;
  keys = await createTestKeys();
  setDefaultVerifier(keys.verifier);
  testDb = await createTestDatabase({ entities, afterSync });
  ds = testDb.dataSource;
  setDataSource(ds);
  await updateCatalogueSettings(ds, { id: randomUUID(), role: ROLES.SUPER_ADMIN }, { institution_code: 'PUP' });
  superAdmin = await keys.signToken({ role: ROLES.SUPER_ADMIN, full_name: 'Sam Admin' });

  const officeRes = await postOffice(req('POST', '/offices', { token: superAdmin, body: { office_abbr: 'REG', office_name: 'Registrar' } }));
  registrar = (await officeRes.json()).office;

  const serviceRes = await postService(req('POST', '/services', {
    token: superAdmin,
    body: {
      office_id: registrar.office_id,
      service_abbr: 'T001',
      service_name: 'Transcript of Records',
      classification: 'SIMPLE',
      service_scope: 'EXTERNAL',
      transaction_types: ['G2C'],
      standard: { duration_days: 0, duration_hours: 0, duration_minutes: 10, effective_from: '2025-01-01', charter_reference: 'Charter p. 1' },
    },
  }));
  service = (await serviceRes.json()).service;
});

after(async () => {
  setDataSource(null);
  await testDb?.drop();
});

const req = (method, path, { token, body, headers } = {}) =>
  new Request(`http://localhost/api${path}`, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
const ctx = (id) => ({ params: Promise.resolve({ id }) });
const internal = (id, key = SERVICE_KEY) => internalService(req('GET', `/internal/services/${id}`, { headers: key ? { 'x-service-key': key } : {} }), ctx(id));

describe('GET /internal/services/:id', () => {
  it('needs a valid service key, not a user token', async () => {
    assert.equal((await internal(service.service_id, '')).status, 401);
    assert.equal((await internal(service.service_id, 'wrong-key')).status, 401);
  });

  it('returns the routing fields only: which office, and whether the service and office are active', async () => {
    const response = await internal(service.service_id);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      service_id: service.service_id,
      service_name: 'Transcript of Records',
      is_active: true,
      office_id: registrar.office_id,
      office_code: registrar.office_code,
      office_name: 'Registrar',
      office_is_active: true,
    });
  });

  it('reflects an inactive service, an inactive office, and 404s for an unknown or malformed id', async () => {
    await deactivateService(req('PATCH', `/services/${service.service_id}/deactivate`, { token: superAdmin }), ctx(service.service_id));
    assert.equal((await (await internal(service.service_id)).json()).is_active, false);

    await deactivateOffice(req('PATCH', `/offices/${registrar.office_id}/deactivate`, { token: superAdmin }), ctx(registrar.office_id));
    assert.equal((await (await internal(service.service_id)).json()).office_is_active, false);

    assert.equal((await internal(randomUUID())).status, 404);
    assert.equal((await internal('not-a-uuid')).status, 404);
  });
});
