// REV-06: GET /internal/notification-recipients — who a sending service may email (service key only).
import { strict as assert } from 'node:assert';
import { after, before, describe, it } from 'node:test';
import { NOTICE_TYPE_LIST, ROLES } from 'ccms-shared';
import { PUT as putPreferences } from '../src/app/api/me/notification-preferences/route.js';
import { GET as recipientsRoute } from '../src/app/api/internal/notification-recipients/route.js';
import { OFFICE_A, OFFICE_B, req, seedAccount, setupTestEnv, tokenFor } from './helpers.js';

let env;
before(async () => {
  env = await setupTestEnv();
});
after(async () => env?.cleanup());

const keyed = () => ({ headers: { 'x-service-key': process.env.SERVICE_KEY } });
const ask = async (query, options = keyed()) => {
  const response = await recipientsRoute(req('GET', `/internal/notification-recipients${query}`, options));
  return { status: response.status, cache: response.headers.get('cache-control'), body: await response.json() };
};
const idsOf = (r) => r.body.items.map((item) => item.account_id).sort();
const FIELDS = ['account_id', 'email', 'email_enabled', 'office_id', 'role'];

describe('GET /internal/notification-recipients', () => {
  it('account mode: one active account with exactly the five fields, all ten types on by default, and never cached', async () => {
    const staff = await seedAccount(env.ds, { role: ROLES.OFFICE_STAFF, officeId: OFFICE_A, email: 'staff.one@pup.edu.ph' });
    const r = await ask(`?account_id=${staff.accountId}`);
    assert.equal(r.status, 200);
    assert.equal(r.cache, 'no-store');
    assert.equal(r.body.items.length, 1);
    const [item] = r.body.items;
    assert.deepEqual(Object.keys(item).sort(), FIELDS);
    assert.deepEqual(item, {
      account_id: staff.accountId,
      role: ROLES.OFFICE_STAFF,
      office_id: OFFICE_A,
      email: 'staff.one@pup.edu.ph',
      email_enabled: Object.fromEntries(NOTICE_TYPE_LIST.map((type) => [type, true])),
    });
    const text = JSON.stringify(r.body);
    for (const leak of ['full_name', 'Test User', 'password', 'employee', 'position']) assert.equal(text.includes(leak), false, leak);
  });

  it('account mode: a deactivated, an Executive, an unknown and a malformed id all answer { items: [] }', async () => {
    const inactive = await seedAccount(env.ds, { role: ROLES.OFFICE_HEAD, officeId: OFFICE_A, active: false });
    const executive = await seedAccount(env.ds, { role: ROLES.EXECUTIVE, officeId: null });
    for (const id of [inactive.accountId, executive.accountId, '11111111-1111-4111-8111-111111111111', 'not-a-uuid']) {
      const r = await ask(`?account_id=${id}`);
      assert.equal(r.status, 200, id);
      assert.deepEqual(r.body, { items: [] }, id);
    }
  });

  it('office mode: the active Office Head and Office Staff of that office only; no other office, no Super Admin, no Executive, no deactivated', async () => {
    const office = `?office_id=${OFFICE_B}`;
    const head = await seedAccount(env.ds, { role: ROLES.OFFICE_HEAD, officeId: OFFICE_B });
    const staff = await seedAccount(env.ds, { role: ROLES.OFFICE_STAFF, officeId: OFFICE_B });
    await seedAccount(env.ds, { role: ROLES.OFFICE_STAFF, officeId: OFFICE_B, active: false });
    await seedAccount(env.ds, { role: ROLES.OFFICE_STAFF, officeId: OFFICE_A });
    await seedAccount(env.ds, { role: ROLES.SUPER_ADMIN, officeId: null });
    await seedAccount(env.ds, { role: ROLES.EXECUTIVE, officeId: null });
    const r = await ask(office);
    assert.deepEqual(idsOf(r), [head.accountId, staff.accountId].sort());
    assert.deepEqual(r.body.items.map((item) => item.role), [ROLES.OFFICE_HEAD, ROLES.OFFICE_STAFF], 'Office Head first');
    for (const item of r.body.items) {
      assert.equal(item.office_id, OFFICE_B);
      assert.deepEqual(Object.keys(item).sort(), FIELDS);
    }
  });

  it('office mode: include_super_admin=true adds every active Super Admin (office_id null), =false does not, and an Executive is never added', async () => {
    const admin = await seedAccount(env.ds, { role: ROLES.SUPER_ADMIN, officeId: null });
    await seedAccount(env.ds, { role: ROLES.SUPER_ADMIN, officeId: null, active: false });
    const executive = await seedAccount(env.ds, { role: ROLES.EXECUTIVE, officeId: null });
    const withAdmins = await ask(`?office_id=${OFFICE_A}&include_super_admin=true`);
    assert.ok(idsOf(withAdmins).includes(admin.accountId));
    assert.equal(idsOf(withAdmins).includes(executive.accountId), false);
    const admins = withAdmins.body.items.filter((item) => item.role === ROLES.SUPER_ADMIN);
    assert.ok(admins.length >= 1);
    assert.ok(admins.every((item) => item.office_id === null));
    const without = await ask(`?office_id=${OFFICE_A}&include_super_admin=false`);
    assert.equal(without.body.items.some((item) => item.role === ROLES.SUPER_ADMIN), false);
    const noFlag = await ask(`?office_id=${OFFICE_A}`);
    assert.equal(noFlag.body.items.some((item) => item.role === ROLES.SUPER_ADMIN), false);
  });

  it('office mode: an office with nobody, or a malformed office id, answers { items: [] }', async () => {
    assert.deepEqual((await ask('?office_id=dddddddd-dddd-4ddd-8ddd-dddddddddddd')).body, { items: [] });
    assert.deepEqual((await ask('?office_id=nope')).body, { items: [] });
  });

  it('email_enabled follows the person\'s own saved choice, per type, and only theirs', async () => {
    const off = await seedAccount(env.ds, { role: ROLES.OFFICE_HEAD, officeId: OFFICE_A });
    const on = await seedAccount(env.ds, { role: ROLES.OFFICE_STAFF, officeId: OFFICE_A });
    const saved = await putPreferences(req('PUT', '/me/notification-preferences', { token: await tokenFor(off), body: { email_enabled: { HIGH_RISK: false, COMPLAINT_RESOLVED: false } } }));
    assert.equal(saved.status, 200);
    const a = (await ask(`?account_id=${off.accountId}`)).body.items[0].email_enabled;
    assert.equal(a.HIGH_RISK, false);
    assert.equal(a.COMPLAINT_RESOLVED, false);
    assert.equal(a.OVERDUE, true);
    const b = (await ask(`?account_id=${on.accountId}`)).body.items[0].email_enabled;
    assert.equal(b.HIGH_RISK, true);
    assert.equal(b.COMPLAINT_RESOLVED, true);
    const byOffice = (await ask(`?office_id=${OFFICE_A}`)).body.items.find((item) => item.account_id === off.accountId);
    assert.equal(byOffice.email_enabled.HIGH_RISK, false);
  });

  it('a blank address is answered as null so the sender can record NO_EMAIL', async () => {
    const staff = await seedAccount(env.ds, { role: ROLES.OFFICE_STAFF, officeId: OFFICE_A, email: '   ' });
    assert.equal((await ask(`?account_id=${staff.accountId}`)).body.items[0].email, null);
  });

  it('a person moved to another office or deactivated drops out of the old office on the next ask', async () => {
    const staff = await seedAccount(env.ds, { role: ROLES.OFFICE_STAFF, officeId: OFFICE_B });
    assert.ok(idsOf(await ask(`?office_id=${OFFICE_B}`)).includes(staff.accountId));
    await env.ds.query('UPDATE accounts SET office_id = $2 WHERE account_id = $1', [staff.accountId, OFFICE_A]);
    assert.equal(idsOf(await ask(`?office_id=${OFFICE_B}`)).includes(staff.accountId), false);
    await env.ds.query('UPDATE accounts SET is_active = false WHERE account_id = $1', [staff.accountId]);
    assert.deepEqual((await ask(`?account_id=${staff.accountId}`)).body, { items: [] });
  });

  it('all_offices mode: the active Office Head and Office Staff of every office (for a campus-wide notice); Super Admins only when asked; never an Executive or a deactivated account', async () => {
    const a = await seedAccount(env.ds, { role: ROLES.OFFICE_HEAD, officeId: OFFICE_A });
    const b = await seedAccount(env.ds, { role: ROLES.OFFICE_STAFF, officeId: OFFICE_B });
    const gone = await seedAccount(env.ds, { role: ROLES.OFFICE_STAFF, officeId: OFFICE_B, active: false });
    const admin = await seedAccount(env.ds, { role: ROLES.SUPER_ADMIN, officeId: null });
    const executive = await seedAccount(env.ds, { role: ROLES.EXECUTIVE, officeId: null });
    const all = await ask('?all_offices=true');
    assert.equal(all.status, 200);
    assert.equal(all.cache, 'no-store');
    assert.ok(idsOf(all).includes(a.accountId) && idsOf(all).includes(b.accountId));
    for (const id of [gone.accountId, admin.accountId, executive.accountId]) assert.equal(idsOf(all).includes(id), false);
    assert.ok(all.body.items.every((item) => item.office_id && Object.keys(item).sort().join() === FIELDS.join()));
    const withAdmins = await ask('?all_offices=true&include_super_admin=true');
    assert.ok(idsOf(withAdmins).includes(admin.accountId));
    assert.equal(idsOf(withAdmins).includes(executive.accountId), false);
  });

  it('exactly one mode: two modes, none, a bad flag, a bad all_offices, or the flag on account mode is 400', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    for (const query of ['', `?account_id=${id}&office_id=${id}`, `?office_id=${id}&all_offices=true`, '?all_offices=false', '?all_offices=yes', `?office_id=${id}&include_super_admin=yes`, `?account_id=${id}&include_super_admin=true`]) {
      const r = await ask(query);
      assert.equal(r.status, 400, query);
      assert.equal(Object.hasOwn(r.body, 'items'), false, query);
    }
  });

  it('needs the service key: none, a wrong one, or only a user token is 401 and answers no address', async () => {
    const staff = await seedAccount(env.ds, { role: ROLES.OFFICE_STAFF, officeId: OFFICE_A });
    const token = await tokenFor(staff);
    for (const options of [{}, { headers: { 'x-service-key': 'wrong-key' } }, { token }]) {
      const r = await ask(`?account_id=${staff.accountId}`, options);
      assert.equal(r.status, 401);
      assert.equal(Object.hasOwn(r.body, 'items'), false);
      assert.equal(JSON.stringify(r.body).includes('@'), false);
    }
  });

  it('the route stays off the gateway: /api/internal is a blocked prefix', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('../../api-gateway/src/lib/routes.js', import.meta.url), 'utf8').toString();
    assert.match(source, /BLOCKED_PREFIXES[^\n]*\/api\/internal/);
  });
});
