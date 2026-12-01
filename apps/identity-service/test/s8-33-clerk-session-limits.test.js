import { strict as assert } from 'node:assert';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { SignJWT, exportSPKI, generateKeyPair } from 'jose';
import { ROLES } from 'ccms-shared';
import { PUT as linkRoute } from '../src/app/api/accounts/[id]/clerk-link/route.js';
import { POST as exchangeRoute, setExchangeLimiter } from '../src/app/api/auth/clerk/exchange/route.js';
import { clerkSessionKey } from '../src/lib/clerk-session-limits.js';
import { ctx, req, seedAccount, setupTestEnv, tokenFor } from './helpers.js';

// S8-33 for Clerk sign-in: per-role idle and absolute limits on one Clerk session (its `sid`). Off unless SESSION_POLICY_ENABLED=true.
const ISSUER = 'https://example-instance-0000.clerk.accounts.dev';
const ORIGIN = 'http://localhost:3000';
let env;
let ds;
let key;
let seq = 0;

before(async () => {
  env = await setupTestEnv();
  ds = env.ds;
  key = await generateKeyPair('RS256', { extractable: true });
});
after(() => env?.cleanup());
beforeEach(async () => {
  process.env.CLERK_AUTH_ENABLED = 'true';
  process.env.CLERK_ISSUER = ISSUER;
  process.env.CLERK_JWT_KEY = (await exportSPKI(key.publicKey)).replace(/\n/g, '\\n');
  process.env.CLERK_AUTHORIZED_PARTIES = ORIGIN;
  setExchangeLimiter({ check: async () => ({ allowed: true, retryAfterSeconds: 0 }) });
});
afterEach(async () => {
  for (const name of ['CLERK_AUTH_ENABLED', 'CLERK_ISSUER', 'CLERK_JWT_KEY', 'CLERK_AUTHORIZED_PARTIES', 'SESSION_POLICY_ENABLED', 'SESSION_POLICY_OVERRIDES']) delete process.env[name];
  setExchangeLimiter(null);
  await ds.query('DELETE FROM account_clerk_links');
  await ds.query('DELETE FROM clerk_access_requests');
  await ds.query("DELETE FROM refresh_tokens WHERE token_hash LIKE 'clerk-session:%'");
});

const clerkToken = (sub, sid) => new SignJWT({ azp: ORIGIN, sid, v: 2, email: 'person@example.test' })
  .setProtectedHeader({ alg: 'RS256', kid: 'ins_test' }).setIssuer(ISSUER).setIssuedAt().setExpirationTime('60s').setSubject(sub).sign(key.privateKey);
const exchange = async (sub, sid) => exchangeRoute(req('POST', '/auth/clerk/exchange', { token: await clerkToken(sub, sid) }));
const codeOf = async (response) => (await response.json()).error?.code;
const rowOf = async (sid) => (await ds.query('SELECT * FROM refresh_tokens WHERE token_hash = $1', [clerkSessionKey(ISSUER, sid)]))[0];

async function linkedPerson(role = ROLES.OFFICE_STAFF) {
  seq += 1;
  const admin = await seedAccount(ds, { role: ROLES.SUPER_ADMIN });
  const account = await seedAccount(ds, { role });
  const sub = `user_sl${Date.now()}${seq}`;
  await exchange(sub, `sess_first${seq}`); // recorded as pending, then bound by the Super Admin
  const linked = await linkRoute(req('PUT', `/accounts/${account.accountId}/clerk-link`, { token: await tokenFor(admin), body: { clerk_user_id: sub } }), ctx(account.accountId));
  assert.equal(linked.status, 200);
  return { account, sub, sid: `sess_limit${seq}` };
}
const ageIdle = (sid, minutes) => ds.query('UPDATE refresh_tokens SET created_at = now() - make_interval(mins => $2) WHERE token_hash = $1', [clerkSessionKey(ISSUER, sid), minutes]);
const ageStart = (sid, minutes) => ds.query('UPDATE refresh_tokens SET expires_at = now() + make_interval(mins => $2) WHERE token_hash = $1', [clerkSessionKey(ISSUER, sid), -minutes]);

describe('S8-33 Clerk session limits', () => {
  it('switch off (default): nothing is stored and a session never runs out', async () => {
    const { sub, sid } = await linkedPerson();
    assert.equal((await exchange(sub, sid)).status, 200);
    assert.equal(await rowOf(sid), undefined);
  });

  it('switch on: the first exchange stores the session with the role\'s absolute limit and signs in', async () => {
    process.env.SESSION_POLICY_ENABLED = 'true';
    const { sub, sid } = await linkedPerson(ROLES.OFFICE_STAFF);
    const res = await exchange(sub, sid);
    assert.equal(res.status, 200);
    const row = await rowOf(sid);
    assert.ok(row);
    const hours = (new Date(row.expires_at) - Date.now()) / 3_600_000;
    assert.ok(hours > 7.9 && hours <= 8, `Office Staff absolute limit is 8 hours, got ${hours}`);
  });

  it('switch on: the absolute limit is per role (Super Admin 4 hours)', async () => {
    process.env.SESSION_POLICY_ENABLED = 'true';
    const { sub, sid } = await linkedPerson(ROLES.SUPER_ADMIN);
    assert.equal((await exchange(sub, sid)).status, 200);
    const hours = (new Date((await rowOf(sid)).expires_at) - Date.now()) / 3_600_000;
    assert.ok(hours > 3.9 && hours <= 4, `got ${hours}`);
  });

  it('an exchange inside the idle limit keeps the session going and does not extend the absolute end', async () => {
    process.env.SESSION_POLICY_ENABLED = 'true';
    const { sub, sid } = await linkedPerson();
    await exchange(sub, sid);
    const end = (await rowOf(sid)).expires_at;
    await ageIdle(sid, 20); // Office Staff idle limit is 30 minutes
    assert.equal((await exchange(sub, sid)).status, 200);
    const row = await rowOf(sid);
    assert.equal(new Date(row.expires_at).getTime(), new Date(end).getTime());
    assert.ok(Date.now() - new Date(row.created_at).getTime() < 5_000, 'the idle clock restarted');
  });

  it('idle longer than the role\'s limit: 401 SESSION_IDLE_TIMEOUT, then the same Clerk session stays refused', async () => {
    process.env.SESSION_POLICY_ENABLED = 'true';
    const { sub, sid } = await linkedPerson();
    await exchange(sub, sid);
    await ageIdle(sid, 31);
    const late = await exchange(sub, sid);
    assert.equal(late.status, 401);
    assert.equal(await codeOf(late), 'SESSION_IDLE_TIMEOUT');
    assert.ok((await rowOf(sid)).revoked_at, 'the refusal is kept');
    assert.equal(await codeOf(await exchange(sub, sid)), 'SESSION_ENDED');
  });

  it('past the absolute limit: 401 SESSION_TIME_LIMIT even when the person was active', async () => {
    process.env.SESSION_POLICY_ENABLED = 'true';
    const { sub, sid } = await linkedPerson();
    await exchange(sub, sid);
    await ageStart(sid, 1);
    const res = await exchange(sub, sid);
    assert.equal(res.status, 401);
    assert.equal(await codeOf(res), 'SESSION_TIME_LIMIT');
  });

  it('a new Clerk session (a new sid) of the same person signs in again', async () => {
    process.env.SESSION_POLICY_ENABLED = 'true';
    const { sub, sid } = await linkedPerson();
    await exchange(sub, sid);
    await ageIdle(sid, 31);
    assert.equal((await exchange(sub, sid)).status, 401);
    assert.equal((await exchange(sub, `${sid}_new`)).status, 200);
  });

  it('the limit of the role is used: Super Admin is idle after 15 minutes, Office Staff is not', async () => {
    process.env.SESSION_POLICY_ENABLED = 'true';
    const admin = await linkedPerson(ROLES.SUPER_ADMIN);
    const staff = await linkedPerson(ROLES.OFFICE_STAFF);
    for (const person of [admin, staff]) await exchange(person.sub, person.sid);
    await ageIdle(admin.sid, 16);
    await ageIdle(staff.sid, 16);
    assert.equal((await exchange(admin.sub, admin.sid)).status, 401);
    assert.equal((await exchange(staff.sub, staff.sid)).status, 200);
  });

  it('two exchanges of a new session at the same moment store one row', async () => {
    process.env.SESSION_POLICY_ENABLED = 'true';
    const { sub, sid } = await linkedPerson();
    const results = await Promise.all([exchange(sub, sid), exchange(sub, sid), exchange(sub, sid)]);
    assert.deepEqual(results.map((r) => r.status), [200, 200, 200]);
    const [{ n }] = await ds.query('SELECT count(*)::int AS n FROM refresh_tokens WHERE token_hash = $1', [clerkSessionKey(ISSUER, sid)]);
    assert.equal(n, 1);
  });

  it('a session row can never be used as a password refresh token', async () => {
    process.env.SESSION_POLICY_ENABLED = 'true';
    const { sub, sid } = await linkedPerson();
    await exchange(sub, sid);
    assert.match(clerkSessionKey(ISSUER, sid), /^clerk-session:[0-9a-f]{64}$/);
    assert.doesNotMatch(clerkSessionKey(ISSUER, sid), /^[0-9a-f]{64}$/);
  });

  it('a deactivated account and an unknown person are still refused the same way, before any session is stored', async () => {
    process.env.SESSION_POLICY_ENABLED = 'true';
    const { account, sub, sid } = await linkedPerson();
    await ds.query('UPDATE accounts SET is_active = false WHERE account_id = $1', [account.accountId]);
    assert.equal(await codeOf(await exchange(sub, sid)), 'ACCOUNT_INACTIVE');
    assert.equal(await rowOf(sid), undefined);
    assert.equal(await codeOf(await exchange('user_nobody1', 'sess_x')), 'CCMS_ACCESS_PENDING');
  });
});
