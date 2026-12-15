import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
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
  it('unknown, inactive and login-locked accounts all return active false', async () => {
    assert.deepEqual((await read(randomUUID())).body, { active: false });
    const a = await seedAccount(env.ds, { active: false });
    assert.deepEqual((await read(a.accountId)).body, { active: false });
    const locked = await seedAccount(env.ds);
    await env.ds.query("INSERT INTO rate_limit_hits (key,count,reset_at) VALUES ($1,5,now()+interval '1 minute')", [`login:email:${locked.email.toLowerCase()}`]);
    assert.deepEqual((await read(locked.accountId)).body, { active: false });
  });
});
