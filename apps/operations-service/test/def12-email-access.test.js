import { strict as assert } from 'node:assert';
import { after, before, beforeEach, describe, it } from 'node:test';
import { POST, GET } from '../src/app/api/transactions/route.js';
import { GET as detail } from '../src/app/api/transactions/[id]/route.js';
import { SERVICE_A, USERS, call, ctx, insertTransaction, req, resetData, seedCoreServices, setupTestEnv, tokens } from './helpers.js';

describe('DEF-12 stored choice and contact access', () => {
  let env;
  before(async () => { env = await setupTestEnv(); seedCoreServices(env.core); });
  after(async () => env?.teardown());
  beforeEach(async () => { env.core.reset(); await resetData(env.ds); });
  const start = (over) => call(POST, req('POST', '/transactions', { token: tokens.officeStaffA,
    body: { service_id: SERVICE_A, client_type: 'EXTERNAL', requirements_confirmed: true, ...over } }));
  const read = (id, token) => call(detail, req('GET', `/transactions/${id}`, { token }), ctx(id));

  it('rejects a missing choice before writes and stores true for has email', async () => {
    assert.equal((await start({ client_email: 'private@example.test' })).status, 400);
    assert.equal((await env.ds.query('SELECT count(*)::int AS n FROM transactions'))[0].n, 0);
    const r = await start({ client_has_no_email: false, client_email: ' private@example.test ' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.client_has_email, true);
    assert.equal(r.body.client_email, 'private@example.test');
    const [stored] = await env.ds.query('SELECT client_has_email FROM transactions');
    assert.equal(stored.client_has_email, true);
  });

  it('stores false for no email and queues no acknowledgement, including a registry match with an address', async () => {
    const { randomUUID } = await import('node:crypto');
    const importId = randomUUID();
    await env.ds.query('INSERT INTO registry_imports (import_id, rows, added, updated, unchanged) VALUES ($1,1,1,0,0)', [importId]);
    await env.ds.query(`INSERT INTO registry_people (student_number, full_name, program, year_level, status, valid_until, email, last_import_id)
      VALUES ('2023-00999-QC-0', 'Synthetic client', 'BSIT', 2, 'ENROLLED', '2099-12-31', 'registry@example.test', $1)`, [importId]);
    const r = await start({ client_type: 'STUDENT', client_has_no_email: true, registry_student_number: '2023-00999-QC-0' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.registry_status, 'MATCHED');
    assert.equal(r.body.client_has_email, false);
    assert.equal(r.body.client_email, null);
    const [stored] = await env.ds.query('SELECT client_email, client_has_email FROM transactions');
    assert.deepEqual(stored, { client_email: null, client_has_email: false });
    assert.equal((await env.ds.query('SELECT count(*)::int AS n FROM transaction_emails'))[0].n, 0);
  });

  it('keeps legacy no-email rows readable and their choice unknown', async () => {
    const tx = await insertTransaction(env.ds, { started_by: USERS.staffA });
    const r = await read(tx.transaction_id, tokens.officeStaffA);
    assert.equal(r.status, 200);
    assert.equal(r.body.client_email, null);
    assert.equal(r.body.client_has_email, null);
  });

  it('enforces role and office scope; no list or Executive response carries contact fields', async () => {
    const r = await start({ client_has_no_email: false, client_email: 'private@example.test' });
    for (const token of [tokens.superAdmin, tokens.officeHeadA, tokens.officeStaffA]) {
      assert.equal((await read(r.body.transaction_id, token)).body.client_email, 'private@example.test');
    }
    for (const token of [tokens.officeHeadB, tokens.officeStaffB, tokens.officeStaffA2]) {
      assert.equal((await read(r.body.transaction_id, token)).status, 403);
    }
    const executive = await read(r.body.transaction_id, tokens.executive);
    assert.equal(executive.status, 200);
    for (const key of ['client_email', 'client_has_email']) assert.equal(key in executive.body, false);
    for (const token of [tokens.superAdmin, tokens.officeHeadA, tokens.officeStaffA, tokens.executive]) {
      const list = await call(GET, req('GET', '/transactions', { token }));
      assert.equal(list.status, 200);
      for (const row of list.body.items) for (const key of ['client_email', 'client_has_email']) assert.equal(key in row, false);
    }
    const audits = await env.ds.query('SELECT payload FROM audit_outbox');
    const analytics = await env.ds.query('SELECT payload FROM analytics_outbox');
    for (const value of [audits, analytics]) assert.equal(JSON.stringify(value).includes('private@example.test'), false);
  });
});
