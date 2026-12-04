import { strict as assert } from 'node:assert';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { exportSPKI, generateKeyPair } from 'jose';
import { ROLES } from 'ccms-shared';
import { POST as inviteNewRoute } from '../src/app/api/accounts/clerk-invitation/route.js';
import { POST as lookupRoute } from '../src/app/api/accounts/clerk-lookup/route.js';
import { POST as inviteExistingRoute } from '../src/app/api/accounts/[id]/clerk-invitation/route.js';
import { setDirectoryFetch } from '../src/lib/clerk-directory.js';
import { OFFICE_A, ctx, req, seedAccount, setupTestEnv, tokenFor } from './helpers.js';

// Add Account form: "Find in Clerk" (read only) and "Send invitation" (save the account, then the usual Flow A invitation).
// Clerk is a stand-in here: no network, no real key, test domains only (R8).
const ISSUER = 'https://example-instance-0000.clerk.accounts.dev';
const ENV = ['CLERK_AUTH_ENABLED', 'CLERK_ISSUER', 'CLERK_JWT_KEY', 'CLERK_AUTHORIZED_PARTIES', 'CLERK_INVITATIONS_ENABLED', 'CLERK_SECRET_KEY', 'CLERK_DIRECTORY_ENABLED', 'PUBLIC_BASE_URL'];

let env;
let ds;
let key;
let users;
let invites;
let calls;
let failCreate;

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
  process.env.CLERK_AUTHORIZED_PARTIES = 'http://localhost:3000';
  process.env.CLERK_INVITATIONS_ENABLED = 'true';
  process.env.CLERK_DIRECTORY_ENABLED = 'true';
  process.env.CLERK_SECRET_KEY = 'sk_test_fake_for_tests_only';
  process.env.PUBLIC_BASE_URL = 'https://cms.example.test';
  users = [];
  invites = [];
  calls = [];
  failCreate = null;
  setDirectoryFetch(async (url, init = {}) => {
    const u = new URL(url);
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method, path: u.pathname, search: u.search });
    if (method === 'GET' && u.pathname === '/v1/users') {
      const wanted = (u.searchParams.get('email_address') ?? '').toLowerCase();
      return Response.json(users.filter((x) => x.email_addresses.some((a) => a.email_address === wanted)));
    }
    if (method === 'GET' && u.pathname === '/v1/invitations') {
      // Clerk's query is a partial match: the code must keep only the exact address.
      const q = (u.searchParams.get('query') ?? '').toLowerCase();
      return Response.json(invites.filter((i) => i.status === u.searchParams.get('status') && i.email_address.includes(q)));
    }
    if (method === 'POST' && u.pathname === '/v1/invitations') {
      if (failCreate) return Response.json({ errors: [{ code: failCreate }] }, { status: 422 });
      const invite = { id: `inv_${invites.length + 1}`, ...body, status: 'pending', created_at: Date.UTC(2026, 11, 5, 1, 0) };
      invites.push(invite);
      return Response.json(invite);
    }
    return new Response('{}', { status: 404 });
  });
});

afterEach(async () => {
  for (const name of ENV) delete process.env[name];
  setDirectoryFetch(null);
  await ds.query('DELETE FROM clerk_invitations');
  await ds.query('DELETE FROM account_clerk_links');
});

let seq = 0;
const unique = () => `${Date.now()}${(seq += 1)}`;
const codeOf = async (response) => (await response.json()).error?.code;
const adminToken = async () => tokenFor(await seedAccount(ds, { role: ROLES.SUPER_ADMIN }));
const lookup = (token, email) => lookupRoute(req('POST', '/accounts/clerk-lookup', { token, body: { email } }));
const inviteNew = (token, body) => inviteNewRoute(req('POST', '/accounts/clerk-invitation', { token, body }));
const form = (email, extra = {}) => ({ employee_no: '', full_name: 'Maria Clara Santos', email, role: ROLES.OFFICE_STAFF, office_id: OFFICE_A, position: '', password: '', ...extra });
const clerkUser = (email, { first = 'Maria', last = 'Santos', verified = true } = {}) => {
  const user = { id: `user_add${unique()}`, first_name: first, last_name: last, banned: false, locked: false, email_addresses: [{ email_address: email, verification: { status: verified ? 'verified' : 'unverified' } }] };
  users.push(user);
  return user;
};
const accountsWith = async (email) => ds.query('SELECT account_id FROM accounts WHERE lower(email) = $1', [email]);

describe('Add Account: Find in Clerk', () => {
  it('finds the Clerk user with this verified email and returns the name to prefill; nothing is saved', async () => {
    const token = await adminToken();
    const email = `found${unique()}@pup.edu.ph`;
    const user = clerkUser(email);
    const res = await lookup(token, `  ${email.toUpperCase()} `);
    assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
    const body = await res.json();
    assert.equal(body.email, email);
    assert.deepEqual(body.matches, [{ clerk_user_id: user.id, email, name: 'Maria Santos', banned: false, locked: false, already_linked: false }]);
    assert.equal(body.invitation, null);
    assert.equal(body.account, null);
    assert.equal((await accountsWith(email)).length, 0, 'lookup never saves the account');
    assert.ok(calls.every((c) => c.method === 'GET'), 'read only in Clerk');
    assert.equal(res.headers.get('cache-control'), 'no-store');
  });

  it('an email with no Clerk account: no matches (an unverified address does not count)', async () => {
    const token = await adminToken();
    const email = `nobody${unique()}@pup.edu.ph`;
    clerkUser(email, { verified: false });
    const body = await (await lookup(token, email)).json();
    assert.deepEqual(body.matches, []);
    assert.equal(body.invitation, null);
  });

  it('reports a pending invitation, from CCCMS or from Clerk, and a CCCMS account already using the email', async () => {
    const token = await adminToken();
    const email = `pending${unique()}@pup.edu.ph`;
    invites.push({ id: 'inv_other', email_address: email, status: 'pending', created_at: Date.UTC(2026, 11, 1, 2, 0) });
    invites.push({ id: 'inv_near', email_address: `x${email}`, status: 'pending', created_at: Date.UTC(2026, 11, 1, 2, 0) });
    assert.deepEqual((await (await lookup(token, email)).json()).invitation, { source: 'clerk', invited_at: '2026-12-01T02:00:00.000Z' });
    assert.equal((await (await lookup(token, `other${unique()}@pup.edu.ph`)).json()).invitation, null, 'a near match is not this email');

    const staff = await seedAccount(ds, { email: `ours${unique()}@pup.edu.ph`, fullName: 'Juan Dela Cruz' });
    assert.equal((await inviteExistingRoute(req('POST', `/accounts/${staff.accountId}/clerk-invitation`, { token }), ctx(staff.accountId))).status, 201);
    const ours = await (await lookup(token, staff.email)).json();
    assert.equal(ours.invitation.source, 'cccms');
    assert.deepEqual(ours.account, { account_id: staff.accountId, full_name: 'Juan Dela Cruz', is_active: true });
  });

  it('checks the email first: empty or invalid is a 400 and Clerk is not asked', async () => {
    const token = await adminToken();
    for (const email of ['', 'not-an-email', undefined]) {
      const res = await lookup(token, email);
      assert.equal(res.status, 400);
      assert.ok((await res.json()).error.details.email);
    }
    assert.equal(calls.length, 0);
  });
});

describe('Add Account: Send invitation', () => {
  it('saves the account with the usual fields and sends one Clerk invitation for it', async () => {
    const token = await adminToken();
    const email = `invite${unique()}@pup.edu.ph`;
    const res = await inviteNew(token, form(email, { position: 'Administrative Aide III' }));
    assert.equal(res.status, 201, JSON.stringify(await res.clone().json()));
    const body = await res.json();
    assert.equal(body.account.email, email);
    assert.equal(body.account.role, ROLES.OFFICE_STAFF);
    assert.equal(body.account.office_id, OFFICE_A);
    assert.equal(body.invitation.sent, true);
    assert.ok(body.invitation.invited_at);
    assert.equal(invites.length, 1);
    assert.equal(invites[0].email_address, email);
    const [row] = await ds.query('SELECT account_id FROM clerk_invitations WHERE lower(email) = $1 AND used_at IS NULL AND revoked_at IS NULL', [email]);
    assert.equal(row.account_id, body.account.account_id, 'the invitation belongs to the new account, so its first sign-in links it');
  });

  it('a repeated click sends no second invitation (the email is already saved)', async () => {
    const token = await adminToken();
    const email = `twice${unique()}@pup.edu.ph`;
    const [first, second] = await Promise.all([inviteNew(token, form(email)), inviteNew(token, form(email))]);
    const statuses = [first.status, second.status].sort();
    assert.deepEqual(statuses, [201, 409]);
    assert.equal(invites.filter((i) => i.email_address === email).length, 1);
    assert.equal((await accountsWith(email)).length, 1);
    assert.equal((await inviteNew(token, form(email))).status, 409);
    assert.equal(invites.filter((i) => i.email_address === email).length, 1);
  });

  it('an existing Clerk user: 409 with the status, nothing saved, no invitation', async () => {
    const token = await adminToken();
    const email = `exists${unique()}@pup.edu.ph`;
    clerkUser(email);
    const res = await inviteNew(token, form(email));
    assert.equal(res.status, 409);
    const { error } = await res.json();
    assert.equal(error.code, 'CLERK_USER_EXISTS');
    assert.match(error.message, /already has a Clerk account/);
    assert.equal(error.details.status.matches.length, 1);
    assert.equal((await accountsWith(email)).length, 0);
    assert.equal(invites.length, 0);
  });

  it('a pending invitation: 409 with when it was sent, nothing saved, nothing sent again', async () => {
    const token = await adminToken();
    const email = `waiting${unique()}@pup.edu.ph`;
    invites.push({ id: 'inv_waiting', email_address: email, status: 'pending', created_at: Date.UTC(2026, 11, 3, 6, 30) });
    const res = await inviteNew(token, form(email));
    assert.equal(res.status, 409);
    const { error } = await res.json();
    assert.equal(error.code, 'CLERK_INVITATION_PENDING');
    assert.deepEqual(error.details.status.invitation, { source: 'clerk', invited_at: '2026-12-03T06:30:00.000Z' });
    assert.equal((await accountsWith(email)).length, 0);
    assert.equal(invites.length, 1);
  });

  it('field errors come first (same rules as Save), before Clerk is asked', async () => {
    const token = await adminToken();
    const res = await inviteNew(token, form(`noffice${unique()}@pup.edu.ph`, { office_id: '' }));
    assert.equal(res.status, 400);
    assert.ok((await res.json()).error.details.office_id);
    assert.equal(calls.length, 0);
  });

  it('Clerk refuses after the account is saved: the account stays and the response says the invitation was not sent', async () => {
    const token = await adminToken();
    const email = `refused${unique()}@pup.edu.ph`;
    failCreate = 'form_param_format_invalid';
    const res = await inviteNew(token, form(email));
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.invitation.sent, false);
    assert.equal(body.invitation.code, 'CLERK_INVITATION_REFUSED');
    assert.equal((await accountsWith(email)).length, 1);
  });
});

describe('Add Account Clerk actions: permissions and switches', () => {
  it('only a Super Admin (the account-management permission) may use either action', async () => {
    for (const role of [ROLES.OFFICE_HEAD, ROLES.OFFICE_STAFF, ROLES.EXECUTIVE]) {
      const token = await tokenFor(await seedAccount(ds, { role }));
      assert.equal((await lookup(token, 'someone@pup.edu.ph')).status, 403, role);
      assert.equal((await inviteNew(token, form(`r${unique()}@pup.edu.ph`))).status, 403, role);
    }
    assert.equal((await lookup(undefined, 'someone@pup.edu.ph')).status, 401);
    assert.equal(calls.length, 0);
    assert.equal(invites.length, 0);
  });

  it('404 while the Clerk directory or invitations are switched off', async () => {
    const token = await adminToken();
    process.env.CLERK_DIRECTORY_ENABLED = 'false';
    assert.equal(await codeOf(await lookup(token, 'someone@pup.edu.ph')), 'ROUTE_NOT_FOUND');
    process.env.CLERK_INVITATIONS_ENABLED = 'false';
    assert.equal(await codeOf(await inviteNew(token, form(`off${unique()}@pup.edu.ph`))), 'ROUTE_NOT_FOUND');
    assert.equal(calls.length, 0);
  });
});
