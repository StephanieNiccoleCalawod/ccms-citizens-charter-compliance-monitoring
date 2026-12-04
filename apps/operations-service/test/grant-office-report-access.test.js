import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, test } from 'node:test';
import { ROLES, setGrantGate } from 'ccms-shared';
import { createGrantGate } from '../../../packages/ccms-shared/src/grants.js';
import { GET } from '../src/app/api/reports/people/route.js';
import { OFFICE_A, OFFICE_B, USERS, call, req, setupTestEnv, switchState, tokens } from './helpers.js';

let env;
let identity;
let identityUrl;
before(async () => {
  env = await setupTestEnv();
  switchState.STAFF_VIEW_REPORTS = false;
  identity = http.createServer((request, response) => {
    assert.equal(new URL(request.url, 'http://localhost').pathname, '/api/internal/account-grants');
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ grants: [{ permission_key: 'REPORTS_PER_PERSON', office_id: OFFICE_A }] }));
  });
  await new Promise((resolve) => identity.listen(0, '127.0.0.1', resolve));
  identityUrl = `http://127.0.0.1:${identity.address().port}`;
});
after(async () => {
  setGrantGate(null);
  switchState.STAFF_VIEW_REPORTS = true;
  if (identity) await new Promise((resolve) => identity.close(resolve));
  await env?.teardown();
});

test('Reports stays available in the current office after an old-office token was denied; the old token remains forbidden', async () => {
  setGrantGate(createGrantGate({ env: { IDENTITY_URL: identityUrl, SERVICE_KEY: 'test-only' } }));
  const oldToken = await env.keys.signToken({ sub: USERS.staffA, role: ROLES.OFFICE_STAFF, office_id: OFFICE_B });
  const path = (officeId) => `/reports/people?scope=person&office_id=${officeId}&person_id=${USERS.staffA}&from=2026-10-01&to=2026-10-31`;
  const oldRequest = () => call(GET, req('GET', path(OFFICE_B), { token: oldToken }));
  assert.equal((await oldRequest()).status, 403);
  const current = await call(GET, req('GET', path(OFFICE_A), { token: tokens.officeStaffA }));
  assert.equal(current.status, 200);
  assert.equal(current.body.office_id, OFFICE_A);
  assert.ok(current.body.items.every((row) => row.person_id === USERS.staffA));
  assert.equal((await oldRequest()).status, 403);
});
