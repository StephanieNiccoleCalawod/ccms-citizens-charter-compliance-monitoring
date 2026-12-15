import assert from 'node:assert/strict';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { GET } from '../src/app/api/internal/accounts/[id]/authorization/route.js';
import { setDirectoryFetch } from '../src/lib/clerk-directory.js';
import { ClerkAccountLink } from '../src/lib/entities/index.js';
import { ctx, req, seedAccount, setupTestEnv } from './helpers.js';

let env;
const issuer = 'https://provider.example.test';
const keys = ['CLERK_ISSUER', 'CLERK_SECRET_KEY', 'CLERK_API_URL'];
let previous;
before(async () => { env = await setupTestEnv(); });
after(async () => env?.cleanup());
beforeEach(() => {
  previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  process.env.CLERK_ISSUER = issuer;
  process.env.CLERK_SECRET_KEY = 'test-provider-secret';
  delete process.env.CLERK_API_URL;
});
afterEach(() => {
  setDirectoryFetch(null);
  for (const key of keys) {
    if (previous[key] === undefined) delete process.env[key];
    else process.env[key] = previous[key];
  }
});
const ask = async account => {
  const response = await GET(req('GET', '/internal/accounts/' + account.accountId + '/authorization', {
    headers: { 'x-service-key': process.env.SERVICE_KEY },
  }), ctx(account.accountId));
  return { status: response.status, body: await response.json(), headers: response.headers };
};
const linked = async () => {
  const account = await seedAccount(env.ds);
  const subject = 'user_' + account.accountId.replaceAll('-', '');
  await env.ds.getRepository(ClerkAccountLink).save({
    accountId: account.accountId, clerkIssuer: issuer, clerkUserId: subject, linkedBy: account.accountId,
  });
  return { account, subject };
};
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });

describe('S2 linked provider authorization', () => {
  it('checks the linked subject afresh; a later lock or ban denies the existing account without leaking provider data', async () => {
    const { account, subject } = await linked();
    let calls = 0;
    let banned = false;
    let locked = false;
    setDirectoryFetch(async (url, options) => {
      calls++;
      assert.equal(url, 'https://api.clerk.com/v1/users/' + subject);
      assert.equal(options.cache, 'no-store');
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.authorization, 'Bearer test-provider-secret');
      return reply({ id: subject, banned, locked, email_addresses: [{ email_address: 'private@example.test' }] });
    });
    const active = await ask(account);
    assert.equal(active.status, 200);
    assert.equal(active.body.active, true);
    assert.deepEqual(Object.keys(active.body).sort(), ['active', 'changed_at', 'office_id', 'role']);
    locked = true;
    assert.deepEqual((await ask(account)).body, { active: false });
    locked = false;
    banned = true;
    assert.deepEqual((await ask(account)).body, { active: false });
    assert.equal(calls, 3);
  });
  it('an unknown provider subject is inactive', async () => {
    const { account } = await linked();
    setDirectoryFetch(async () => reply({}, 404));
    assert.deepEqual((await ask(account)).body, { active: false });
  });
  it('network failures, refused credentials, rate limiting and malformed provider responses fail closed', async () => {
    const { account, subject } = await linked();
    const cases = [
      async () => { throw new DOMException('Timed out', 'TimeoutError'); },
      async () => reply({}, 401),
      async () => reply({}, 429),
      async () => reply({}, 500),
      async () => reply({ id: subject, banned: false }),
      async () => reply({ id: 'user_wrong', banned: false, locked: false }),
    ];
    for (const fetcher of cases) {
      setDirectoryFetch(fetcher);
      const result = await ask(account);
      assert.equal(result.status, 503);
      assert.equal(result.body.error.code, 'ACCOUNT_AUTH_UNAVAILABLE');
      assert.equal(Object.hasOwn(result.body, 'active'), false);
    }
  });
  it('missing provider configuration or an issuer mismatch fails closed before sending a credential', async () => {
    const { account } = await linked();
    setDirectoryFetch(async () => { throw new Error('No provider request should be made'); });
    delete process.env.CLERK_SECRET_KEY;
    assert.equal((await ask(account)).status, 503);
    process.env.CLERK_SECRET_KEY = 'test-provider-secret';
    process.env.CLERK_ISSUER = 'https://different.example.test';
    assert.equal((await ask(account)).status, 503);
  });
  it('unlinked and locally deactivated accounts do not require a provider request', async () => {
    let calls = 0;
    setDirectoryFetch(async () => { calls++; throw new Error('Unexpected provider request'); });
    const unlinked = await seedAccount(env.ds);
    assert.equal((await ask(unlinked)).body.active, true);
    const { account } = await linked();
    await env.ds.query('UPDATE accounts SET is_active=false WHERE account_id=$1', [account.accountId]);
    assert.deepEqual((await ask(account)).body, { active: false });
    assert.equal(calls, 0);
  });
});
