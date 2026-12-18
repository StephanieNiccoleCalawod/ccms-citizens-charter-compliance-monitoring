// REV-06: GET and PUT /me/notification-preferences — each person's email choice per notice type (missing row = on).
import { strict as assert } from 'node:assert';
import { after, before, describe, it } from 'node:test';
import { NOTICE_TYPE_LIST, ROLES } from 'ccms-shared';
import { GET as getRoute, PUT as putRoute } from '../src/app/api/me/notification-preferences/route.js';
import { OFFICE_A, req, seedAccount, setupTestEnv, tokenFor } from './helpers.js';

let env;
before(async () => {
  env = await setupTestEnv();
});
after(async () => env?.cleanup());

const get = async (account) => {
  const response = await getRoute(req('GET', '/me/notification-preferences', { token: await tokenFor(account) }));
  return { status: response.status, cache: response.headers.get('cache-control'), body: await response.json() };
};
const put = async (account, body) => {
  const response = await putRoute(req('PUT', '/me/notification-preferences', { token: await tokenFor(account), body }));
  return { status: response.status, body: await response.json() };
};
const allOn = () => Object.fromEntries(NOTICE_TYPE_LIST.map((type) => [type, true]));

describe('/me/notification-preferences', () => {
  it('a person who never saved anything has all ten types on, and no row is written by reading', async () => {
    const staff = await seedAccount(env.ds, { role: ROLES.OFFICE_STAFF, officeId: OFFICE_A });
    const r = await get(staff);
    assert.equal(r.status, 200);
    assert.equal(r.cache, 'no-store');
    assert.deepEqual(r.body, { email_enabled: allOn() });
    const [{ n }] = await env.ds.query('SELECT count(*)::int AS n FROM notification_preferences WHERE account_id = $1', [staff.accountId]);
    assert.equal(n, 0);
  });

  it('switching one type off changes only that type; switching it back on restores it; the other types never move', async () => {
    const head = await seedAccount(env.ds, { role: ROLES.OFFICE_HEAD, officeId: OFFICE_A });
    const off = await put(head, { email_enabled: { HIGH_RISK: false } });
    assert.equal(off.status, 200);
    assert.deepEqual(off.body.email_enabled, { ...allOn(), HIGH_RISK: false });
    assert.deepEqual((await get(head)).body.email_enabled, { ...allOn(), HIGH_RISK: false });
    const more = await put(head, { email_enabled: { OVERDUE: false, HIGH_RISK: true } });
    assert.deepEqual(more.body.email_enabled, { ...allOn(), OVERDUE: false });
    const [{ n }] = await env.ds.query('SELECT count(*)::int AS n FROM notification_preferences WHERE account_id = $1', [head.accountId]);
    assert.equal(n, 2, 'one row per type ever saved, never a duplicate');
  });

  it('one person\'s choice never shows for another', async () => {
    const a = await seedAccount(env.ds, { role: ROLES.OFFICE_STAFF, officeId: OFFICE_A });
    const b = await seedAccount(env.ds, { role: ROLES.OFFICE_STAFF, officeId: OFFICE_A });
    await put(a, { email_enabled: { COMPLAINT_RESOLVED: false } });
    assert.equal((await get(b)).body.email_enabled.COMPLAINT_RESOLVED, true);
    assert.equal((await get(a)).body.email_enabled.COMPLAINT_RESOLVED, false);
  });

  it('a Super Admin can set theirs too', async () => {
    const admin = await seedAccount(env.ds, { role: ROLES.SUPER_ADMIN, officeId: null });
    assert.equal((await put(admin, { email_enabled: { BUSY_DAY: false } })).body.email_enabled.BUSY_DAY, false);
  });

  it('refuses bad bodies with 400 and saves nothing: unknown type, the bell name DEADLINE, non-boolean, empty, array, extra field', async () => {
    const staff = await seedAccount(env.ds, { role: ROLES.OFFICE_STAFF, officeId: OFFICE_A });
    const bodies = [
      { email_enabled: { NOPE: false } },
      { email_enabled: { DEADLINE: false } },
      { email_enabled: { OVERDUE: 'no' } },
      { email_enabled: { OVERDUE: 0 } },
      { email_enabled: {} },
      { email_enabled: [] },
      { email_enabled: null },
      {},
      { email_enabled: { OVERDUE: false }, role: 'super_admin' },
      { email_enabled: { OVERDUE: false, BAD: true } },
    ];
    for (const body of bodies) {
      const r = await put(staff, body);
      assert.equal(r.status, 400, JSON.stringify(body));
    }
    const [{ n }] = await env.ds.query('SELECT count(*)::int AS n FROM notification_preferences WHERE account_id = $1', [staff.accountId]);
    assert.equal(n, 0);
  });

  it('the Executive has nothing to set (403), and a request without a token is 401', async () => {
    const executive = await seedAccount(env.ds, { role: ROLES.EXECUTIVE, officeId: null });
    assert.equal((await get(executive)).status, 403);
    assert.equal((await put(executive, { email_enabled: { OVERDUE: false } })).status, 403);
    const none = await getRoute(req('GET', '/me/notification-preferences'));
    assert.equal(none.status, 401);
  });
});
