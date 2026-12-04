import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGrantGate } from '../src/grants.js';

const account = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const currentOffice = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const formerOffice = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const user = (officeId) => ({ id: account, role: 'office_staff', officeId });
const env = { IDENTITY_URL: 'https://identity.invalid/api', SERVICE_KEY: 'test-only' };
const grants = [{ permission_key: 'REPORTS_PER_PERSON', office_id: currentOffice, ends_on: '2026-12-31' }];

test('a denial cached for an old office cannot deny the same account in its current office', async () => {
  let calls = 0;
  const gate = createGrantGate({ env, fetchImpl: async () => {
    calls += 1;
    return Response.json({ grants });
  } });
  assert.equal(await gate.has(user(formerOffice), 'REPORTS_PER_PERSON'), false);
  assert.equal(await gate.has(user(currentOffice), 'REPORTS_PER_PERSON'), true);
  assert.equal(calls, 2);
});

test('a cached Reports grant never crosses office scope or permits an account with no office', async () => {
  const gate = createGrantGate({ env, fetchImpl: async () => Response.json({ grants }) });
  assert.equal(await gate.has(user(currentOffice), 'REPORTS_PER_PERSON'), true);
  assert.equal(await gate.has(user(formerOffice), 'REPORTS_PER_PERSON'), false);
  assert.equal(await gate.has(user(null), 'REPORTS_PER_PERSON'), false);
});

test('the same normalized account and office share the cache until expiry; revocation then applies', async () => {
  let calls = 0;
  let clock = 1000;
  let active = true;
  const gate = createGrantGate({ env, now: () => clock, fetchImpl: async () => {
    calls += 1;
    return Response.json({ grants: active ? grants : [] });
  } });
  assert.equal(await gate.has(user(currentOffice), 'REPORTS_PER_PERSON'), true);
  active = false;
  assert.equal(await gate.has({ ...user(currentOffice.toUpperCase()), id: account.toUpperCase() }, 'REPORTS_PER_PERSON'), true);
  assert.equal(calls, 1);
  clock += 10000;
  assert.equal(await gate.has(user(currentOffice), 'REPORTS_PER_PERSON'), false);
  assert.equal(calls, 2);
});
