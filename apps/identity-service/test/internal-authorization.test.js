// REV-04 S2: the service-key check Operations makes before a transaction-related write.
import { strict as assert } from 'node:assert';
import { after, before, describe, it } from 'node:test';
import { ROLES } from 'ccms-shared';
import { GET as authorizationRoute } from '../src/app/api/internal/accounts/[id]/authorization/route.js';
import { Account } from '../src/lib/entities/index.js';
import { OFFICE_A, OFFICE_B, ctx, req, seedAccount, setupTestEnv, tokenFor } from './helpers.js';

let env;
before(async () => {
  env = await setupTestEnv();
});
after(async () => env?.cleanup());

const keyed = () => ({ headers: { 'x-service-key': process.env.SERVICE_KEY } });
const ask = async (id, options = keyed()) => {
  const response = await authorizationRoute(req('GET', `/internal/accounts/${id}/authorization`, options), ctx(id));
  return { status: response.status, cache: response.headers.get('cache-control'), body: await response.json() };
};

describe('GET /internal/accounts/:id/authorization', () => {
  it('an active account answers its current role and office and the time of its last change, and nothing else', async () => {
    const staff = await seedAccount(env.ds, { role: ROLES.OFFICE_STAFF, officeId: OFFICE_A });
    const r = await ask(staff.accountId);
    assert.equal(r.status, 200);
    assert.equal(r.cache, 'no-store');
    assert.deepEqual(Object.keys(r.body).sort(), ['active', 'changed_at', 'office_id', 'role']);
    assert.equal(r.body.active, true);
    assert.equal(r.body.role, ROLES.OFFICE_STAFF);
    assert.equal(r.body.office_id, OFFICE_A);
    assert.match(r.body.changed_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    assert.equal(JSON.stringify(r.body).includes('@'), false, 'no email');
  });

  it('a valid null office (Super Admin, Executive) is answered as null, still active', async () => {
    for (const role of [ROLES.SUPER_ADMIN, ROLES.EXECUTIVE]) {
      const account = await seedAccount(env.ds, { role, officeId: null });
      const r = await ask(account.accountId);
      assert.equal(r.body.active, true, role);
      assert.equal(r.body.role, role);
      assert.equal(r.body.office_id, null, role);
    }
  });

  it('a deactivated, an unknown and a malformed id all answer 200 { active: false } and nothing else', async () => {
    const inactive = await seedAccount(env.ds, { role: ROLES.OFFICE_STAFF, officeId: OFFICE_A, active: false });
    for (const id of [inactive.accountId, '11111111-1111-4111-8111-111111111111', 'not-a-uuid']) {
      const r = await ask(id);
      assert.equal(r.status, 200, id);
      assert.equal(r.cache, 'no-store');
      assert.deepEqual(r.body, { active: false }, id);
    }
  });

  it('shows a role change, an office change and a deactivation on the next ask, and moves changed_at forward', async () => {
    const staff = await seedAccount(env.ds, { role: ROLES.OFFICE_STAFF, officeId: OFFICE_A });
    const before1 = await ask(staff.accountId);
    await new Promise((resolve) => setTimeout(resolve, 20));
    // The account service changes accounts through the repository (updateAccount, setAccountActive), which moves updated_at.
    await env.ds.getRepository(Account).update({ accountId: staff.accountId }, { officeId: OFFICE_B });
    const moved = await ask(staff.accountId);
    assert.equal(moved.body.office_id, OFFICE_B);
    assert.ok(Date.parse(moved.body.changed_at) > Date.parse(before1.body.changed_at), 'changed_at moves forward');
    await env.ds.getRepository(Account).update({ accountId: staff.accountId }, { roleKey: ROLES.OFFICE_HEAD });
    assert.equal((await ask(staff.accountId)).body.role, ROLES.OFFICE_HEAD);
    await env.ds.getRepository(Account).update({ accountId: staff.accountId }, { isActive: false });
    assert.deepEqual((await ask(staff.accountId)).body, { active: false });
  });

  it('needs the service key: none, a wrong one, or only a user token is 401 and answers nothing about the account', async () => {
    const staff = await seedAccount(env.ds, { role: ROLES.OFFICE_STAFF, officeId: OFFICE_A });
    const token = await tokenFor(staff);
    for (const options of [{}, { headers: { 'x-service-key': 'wrong-key' } }, { token }]) {
      const r = await ask(staff.accountId, options);
      assert.equal(r.status, 401);
      assert.equal(Object.hasOwn(r.body, 'role'), false);
      assert.equal(Object.hasOwn(r.body, 'active'), false);
    }
  });
});
