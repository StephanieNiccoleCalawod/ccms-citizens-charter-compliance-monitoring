import { strict as assert } from 'node:assert';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { SignJWT, exportSPKI, generateKeyPair } from 'jose';
import { ROLES } from 'ccms-shared';
import { PATCH as deactivateRoute } from '../src/app/api/accounts/[id]/deactivate/route.js';
import { PUT as updateRoute } from '../src/app/api/accounts/[id]/route.js';
import { POST as createRoute } from '../src/app/api/accounts/route.js';
import { POST as loginRoute, setLoginLimiter } from '../src/app/api/auth/login/route.js';
import { NO_PASSWORD_MARKER } from '../src/lib/accounts.js';
import { DELETE as unlinkRoute, PUT as linkRoute } from '../src/app/api/accounts/[id]/clerk-link/route.js';
import { POST as exchangeRoute, setExchangeLimiter } from '../src/app/api/auth/clerk/exchange/route.js';
import { GET as linksRoute } from '../src/app/api/clerk-access/links/route.js';
import { DELETE as dismissRoute } from '../src/app/api/clerk-access/requests/[id]/route.js';
import { GET as requestsRoute } from '../src/app/api/clerk-access/requests/route.js';
import { GET as meRoute } from '../src/app/api/me/route.js';
import { clerkSettings } from '../src/lib/clerk.js';
import { setDirectoryFetch } from '../src/lib/clerk-directory.js';
import { GET as matchRoute } from '../src/app/api/accounts/[id]/clerk-match/route.js';
import { OFFICE_A, ctx, outboxEvents, req, seedAccount, setupTestEnv, tokenFor } from './helpers.js';

// Clerk sign-in (Landas 1). Tokens are minted here with a throwaway RSA key that stands in for the Clerk instance key.
const ISSUER = 'https://example-instance-0000.clerk.accounts.dev';
const ORIGIN = 'http://localhost:3000';

let env;
let ds;
let key;
let otherKey;
const CLERK_ENV = ['CLERK_AUTH_ENABLED', 'CLERK_ISSUER', 'CLERK_JWT_KEY', 'CLERK_AUTHORIZED_PARTIES', 'CLERK_ALLOW_IMPERSONATION', 'CLERK_EMAIL_CLAIM'];

before(async () => {
  env = await setupTestEnv();
  ds = env.ds;
  key = await generateKeyPair('RS256', { extractable: true });
  otherKey = await generateKeyPair('RS256', { extractable: true });
});
after(() => env?.cleanup());

beforeEach(async () => {
  process.env.CLERK_AUTH_ENABLED = 'true';
  process.env.CLERK_ISSUER = ISSUER;
  process.env.CLERK_JWT_KEY = (await exportSPKI(key.publicKey)).replace(/\n/g, '\\n'); // as stored in a .env file
  process.env.CLERK_AUTHORIZED_PARTIES = `${ORIGIN}, https://cms.example.test`;
  delete process.env.CLERK_ALLOW_IMPERSONATION;
  delete process.env.CLERK_EMAIL_CLAIM;
  setExchangeLimiter({ check: async () => ({ allowed: true, retryAfterSeconds: 0 }) });
});
afterEach(async () => {
  for (const name of CLERK_ENV) delete process.env[name];
  setExchangeLimiter(null);
  await ds.query('DELETE FROM account_clerk_links');
  await ds.query('DELETE FROM clerk_access_requests');
});

let seq = 0;
const newSubject = () => `user_test${Date.now()}${(seq += 1)}`;

async function clerkToken(overrides = {}, { signWith = key.privateKey, alg = 'RS256', expiresIn = '60s' } = {}) {
  const claims = { azp: ORIGIN, sid: 'sess_test123', v: 2, email: 'person@example.test', ...overrides };
  for (const [name, value] of Object.entries(claims)) if (value === undefined) delete claims[name];
  const jwt = new SignJWT(claims).setProtectedHeader({ alg, kid: 'ins_test' }).setIssuer(overrides.iss ?? ISSUER).setIssuedAt();
  if (expiresIn) jwt.setExpirationTime(expiresIn);
  if (overrides.sub !== null) jwt.setSubject(overrides.sub ?? newSubject());
  return jwt.sign(signWith);
}

const exchange = (token) => exchangeRoute(req('POST', '/auth/clerk/exchange', { token }));
const codeOf = async (response) => (await response.json()).error?.code;
const admin = async () => {
  const account = await seedAccount(ds, { role: ROLES.SUPER_ADMIN });
  return { account, token: await tokenFor(account) };
};
/** A person signs in with Clerk once (pending request), then a Super Admin binds them to `account`. */
async function signInAndLink(account, adminToken, claims = {}) {
  const sub = claims.sub ?? newSubject();
  assert.equal((await exchange(await clerkToken({ ...claims, sub }))).status, 403);
  const res = await linkRoute(req('PUT', `/accounts/${account.accountId}/clerk-link`, { token: adminToken, body: { clerk_user_id: sub } }), ctx(account.accountId));
  assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
  return sub;
}

describe('Clerk sign-in: Flow B (find an existing Clerk login by the account email)', () => {
  // A stand-in for the Clerk Backend API: no network, no real key.
  let clerkUsers;
  let calls;
  const fakeUser = (id, email, { verified = true, first = 'Ana', last = 'Cruz', banned = false } = {}) => ({
    id,
    first_name: first,
    last_name: last,
    banned,
    locked: false,
    email_addresses: [{ email_address: email, verification: { status: verified ? 'verified' : 'unverified' } }],
  });
  beforeEach(() => {
    process.env.CLERK_DIRECTORY_ENABLED = 'true';
    process.env.CLERK_SECRET_KEY = 'sk_test_fake_for_tests_only';
    clerkUsers = [];
    calls = [];
    setDirectoryFetch(async (url, init) => {
      calls.push({ url: String(url), auth: init?.headers?.authorization });
      const u = new URL(url);
      if (u.pathname === '/v1/users') {
        const wanted = (u.searchParams.get('email_address') ?? '').toLowerCase();
        const found = clerkUsers.filter((x) => x.email_addresses.some((a) => a.email_address.toLowerCase() === wanted));
        return new Response(JSON.stringify(found), { status: 200 });
      }
      const id = decodeURIComponent(u.pathname.split('/').pop());
      const user = clerkUsers.find((x) => x.id === id);
      return user ? new Response(JSON.stringify(user), { status: 200 }) : new Response('{}', { status: 404 });
    });
  });
  afterEach(() => {
    delete process.env.CLERK_DIRECTORY_ENABLED;
    delete process.env.CLERK_SECRET_KEY;
    setDirectoryFetch(null);
  });

  const match = (token, account) => matchRoute(req('GET', `/accounts/${account.accountId}/clerk-match`, { token }), ctx(account.accountId));
  const linkVia = (token, account, clerkUserId) =>
    linkRoute(req('PUT', `/accounts/${account.accountId}/clerk-link`, { token, body: { clerk_user_id: clerkUserId, via: 'directory' } }), ctx(account.accountId));

  it('finds the person by the account email only (one exact address, sent with the key on the server)', async () => {
    const { token } = await admin();
    const staff = await seedAccount(ds, { email: 'Ana.Cruz@example.test' });
    clerkUsers.push(fakeUser('user_ana1', 'ana.cruz@example.test'), fakeUser('user_other1', 'someone@example.test'));
    const res = await match(token, staff);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body.matches.map((m) => [m.clerk_user_id, m.email, m.name, m.already_linked]), [['user_ana1', 'ana.cruz@example.test', 'Ana Cruz', false]]);
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /\/v1\/users\?email_address=ana\.cruz%40example\.test&limit=10$/);
    assert.equal(calls[0].auth, 'Bearer sk_test_fake_for_tests_only');
    assert.ok(!JSON.stringify(body).includes('sk_test'), 'the key never leaves the server');
  });

  it('ignores Clerk logins whose matching email is not verified', async () => {
    const { token } = await admin();
    const staff = await seedAccount(ds, { email: 'unverified@example.test' });
    clerkUsers.push(fakeUser('user_unv1', 'unverified@example.test', { verified: false }));
    assert.deepEqual((await (await match(token, staff)).json()).matches, []);
  });

  it('binds the account to the confirmed person without a first sign-in, by Clerk user ID, and audits it as directory', async () => {
    const { token } = await admin();
    const staff = await seedAccount(ds, { role: ROLES.OFFICE_HEAD, email: 'head.b@example.test' });
    clerkUsers.push(fakeUser('user_headb1', 'head.b@example.test'));
    const res = await linkVia(token, staff, 'user_headb1');
    assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
    const [row] = await ds.query('SELECT clerk_issuer, clerk_user_id FROM account_clerk_links WHERE account_id = $1', [staff.accountId]);
    assert.deepEqual(row, { clerk_issuer: ISSUER, clerk_user_id: 'user_headb1' });
    const event = (await outboxEvents(ds, 'ACCOUNT_CLERK_LINKED')).find((e) => e.entity_id === staff.accountId);
    assert.deepEqual(event.after_value, { account_id: staff.accountId, clerk_user_id: 'user_headb1', via: 'directory' });
    // The person then signs in normally and gets in.
    const signedIn = await exchange(await clerkToken({ sub: 'user_headb1' }));
    assert.equal(signedIn.status, 200);
    assert.equal((await signedIn.json()).user.role, ROLES.OFFICE_HEAD);
  });

  it('refuses a Clerk login whose verified email is not the account email (a mistyped or tampered ID)', async () => {
    const { token } = await admin();
    const staff = await seedAccount(ds, { email: 'right@example.test' });
    clerkUsers.push(fakeUser('user_wrong1', 'wrong@example.test'));
    assert.equal(await codeOf(await linkVia(token, staff, 'user_wrong1')), 'CLERK_EMAIL_MISMATCH');
    assert.equal(await codeOf(await linkVia(token, staff, 'user_missing1')), 'CLERK_USER_NOT_FOUND');
    clerkUsers.push(fakeUser('user_banned1', 'right@example.test', { banned: true }));
    assert.equal(await codeOf(await linkVia(token, staff, 'user_banned1')), 'CLERK_USER_BLOCKED');
  });

  it('keeps one-to-one: a person already bound elsewhere is flagged and cannot be bound twice', async () => {
    const { token } = await admin();
    const first = await seedAccount(ds, { email: 'twice@example.test' });
    clerkUsers.push(fakeUser('user_twice1', 'twice@example.test'));
    assert.equal((await linkVia(token, first, 'user_twice1')).status, 200);
    assert.equal(await codeOf(await match(token, first)), 'ACCOUNT_ALREADY_LINKED');
    // Another account that (wrongly) shares the address in Clerk's eyes is refused at the database.
    await ds.query('UPDATE accounts SET email = $2 WHERE account_id = $1', [first.accountId, 'twice.old@example.test']);
    const second = await seedAccount(ds, { email: 'twice@example.test' });
    const found = await (await match(token, second)).json();
    assert.equal(found.matches[0].already_linked, true);
    assert.equal(await codeOf(await linkVia(token, second, 'user_twice1')), 'CLERK_USER_ALREADY_LINKED');
  });

  it('is off without the switch or the key (404 / 503), and Super Admin only', async () => {
    const { token } = await admin();
    const staff = await seedAccount(ds);
    const officeHead = await tokenFor(await seedAccount(ds, { role: ROLES.OFFICE_HEAD }));
    assert.equal((await match(officeHead, staff)).status, 403);
    delete process.env.CLERK_SECRET_KEY;
    assert.equal(await codeOf(await match(token, staff)), 'CLERK_DIRECTORY_NOT_CONFIGURED');
    process.env.CLERK_DIRECTORY_ENABLED = 'false';
    assert.equal((await match(token, staff)).status, 404);
    assert.equal((await linkVia(token, staff, 'user_x1')).status, 404);
    assert.equal(calls.length, 0, 'Clerk is never called while Flow B is off');
  });

  it('turns Clerk being down or a rejected key into 503, never into a wrong answer', async () => {
    const { token } = await admin();
    const staff = await seedAccount(ds, { email: 'down@example.test' });
    setDirectoryFetch(async () => new Response('{}', { status: 500 }));
    assert.equal(await codeOf(await match(token, staff)), 'CLERK_DIRECTORY_UNAVAILABLE');
    setDirectoryFetch(async () => new Response('{}', { status: 401 }));
    assert.equal(await codeOf(await match(token, staff)), 'CLERK_DIRECTORY_NOT_CONFIGURED');
    setDirectoryFetch(async () => { throw new TypeError('network'); });
    assert.equal(await codeOf(await match(token, staff)), 'CLERK_DIRECTORY_UNAVAILABLE');
  });
});

describe('Accounts: nobody changes their own role or deactivates themselves (playbook safety rule)', () => {
  it('refuses a Super Admin changing their own role or deactivating themselves, while another Super Admin can', async () => {
    const { account: me, token } = await admin();
    const { account: other, token: otherToken } = await admin();
    const body = { employee_no: me.employeeNo, full_name: me.fullName, email: me.email, role: ROLES.EXECUTIVE };
    const own = await updateRoute(req('PUT', `/accounts/${me.accountId}`, { token, body }), ctx(me.accountId));
    assert.equal(own.status, 409);
    assert.equal(await codeOf(own), 'CANNOT_CHANGE_OWN_ROLE');
    const ownOff = await deactivateRoute(req('PATCH', `/accounts/${me.accountId}/deactivate`, { token }), ctx(me.accountId));
    assert.equal(await codeOf(ownOff), 'CANNOT_DEACTIVATE_SELF');
    // Editing your own name keeps working.
    const rename = await updateRoute(req('PUT', `/accounts/${me.accountId}`, { token, body: { ...body, role: ROLES.SUPER_ADMIN, full_name: 'New Name' } }), ctx(me.accountId));
    assert.equal(rename.status, 200);
    // Another Super Admin may change or deactivate this account.
    assert.equal((await deactivateRoute(req('PATCH', `/accounts/${me.accountId}/deactivate`, { token: otherToken }), ctx(me.accountId))).status, 200);
    assert.ok(other);
  });
});

describe('Clerk sign-in: switched off', () => {
  it('every Clerk route answers 404 while CLERK_AUTH_ENABLED is not "true"', async () => {
    const { token } = await admin();
    const staff = await seedAccount(ds);
    process.env.CLERK_AUTH_ENABLED = 'false';
    assert.equal((await exchange(await clerkToken())).status, 404);
    assert.equal((await requestsRoute(req('GET', '/clerk-access/requests', { token }))).status, 404);
    assert.equal((await linksRoute(req('GET', '/clerk-access/links', { token }))).status, 404);
    assert.equal((await linkRoute(req('PUT', `/accounts/${staff.accountId}/clerk-link`, { token, body: { clerk_user_id: 'user_x1' } }), ctx(staff.accountId))).status, 404);
  });
});

describe('Clerk sign-in: token verification', () => {
  it('a valid token for an unbound person is "No access yet" (403) and is recorded with the email as a hint', async () => {
    const sub = newSubject();
    const res = await exchange(await clerkToken({ sub, email: 'Mixed.Case@Example.Test' }));
    assert.equal(res.status, 403);
    assert.equal(await codeOf(res), 'CCMS_ACCESS_PENDING');
    const rows = await ds.query('SELECT clerk_issuer, email FROM clerk_access_requests WHERE clerk_user_id = $1', [sub]);
    assert.deepEqual(rows, [{ clerk_issuer: ISSUER, email: 'mixed.case@example.test' }]);
  });

  it('signing in again updates the same request instead of adding one', async () => {
    const sub = newSubject();
    await exchange(await clerkToken({ sub }));
    await exchange(await clerkToken({ sub, email: 'new@example.test' }));
    const rows = await ds.query('SELECT email FROM clerk_access_requests WHERE clerk_user_id = $1', [sub]);
    assert.deepEqual(rows, [{ email: 'new@example.test' }]);
  });

  const rejected = [
    ['no Authorization header', async () => null],
    ['a token that is not a JWT', async () => 'not-a-token'],
    ['another issuer (for example the production instance)', () => clerkToken({ iss: 'https://clerk.other.example' })],
    ['an origin that is not allowlisted (azp)', () => clerkToken({ azp: 'https://other-app.example.test' })],
    ['no azp claim', () => clerkToken({ azp: undefined })],
    ['an expired token', () => clerkToken({}, { expiresIn: '-30s' })],
    ['no expiry', () => clerkToken({}, { expiresIn: null })],
    ['a token signed by another key', () => clerkToken({}, { signWith: otherKey.privateKey })],
    ['a session still pending (sts)', () => clerkToken({ sts: 'pending' })],
    ['an unknown token version', () => clerkToken({ v: 1 })],
    ['no session id', () => clerkToken({ sid: undefined })],
    ['a subject that is not a Clerk user ID', () => clerkToken({ sub: 'admin' })],
  ];
  for (const [name, make] of rejected) {
    it(`rejects ${name} with 401 and records nothing`, async () => {
      const res = await exchange((await make()) ?? undefined);
      assert.equal(res.status, 401);
      assert.equal(await codeOf(res), 'INVALID_CLERK_TOKEN');
      assert.equal((await ds.query('SELECT count(*)::int AS n FROM clerk_access_requests'))[0].n, 0);
    });
  }

  it('rejects an HS256 token even when it carries valid-looking claims', async () => {
    const forged = await new SignJWT({ azp: ORIGIN, sid: 'sess_x', v: 2 })
      .setProtectedHeader({ alg: 'HS256' }).setIssuer(ISSUER).setSubject(newSubject()).setIssuedAt().setExpirationTime('60s')
      .sign(new TextEncoder().encode('a-shared-secret-of-sufficient-length-000'));
    assert.equal((await exchange(forged)).status, 401);
  });

  it('refuses impersonation (act claim) unless explicitly allowed', async () => {
    const res = await exchange(await clerkToken({ act: { sub: 'user_dashboardmember1' } }));
    assert.equal(res.status, 403);
    assert.equal(await codeOf(res), 'IMPERSONATION_NOT_ALLOWED');
    process.env.CLERK_ALLOW_IMPERSONATION = 'true';
    assert.equal(await codeOf(await exchange(await clerkToken({ act: { sub: 'user_dashboardmember1' } }))), 'CCMS_ACCESS_PENDING');
  });

  it('accepts a token signed with either key during a rotation window', async () => {
    const both = `${await exportSPKI(otherKey.publicKey)}\n${await exportSPKI(key.publicKey)}`;
    process.env.CLERK_JWT_KEY = both;
    assert.equal(clerkSettings().jwtKeys.length, 2);
    assert.equal(await codeOf(await exchange(await clerkToken())), 'CCMS_ACCESS_PENDING');
    assert.equal(await codeOf(await exchange(await clerkToken({}, { signWith: otherKey.privateKey }))), 'CCMS_ACCESS_PENDING');
  });

  it('answers 503 (not 401) when the instance key is not configured', async () => {
    delete process.env.CLERK_JWT_KEY;
    const res = await exchange(await clerkToken());
    assert.equal(res.status, 503);
    assert.equal(await codeOf(res), 'CLERK_NOT_CONFIGURED');
  });

  it('treats an email marked unverified as no hint at all', async () => {
    const sub = newSubject();
    await exchange(await clerkToken({ sub, email_verified: false }));
    assert.deepEqual(await ds.query('SELECT email FROM clerk_access_requests WHERE clerk_user_id = $1', [sub]), [{ email: null }]);
  });

  it('answers 429 when the per-person limit is reached', async () => {
    setExchangeLimiter({ check: async () => ({ allowed: false, retryAfterSeconds: 9 }) });
    const res = await exchange(await clerkToken());
    assert.equal(res.status, 429);
    assert.equal(res.headers.get('retry-after'), '9');
  });
});

describe('Clerk sign-in: binding by issuer + user ID (playbook R3)', () => {
  it('a matching email alone never grants access', async () => {
    const staff = await seedAccount(ds, { email: 'same@example.test' });
    const res = await exchange(await clerkToken({ email: 'same@example.test' }));
    assert.equal(await codeOf(res), 'CCMS_ACCESS_PENDING');
    assert.equal((await ds.query('SELECT count(*)::int AS n FROM account_clerk_links WHERE account_id = $1', [staff.accountId]))[0].n, 0);
  });

  it('the Super Admin sees pending sign-ins with an exact-email suggestion (case-insensitive), not a fuzzy one', async () => {
    const { token } = await admin();
    const staff = await seedAccount(ds, { email: 'Exact.Match@Example.Test' });
    await seedAccount(ds, { email: 'exact.match.not@example.test' });
    const sub = newSubject();
    await exchange(await clerkToken({ sub, email: 'exact.match@example.test' }));
    const body = await (await requestsRoute(req('GET', '/clerk-access/requests', { token }))).json();
    const item = body.items.find((i) => i.clerk_user_id === sub);
    assert.equal(item.email, 'exact.match@example.test');
    assert.deepEqual(item.suggested_account, { account_id: staff.accountId, full_name: staff.fullName });
  });

  it('after the Super Admin binds the person, the exchange issues a CCMS token with the CCMS role and office, and no refresh cookie', async () => {
    const { token } = await admin();
    const head = await seedAccount(ds, { role: ROLES.OFFICE_HEAD });
    const sub = await signInAndLink(head, token);
    const res = await exchange(await clerkToken({ sub }));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('set-cookie'), null);
    const body = await res.json();
    assert.equal(body.token_type, 'Bearer');
    assert.equal(body.user.id, head.accountId);
    assert.equal(body.user.role, ROLES.OFFICE_HEAD);
    assert.equal(body.user.office_id, head.officeId);
    // The issued token is an ordinary CCMS token: the existing verification accepts it.
    const me = await meRoute(req('GET', '/me', { token: body.access_token }));
    assert.equal(me.status, 200);
    assert.equal((await me.json()).account.account_id, head.accountId);
    assert.equal((await ds.query('SELECT count(*)::int AS n FROM clerk_access_requests WHERE clerk_user_id = $1', [sub]))[0].n, 0);
    assert.equal((await ds.query('SELECT count(*)::int AS n FROM account_last_login WHERE account_id = $1', [head.accountId]))[0].n, 1);
  });

  it('the binding follows the Clerk user ID, not the email: a later email change keeps access', async () => {
    const { token } = await admin();
    const staff = await seedAccount(ds);
    const sub = await signInAndLink(staff, token, { email: 'old@example.test' });
    assert.equal((await exchange(await clerkToken({ sub, email: 'renamed@example.test' }))).status, 200);
  });

  it('records ACCOUNT_CLERK_LINKED by account ID, without any email', async () => {
    const { account: actor, token } = await admin();
    const staff = await seedAccount(ds);
    const sub = await signInAndLink(staff, token);
    const event = (await outboxEvents(ds, 'ACCOUNT_CLERK_LINKED')).find((e) => e.entity_id === staff.accountId);
    assert.equal(event.actor_user_id, actor.accountId);
    assert.deepEqual(event.after_value, { account_id: staff.accountId, clerk_user_id: sub });
    assert.ok(!JSON.stringify(event).includes('@'));
  });

  it('binds only a person who has signed in (a pending request), one-to-one in both directions', async () => {
    const { token } = await admin();
    const first = await seedAccount(ds);
    const second = await seedAccount(ds);
    const link = (account, clerkUserId) => linkRoute(req('PUT', `/accounts/${account.accountId}/clerk-link`, { token, body: { clerk_user_id: clerkUserId } }), ctx(account.accountId));

    assert.equal(await codeOf(await link(first, 'user_neversignedin1')), 'CLERK_REQUEST_NOT_FOUND');
    const sub = await signInAndLink(first, token);

    const other = newSubject();
    await exchange(await clerkToken({ sub: other }));
    assert.equal(await codeOf(await link(first, other)), 'ACCOUNT_ALREADY_LINKED');
    // The same Clerk user cannot be bound to a second account (its request is gone once bound).
    await ds.query('INSERT INTO clerk_access_requests (clerk_issuer, clerk_user_id) VALUES ($1, $2)', [ISSUER, sub]);
    assert.equal(await codeOf(await link(second, sub)), 'CLERK_USER_ALREADY_LINKED');
    assert.equal((await link(second, 'not-a-clerk-id')).status, 400);
  });

  it('refuses to bind a deactivated account', async () => {
    const { token } = await admin();
    const staff = await seedAccount(ds, { active: false });
    const sub = newSubject();
    await exchange(await clerkToken({ sub }));
    const res = await linkRoute(req('PUT', `/accounts/${staff.accountId}/clerk-link`, { token, body: { clerk_user_id: sub } }), ctx(staff.accountId));
    assert.equal(await codeOf(res), 'ACCOUNT_INACTIVE');
  });

  it('deactivating the CCMS account turns Clerk sign-in off for CCMS only (403 ACCOUNT_INACTIVE)', async () => {
    const { token } = await admin();
    const staff = await seedAccount(ds);
    const sub = await signInAndLink(staff, token);
    assert.equal((await deactivateRoute(req('PATCH', `/accounts/${staff.accountId}/deactivate`, { token }), ctx(staff.accountId))).status, 200);
    const res = await exchange(await clerkToken({ sub }));
    assert.equal(res.status, 403);
    assert.equal(await codeOf(res), 'ACCOUNT_INACTIVE');
  });

  it('removing a binding returns the person to "No access yet", is audited, and nobody can remove their own', async () => {
    const { account: actor, token } = await admin();
    const staff = await seedAccount(ds);
    const sub = await signInAndLink(staff, token);
    const ownSub = await signInAndLink(actor, token);
    assert.ok(ownSub);

    const own = await unlinkRoute(req('DELETE', `/accounts/${actor.accountId}/clerk-link`, { token }), ctx(actor.accountId));
    assert.equal(await codeOf(own), 'CANNOT_UNLINK_SELF');

    assert.equal((await unlinkRoute(req('DELETE', `/accounts/${staff.accountId}/clerk-link`, { token }), ctx(staff.accountId))).status, 204);
    assert.equal(await codeOf(await exchange(await clerkToken({ sub }))), 'CCMS_ACCESS_PENDING');
    assert.equal(await codeOf(await unlinkRoute(req('DELETE', `/accounts/${staff.accountId}/clerk-link`, { token }), ctx(staff.accountId))), 'CLERK_LINK_NOT_FOUND');
    const event = (await outboxEvents(ds, 'ACCOUNT_CLERK_UNLINKED')).find((e) => e.entity_id === staff.accountId);
    assert.deepEqual(event.before_value, { account_id: staff.accountId, clerk_user_id: sub });
  });

  it('lists bound accounts and lets the Super Admin dismiss a pending sign-in', async () => {
    const { token } = await admin();
    const staff = await seedAccount(ds);
    await signInAndLink(staff, token);
    const links = await (await linksRoute(req('GET', '/clerk-access/links', { token }))).json();
    assert.deepEqual(links.items.map((l) => l.account_id), [staff.accountId]);

    const sub = newSubject();
    await exchange(await clerkToken({ sub }));
    assert.equal((await dismissRoute(req('DELETE', `/clerk-access/requests/${sub}`, { token }), ctx(sub))).status, 204);
    assert.equal((await dismissRoute(req('DELETE', `/clerk-access/requests/${sub}`, { token }), ctx(sub))).status, 404);
  });

  it('only the Super Admin can see or change bindings', async () => {
    const staff = await seedAccount(ds);
    for (const role of [ROLES.OFFICE_HEAD, ROLES.OFFICE_STAFF, ROLES.EXECUTIVE]) {
      const token = await tokenFor(await seedAccount(ds, { role }));
      assert.equal((await requestsRoute(req('GET', '/clerk-access/requests', { token }))).status, 403);
      assert.equal((await linksRoute(req('GET', '/clerk-access/links', { token }))).status, 403);
      assert.equal((await linkRoute(req('PUT', `/accounts/${staff.accountId}/clerk-link`, { token, body: { clerk_user_id: 'user_x1' } }), ctx(staff.accountId))).status, 403);
      assert.equal((await unlinkRoute(req('DELETE', `/accounts/${staff.accountId}/clerk-link`, { token }), ctx(staff.accountId))).status, 403);
    }
    assert.equal((await requestsRoute(req('GET', '/clerk-access/requests'))).status, 401);
  });

  it('while Clerk is on, an account can be created without a password; it can never use the password sign-in', async () => {
    setLoginLimiter({ check: async () => ({ allowed: true, retryAfterSeconds: 0 }) });
    try {
      const { token } = await admin();
      const body = { employee_no: 'CLK-001', full_name: 'Clerk Only', email: 'clerk.only@example.test', role: ROLES.EXECUTIVE };
      const created = await createRoute(req('POST', '/accounts', { token, body }));
      assert.equal(created.status, 201, JSON.stringify(await created.clone().json()));
      const { account } = await created.json();
      const [row] = await ds.query('SELECT password_hash FROM accounts WHERE account_id = $1', [account.account_id]);
      assert.equal(row.password_hash, NO_PASSWORD_MARKER);
      for (const password of ['', 'clerk', 'clerk$', NO_PASSWORD_MARKER, 'Password123!']) {
        const login = await loginRoute(req('POST', '/auth/login', { body: { email: 'clerk.only@example.test', password } }));
        assert.equal(login.status, 401, `password ${JSON.stringify(password)}`);
      }
      // The person gets in through Clerk once the Super Admin binds them.
      const staff = { accountId: account.account_id };
      const sub = await signInAndLink(staff, token);
      assert.equal((await exchange(await clerkToken({ sub }))).status, 200);
      // The Accounts form sends an empty password (the payload shape is unchanged): treated exactly like a missing one.
      const empty = await createRoute(req('POST', '/accounts', { token, body: { ...body, employee_no: 'CLK-004', email: 'empty.pw@example.test', password: '' } }));
      assert.equal(empty.status, 201);
      const [emptyRow] = await ds.query('SELECT password_hash FROM accounts WHERE lower(email) = $1', ['empty.pw@example.test']);
      assert.equal(emptyRow.password_hash, NO_PASSWORD_MARKER);
      // A password that is given is still checked and stored as before.
      const weak = await createRoute(req('POST', '/accounts', { token, body: { ...body, employee_no: 'CLK-002', email: 'weak@example.test', password: 'short' } }));
      assert.equal(weak.status, 400);
    } finally {
      setLoginLimiter(null);
    }
  });

  it('while Clerk is off, a password is still required to create an account', async () => {
    const { token } = await admin();
    process.env.CLERK_AUTH_ENABLED = 'false';
    const res = await createRoute(req('POST', '/accounts', { token, body: { employee_no: 'CLK-003', full_name: 'No Clerk', email: 'no.clerk@example.test', role: ROLES.EXECUTIVE } }));
    assert.equal(res.status, 400);
    assert.ok((await res.json()).error.details.password);
  });

  it('DEF-16 A3: a Super Admin or Office Head always needs a password, even while Clerk is on; Executive and Office Staff may still go without', async () => {
    setLoginLimiter({ check: async () => ({ allowed: true, retryAfterSeconds: 0 }) });
    try {
      const { token } = await admin();
      const base = { full_name: 'Needs Password', role: ROLES.SUPER_ADMIN };
      let n = 0;
      const make = (over) => { n += 1; return createRoute(req('POST', '/accounts', { token, body: { employee_no: `PW-${n}`, email: `pw.${n}@example.test`, ...base, ...over } })); };
      for (const [role, extra] of [[ROLES.SUPER_ADMIN, {}], [ROLES.OFFICE_HEAD, { office_id: OFFICE_A }]]) {
        for (const password of [undefined, null, '']) {
          const refused = await make({ role, ...extra, ...(password === undefined ? {} : { password }) });
          assert.equal(refused.status, 400, `${role} with password ${JSON.stringify(password)}`);
          assert.match((await refused.json()).error.details.password, /password is required/i);
        }
        const weak = await make({ role, ...extra, password: 'short' });
        assert.equal(weak.status, 400);
        const ok = await make({ role, ...extra, email: `${role}.ok@example.test`, password: 'Password123!' });
        assert.equal(ok.status, 201, JSON.stringify(await ok.clone().json()));
        const login = await loginRoute(req('POST', '/auth/login', { body: { email: `${role}.ok@example.test`, password: 'Password123!' } }));
        assert.equal(login.status, 200); // the alternative to Clerk really works
      }
      assert.equal((await make({ role: ROLES.EXECUTIVE })).status, 201);
      assert.equal((await make({ role: ROLES.OFFICE_STAFF, office_id: OFFICE_A })).status, 201);
    } finally {
      setLoginLimiter(null);
    }
  });

  it('lists bound accounts with their name and active state, so a deactivated one can be shown as such', async () => {
    const { token } = await admin();
    const staff = await seedAccount(ds, { fullName: 'Rosa Reyes', employeeNo: 'EMP-7001' });
    await signInAndLink(staff, token);
    await ds.query('UPDATE accounts SET is_active = false WHERE account_id = $1', [staff.accountId]);
    const body = await (await linksRoute(req('GET', '/clerk-access/links', { token }))).json();
    const item = body.items.find((l) => l.account_id === staff.accountId);
    assert.deepEqual([item.full_name, item.employee_no, item.is_active], ['Rosa Reyes', 'EMP-7001', false]);
    assert.equal(body.directory, false, 'Flow B is off unless CLERK_DIRECTORY_ENABLED and CLERK_SECRET_KEY are set');
  });

  it('a Clerk token is never accepted where a CCMS token is required', async () => {
    const clerk = await clerkToken();
    assert.equal((await meRoute(req('GET', '/me', { token: clerk }))).status, 401);
  });
});
