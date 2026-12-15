import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { createIdentityClient } from '../../operations-service/src/modules/transaction/identity-client.js';
import { GET } from '../src/app/api/internal/accounts/[id]/authorization/route.js';
import { setupTestEnv, seedAccount, req, ctx, OFFICE_B, tokenFor } from './helpers.js';
let env;
before(async () => { env = await setupTestEnv(); });
after(async () => env?.cleanup());
const read = async (id, options = { headers: { 'x-service-key': 'test-service-key-0123456789' } }) => {
  const response = await GET(req('GET', `/internal/accounts/${id}/authorization`, options), ctx(id));
  return { status: response.status, body: await response.json(), headers: response.headers };
};
describe('Operations account authorization interface', () => {
  it('requires the service credential and refuses missing, wrong and user-only credentials', async () => {
    const a = await seedAccount(env.ds);
    for (const options of [{}, { headers: { 'x-service-key': 'wrong' } }, { token: await tokenFor(a) }]) assert.equal((await read(a.accountId, options)).status, 401);
  });
  it('returns current role and office with no personal information; sees changes without a cache', async () => {
    const a = await seedAccount(env.ds);
    let result = await read(a.accountId);
    assert.equal(result.status, 200); assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.deepEqual(Object.keys(result.body).sort(), ['active', 'changed_at', 'office_id', 'role']);
    assert.equal(result.body.active, true);
    await env.ds.query("UPDATE accounts SET role_key='office_head', office_id=$2, updated_at=now() WHERE account_id=$1", [a.accountId, OFFICE_B]);
    result = await read(a.accountId); assert.equal(result.body.role, 'office_head'); assert.equal(result.body.office_id, OFFICE_B);
    const admin = await seedAccount(env.ds, { role: 'super_admin' });
    assert.equal((await read(admin.accountId)).body.office_id, null);
  });
  it('unknown and inactive accounts return active false', async () => {
    assert.deepEqual((await read(randomUUID())).body, { active: false });
    const a = await seedAccount(env.ds, { active: false });
    assert.deepEqual((await read(a.accountId)).body, { active: false });
  });
  it('failed sign-in throttling does not revoke an active account authorization', async () => {
    const account = await seedAccount(env.ds);
    await env.ds.query("INSERT INTO rate_limit_hits (key,count,reset_at) VALUES ($1,5,now()+interval '1 minute')", [`login:email:${account.email.toLowerCase()}`]);
    const result = await read(account.accountId);
    assert.equal(result.status, 200);
    assert.equal(result.body.active, true);
    assert.equal(result.body.role, account.roleKey);
    assert.equal(result.body.office_id, account.officeId);
    assert.deepEqual(Object.keys(result.body).sort(), ['active', 'changed_at', 'office_id', 'role']);
  });
  it('the Operations client accepts Identity responses, observes subsequent changes and fails closed on rejected credentials', async () => {
    const account = await seedAccount(env.ds);
    const fetchImpl = (url, init) => {
      assert.equal(init.cache, 'no-store');
      const id = new URL(url).pathname.split('/').at(-2);
      return GET(new Request(url, init), ctx(id));
    };
    const options = { baseUrl: 'http://identity.test/api', serviceKey: process.env.SERVICE_KEY, fetchImpl };
    const client = createIdentityClient(options);
    const first = await client.authorizationOf(account.accountId);
    assert.equal(first.active, true);
    assert.equal(first.role, account.roleKey);
    assert.equal(first.office_id, account.officeId);
    await env.ds.query("UPDATE accounts SET role_key='office_head', office_id=$2, updated_at=now() WHERE account_id=$1", [account.accountId, OFFICE_B]);
    const changed = await client.authorizationOf(account.accountId);
    assert.equal(changed.role, 'office_head');
    assert.equal(changed.office_id, OFFICE_B);
    await env.ds.query('UPDATE accounts SET is_active=false WHERE account_id=$1', [account.accountId]);
    assert.deepEqual(await client.authorizationOf(account.accountId), { active: false });
    assert.deepEqual(await client.authorizationOf(randomUUID()), { active: false });
    await assert.rejects(
      createIdentityClient({ ...options, serviceKey: 'wrong' }).authorizationOf(account.accountId),
      { status: 503, code: 'ACCOUNT_AUTH_UNAVAILABLE' },
    );
  });
});
