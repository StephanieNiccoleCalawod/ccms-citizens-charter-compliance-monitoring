// S8-52: GET /me lists the extra access a person holds right now, so the screens open what the server will allow. Only for Office Head and Office Staff.
import { strict as assert } from 'node:assert';
import { after, before, describe, it } from 'node:test';
import { ROLES } from 'ccms-shared';
import { GET as meRoute } from '../src/app/api/me/route.js';
import { createRequest, decideRequest, listActiveGrants, listRequests } from '../src/lib/access-requests.js';
import { OFFICE_A, OFFICE_B, req, seedAccount, setupTestEnv, tokenFor } from './helpers.js';

let env;
let ds;
before(async () => {
  env = await setupTestEnv();
  ds = env.ds;
});
after(() => env?.cleanup());

const me = async (account) => (await meRoute(req('GET', '/me', { token: await tokenFor(account) }))).json();
const actor = (account, role) => ({ id: account.accountId, role, officeId: OFFICE_A });
const requestIdOf = async (account, key) => (await ds.query('SELECT request_id FROM access_requests WHERE account_id = $1 AND permission_key = $2', [account.accountId, key]))[0].request_id;

describe('S8-52 /me extra_access', () => {
  it('is empty for a person with no extra access, and for roles that cannot have any', async () => {
    for (const role of [ROLES.OFFICE_STAFF, ROLES.OFFICE_HEAD, ROLES.SUPER_ADMIN, ROLES.EXECUTIVE]) {
      assert.deepEqual((await me(await seedAccount(ds, { role }))).extra_access, [], role);
    }
  });

  it('lists a granted permission with its end date, and drops it once removed', async () => {
    const staff = await seedAccount(ds, { role: ROLES.OFFICE_STAFF, officeId: OFFICE_A });
    const admin = await seedAccount(ds, { role: ROLES.SUPER_ADMIN });
    await createRequest(ds, actor(staff, ROLES.OFFICE_STAFF), { permission_key: 'EXPORT_CSV', reason: 'Monthly report for the Office Head' });
    assert.deepEqual((await me(staff)).extra_access, [], 'a request that is only waiting gives nothing');
    const endsOn = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
    await decideRequest(ds, actor(admin, ROLES.SUPER_ADMIN), await requestIdOf(staff, 'EXPORT_CSV'), { decision: 'GRANT', ends_on: endsOn });
    assert.deepEqual((await me(staff)).extra_access, [{ permission_key: 'EXPORT_CSV', ends_on: endsOn }]);
    await ds.query(`UPDATE account_permission_grants SET status = 'REVOKED' WHERE account_id = $1`, [staff.accountId]);
    assert.deepEqual((await me(staff)).extra_access, []);
  });

  it('does not advertise a grant from an office the account no longer belongs to', async () => {
    const staff = await seedAccount(ds, { role: ROLES.OFFICE_STAFF, officeId: OFFICE_A });
    const admin = await seedAccount(ds, { role: ROLES.SUPER_ADMIN });
    await createRequest(ds, actor(staff, ROLES.OFFICE_STAFF), { permission_key: 'REPORTS_PER_PERSON', reason: 'Prepare the office report' });
    const endsOn = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
    await decideRequest(ds, actor(admin, ROLES.SUPER_ADMIN), await requestIdOf(staff, 'REPORTS_PER_PERSON'), { decision: 'GRANT', ends_on: endsOn });
    await ds.query('UPDATE accounts SET office_id = $2 WHERE account_id = $1', [staff.accountId, OFFICE_B]);
    assert.deepEqual((await me(staff)).extra_access, [], 'a previous-office grant cannot create a frontend/backend mismatch');
  });

  it('the Active access list and the request list show the end date as YYYY-MM-DD, and flag a grant that ends within 7 days', async () => {
    const staff = await seedAccount(ds, { role: ROLES.OFFICE_STAFF, officeId: OFFICE_A });
    const admin = await seedAccount(ds, { role: ROLES.SUPER_ADMIN });
    await createRequest(ds, actor(staff, ROLES.OFFICE_STAFF), { permission_key: 'RECORD_PAST_TRANSACTIONS', reason: 'Covering the counter' });
    const endsOn = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    await decideRequest(ds, actor(admin, ROLES.SUPER_ADMIN), await requestIdOf(staff, 'RECORD_PAST_TRANSACTIONS'), { decision: 'GRANT', ends_on: endsOn });
    const mine = (await listActiveGrants(ds, actor(admin, ROLES.SUPER_ADMIN))).items.find((g) => g.account_id === staff.accountId);
    assert.equal(mine.ends_on, endsOn);
    assert.equal(mine.ends_soon, true);
    const request = (await listRequests(ds, actor(admin, ROLES.SUPER_ADMIN), {})).items.find((r) => r.permission_key === 'RECORD_PAST_TRANSACTIONS' && r.account_id === staff.accountId);
    assert.equal(request.ends_on, endsOn);
  });

  it('REV-02: an old grant for the removed queue permission stays readable, shown by its key, and cannot be requested again', async () => {
    const staff = await seedAccount(ds, { role: ROLES.OFFICE_STAFF, officeId: OFFICE_A });
    const admin = await seedAccount(ds, { role: ROLES.SUPER_ADMIN });
    const endsOn = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
    const requestId = '99999999-9999-4999-8999-999999999991';
    const OLD_KEYS = "('REPORTS_PER_PERSON', 'RECORD_PAST_TRANSACTIONS', 'EXPORT_CSV', 'VIEW_OFFICE_QUEUE')";
    const NEW_KEYS = "('REPORTS_PER_PERSON', 'RECORD_PAST_TRANSACTIONS', 'EXPORT_CSV')";
    const setKeys = async (keys) => {
      await ds.query('ALTER TABLE access_requests DROP CONSTRAINT access_requests_key_ck');
      await ds.query(`ALTER TABLE access_requests ADD CONSTRAINT access_requests_key_ck CHECK (permission_key IN ${keys})`);
      await ds.query('ALTER TABLE account_permission_grants DROP CONSTRAINT account_permission_grants_key_ck');
      await ds.query(`ALTER TABLE account_permission_grants ADD CONSTRAINT account_permission_grants_key_ck CHECK (permission_key IN ${keys})`);
    };
    // A database that has not run the removal migration yet still has the old constraints, and old rows with the removed key.
    await setKeys(OLD_KEYS);
    try {
      await ds.query("INSERT INTO access_requests (request_id, account_id, office_id, permission_key, reason, status, decided_by, decided_at, ends_on) VALUES ($1, $2, $3, 'VIEW_OFFICE_QUEUE', 'Old request', 'GRANTED', $4, now(), $5)", [requestId, staff.accountId, OFFICE_A, admin.accountId, endsOn]);
      await ds.query("INSERT INTO account_permission_grants (grant_id, request_id, account_id, office_id, permission_key, granted_by, ends_on) VALUES ('99999999-9999-4999-8999-999999999992', $1, $2, $3, 'VIEW_OFFICE_QUEUE', $4, $5)", [requestId, staff.accountId, OFFICE_A, admin.accountId, endsOn]);
      const grants = (await listActiveGrants(ds, actor(admin, ROLES.SUPER_ADMIN))).items.filter((g) => g.account_id === staff.accountId);
      assert.equal(grants.length, 1);
      assert.equal(grants[0].permission_label, 'VIEW_OFFICE_QUEUE', 'no label any more: the key is shown');
      await assert.rejects(() => createRequest(ds, actor(staff, ROLES.OFFICE_STAFF), { permission_key: 'VIEW_OFFICE_QUEUE', reason: 'Again' }), (e) => e.status === 400);
    } finally {
      await ds.query("DELETE FROM account_permission_grants WHERE permission_key = 'VIEW_OFFICE_QUEUE'");
      await ds.query("DELETE FROM access_requests WHERE permission_key = 'VIEW_OFFICE_QUEUE'");
      await setKeys(NEW_KEYS);
    }
  });
});
